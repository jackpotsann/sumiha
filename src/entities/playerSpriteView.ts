// 画像ベースのプレイヤー描画(Phase 1.5、SPEC 5.8)。AI生成画像から切り出した
// ポーズ(public/art/player/pose-*.png)を状態機械に応じて切り替える。
// 動きの補間(弾み・傾き)はコード側で付与する。旧筆致版は playerView.ts に温存。
import { Assets, Container, Sprite, Texture } from 'pixi.js';
import type { Player } from './player';
import type { PlayerFsm, PlayerState } from './playerFsm';

type PoseName = 'idle' | 'run' | 'raise' | 'jump' | 'sweep' | 'spin' | 'hurt';
const POSE_NAMES: PoseName[] = ['idle', 'run', 'raise', 'jump', 'sweep', 'spin', 'hurt'];

// 状態→ポーズ画像の対応。のけぞり(hurt)は死亡と共用
const POSE_BY_STATE: Record<PlayerState, PoseName> = {
  idle: 'idle',
  run: 'run',
  air: 'jump',
  slash1: 'raise', // 縦: 振りかぶり
  slash2: 'spin', // 横: 回転構え
  slash3: 'sweep', // 払い: 地擦りの振り抜き
  hurt: 'hurt',
  dead: 'hurt',
};

// 見た目の大きさ(論理px)。当たり判定の矩形(80px)より大きい=笠・裾のはみ出し分
const SPRITE_HEIGHT = 150;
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

    const tex = this.textures.get(POSE_BY_STATE[fsm.state]);
    if (tex) {
      if (this.sprite.texture !== tex) this.sprite.texture = tex;
      // 高さ基準で等倍スケール。元画像は左向きなので facing=1(右) で反転する
      const scale = SPRITE_HEIGHT / tex.height;
      this.sprite.scale.set(-fsm.facing * scale, scale);
    }

    // 待機=呼吸、走り=前傾(補間の弾みはPhase 1.5後半でパーツ化と合わせて拡張)
    this.view.rotation = fsm.state === 'run' ? RUN_LEAN * fsm.facing : 0;
    if (fsm.state === 'idle') {
      this.sprite.scale.y *= 1 + Math.sin(this.time * BREATH_FREQ) * BREATH_AMP;
    }

    // 被弾後無敵は点滅、死亡は薄く沈む(旧筆致版と同じ挙動)
    if (fsm.state === 'dead') {
      this.view.alpha = 0.35;
    } else if (fsm.invulnRemaining > 0) {
      this.view.alpha = Math.sin(this.time * BLINK_FREQ) > 0 ? 1 : 0.35;
    } else {
      this.view.alpha = 1;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.view.destroy({ children: true });
  }
}
