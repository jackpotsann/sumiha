// 残機の純ロジック(SPEC 6.5)。Pixiに依存しない。
// 残機3。死亡で1減+チェックポイント復活。使い切ると「書き損じ」演出→
// ステージ最初から残機3で再開(進行消失なし、ステージ選択には戻さない)。

/** 残機の初期値・上限(SPEC 6.5で確定。手触り6.1の調整対象外) */
export const LIVES_MAX = 3;

/** 死亡時の帰結: チェックポイント復活か、書き損じ(ステージ最初から)か */
export type DeathOutcome = 'checkpoint_respawn' | 'miswrite_restart';

/**
 * 死亡による残機消費。残機が残れば復活、0になったら書き損じ。
 * 0未満には下がらない(書き損じ処理の取りこぼしがあっても壊れない)。
 */
export function loseLife(lives: number): { lives: number; outcome: DeathOutcome } {
  const next = Math.max(0, lives - 1);
  return { lives: next, outcome: next > 0 ? 'checkpoint_respawn' : 'miswrite_restart' };
}

/** ステージ開始時・書き損じ後・クリア後リトライの残機リセット(SPEC 6.5) */
export function resetLives(): number {
  return LIVES_MAX;
}
