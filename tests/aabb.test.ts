// AABB判定(src/core/aabb.ts)の検証。
import { describe, expect, it } from 'vitest';
import { aabbOverlap } from '../src/core/aabb';

describe('aabbOverlap', () => {
  it('重なっていればtrue', () => {
    expect(aabbOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(true);
  });

  it('片方がもう片方を含む場合もtrue', () => {
    expect(aabbOverlap({ x: 0, y: 0, w: 100, h: 100 }, { x: 40, y: 40, w: 10, h: 10 })).toBe(true);
  });

  it('離れていればfalse', () => {
    expect(aabbOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 })).toBe(false);
  });

  it('辺が接しているだけならfalse(食い込みが必要)', () => {
    expect(aabbOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(false);
  });

  it('x軸は重なるがy軸で離れていればfalse', () => {
    expect(aabbOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 30, w: 10, h: 10 })).toBe(false);
  });
});
