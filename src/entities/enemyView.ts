// 敵の画像ベース描画(Pixi層、Phase 1.5 / SPEC 5.8)。ポーズはGemini製
// (闇落ちした墨の怪物、SPEC 5.7)。出現の「雫→墨だまり」(SPEC 5.5)は手続き
// 描画のまま、本体は墨だまりからせり上がる。旧筆致版はgit履歴に残っている。
import { Assets, Container, Graphics, Sprite } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { COLOR_SUMI_DARK } from '../core/constants';
import { DEATH_DURATION, SPAWN_DURATION } from './enemies';
import type { Enemy, EnemyKind } from './enemies';

// 出現演出の時間割(SPEC 5.5: 雫→墨だまり→立ち上がる)
const DROP_END = 0.25;
const PUDDLE_END = 0.4;
const DROP_START_HEIGHT = 90;

// 種類ごとの見た目の大きさ(論理px)。敵の強さ・格に応じてここで差を付ける
// 濃墨鬼は主人公(150px)より一回り大きく(達也さん指定 2026-07-11)
const VISUAL_HEIGHT: Record<EnemyKind, number> = { ashigaru: 95, crow: 64, yari: 102, oni: 185 };
// 元画像の向き(-1=左向き, 1=右向き)。シートごとに揺れるため種類単位で補正
const BASE_FACING: Record<EnemyKind, -1 | 1> = { ashigaru: -1, crow: 1, yari: 1, oni: -1 };
// スケールの基準ポーズ(ポーズごとに画像高さが違うため、種類ごとに固定の基準で正規化)
const REF_POSE: Record<EnemyKind, string> = {
  ashigaru: 'ashigaru-walk',
  crow: 'crow-mid',
  yari: 'yari-idle',
  oni: 'oni-walk',
};

/** 出現の立ち上がり: 少し行き過ぎてから戻る(墨だまりから「にゅっ」と生える感) */
function easeOutBack(p: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const q = Math.min(1, Math.max(0, p));
  return 1 + c3 * (q - 1) ** 3 + c1 * (q - 1) ** 2;
}

const FILES = [
  'ashigaru-idle',
  'ashigaru-walk',
  'ashigaru-raise',
  'ashigaru-slash',
  'crow-up',
  'crow-mid',
  'crow-dive',
  'yari-idle',
  'yari-walk',
  'yari-windup',
  'yari-thrust',
  'oni-idle',
  'oni-walk',
  'oni-raise',
  'oni-sweep',
];

// テクスチャは全EnemyViewで共有(最初のビュー生成時に1回だけロード)
let textures: Map<string, Texture> | null = null;
let loading: Promise<void> | null = null;
function ensureTextures(): void {
  loading ??= (async () => {
    const base = import.meta.env.BASE_URL;
    const loaded = await Promise.all(
      FILES.map((n) => Assets.load<Texture>(`${base}art/enemy/${n}.png`)),
    );
    textures = new Map(FILES.map((n, i) => [n, loaded[i]]));
  })();
}

export class EnemyView {
  readonly view = new Container();
  private readonly spawnFx = new Graphics(); // 雫・墨だまり
  private readonly sprite = new Sprite();

  constructor(private readonly enemy: Enemy) {
    ensureTextures();
    this.sprite.anchor.set(0.5, 0.96); // 足元中心(画像下端は接地のにじみぶん)
    this.view.addChild(this.spawnFx, this.sprite);
  }

  /** ロジックの状態を描画へ反映する(毎フレーム) */
  sync(): void {
    const e = this.enemy;
    this.view.position.set(e.x, e.y);

    const tex = textures?.get(this.pickPose());
    // スケールは基準ポーズで固定する(ポーズごとに画像の高さが違うため、
    // ポーズ自身の高さで正規化すると武器を掲げた絵ほど体が縮んでしまう)
    const ref = textures?.get(REF_POSE[e.kind]);
    if (!tex || !ref) return; // ロード完了までは出現演出(雫・墨だまり)だけが見える
    if (this.sprite.texture !== tex) this.sprite.texture = tex;
    const s = VISUAL_HEIGHT[e.kind] / ref.height;
    this.sprite.scale.set(e.facing * BASE_FACING[e.kind] * s, s);

    if (e.state === 'spawning') {
      this.drawSpawn(e.stateTime);
      // 墨だまりから本体が「にゅっ」と立ち上がる(行き過ぎて戻るイージング+細→太)
      const bodyP =
        e.stateTime < PUDDLE_END
          ? 0
          : Math.min(1, (e.stateTime - PUDDLE_END) / (SPAWN_DURATION - PUDDLE_END));
      const rise = bodyP === 0 ? 0 : easeOutBack(bodyP);
      this.sprite.alpha = Math.min(1, bodyP * 1.6); // 姿は早めに濃くなる
      this.sprite.scale.y = s * rise;
      this.sprite.scale.x = e.facing * BASE_FACING[e.kind] * s * (0.75 + 0.25 * rise);
    } else if (e.state === 'active') {
      this.spawnFx.clear();
      this.sprite.alpha = 1;
      if (e.isStunned) {
        // 怯み(パリィ成功): のけぞって小刻みに震える=「今が反撃チャンス」の合図
        this.sprite.rotation = -e.facing * 0.18 + Math.sin(e.age * 36) * 0.04;
      } else {
        this.sprite.rotation = 0;
        if (e.kind === 'ashigaru') {
          // 歩きの上下動(わずか)
          this.sprite.scale.y = s * (1 + Math.sin(e.age * 9) * 0.02);
        }
      }
    } else if (e.state === 'dying') {
      // ほどけて崩れる: 薄れながら沈む(四散の飛沫はplayScene側、SPEC 5.5)
      const p = Math.min(1, e.stateTime / DEATH_DURATION);
      this.sprite.alpha = 1 - p;
      this.sprite.scale.y = s * (1 - p * 0.3);
    }
  }

