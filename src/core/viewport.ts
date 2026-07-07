import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from './constants';

export interface ViewportTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

// 実画面サイズ → 論理1280×720を収めるレターボックス変換(SPEC 4)。
// 純関数として実装し、Pixiへの適用は描画層(main.ts)で行う。
export function computeViewport(screenW: number, screenH: number): ViewportTransform {
  const scale = Math.min(screenW / LOGICAL_WIDTH, screenH / LOGICAL_HEIGHT);
  return {
    scale,
    offsetX: (screenW - LOGICAL_WIDTH * scale) / 2,
    offsetY: (screenH - LOGICAL_HEIGHT * scale) / 2,
  };
}
