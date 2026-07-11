// 画像ベースのプレイヤー描画(Phase 1.5、SPEC 5.8)。AI生成画像から切り出した
// ポーズ(public/art/player/pose-*.png)を状態機械に応じて切り替える。
// 動きの補間(弾み・傾き)はコード側で付与する。旧筆致版は playerView.ts に温存。
import { Assets, Container, Sprite, Texture } from 'pixi.js';
import type { Player } from './player';
import type { PlayerFsm, PlayerState } from './playerFsm';

type PoseName =
  | 'idle'
  | 'run'
  | 'raise'
  | 'jump'
  | 'sweep'
  | 'spin'
  | 'hurt'
  | 'finish'
  | 'airslash';
const POSE_NAMES: PoseName[] = [
  'idle',
  'run',
  'raise',
  'jump',
  'sweep',
  'spin',
  'hurt',
  'finish',
  'airslash',
];

// 状態→ポーズ画像の対応。のけぞり(hurt)は死亡と共用
const POSE_BY_STATE: Record<PlayerState, PoseName> = {
  idle: 'idle',
  run: 'run',
  air: 'jump',
  slash1: 'raise', // 縦: 振りかぶり
  slash2: 'spin', // 横: 回転構え
  slash3: 'finish', // 払い: 水平に振り抜いた決め(sweepは「地面を切っている」ように見えるため差し替え)
  dodge: 'run', // 回避: 走りポーズを深い前傾で使う(専用ポーズは必要なら後日生成)
  charge: 'raise', // 溜め: 振りかぶりで構え続ける
  issen: 'finish', // 一閃: 水平の振り抜き
  parry: 'raise', // パリィ: 振りかぶりを「刀を立てた構え」として使う
  parrySuccess: 'finish', // 弾いた決め
  parryFail: 'hurt', // 空振りの隙(体勢を崩す)
  hurt: 'hurt',
  dead: 'hurt',
};

// 各ポーズの元画像の向き(-1=左向き, 1=右向き)。生成AIはシートごとに向きが
// 揺れるため、ポーズ単位で補正する(向きが逆に見えたらここを直す)
const BASE_FACING: Record<PoseName, -1 | 1> = {
  idle: -1,
  run: -1,
  raise: 1,
  jump: -1,
  sweep: -1,
  spin: 1,
  hurt: 1,
  finish: 1,
  airslash: 1,
};

// 見た目の大きさ(論理px)。当たり判定の矩形(80px)より大きい=笠・裾のはみ出し分
const SPRITE_HEIGHT = 150;
const DEAD_FADE_TIME = 1.4; // 死亡時に塵になって消えるまでの秒数
// 足元アンカー: 画像下端には接地のにじみが含まれるため、少し上を「足」とみなす
const FOOT_ANCHOR_Y = 0.94;
const BREATH_FREQ = 2.4; // 待機の呼吸(rad/s)
const BREATH_AMP = 0.012;
const RUN_LEAN = 0.06; // 走りの前傾(rad)
const BLINK_FREQ = 24; // 無敵中の点滅(rad/s)

export class PlayerSpriteView {
  readonly view = new Container();
  private readonly sprite = new Sprite(Texture.EMPTY);
  private readonly textures = new Map<PoseName, Texture>();
  private time = 0;
  private deadTime = 0;
  private destroyed = false;

  constructor() {
    this.sprite.anchor.set(0.5, FOOT_ANCHOR_Y);
    this.view.addChild(this.sprite);
    void this.load();
  }

  private async load(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    for (const name of POSE_NAMES) {
      const tex = await Assets.load<Texture>(`${base}art/player/pose-${name}.png`);
      if (this.destroyed) return;
      this.textures.set(name, tex);
    }
  }

  /** 物理とFSMの状態を反映する(毎フレーム) */
  sync(dt: number, player: Player, fsm: PlayerFsm): void {
    this.time += dt;
    this.view.position.set(player.x + player.width / 2, player.y + player.height);

    let pose = POSE_BY_STATE[fsm.state];
    // 空中斬撃は専用ポーズ(空中で袈裟懸けに振り下ろす)
    if (fsm.state === 'slash1' && fsm.isAirSlash) pose = 'airslash';
    const tex = this.textures.get(pose);
    if (tex) {
      if (this.sprite.texture !== tex) this.sprite.texture = tex;
      // 高さ基準で等倍スケール。元画像の向きとゲーム内の向きが違うときだけ反転
      const scale = SPRITE_HEIGHT / tex.height;
      this.sprite.scale.set(fsm.facing * BASE_FACING[pose] * scale, scale);
    }

    // 待機=呼吸、走り=前傾、回避=深い前傾
    const lean = fsm.state === 'run' ? RUN_LEAN : fsm.state === 'dodge' ? RUN_LEAN * 2.5 : 0;
    this.view.rotation = lean * fsm.facing;

    // 溜め中は小刻みに震える(溜まるほど強く。力が満ちていく表現)
    if (fsm.state === 'charge') {
      const tremble = Math.min(2.5, fsm.chargeElapsed * 2);
      this.sprite.position.set((Math.random() - 0.5) * 2 * tremble, 0);
    } else {
      this.sprite.position.set(0, 0);
    }
    if (fsm.state === 'idle') {
      this.sprite.scale.y *= 1 + Math.sin(this.time * BREATH_FREQ) * BREATH_AMP;
    }

    // 被弾後無敵は点滅、死亡は塵になって薄れ消える(飛沫はplaySceneが撒く)
    if (fsm.state === 'dead') {
      this.deadTime += dt;
      this.view.alpha = Math.max(0, 1 - this.deadTime / DEAD_FADE_TIME);
    } else if (fsm.invulnRemaining > 0) {
      // 差別化: 回避の無敵=半透明(すり抜けている感)、被弾の無敵=点滅
      this.view.alpha = fsm.isDodgeInvuln
        ? 0.6
        : Math.sin(this.time * BLINK_FREQ) > 0
          ? 1
          : 0.35;
    } else {
      this.view.alpha = 1;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.view.destroy({ children: true });
  }
}