  private pickPose(): string {
    const e = this.enemy;
    if (e.kind === 'ashigaru') {
      if (e.state === 'spawning') return 'ashigaru-idle';
      const a = e.meleeAction;
      if (a === 'raise') return 'ashigaru-raise';
      if (a === 'slash') return 'ashigaru-slash';
      if (a === 'cooldown') return 'ashigaru-idle'; // 斬った後の隙
      return 'ashigaru-walk';
    }
    if (e.kind === 'oni') {
      if (e.state === 'spawning') return 'oni-idle';
      const a = e.meleeAction;
      if (a === 'raise') return 'oni-raise';
      if (a === 'slash') return 'oni-sweep';
      if (a === 'cooldown') return 'oni-idle'; // 薙いだ後の隙
      return 'oni-walk';
    }
    if (e.kind === 'yari') {
      if (e.state === 'spawning') return 'yari-idle';
      const a = e.yariAction;
      if (a === 'windup') return 'yari-windup';
      if (a === 'thrust') return 'yari-thrust';
      return e.isStepping ? 'yari-walk' : 'yari-idle'; // 間合い管理中・隙は構え/歩き
    }
    if (e.flightMode === 'dive') return 'crow-dive';
    // 羽ばたき: 2ポーズをコマ送りで交互に
    return Math.sin(e.age * 12) > 0 ? 'crow-up' : 'crow-mid';
  }

  destroy(): void {
    this.view.destroy({ children: true });
  }

  /** 出現: 雫が落ち→墨だまりが弾けて広がる(SPEC 5.5, 0.6s)。本体のせり上がりはsync側 */
  private drawSpawn(t: number): void {
    const g = this.spawnFx;
    g.clear();
    if (t < DROP_END) {
      const p = t / DROP_END;
      const y = -DROP_START_HEIGHT * (1 - p * p);
      // 雫本体+落下の尾(速度感)
      g.circle(0, y - 6, 5 + p * 2).fill({ color: COLOR_SUMI_DARK });
      g.ellipse(0, y - 18 - p * 6, 1.6, 9 + p * 6)
        .fill({ color: COLOR_SUMI_DARK, alpha: 0.5 * (1 - p * 0.5) });
    }
    if (t >= DROP_END * 0.9) {
      const p = Math.min(1, (t - DROP_END * 0.9) / (PUDDLE_END - DROP_END * 0.9));
      const spread = 1 - (1 - p) ** 3; // ease-out(勢いよく広がって止まる)
      const bodyP =
        t < PUDDLE_END ? 0 : Math.min(1, (t - PUDDLE_END) / (SPAWN_DURATION - PUDDLE_END));
      const fade = 1 - bodyP * 0.5; // 本体が立ち上がるほど墨だまりは薄れる
      // 外側のにじみ→濃い芯の順に重ねて墨らしい濃淡を出す
      g.ellipse(0, -2, 14 + 26 * spread, 4 + 5 * spread)
        .fill({ color: COLOR_SUMI_DARK, alpha: 0.25 * fade });
      g.ellipse(0, -2, 10 + 18 * spread, 3 + 3 * spread)
        .fill({ color: COLOR_SUMI_DARK, alpha: 0.9 * fade });
      // 着弾の跳ね: 左右に小さな飛沫が弧を描いて散る
      if (p < 0.6) {
        const hop = p / 0.6;
        const hy = -2 - 18 * Math.sin(hop * Math.PI);
        g.circle(-14 - 10 * hop, hy, 2.2).fill({ color: COLOR_SUMI_DARK, alpha: 0.8 * (1 - hop) });
        g.circle(14 + 10 * hop, hy * 0.8, 1.8).fill({
          color: COLOR_SUMI_DARK,
          alpha: 0.8 * (1 - hop),
        });
      }
    }
  }
}
