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
  // --- 墨の見た目(Phase 1、SPEC 5.3/5.4。目視判定に向けて実機調整する)---
  splatterCount: number; // 飛沫の基準放出数(1アクションあたり)
  splatterSpeed: number; // 飛沫の基準初速 px/s
  splatterGravity: number; // 飛沫にかかる重力 px/s^2(プレイヤー重力とは別)
  strokeScratchiness: number; // 筆致のかすれ率 0-1
  // --- 回避(Phase 2、SPEC 6.1/6.2)---
  dodgeSpeed: number; // px/s 前方ステップの速度
  dodgeDuration: number; // s ステップの長さ
  dodgeInvuln: number; // s 回避開始からの無敵
  // --- カメラ(Phase 2 Step C)---
  cameraLookahead: number; // px 進行方向への先読み距離
  cameraLerp: number; // 1/s 追従の速さ(大きいほど機敏)
  // --- 一閃=溜め斬り(Phase 2、SPEC 6.2/5.6)---
  issenChargeTime: number; // s 溜め完了までの長押し時間
  issenDuration: number; // s 一閃の振り時間(振り切る)
  hitstopIssenMs: number; // ms 一閃ヒット時(SPEC 6.1: 120ms)
  // --- 戦闘(Phase 1、SPEC 6.1/6.3)---
  slash1Duration: number; // s 斬撃1段(縦)の振り時間
  slash2Duration: number; // s 斬撃2段(横)の振り時間
  slash3Duration: number; // s 斬撃3段(払い)の振り時間
  slash3Recovery: number; // s 斬撃3の後隙(SPEC 6.3: 0.3s)
  hurtStun: number; // s 被弾のけぞり(SPEC 6.3: 0.3s)
  invulnTime: number; // s 被弾後無敵(SPEC 6.1: 0.8s)
  seVolume: number; // SE音量 0-1(SPEC 8: SEパラメータもパネル調整)
  seBrightness: number; // 斬撃SEのフィルタ中心周波数 Hz
  seWeight: number; // 斬撃SEの重厚さ 0-1(低域「ドンッ」レイヤーの量)
  hitstopNormalMs: number; // ms 通常ヒットストップ(SPEC 6.1: 40ms)
  hitstopParryMs: number; // ms パリィ成功時(SPEC 6.1: 80ms)
  parryRayCount: number; // パリィ成功バーストの放射本数(SPEC 5.6: 初期値16)
}

export const tuning: Tuning = {
  moveSpeed: 280,
  gravity: 2700, // Phase 1.5実機調整で確定(2026-07-09)
  jumpVelocity: 750,
  jumpCutMultiplier: 0.45,
  coyoteTime: 0.1,
  inputBufferTime: 0.12,
  splatterCount: 18, // Phase 1.5実機調整(2026-07-09): 粒を小さくした分、量を増やす
  splatterSpeed: 420,
  splatterGravity: 1500, // Phase 1実機調整で確定(2026-07-08)
  strokeScratchiness: 0.35,
  dodgeSpeed: 520, // SPEC 6.1初期値
  dodgeDuration: 0.18,
  dodgeInvuln: 0.3,
  cameraLookahead: 140, // Step C初期値(実機調整対象)
  cameraLerp: 6,
  issenChargeTime: 1.2, // SPEC 6.2初期値
  issenDuration: 0.4,
  hitstopIssenMs: 120, // SPEC 6.1

  slash1Duration: 0.18, // Phase 1.5実機調整で確定(2026-07-09): 1・2段は0.18、3段は0.22
  slash2Duration: 0.18,
  slash3Duration: 0.22,
  slash3Recovery: 0.3,
  hurtStun: 0.3,
  invulnTime: 2.0, // Phase 1実機調整で確定(2026-07-08)
  seVolume: 0.5,
  seBrightness: 1800,
  seWeight: 0.7,
  hitstopNormalMs: 40,
  hitstopParryMs: 80,
  parryRayCount: 16,
};

// デバッグ用フラグ(CLAUDE.md: 当たり判定の可視化ON/OFF・無敵チート)。
// スライダーではなくチェックボックスとしてデバッグパネルに並ぶ。
export interface DebugFlags {
  showHitboxes: boolean;
  invincible: boolean;
  /** チェックすると竹槍兵が1体湧く(S2実装前の動作確認用。消費後に自動で戻る) */
  spawnYari: boolean;
  /** チェックすると濃墨鬼が1体湧く(S3実装前の動作確認用。消費後に自動で戻る) */
  spawnOni: boolean;
}

export const debugFlags: DebugFlags = {
  showHitboxes: false,
  invincible: false,
  spawnYari: false,
  spawnOni: false,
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
  { key: 'splatterCount', label: '飛沫の数', min: 0, max: 60, step: 1 },
  { key: 'splatterSpeed', label: '飛沫の初速 (px/s)', min: 100, max: 1200, step: 20 },
  { key: 'splatterGravity', label: '飛沫の重力 (px/s²)', min: 300, max: 4000, step: 50 },
  { key: 'strokeScratchiness', label: '筆のかすれ率', min: 0, max: 1, step: 0.05 },
  { key: 'dodgeSpeed', label: '回避速度 (px/s)', min: 200, max: 900, step: 10 },
  { key: 'dodgeDuration', label: '回避時間 (s)', min: 0.1, max: 0.4, step: 0.01 },
  { key: 'dodgeInvuln', label: '回避無敵 (s)', min: 0, max: 0.6, step: 0.05 },
  { key: 'cameraLookahead', label: 'カメラ先読み (px)', min: 0, max: 400, step: 10 },
  { key: 'cameraLerp', label: 'カメラ追従速さ (1/s)', min: 1, max: 20, step: 0.5 },
  { key: 'issenChargeTime', label: '一閃 溜め時間 (s)', min: 0.5, max: 2.5, step: 0.1 },
  { key: 'issenDuration', label: '一閃 振り時間 (s)', min: 0.2, max: 0.8, step: 0.05 },
  { key: 'hitstopIssenMs', label: '一閃ヒットストップ (ms)', min: 0, max: 300, step: 10 },
  { key: 'slash1Duration', label: '斬撃1 振り時間 (s)', min: 0.1, max: 0.6, step: 0.02 },
  { key: 'slash2Duration', label: '斬撃2 振り時間 (s)', min: 0.1, max: 0.6, step: 0.02 },
  { key: 'slash3Duration', label: '斬撃3 振り時間 (s)', min: 0.2, max: 0.8, step: 0.02 },
  { key: 'slash3Recovery', label: '斬撃3 後隙 (s)', min: 0, max: 0.8, step: 0.05 },
  { key: 'hurtStun', label: '被弾のけぞり (s)', min: 0.1, max: 0.8, step: 0.05 },
  { key: 'invulnTime', label: '被弾後無敵 (s)', min: 0, max: 2, step: 0.1 },
  { key: 'seVolume', label: 'SE音量', min: 0, max: 1, step: 0.05 },
  { key: 'seBrightness', label: '斬撃SE明るさ (Hz)', min: 400, max: 4000, step: 100 },
  { key: 'seWeight', label: '斬撃SE重厚さ', min: 0, max: 1, step: 0.05 },
  { key: 'hitstopNormalMs', label: 'ヒットストップ (ms)', min: 0, max: 200, step: 10 },
  { key: 'hitstopParryMs', label: 'パリィヒットストップ (ms)', min: 0, max: 200, step: 10 },
  { key: 'parryRayCount', label: 'パリィ放射本数', min: 4, max: 32, step: 2 },
];
