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
const VISUAL_HEIGHT: Record<EnemyKind, number> = { ashigaru: 95, crow: 64 };
// 元画像の向き(-1=左向き, 1=右向き)。シートごとに揺れるため種類単位で補正
const BASE_FACING: Record<EnemyKind, -1 | 1> = { ashigaru: -1, crow: 1 };

const FILES = [
  'ashigaru-idle',
  'ashigaru-walk',
  'ashigaru-raise',
  'ashigaru-slash',
  'crow-up',
  'crow-mid',
  'crow-dive',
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
    const ref = textures?.get(e.kind === 'ashigaru' ? 'ashigaru-walk' : 'crow-mid');
    if (!tex || !ref) return; // ロード完了までは出現演出(雫・墨だまり)だけが見える
    if (this.sprite.texture !== tex) this.sprite.texture = tex;
    const s = VISUAL_HEIGHT[e.kind] / ref.height;
    this.sprite.scale.set(e.facing * BASE_FACING[e.kind] * s, s);

    if (e.state === 'spawning') {
      this.drawSpawn(e.stateTime);
      // 墨だまりから本体がせり上がる
      const bodyP =
        e.stateTime < PUDDLE_END
          ? 0
          : Math.min(1, (e.stateTime - PUDDLE_END) / (SPAWN_DURATION - PUDDLE_END));
      this.sprite.alpha = bodyP;
      this.sprite.scale.y = s * bodyP;
    } else if (e.state === 'active') {
      this.spawnFx.clear();
      this.sprite.alpha = 1;
      if (e.kind === 'ashigaru') {
        // 歩きの上下動(わずか)
        this.sprite.scale.y = s * (1 + Math.sin(e.age * 9) * 0.02);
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
      const a = e.ashigaruAction;
      if (a === 'raise') return 'ashigaru-raise';
      if (a === 'slash') return 'ashigaru-slash';
      if (a === 'cooldown') return 'ashigaru-idle'; // 斬った後の隙
      return 'ashigaru-walk';
    }
    if (e.flightMode === 'dive') return 'crow-dive';
    // 羽ばたき: 2ポーズをコマ送りで交互に
    return Math.sin(e.age * 12) > 0 ? 'crow-up' : 'crow-mid';
  }

  destroy(): void {
    this.view.destroy({ children: true });
  }

  /** 出現: 雫が落ち→墨だまりが広がる(SPEC 5.5, 0.6s)。本体のせり上がりはsync側 */
  private drawSpawn(t: number): void {
    const g = this.spawnFx;
    g.clear();
    if (t < DROP_END) {
      const p = t / DROP_END;
      const y = -DROP_START_HEIGHT * (1 - p * p);
      g.circle(0, y - 6, 5 + p * 2).fill({ color: COLOR_SUMI_DARK });
    }
    if (t >= DROP_END * 0.9) {
      const p = Math.min(1, (t - DROP_END * 0.9) / (PUDDLE_END - DROP_END * 0.9));
      g.ellipse(0, -2, 10 + 18 * p, 3 + 3 * p).fill({ color: COLOR_SUMI_DARK, alpha: 0.9 });
    }
  }
}
