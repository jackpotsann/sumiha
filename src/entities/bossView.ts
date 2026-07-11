// ボス「狂筆」の描画(Pixi層)。ポーズはD-15シートの切り出し(boss-*.png)を使い、
// 未配置の間は仮表示(筆のシルエット+朱の目)で動く。ロジックはboss.tsに分離。
import { Assets, Container, Graphics, Sprite } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { COLOR_SHU, COLOR_SUMI_DARK } from '../core/constants';
import type { KyohitsuBoss } from './boss';

const DISPLAY_H = 330; // 表示高さ(判定230pxより一回り大きく見せる)
const POSE_FILES = {
  hover: 'boss-hover.png',
  windup: 'boss-windup.png',
  write: 'boss-write.png',
  stagger: 'boss-stagger.png',
} as const;
type PoseKey = keyof typeof POSE_FILES;

async function tryLoad(url: string): Promise<Texture | null> {
  try {
    return await Assets.load<Texture>(url);
  } catch {
    return null;
  }
}

export class BossView {
  readonly view = new Container();
  private readonly sprites = new Map<PoseKey, Sprite>();
  private fallback: Graphics | null = null;
  private destroyed = false;

  constructor(private readonly boss: KyohitsuBoss) {
    this.buildFallback();
    void this.load();
  }

  /** 仮表示: 筆の軸+乱れ髪の穂+朱の目(SPEC 5.7: ボスの目だけ朱) */
  private buildFallback(): void {
    const g = new Graphics();
    g.roundRect(-28, -40, 56, 190, 20).fill({ color: COLOR_SUMI_DARK, alpha: 0.9 }); // 軸
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI / 2 + (i - 3) * 0.28;
      g.moveTo(0, -40)
        .lineTo(Math.cos(a) * 120, -40 + Math.sin(a) * 120)
        .stroke({ color: COLOR_SUMI_DARK, width: 14 - Math.abs(i - 3) * 2, alpha: 0.85 });
    }
    g.circle(0, -88, 9).fill({ color: COLOR_SHU }); // 朱の目
    this.fallback = g;
    this.view.addChild(g);
  }

  private async load(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const entries = Object.entries(POSE_FILES) as Array<[PoseKey, string]>;
    const textures = await Promise.all(entries.map(([, f]) => tryLoad(`${base}art/enemy/${f}`)));
    if (this.destroyed) return;
    entries.forEach(([key], i) => {
      const tex = textures[i];
      if (!tex) return;
      const s = new Sprite(tex);
      s.anchor.set(0.5);
      s.scale.set(DISPLAY_H / tex.height);
      s.visible = false;
      this.sprites.set(key, s);
      this.view.addChild(s);
    });
    if (this.sprites.size > 0 && this.fallback) {
      this.fallback.destroy();
      this.fallback = null;
    }
  }

  /** 毎フレーム: 位置・ポーズ・向き・登場/消滅の透過を反映 */
  sync(): void {
    const b = this.boss;
    this.view.position.set(b.x, b.yCenter);
    const pose: PoseKey =
      b.phase === 'writing'
        ? 'write'
        : b.phase === 'stunned' || b.phase === 'dying'
          ? 'stagger'
          : b.phase === 'rest'
            ? 'windup'
            : 'hover';
    for (const [key, s] of this.sprites) {
      s.visible = key === pose;
      // シートは左向き。右向きの時だけ反転
      s.scale.x = Math.abs(s.scale.x) * (b.facing === 1 ? -1 : 1);
    }
    if (this.fallback) this.fallback.scale.x = b.facing === 1 ? -1 : 1;
    this.view.alpha = b.phase === 'entering' ? 0.4 : b.phase === 'dying' ? 0.5 : 1;
    this.view.visible = b.phase !== 'gone';
  }

  destroy(): void {
    this.destroyed = true;
    this.view.destroy({ children: true });
  }
}
