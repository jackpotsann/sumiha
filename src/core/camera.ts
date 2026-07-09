// 横スクロールカメラ(Phase 2 Step C)。純ロジック — Pixiに依存しない。
// プレイヤー中心+進行方向への先読み位置を指数減衰で滑らかに追い、
// ステージ両端では論理画面(1280)がはみ出さないようクランプする。
// 先読み量・追従速さは手触りなのでtuning経由(CLAUDE.md 最重要ルール4)。
import { LOGICAL_WIDTH } from './constants';
import type { Tuning } from './tuning';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class Camera {
  /** 画面左端のワールドX。描画層は world.x = -camera.x を適用する */
  x = 0;

  /** 目標位置へ即座に移動(リスポーン・ステージ開始用。スーッと戻る絵を防ぐ) */
  snap(targetX: number, facing: -1 | 1, stageWidth: number, t: Tuning): void {
    this.x = this.desired(targetX, facing, stageWidth, t);
  }

  /** 毎フレームの追従。指数減衰なのでフレームレートに依らず同じ手触りになる */
  update(dt: number, targetX: number, facing: -1 | 1, stageWidth: number, t: Tuning): void {
    const d = this.desired(targetX, facing, stageWidth, t);
    this.x += (d - this.x) * (1 - Math.exp(-t.cameraLerp * dt));
  }

  private desired(targetX: number, facing: -1 | 1, stageWidth: number, t: Tuning): number {
    const raw = targetX + facing * t.cameraLookahead - LOGICAL_WIDTH / 2;
    return clamp(raw, 0, Math.max(0, stageWidth - LOGICAL_WIDTH));
  }
}
