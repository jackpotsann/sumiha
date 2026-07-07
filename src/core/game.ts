export type UpdateFn = (dt: number) => void;

// ロジック更新の刻み。描画フレームレートと独立させ、物理挙動を決定的にする。
export const FIXED_DT = 1 / 60;

// タブ非アクティブ→復帰時などに巨大なdtが来ても、追いつき処理が
// 発散しないよう1フレームで消化する実時間に上限を設ける。
const MAX_FRAME_TIME = 0.25;

// 固定タイムステップのゲームループ(アキュムレータ方式)。
// requestAnimationFrame への接続は描画層(main.ts)が行う。
export class GameLoop {
  private accumulator = 0;

  /** 経過ミリ秒を積み、固定刻みで update を呼ぶ。実行したステップ数を返す */
  advance(elapsedMs: number, update: UpdateFn): number {
    this.accumulator += Math.min(elapsedMs / 1000, MAX_FRAME_TIME);
    let steps = 0;
    while (this.accumulator >= FIXED_DT) {
      update(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    return steps;
  }
}
