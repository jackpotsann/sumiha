// 論理解像度(SPEC 4)。ゲーム内座標はすべてこの座標系で書く。
export const LOGICAL_WIDTH = 1280;
export const LOGICAL_HEIGHT = 720;

// 配色(SPEC 5.2)。和紙 + 墨の濃淡 + 差し色の朱(被弾・落款用)
export const COLOR_WASHI = 0xf5f0e6;
export const COLOR_SUMI_DARK = 0x1a1a1a;
export const COLOR_SUMI_MID = 0x4a4a48;
export const COLOR_SHU = 0xb0342b; // 朱(現状はデバッグ表示に使用。被弾UIはPhase 2)

// Phase 0 の仮地面(SPEC 6.6 のステージ例に合わせる)
export const GROUND_Y = 620;
