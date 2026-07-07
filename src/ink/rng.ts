// 決定的な乱数・ノイズ(シードが同じなら常に同じ筆致が出る)。
// テスト可能性と「同じ斬撃は同じ形」の再現性のため Math.random は使わない。

/** 整数格子のハッシュ → [0,1) */
export function hash01(seed: number, i: number): number {
  let t = (seed ^ Math.imul(i, 0x9e3779b1)) >>> 0;
  t = Math.imul(t ^ (t >>> 16), 0x21f0aaad) >>> 0;
  t = Math.imul(t ^ (t >>> 15), 0x735a2d97) >>> 0;
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
}

/** 1次元バリューノイズ(滑らか、[0,1)) */
export function valueNoise(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const s = f * f * (3 - 2 * f); // smoothstep
  return hash01(seed, i) * (1 - s) + hash01(seed, i + 1) * s;
}

/** mulberry32: シード付き一様乱数列 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
