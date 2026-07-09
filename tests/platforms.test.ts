// 足場との着地判定(SPEC 6.6: 地形=矩形リスト)。片面(上面のみ)判定 —
// 下や横からはすり抜け、上から踏むときだけ乗れる(浮遊足場に下から飛び乗れる)。
import { describe, expect, it } from 'vitest';
import type { Rect } from '../src/core/aabb';
import { findLanding } from '../src/core/platforms';

const GROUND: Rect = { x: 0, y: 620, w: 1000, h: 100 };
const FLOAT: Rect = { x: 300, y: 480, w: 300, h: 36 };

describe('findLanding(片面足場判定)', () => {
  it('落下して上面をまたいだフレームで着地する', () => {
    // 前フレーム足元610 → 今フレーム630(上面620を通過)
    expect(findLanding(100, 140, 610, 630, [GROUND])).toBe(620);
  });

  it('立ち続けている間(足元=上面)も接地扱い', () => {
    expect(findLanding(100, 140, 620, 621, [GROUND])).toBe(620);
  });

  it('下から上昇中(ジャンプ)はすり抜ける', () => {
    // 足元が上面より下から上へ抜ける = newBottom < prevBottom の上昇
    expect(findLanding(350, 390, 520, 500, [FLOAT])).toBeNull();
  });

  it('上面より下から落下しても乗れない(足場の内側から)', () => {
    expect(findLanding(350, 390, 490, 510, [FLOAT])).toBeNull();
  });

  it('水平に重なっていなければ乗れない(横をすり抜ける)', () => {
    expect(findLanding(700, 740, 470, 490, [FLOAT])).toBeNull();
    // 辺がちょうど接しているだけでも乗れない(aabbOverlapと同じ厳密さ)
    expect(findLanding(600, 640, 470, 490, [FLOAT])).toBeNull();
  });

  it('複数の足場をまたいだら一番高い(yが小さい)上面に乗る', () => {
    expect(findLanding(350, 390, 470, 630, [GROUND, FLOAT])).toBe(480);
  });

  it('足場がなければ落ち続ける', () => {
    expect(findLanding(100, 140, 610, 630, [])).toBeNull();
  });
});
