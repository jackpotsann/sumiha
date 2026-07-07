// 飛沫の描画(Pixi層)。InkSplatterSystem のパーティクルを毎フレーム描き直す。
// 大粒は速度方向に尾を引く(モーションストレッチ、SPEC 5.4)。
import { Graphics } from 'pixi.js';
import { COLOR_SUMI_DARK } from '../core/constants';
import type { SplatterParticle } from './inkSplatter';

const STRETCH_TIME = 0.035; // 尾の長さ = 速度 × この秒数

export class InkSplatterView {
  readonly view = new Graphics();

  draw(particles: readonly SplatterParticle[]): void {
    const g = this.view;
    g.clear();
    for (const p of particles) {
      if (!p.active) continue;
      if (p.size === 'large') {
        // 尾: 1フレーム弱前の位置から現在位置へ、丸キャップの太線で描く
        g.moveTo(p.x - p.vx * STRETCH_TIME, p.y - p.vy * STRETCH_TIME)
          .lineTo(p.x, p.y)
          .stroke({ width: p.radius * 2, color: COLOR_SUMI_DARK, alpha: 0.9, cap: 'round' });
      } else {
        g.circle(p.x, p.y, p.radius).fill({ color: COLOR_SUMI_DARK, alpha: 0.9 });
      }
    }
  }

  destroy(): void {
    this.view.destroy();
  }
}
