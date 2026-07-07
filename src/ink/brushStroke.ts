// 筆致ジオメトリ生成(SPEC 5.3)。純ロジック — Pixiに依存しない。
// 中心線: Catmull-Romスプライン。幅: 入り・送筆・収筆(払い/止め)のエンベロープ。
// かすれ(飛白): 幅方向をレーンに分割し、ノイズでギャップを開ける。
// 描画は brushRender.ts が行う。同じシードなら常に同じ形(rng.ts参照)。
import { hash01, valueNoise } from './rng';

export interface Vec2 {
  x: number;
  y: number;
}

/** 入り(起筆): sharp=幅0から鋭く入る / blunt=置くように入る */
export type StrokeEntry = 'sharp' | 'blunt';
/** 収筆: harai=払い(幅0へ鋭く抜く) / tome=止め(先で丸く溜まる) */
export type StrokeExit = 'harai' | 'tome';

export interface StrokeStyle {
  seed: number;
  baseWidth: number; // 送筆部の全幅(px)
  entry: StrokeEntry;
  exit: StrokeExit;
  scratchiness: number; // かすれ率 0(なし)〜1(ほぼ擦れ)
  wobble: number; // 送筆の幅揺らぎ 0〜1
  samples: number; // 中心線のサンプル数(8以上)
}

export interface StrokeSample {
  x: number;
  y: number;
  nx: number; // 単位法線
  ny: number;
  halfWidth: number; // エンベロープ・揺らぎ適用後の半幅
  t: number; // 0..1(中心線上の位置)
}

/** かすれレーンの連続区間。from/to は samples の添字(両端含む) */
export interface LaneSegment {
  offset: number; // 幅方向の位置 -1..1(halfWidth基準)
  halfWidthFrac: number; // レーン自身の半幅(halfWidthに対する比)
  from: number;
  to: number;
}

export interface StrokeGeometry {
  samples: StrokeSample[];
  segments: LaneSegment[];
  length: number; // 中心線の全長(px)
  exit: StrokeExit; // 描画側が終端キャップの丸めに使う
}

const ENTRY_LEN = 0.16; // 起筆に使う区間(t)
const HARAI_LEN = 0.35; // 払いのテーパー区間
const TOME_LEN = 0.12; // 止めの溜まり区間
const MIN_RUN = 2; // ノイズ斑点を防ぐ最短レーン区間(サンプル数)

function smoothstep(s: number): number {
  return s * s * (3 - 2 * s);
}

/** 入り・収筆の幅エンベロープ(0..約1.25) */
export function widthEnvelope(t: number, entry: StrokeEntry, exit: StrokeExit): number {
  let w = 1;
  if (t < ENTRY_LEN) {
    const s = smoothstep(t / ENTRY_LEN);
    // sharp: 幅0から急峻に立ち上がり、少し太らせて「グッと入る」感を出す
    w = entry === 'sharp' ? s * (1 + 0.25 * (1 - s)) : 0.6 + 0.4 * s;
  }
  if (exit === 'harai') {
    if (t > 1 - HARAI_LEN) {
      const s = (t - (1 - HARAI_LEN)) / HARAI_LEN;
      w *= (1 - s) ** 1.6; // 鋭く0へ抜く
    }
  } else if (t > 1 - TOME_LEN) {
    const s = (t - (1 - TOME_LEN)) / TOME_LEN;
    w *= 1 + 0.18 * s * s; // 止め: 先端でわずかに溜まる
  }
  return Math.max(0, w);
}

/** Catmull-Rom補間(端点は複製で処理) */
function catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, u: number): Vec2 {
  const u2 = u * u;
  const u3 = u2 * u;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * u +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * u +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u3),
  };
}

function sampleCenterline(points: Vec2[], count: number): Vec2[] {
  if (points.length < 2) throw new Error('BrushStroke: 制御点は2つ以上必要');
  const result: Vec2[] = [];
  const segCount = points.length - 1;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const f = Math.min(t * segCount, segCount - 1e-6);
    const seg = Math.floor(f);
    const u = f - seg;
    const p0 = points[Math.max(0, seg - 1)];
    const p1 = points[seg];
    const p2 = points[seg + 1];
    const p3 = points[Math.min(points.length - 1, seg + 2)];
    result.push(catmullRom(p0, p1, p2, p3, u));
  }
  return result;
}

/** 制御点列とスタイルから筆致ジオメトリを生成する */
export function buildStroke(points: Vec2[], style: StrokeStyle): StrokeGeometry {
  const count = Math.max(8, Math.floor(style.samples));
  const center = sampleCenterline(points, count);

  // 全長(揺らぎノイズの周波数と、かすれの空間周波数の基準)
  let length = 0;
  for (let i = 1; i < count; i++) {
    length += Math.hypot(center[i].x - center[i - 1].x, center[i].y - center[i - 1].y);
  }

  const halfBase = style.baseWidth / 2;
  const noiseCycles = 4 + length / 80; // 長い線ほど揺らぎの山が増える
  const samples: StrokeSample[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    // 法線: 前後サンプルの差分から接線→90度回転
    const prev = center[Math.max(0, i - 1)];
    const next = center[Math.min(count - 1, i + 1)];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    let w = widthEnvelope(t, style.entry, style.exit);
    w *= 1 + style.wobble * 0.35 * (valueNoise(style.seed, t * noiseCycles) * 2 - 1);
    samples.push({
      x: center[i].x,
      y: center[i].y,
      nx: -ty / len,
      ny: tx / len,
      halfWidth: Math.max(0, w) * halfBase,
      t,
    });
  }

  // かすれレーン: 幅方向を数本に分割し、ノイズが閾値を下回る所を欠けさせる。
  // 外側レーンほど・払いの終端ほど欠けやすい(実筆の飛白の出方)。
  const laneCount = Math.max(3, Math.min(7, Math.round(style.baseWidth / 4)));
  const segments: LaneSegment[] = [];
  for (let lane = 0; lane < laneCount; lane++) {
    const laneCenter = -1 + (2 * (lane + 0.5)) / laneCount;
    const jitter = (hash01(style.seed, lane * 37 + 5) - 0.5) * (0.6 / laneCount);
    const offset = laneCenter + jitter;
    const halfWidthFrac = (1 / laneCount) * 1.35; // 少し重ねて地を残さない
    const laneSeed = style.seed * 31 + lane * 101;

    let runStart = -1;
    for (let i = 0; i < count; i++) {
      const t = samples[i].t;
      const edge = Math.abs(laneCenter);
      const tail = style.exit === 'harai' ? t : 0;
      const bias = 0.55 * edge + 0.45 * tail;
      const threshold = style.scratchiness * (0.45 + 0.55 * bias);
      const visible = valueNoise(laneSeed, t * (length / 22) + lane * 7.13) >= threshold;
      if (visible && runStart < 0) runStart = i;
      if ((!visible || i === count - 1) && runStart >= 0) {
        const runEnd = visible ? i : i - 1;
        if (runEnd - runStart + 1 >= MIN_RUN) {
          segments.push({ offset, halfWidthFrac, from: runStart, to: runEnd });
        }
        runStart = -1;
      }
    }
  }

  return { samples, segments, length, exit: style.exit };
}
