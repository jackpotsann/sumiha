// 染みの焼き込み(SPEC 5.4)。Pixi描画層。
// 着弾した飛沫を RenderTexture 1枚に焼き込み、染みとして永続化する(SPEC 9)。
// 上限超過時は全体に和紙色の薄膜を重ねてフェード — 個別の染みは追跡せず、
// 「古い染みほど累積して薄くなる」近似(パフォーマンス対策)。
import { Graphics, RenderTexture, Sprite } from 'pixi.js';
import type { Renderer } from 'pixi.js';
import { COLOR_SUMI_DARK, COLOR_WASHI } from '../core/constants';
import type { LandedDrop } from './inkSplatter';

const STAIN_FADE_THRESHOLD = 400; // この焼き込み数を超えたらフェードを挟む
const FADE_ALPHA = 0.08; // 1回のフェードで被せる和紙色の濃さ
const STRETCH_MAX = 1.8; // 横速度による染みの伸びの上限
const STAIN_ALPHA = 0.85;

export class InkStainLayer {
  readonly sprite: Sprite;
  private readonly texture: RenderTexture;
  private readonly brush = new Graphics();
  private bakedCount = 0;

  constructor(
    private readonly renderer: Renderer,
    width: number,
    height: number,
  ) {
    this.texture = RenderTexture.create({ width, height });
    this.sprite = new Sprite(this.texture);
  }

  /** このフレームの着弾粒を焼き込む */
  bake(drops: readonly LandedDrop[]): void {
    if (drops.length === 0) return;

    this.brush.clear();
    for (const d of drops) {
      // 横速度が大きいほど飛んだ方向へ楕円に伸びる(勢いの痕跡)
      const stretch = 1 + Math.min(STRETCH_MAX, Math.abs(d.vx) / 400);
      const rx = d.radius * stretch;
      const ry = d.radius * 0.6;
      this.brush.ellipse(d.x, d.y, rx, ry).fill({ color: COLOR_SUMI_DARK, alpha: STAIN_ALPHA });

      // 大粒は進行方向に小さな衛星滴を添える(はねの表現)
      if (d.radius > 4) {
        const dir = Math.sign(d.vx) || 1;
        const wob = (Math.abs(d.x * 13.37) % 1) * 2; // 位置由来の決定的なゆらぎ
        this.brush
          .circle(d.x + dir * (rx + 2 + wob), d.y - 1, d.radius * 0.25)
          .fill({ color: COLOR_SUMI_DARK, alpha: STAIN_ALPHA * 0.9 });
      }
    }
    this.renderer.render({ container: this.brush, target: this.texture, clear: false });
    this.bakedCount += drops.length;

    if (this.bakedCount > STAIN_FADE_THRESHOLD) this.fade();
  }

  destroy(): void {
    this.sprite.destroy();
    this.texture.destroy(true);
    this.brush.destroy();
  }

  /** 全体を和紙色でわずかに薄める(古い染みから消えていく近似) */
  private fade(): void {
    this.brush.clear();
    this.brush
      .rect(0, 0, this.texture.width, this.texture.height)
      .fill({ color: COLOR_WASHI, alpha: FADE_ALPHA });
    this.renderer.render({ container: this.brush, target: this.texture, clear: false });
    // 全部は消えないので、カウンタを一部戻して次のフェードまで間隔を空ける
    this.bakedCount = Math.floor(STAIN_FADE_THRESHOLD * 0.7);
  }
}
