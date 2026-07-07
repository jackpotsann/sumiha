// BrushStroke(SPEC 5.3)のジオメトリ検証。
// 書道の三要素(入り・送筆・収筆)とかすれ・決定性をテストする。
import { describe, expect, it } from 'vitest';
import type { StrokeStyle, Vec2 } from '../src/ink/brushStroke';
import { buildStroke, widthEnvelope } from '../src/ink/brushStroke';

const LINE: Vec2[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 200, y: 0 },
];

function style(overrides: Partial<StrokeStyle> = {}): StrokeStyle {
  return {
    seed: 42,
    baseWidth: 20,
    entry: 'sharp',
    exit: 'harai',
    scratchiness: 0.35,
    wobble: 0.4,
    samples: 64,
    ...overrides,
  };
}

/** レーン区間がカバーするサンプル数の合計(かすれの量の逆指標) */
function coverage(scratchiness: number): number {
  const geo = buildStroke(LINE, style({ scratchiness }));
  return geo.segments.reduce((sum, s) => sum + (s.to - s.from + 1), 0);
}

describe('widthEnvelope(入り・収筆)', () => {
  it('sharpの入りは幅0から始まる', () => {
    expect(widthEnvelope(0, 'sharp', 'harai')).toBe(0);
  });

  it('bluntの入りは最初から太い(置き筆)', () => {
    expect(widthEnvelope(0, 'blunt', 'harai')).toBeGreaterThanOrEqual(0.6);
  });

  it('払いは終端で幅がほぼ0に抜ける', () => {
    expect(widthEnvelope(1, 'sharp', 'harai')).toBeLessThan(0.01);
  });

  it('止めは終端で幅が残り、わずかに溜まる', () => {
    const w = widthEnvelope(1, 'sharp', 'tome');
    expect(w).toBeGreaterThan(1);
    expect(w).toBeLessThan(1.3);
  });

  it('送筆(中間)は基準幅1', () => {
    expect(widthEnvelope(0.5, 'sharp', 'harai')).toBe(1);
  });
});

describe('buildStroke(ジオメトリ生成)', () => {
  it('指定サンプル数の中心線と正の全長を返す', () => {
    const geo = buildStroke(LINE, style());
    expect(geo.samples).toHaveLength(64);
    expect(geo.length).toBeCloseTo(200, 0);
  });

  it('制御点が1つ以下ならエラー', () => {
    expect(() => buildStroke([{ x: 0, y: 0 }], style())).toThrow();
  });

  it('半幅はbaseWidth/2の揺らぎ込み上限(×1.25×1.35)を超えない', () => {
    const geo = buildStroke(LINE, style({ wobble: 1 }));
    const maxHalf = Math.max(...geo.samples.map((s) => s.halfWidth));
    expect(maxHalf).toBeLessThanOrEqual((20 / 2) * 1.25 * 1.35);
    expect(maxHalf).toBeGreaterThan(20 / 4); // 潰れてもいない
  });

  it('払い(harai)の終端サンプルは幅ほぼ0', () => {
    const geo = buildStroke(LINE, style({ exit: 'harai' }));
    expect(geo.samples[geo.samples.length - 1].halfWidth).toBeLessThan(0.2);
  });

  it('止め(tome)の終端サンプルは幅が残る', () => {
    const geo = buildStroke(LINE, style({ exit: 'tome' }));
    expect(geo.samples[geo.samples.length - 1].halfWidth).toBeGreaterThan(20 * 0.3);
  });

  it('水平線の法線は垂直方向を向く', () => {
    const geo = buildStroke(LINE, style());
    for (const s of geo.samples) {
      expect(Math.abs(s.nx)).toBeLessThan(0.01);
      expect(Math.abs(Math.abs(s.ny) - 1)).toBeLessThan(0.01);
    }
  });

  it('同じシードなら同じ形(決定性)', () => {
    const a = buildStroke(LINE, style());
    const b = buildStroke(LINE, style());
    expect(a).toEqual(b);
  });

  it('シードが違えば形が変わる', () => {
    const a = buildStroke(LINE, style({ seed: 1 }));
    const b = buildStroke(LINE, style({ seed: 2 }));
    const widthsDiffer = a.samples.some(
      (s, i) => Math.abs(s.halfWidth - b.samples[i].halfWidth) > 0.01,
    );
    expect(widthsDiffer).toBe(true);
  });

  it('scratchiness=0ではレーンにギャップがない(全レーンが全長を覆う)', () => {
    const geo = buildStroke(LINE, style({ scratchiness: 0 }));
    for (const seg of geo.segments) {
      expect(seg.from).toBe(0);
      expect(seg.to).toBe(geo.samples.length - 1);
    }
  });

  it('scratchinessが高いほど描かれる面積が減る', () => {
    expect(coverage(0.8)).toBeLessThan(coverage(0.2));
  });
});
