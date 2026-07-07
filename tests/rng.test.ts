// 決定的乱数・ノイズ(src/ink/rng.ts)の検証。
// 筆致・飛沫の「同じシードなら同じ形」の土台なので、決定性と値域を押さえる。
import { describe, expect, it } from 'vitest';
import { hash01, mulberry32, valueNoise } from '../src/ink/rng';

describe('hash01', () => {
  it('同じ入力は常に同じ値(決定性)', () => {
    expect(hash01(42, 7)).toBe(hash01(42, 7));
  });

  it('値域は[0,1)', () => {
    for (let i = 0; i < 1000; i++) {
      const v = hash01(123, i);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('シードが違えば異なる系列になる', () => {
    let differ = 0;
    for (let i = 0; i < 100; i++) {
      if (hash01(1, i) !== hash01(2, i)) differ++;
    }
    expect(differ).toBeGreaterThan(90);
  });
});

describe('valueNoise', () => {
  it('滑らか(近い入力で値が跳ばない)', () => {
    for (let i = 0; i < 200; i++) {
      const x = i * 0.31;
      expect(Math.abs(valueNoise(5, x) - valueNoise(5, x + 0.001))).toBeLessThan(0.01);
    }
  });

  it('格子点では格子ハッシュと一致する', () => {
    expect(valueNoise(9, 3)).toBeCloseTo(hash01(9, 3), 10);
  });

  it('負の座標でも動く', () => {
    const v = valueNoise(9, -2.5);
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThan(1);
  });
});

describe('mulberry32', () => {
  it('同じシードなら同じ系列(決定性)', () => {
    const a = mulberry32(99);
    const b = mulberry32(99);
    for (let i = 0; i < 100; i++) expect(a()).toBe(b());
  });

  it('値域は[0,1)で分布が偏りすぎない', () => {
    const rng = mulberry32(7);
    let sum = 0;
    for (let i = 0; i < 10000; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      sum += v;
    }
    expect(sum / 10000).toBeGreaterThan(0.45);
    expect(sum / 10000).toBeLessThan(0.55);
  });
});
