// パララックス背景の純ロジック(Phase 2 Step D、SPEC 5.4)。Pixiに依存しない。
// 遠景(山霞)・中景(竹林)はカメラより遅く動くことで奥行きを出す。
// 係数は手触り(6.1)ではなく視覚定数なので、ここに集約する。

/** 遠景(山・霞)のスクロール係数。0=画面固定、1=ワールド同速 */
export const PARALLAX_FAR = 0.15;
/** 中景(竹林)のスクロール係数 */
export const PARALLAX_MID = 0.5;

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

/** プレイヤーが灯籠に触れているか(横距離のみ。縦は同一地面前提) */
export function isLanternTouched(playerX: number, lanternX: number): boolean {
  return Math.abs(playerX - lanternX) <= LANTERN_TOUCH_RANGE;
}

/**
 * 灯籠の点灯進行(0〜1)。触れた後は時間でフェードインし、1で止まる。
 * 未点灯なら0のまま。戻り値をそのまま点灯画像・灯りのアルファに使える。
 */
export function advanceLanternLight(progress: number, isLit: boolean, dtSec: number): number {
  if (!isLit) return 0;
  return Math.min(1, progress + dtSec / LANTERN_LIT_FADE_SEC);
}
