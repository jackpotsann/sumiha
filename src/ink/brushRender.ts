// 筆致の描画(Pixi層)。brushStroke.ts のジオメトリをGraphicsポリゴンに変換する。
// にじみ(下層の拡大シルエット+ブラー)と描き順アニメ(progress)もここで扱う。
// ロジックには一切依存しない(ジオメトリを受け取るだけ)。
import { BlurFilter, Container, Graphics } from 'pixi.js';
import { COLOR_SUMI_DARK } from '../core/constants';
import type { LaneSegment, StrokeGeometry } from './brushStroke';

export interface BrushRenderOptions {
  color?: number;
  alpha?: number;
  nijimi?: boolean; // にじみ層を描くか(小さいストロークでは省略可)
}

const NIJIMI_SCALE = 1.3; // にじみ層の幅倍率
const NIJIMI_ALPHA = 0.1;
const MIN_HALF_WIDTH = 0.3; // かすれレーンが完全に消えない下限

/** レーン区間をポリゴン頂点列(x,y平坦配列)にする。maxIndex で描き順を打ち切る */
function lanePolygon(geo: StrokeGeometry, seg: LaneSegment, maxIndex: number): number[] {
  const to = Math.min(seg.to, maxIndex);
  if (to - seg.from < 1) return [];
  const pts: number[] = [];
  for (let i = seg.from; i <= to; i++) {
    const s = geo.samples[i];
    const c = seg.offset * s.halfWidth;
    const hw = Math.max(MIN_HALF_WIDTH, seg.halfWidthFrac * s.halfWidth);
    pts.push(s.x + s.nx * (c + hw), s.y + s.ny * (c + hw));
  }
  for (let i = to; i >= seg.from; i--) {
    const s = geo.samples[i];
    const c = seg.offset * s.halfWidth;
    const hw = Math.max(MIN_HALF_WIDTH, seg.halfWidthFrac * s.halfWidth);
    pts.push(s.x + s.nx * (c - hw), s.y + s.ny * (c - hw));
  }
  return pts;
}

/** ストローク全体のシルエット(にじみ用) */
function silhouettePolygon(geo: StrokeGeometry, maxIndex: number, scale: number): number[] {
  if (maxIndex < 1) return [];
  const pts: number[] = [];
  for (let i = 0; i <= maxIndex; i++) {
    const s = geo.samples[i];
    const hw = s.halfWidth * scale;
    pts.push(s.x + s.nx * hw, s.y + s.ny * hw);
  }
  for (let i = maxIndex; i >= 0; i--) {
    const s = geo.samples[i];
    const hw = s.halfWidth * scale;
    pts.push(s.x - s.nx * hw, s.y - s.ny * hw);
  }
  return pts;
}

export class BrushStrokeView {
  readonly view = new Container();
  private readonly body = new Graphics();
  private readonly nijimi = new Graphics();
  private readonly color: number;
  private readonly alpha: number;
  private readonly useNijimi: boolean;
  private drawnIndex = -1; // 前回描画した打ち切り位置(再構築の抑制)

  constructor(
    private readonly geo: StrokeGeometry,
    opts: BrushRenderOptions = {},
  ) {
    this.color = opts.color ?? COLOR_SUMI_DARK;
    this.alpha = opts.alpha ?? 1;
    this.useNijimi = opts.nijimi ?? true;
    if (this.useNijimi) {
      this.nijimi.filters = [new BlurFilter({ strength: 3, quality: 2 })];
      this.view.addChild(this.nijimi);
    }
    this.view.addChild(this.body);
    this.setProgress(1);
  }

  /** 描き順アニメ: 0(未描画)〜1(全体)。登場演出で毎フレーム進める */
  setProgress(progress: number): void {
    const last = this.geo.samples.length - 1;
    const maxIndex = Math.max(0, Math.min(last, Math.floor(progress * last)));
    if (maxIndex === this.drawnIndex) return;
    this.drawnIndex = maxIndex;
    this.rebuild(maxIndex);
  }

  destroy(): void {
    this.view.destroy({ children: true });
  }

  private rebuild(maxIndex: number): void {
    this.body.clear();
    for (const seg of this.geo.segments) {
      const pts = lanePolygon(this.geo, seg, maxIndex);
      if (pts.length >= 6) this.body.poly(pts).fill({ color: this.color, alpha: this.alpha });
    }
    // 止めの終端は丸く溜める(SPEC 5.3 収筆)
    const last = this.geo.samples.length - 1;
    if (this.geo.exit === 'tome' && maxIndex === last) {
      const end = this.geo.samples[last];
      this.body.circle(end.x, end.y, end.halfWidth).fill({ color: this.color, alpha: this.alpha });
    }

    if (this.useNijimi) {
      this.nijimi.clear();
      const pts = silhouettePolygon(this.geo, maxIndex, NIJIMI_SCALE);
      if (pts.length >= 6) {
        this.nijimi.poly(pts).fill({ color: this.color, alpha: NIJIMI_ALPHA });
      }
    }
  }
}
