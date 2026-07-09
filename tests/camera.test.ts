// カメラ追従(Phase 2 Step C)。プレイヤー中心+進行方向への先読みを
// 滑らかに追い、ステージ両端では論理画面(1280)がはみ出さないようクランプ。
import { describe, expect, it } from 'vitest';
import { Camera } from '../src/core/camera';
import { LOGICAL_WIDTH } from '../src/core/constants';
import { FIXED_DT } from '../src/core/game';
import type { Tuning } from '../src/core/tuning';
import { tuning as defaultTuning } from '../src/core/tuning';

const STAGE_W = 8000;

function makeTuning(): Tuning {
  return { ...defaultTuning };
}

/** 十分な回数updateして収束させる */
function settle(cam: Camera, targetX: number, facing: -1 | 1, t: Tuning): void {
  for (let i = 0; i < 600; i++) cam.update(FIXED_DT, targetX, facing, STAGE_W, t);
}

describe('Camera(追従と先読み)', () => {
  it('ステージ中央では「対象+先読み」が画面中央に収束する', () => {
    const t = makeTuning();
    const cam = new Camera();
    cam.snap(4000, 1, STAGE_W, t);
    settle(cam, 4000, 1, t);
    expect(cam.x).toBeCloseTo(4000 + t.cameraLookahead - LOGICAL_WIDTH / 2, 1);
  });

  it('先読みは向きに応じて反転する', () => {
    const t = makeTuning();
    const right = new Camera();
    const left = new Camera();
    right.snap(4000, 1, STAGE_W, t);
    left.snap(4000, -1, STAGE_W, t);
    expect(right.x - left.x).toBeCloseTo(2 * t.cameraLookahead, 5);
  });

  it('snapは即座に目標位置へ移動する(リスポーン用)', () => {
    const t = makeTuning();
    const cam = new Camera();
    cam.snap(4000, 1, STAGE_W, t);
    expect(cam.x).toBeCloseTo(4000 + t.cameraLookahead - LOGICAL_WIDTH / 2, 5);
  });

  it('updateは1フレームでは目標に届かない(滑らかな追従)', () => {
    const t = makeTuning();
    const cam = new Camera(); // x=0から
    cam.update(FIXED_DT, 4000, 1, STAGE_W, t);
    const desired = 4000 + t.cameraLookahead - LOGICAL_WIDTH / 2;
    expect(cam.x).toBeGreaterThan(0);
    expect(cam.x).toBeLessThan(desired);
  });
});

describe('Camera(ステージ両端のクランプ)', () => {
  it('左端: 対象が画面半分より左でもxは0未満にならない', () => {
    const t = makeTuning();
    const cam = new Camera();
    cam.snap(100, -1, STAGE_W, t);
    settle(cam, 100, -1, t);
    expect(cam.x).toBe(0);
  });

  it('右端: ステージ右端を越えてスクロールしない', () => {
    const t = makeTuning();
    const cam = new Camera();
    settle(cam, STAGE_W - 50, 1, t);
    expect(cam.x).toBeCloseTo(STAGE_W - LOGICAL_WIDTH, 1);
  });

  it('画面より狭いステージでは常にx=0', () => {
    const t = makeTuning();
    const cam = new Camera();
    for (let i = 0; i < 120; i++) cam.update(FIXED_DT, 600, 1, 800, t);
    expect(cam.x).toBe(0);
  });
});
