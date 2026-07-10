// パララックス背景の純ロジック(Phase 2 Step D、SPEC 5.4)。Pixiに依存しない。
// 遠景(山霞)・中景(竹林)はカメラより遅く動くことで奥行きを出す。
// 係数は手触り(6.1)ではなく視覚定数なので、ここに集約する。

/** 遠景(山・霞)のスクロール係数。0=画面固定、1=ワールド同速 */
export const PARALLAX_FAR = 0.15;
/** 中景(竹林)のスクロール係数 */
export const PARALLAX_MID = 0.5;

/** 灯籠の点灯が最大になる距離(px)と、完全に消える距離(px) */
export const LANTERN_GLOW_NEAR = 120;
export const LANTERN_GLOW_FAR = 420;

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

/**
 * 灯籠の点灯強度(0〜1)。プレイヤーが近いほど強く、NEAR以内で1、FAR以遠で0。
 * 点灯の是非ではなく強度を返すことで、描画側はそのままアルファに使える。
 */
export function lanternGlowIntensity(playerX: number, lanternX: number): number {
  const d = Math.abs(playerX - lanternX);
  if (d <= LANTERN_GLOW_NEAR) return 1;
  if (d >= LANTERN_GLOW_FAR) return 0;
  return 1 - (d - LANTERN_GLOW_NEAR) / (LANTERN_GLOW_FAR - LANTERN_GLOW_NEAR);
}
