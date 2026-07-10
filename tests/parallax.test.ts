// パララックス背景の純ロジック(Phase 2 Step D)。
// 層のスクロール量・中景プロップの配置・灯籠の点灯(触れたら以後常時)を検証する。
import { describe, expect, it } from 'vitest';
import {
  advanceLanternLight,
  isLanternTouched,
  LANTERN_LIT_FADE_SEC,
  LANTERN_TOUCH_RANGE,
  layerShiftX,
  midPropLayerX,
} from '../src/stages/parallax';

const VIEW_W = 1280;

describe('layerShiftX(層のスクロール量)', () => {
  it('係数0は画面固定(カメラが動いてもずれない)', () => {
    expect(layerShiftX(500, 0)).toBeCloseTo(0);
  });

  it('係数1はワールドと同速(カメラのぶんだけ逆方向へ)', () => {
    expect(layerShiftX(500, 1)).toBe(-500);
  });

  it('中間係数は比例してゆっくり動く', () => {
    expect(layerShiftX(1000, 0.5)).toBe(-500);
    expect(layerShiftX(1000, 0.15)).toBe(-150);
  });
});

describe('midPropLayerX(中景プロップの層内配置)', () => {
  it('カメラがプロップのワールドXを画面中央に捉えたとき、プロップも画面中央に見える', () => {
    const worldX = 4000;
    const factor = 0.5;
    const cameraX = worldX - VIEW_W / 2; // プレイヤーがプロップ位置に立った状態
    const screenX = midPropLayerX(worldX, factor, VIEW_W) + layerShiftX(cameraX, factor);
    expect(screenX).toBeCloseTo(VIEW_W / 2);
  });

  it('係数1ならワールド座標そのまま', () => {
    expect(midPropLayerX(4000, 1, VIEW_W)).toBe(4000);
  });
});

describe('isLanternTouched(灯籠に触れた判定)', () => {
  it('灯籠の真上・触れ距離内はtrue(左右対称)', () => {
    expect(isLanternTouched(4000, 4000)).toBe(true);
    expect(isLanternTouched(4000 + LANTERN_TOUCH_RANGE, 4000)).toBe(true);
    expect(isLanternTouched(4000 - LANTERN_TOUCH_RANGE, 4000)).toBe(true);
  });

  it('触れ距離を1pxでも超えるとfalse', () => {
    expect(isLanternTouched(4000 + LANTERN_TOUCH_RANGE + 1, 4000)).toBe(false);
    expect(isLanternTouched(4000 - LANTERN_TOUCH_RANGE - 1, 4000)).toBe(false);
  });
});

describe('advanceLanternLight(点灯フェードの進行 0〜1)', () => {
  it('未点灯なら常に0(時間が経っても点かない)', () => {
    expect(advanceLanternLight(0, false, 1.0)).toBe(0);
    expect(advanceLanternLight(0.5, false, 1.0)).toBe(0); // 途中でも未点灯なら0に戻る
  });

  it('点灯後はフェード秒数をかけて1へ進む', () => {
    const half = advanceLanternLight(0, true, LANTERN_LIT_FADE_SEC / 2);
    expect(half).toBeCloseTo(0.5);
    const full = advanceLanternLight(half, true, LANTERN_LIT_FADE_SEC / 2);
    expect(full).toBeCloseTo(1);
  });

  it('1で止まり、それ以上は増えない(点きっぱなし)', () => {
    expect(advanceLanternLight(1, true, 10)).toBe(1);
  });

  it('離れても(touchedのままなら)進行は下がらない', () => {
    const p = advanceLanternLight(0.8, true, 0.01);
    expect(p).toBeGreaterThanOrEqual(0.8);
  });
});
