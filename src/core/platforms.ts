// 足場との着地判定(SPEC 6.6: 地形=矩形リスト)。純ロジック。
// 片面(上面のみ)判定 — 下・横からはすり抜け、落下して上面をまたいだ時だけ乗る。
// 浮遊足場(floating)に下から飛び乗れる挙動と、地上足場を共通で扱える。
import type { Rect } from './aabb';

/**
 * このフレームで乗るべき足場の上面Yを返す(なければnull)。
 * left/right: プレイヤー矩形の左右端、prevBottom/newBottom: 更新前後の足元Y。
 * 上面をまたいだ(prevBottom <= top && newBottom >= top)足場のうち最も高いものを選ぶ。
 */
export function findLanding(
  left: number,
  right: number,
  prevBottom: number,
  newBottom: number,
  platforms: readonly Rect[],
): number | null {
  let best: number | null = null;
  for (const p of platforms) {
    if (right <= p.x || left >= p.x + p.w) continue; // 水平に重なっていない
    if (prevBottom > p.y || newBottom < p.y) continue; // 上面をまたいでいない
    if (best === null || p.y < best) best = p.y;
  }
  return best;
}
