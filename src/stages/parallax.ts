// パララックス背景の純ロジック(Phase 2 Step D、SPEC 5.4)。Pixiに依存しない。
// 遠景(山霞)・中景(竹林)はカメラより遅く動くことで奥行きを出す。
// 係数は手触り(6.1)ではなく視覚定数なので、ここに集約する。

/** 空の雲のスクロール係数(最奥。遠景の山よりさらに遅い) */
export const PARALLAX_SKY = 0.08;
/** 遠景(山・霞)のスクロール係数。0=画面固定、1=ワールド同速 */
export const PARALLAX_FAR = 0.15;
/** 霧の帯のスクロール係数(遠景と中景の間の層) */
export const PARALLAX_MIST = 0.3;
/** 中景(竹林)のスクロール係数 */
export const PARALLAX_MID = 0.5;

/**
 * 雲・霧など「ステージ全域に等間隔で置く」プロップのワールドX列。
 * startOffset から interval 刻みで stageLength まで。決定的なのでリロードしても同じ。
 */
export function evenSpotXs(stageLength: number, interval: number, startOffset: number): number[] {
  if (interval <= 0 || stageLength <= 0) return [];
  const xs: number[] = [];
  for (let x = startOffset; x <= stageLength; x += interval) xs.push(x);
  return xs;
}

/** 灯籠に「触れた」とみなす距離(px)。一度触れたら以後ずっと点灯(チェックポイント、SPEC 5.2) */
export const LANTERN_TOUCH_RANGE = 56;
/** 触れてから全点灯までのフェード秒数 */
export const LANTERN_LIT_FADE_SEC = 0.5;

/** 層コンテナのX位置。描画層は layer.x = layerShiftX(camera.x, factor) を適用する */
export function layerShiftX(cameraX: number, factor: number): number {
  return -cameraX * factor;
}

/**
 * 中景プロップ(竹の株など)の層内X。
 * カメラがプロップのワールドXを画面中央に捉えた瞬間に、プロップも画面中央へ来るよう
 * 補正する(ステージJSONの配置意図と見た目のずれを小さくするため)。
 */
export function midPropLayerX(worldX: number, factor: number, viewWidth: number): number {
  return worldX * factor + (viewWidth / 2) * (1 - factor);
}

/** 点灯の瞬間に広がる琥珀の輪の表示時間(秒) */
export const LANTERN_RING_SEC = 0.7;

/** プレイヤーが灯籠に触れているか(横距離のみ。縦は同一地面前提) */
export function isLanternTouched(playerX: number, lanternX: number): boolean {
  return Math.abs(playerX - lanternX) <= LANTERN_TOUCH_RANGE;
}

/** 点灯フェードのイージング(ふわっと灯る ease-out cubic)。0〜1 → 0〜1 */
export function lanternLightEase(p: number): number {
  const q = Math.min(1, Math.max(0, p));
  return 1 - (1 - q) ** 3;
}

/** 点灯中の灯りのふくらみ。進行0〜1で 1 → 約1.35 → 1 と一度大きく息を吸う */
export function lanternGlowScale(p: number): number {
  const q = Math.min(1, Math.max(0, p));
  return 1 + 0.35 * Math.sin(q * Math.PI);
}

/** 点灯後の灯りの揺らぎ(炎のまたたき)。周期の異なる正弦の重ねで約0.93〜1.07 */
export function lanternFlicker(tSec: number): number {
  return 1 + 0.045 * Math.sin(tSec * 7.3) + 0.025 * Math.sin(tSec * 12.9 + 1.7);
}

/** 点灯の瞬間に外へ広がる琥珀の輪。点灯からの経過秒 → スケールとアルファ */
export function lanternIgnitionRing(tSec: number): { scale: number; alpha: number } {
  if (tSec <= 0 || tSec >= LANTERN_RING_SEC) return { scale: 0, alpha: 0 };
  const p = tSec / LANTERN_RING_SEC;
  return { scale: 0.4 + 1.6 * p, alpha: 0.7 * (1 - p) };
}

/**
 * 背景プロップのバリエーション選択(決定的ハッシュ)。
 * 乱数ではなくワールドXから決めるので、リロードしても同じ並びになる。
 */
export function decoVariantIndex(worldX: number, poolSize: number): number {
  if (poolSize <= 0) return 0;
  const h = Math.sin(worldX * 12.9898) * 43758.5453;
  const f = h - Math.floor(h); // 0〜1の決定的ハッシュ(シェーダの定番手法)
  return Math.min(poolSize - 1, Math.floor(f * poolSize));
}

/** 背景プロップを左右反転するか(位置由来の決定的ハッシュ) */
export function decoFlipX(worldX: number): boolean {
  const h = Math.sin(worldX * 78.233) * 12543.21;
  return h - Math.floor(h) < 0.5;
}

/**
 * 灯籠の点灯進行(0〜1)。触れた後は時間でフェードインし、1で止まる。
 * 未点灯なら0のまま。戻り値をそのまま点灯画像・灯りのアルファに使える。
 */
export function advanceLanternLight(progress: number, isLit: boolean, dtSec: number): number {
  if (!isLit) return 0;
  return Math.min(1, progress + dtSec / LANTERN_LIT_FADE_SEC);
}
