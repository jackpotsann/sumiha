// SPEC 6.1「調整対象」パラメータの一元管理(CLAUDE.md 最重要ルール4)。
// ゲームロジックは必ずこのオブジェクトを参照する。ハードコード禁止。
// デバッグパネルが実行中にこの値を書き換える。確定値はPhase 1でSPECに書き戻す。
export interface Tuning {
  moveSpeed: number; // px/s
  gravity: number; // px/s^2
  jumpVelocity: number; // px/s(上向き初速)
  jumpCutMultiplier: number; // ボタン離しで上昇速度に掛ける倍率
  coyoteTime: number; // s(足場を離れてもジャンプ可能な猶予)
  inputBufferTime: number; // s(先行入力の有効時間)
}

export const tuning: Tuning = {
  moveSpeed: 280,
  gravity: 2200,
  jumpVelocity: 750,
  jumpCutMultiplier: 0.45,
  coyoteTime: 0.1,
  inputBufferTime: 0.12,
};

export interface TuningSliderDef {
  key: keyof Tuning;
  label: string;
  min: number;
  max: number;
  step: number;
}

// デバッグパネルに並べるスライダー定義(Phase 2以降で回避・無敵等を追加)
export const TUNING_SLIDERS: TuningSliderDef[] = [
  { key: 'moveSpeed', label: '移動速度 (px/s)', min: 100, max: 600, step: 10 },
  { key: 'gravity', label: '重力 (px/s²)', min: 500, max: 5000, step: 50 },
  { key: 'jumpVelocity', label: 'ジャンプ初速 (px/s)', min: 300, max: 1500, step: 10 },
  { key: 'jumpCutMultiplier', label: 'ジャンプカット倍率', min: 0, max: 1, step: 0.05 },
  { key: 'coyoteTime', label: 'コヨーテタイム (s)', min: 0, max: 0.3, step: 0.01 },
  { key: 'inputBufferTime', label: '入力バッファ (s)', min: 0, max: 0.3, step: 0.01 },
];
