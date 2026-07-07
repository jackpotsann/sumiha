import { describe, expect, it } from 'vitest';
import { computeViewport } from '../src/core/viewport';

describe('computeViewport(レターボックス変換)', () => {
  it('16:9の画面では余白なしで等倍スケール', () => {
    const vp = computeViewport(1920, 1080);
    expect(vp.scale).toBeCloseTo(1.5);
    expect(vp.offsetX).toBeCloseTo(0);
    expect(vp.offsetY).toBeCloseTo(0);
  });

  it('横長の画面では左右レターボックス(SPEC 4)', () => {
    const vp = computeViewport(2560, 720);
    expect(vp.scale).toBeCloseTo(1);
    expect(vp.offsetX).toBeCloseTo((2560 - 1280) / 2);
    expect(vp.offsetY).toBeCloseTo(0);
  });

  it('縦長の画面では上下レターボックス', () => {
    const vp = computeViewport(1280, 1000);
    expect(vp.scale).toBeCloseTo(1);
    expect(vp.offsetX).toBeCloseTo(0);
    expect(vp.offsetY).toBeCloseTo((1000 - 720) / 2);
  });

  it('論理領域が常に画面内に収まり、中央に配置される', () => {
    const cases: Array<[number, number]> = [
      [320, 568],
      [812, 375],
      [1366, 768],
      [3840, 2160],
    ];
    for (const [w, h] of cases) {
      const vp = computeViewport(w, h);
      expect(1280 * vp.scale + vp.offsetX * 2).toBeCloseTo(w);
      expect(720 * vp.scale + vp.offsetY * 2).toBeCloseTo(h);
      expect(1280 * vp.scale).toBeLessThanOrEqual(w + 1e-6);
      expect(720 * vp.scale).toBeLessThanOrEqual(h + 1e-6);
      expect(vp.offsetX).toBeGreaterThanOrEqual(0);
      expect(vp.offsetY).toBeGreaterThanOrEqual(0);
    }
  });
});
