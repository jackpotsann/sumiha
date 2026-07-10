// パララックス背景の純ロジック(Phase 2 Step D)。
// 層のスクロール量・中景プロップの配置・灯籠の点灯(触れたら以後常時)を検証する。
import { describe, expect, it } from 'vitest';
import {
  advanceLanternLight,
  decoFlipX,
  decoVariantIndex,
  isLanternTouched,
  LANTERN_LIT_FADE_SEC,
  LANTERN_RING_SEC,
  LANTERN_TOUCH_RANGE,
  lanternFlicker,
  lanternGlowScale,
  lanternIgnitionRing,
  lanternLightEase,
  evenSpotXs,
  layerShiftX,
  midPropLayerX,
  PARALLAX_FAR,
  PARALLAX_MID,
  PARALLAX_MIST,
  PARALLAX_SKY,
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

describe('lanternLightEase / lanternGlowScale(点灯の演出カーブ)', () => {
  it('イージングは0で0、1で1、範囲外はクランプ', () => {
    expect(lanternLightEase(0)).toBe(0);
    expect(lanternLightEase(1)).toBe(1);
    expect(lanternLightEase(-1)).toBe(0);
    expect(lanternLightEase(2)).toBe(1);
  });

  it('イージングは単調増加で、序盤が速い(ease-out)', () => {
    expect(lanternLightEase(0.3)).toBeGreaterThan(0.3);
    expect(lanternLightEase(0.6)).toBeGreaterThan(lanternLightEase(0.3));
  });

  it('ふくらみは端で等倍、途中で一度大きくなる', () => {
    expect(lanternGlowScale(0)).toBeCloseTo(1);
    expect(lanternGlowScale(1)).toBeCloseTo(1);
    expect(lanternGlowScale(0.5)).toBeGreaterThan(1.2);
  });
});

describe('lanternFlicker(炎のまたたき)', () => {
  it('常に1±0.1の範囲に収まる', () => {
    for (let t = 0; t < 20; t += 0.13) {
      const f = lanternFlicker(t);
      expect(f).toBeGreaterThan(0.9);
      expect(f).toBeLessThan(1.1);
    }
  });
});

describe('lanternIgnitionRing(点灯の瞬間の輪)', () => {
  it('開始前と終了後は非表示', () => {
    expect(lanternIgnitionRing(0).alpha).toBe(0);
    expect(lanternIgnitionRing(LANTERN_RING_SEC).alpha).toBe(0);
    expect(lanternIgnitionRing(10).alpha).toBe(0);
  });

  it('進行中は広がりながら薄くなっていく', () => {
    const early = lanternIgnitionRing(LANTERN_RING_SEC * 0.2);
    const late = lanternIgnitionRing(LANTERN_RING_SEC * 0.8);
    expect(early.alpha).toBeGreaterThan(0);
    expect(late.scale).toBeGreaterThan(early.scale);
    expect(late.alpha).toBeLessThan(early.alpha);
  });
});

describe('decoVariantIndex / decoFlipX(背景プロップのランダム配置)', () => {
  it('同じ位置なら常に同じ結果(リロードしても並びが変わらない)', () => {
    expect(decoVariantIndex(1234, 5)).toBe(decoVariantIndex(1234, 5));
    expect(decoFlipX(1234)).toBe(decoFlipX(1234));
  });

  it('インデックスは常に 0〜poolSize-1 に収まる', () => {
    for (let x = 0; x < 8000; x += 37) {
      const i = decoVariantIndex(x, 3);
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThanOrEqual(2);
    }
  });

  it('十分な数の位置ではどのバリエーションも選ばれる(偏り切らない)', () => {
    const counts = [0, 0, 0];
    for (let x = 0; x < 8000; x += 37) counts[decoVariantIndex(x, 3)]++;
    for (const c of counts) expect(c).toBeGreaterThan(20);
  });

  it('プールが空でも0を返して落ちない', () => {
    expect(decoVariantIndex(100, 0)).toBe(0);
  });
});

describe('パララックス係数の前後関係(奥ほど遅い)', () => {
  it('空 < 遠景 < 霧 < 中景 の順で速くなる', () => {
    expect(PARALLAX_SKY).toBeLessThan(PARALLAX_FAR);
    expect(PARALLAX_FAR).toBeLessThan(PARALLAX_MIST);
    expect(PARALLAX_MIST).toBeLessThan(PARALLAX_MID);
  });
});

describe('evenSpotXs(雲・霧の等間隔配置)', () => {
  it('startOffsetから間隔intervalで並び、stageLengthを超えない', () => {
    const xs = evenSpotXs(2000, 600, 300);
    expect(xs).toEqual([300, 900, 1500]);
  });

  it('間隔0以下・長さ0以下は空(無限ループしない)', () => {
    expect(evenSpotXs(2000, 0, 0)).toEqual([]);
    expect(evenSpotXs(0, 600, 0)).toEqual([]);
    expect(evenSpotXs(2000, -5, 0)).toEqual([]);
  });

  it('決定的: 同じ引数なら同じ列', () => {
    expect(evenSpotXs(5000, 760, 380)).toEqual(evenSpotXs(5000, 760, 380));
  });
});
