// パララックス背景の純ロジック(Phase 2 Step D)。
// 層のスクロール量・中景プロップの配置・灯籠の点灯強度を検証する。
import { describe, expect, it } from 'vitest';
import {
  lanternGlowIntensity,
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

describe('lanternGlowIntensity(灯籠の点灯強度 0〜1)', () => {
  it('近距離では全点灯(1)', () => {
    expect(lanternGlowIntensity(4000, 4000)).toBe(1);
    expect(lanternGlowIntensity(4100, 4000)).toBe(1);
  });

  it('遠距離では消灯(0)', () => {
    expect(lanternGlowIntensity(3000, 4000)).toBe(0);
  });

  it('中間距離では0〜1の間で、左右対称', () => {
    const left = lanternGlowIntensity(4000 - 270, 4000);
    const right = lanternGlowIntensity(4000 + 270, 4000);
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(1);
    expect(left).toBeCloseTo(right);
  });

  it('近づくほど強くなる(単調)', () => {
    const far = lanternGlowIntensity(4000 + 400, 4000);
    const near = lanternGlowIntensity(4000 + 200, 4000);
    expect(near).toBeGreaterThan(far);
  });
});
