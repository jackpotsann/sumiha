// AABB(軸平行矩形)の型と判定(SPEC 3: 物理は自前実装)。純ロジック。
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 2矩形が重なっているか(辺が接しているだけの場合は false) */
export function aabbOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
