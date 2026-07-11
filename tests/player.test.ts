import { describe, expect, it } from 'vitest';
import type { Rect } from '../src/core/aabb';
import { FIXED_DT } from '../src/core/game';
import type { InputSnapshot } from '../src/core/input';
import type { Tuning } from '../src/core/tuning';
import { tuning as defaultTuning } from '../src/core/tuning';
import { Player } from '../src/entities/player';

const GROUND_Y = 620;
const WORLD_W = 1280;
const GROUND: Rect[] = [{ x: 0, y: GROUND_Y, w: WORLD_W, h: 100 }]; // 水平な地面1枚
const NO_GROUND: Rect[] = []; // 足場をなくして「足場を離れた」状況を作る

// テストごとに独立したtuningコピーを使う(共有オブジェクトの汚染防止)
function makeTuning(): Tuning {
  return { ...defaultTuning };
}

function input(over: Partial<InputSnapshot> = {}): InputSnapshot {
  return {
    moveX: 0,
    jumpPressed: false,
    jumpHeld: false,
    slashPressed: false,
    slashHeld: false,
    parryPressed: false,
    pausePressed: false,
    quitPressed: false,
    dodgePressed: false,
    ...over,
  };
}

/** 接地済みプレイヤーを作る */
function groundedPlayer(t: Tuning): Player {
  const p = new Player(200, GROUND_Y - 80);
  p.update(FIXED_DT, input(), t, GROUND, WORLD_W);
  expect(p.onGround).toBe(true);
  return p;
}

describe('Player(移動・重力)', () => {
  it('moveXに応じて移動速度どおり水平移動する(SPEC 6.1: 280px/s)', () => {
    const t = makeTuning();
    const p = groundedPlayer(t);
    const x0 = p.x;
    p.update(FIXED_DT, input({ moveX: 1 }), t, GROUND, WORLD_W);
    expect(p.x - x0).toBeCloseTo(t.moveSpeed * FIXED_DT, 5);
  });

  it('空中では重力加速度どおり落下速度が増える(SPEC 6.1: 2200px/s²)', () => {
    const t = makeTuning();
    const p = new Player(200, 100); // 空中
    const steps = 10;
    for (let i = 0; i < steps; i++) p.update(FIXED_DT, input(), t, GROUND, WORLD_W);
    expect(p.vy).toBeCloseTo(t.gravity * FIXED_DT * steps, 3);
  });
});

describe('Player(ジャンプ)', () => {
  it('接地中にジャンプ入力でジャンプ初速が出る(SPEC 6.1: 750px/s)', () => {
    const t = makeTuning();
    const p = groundedPlayer(t);
    p.update(FIXED_DT, input({ jumpPressed: true, jumpHeld: true }), t, GROUND, WORLD_W);
    expect(p.vy).toBeCloseTo(-t.jumpVelocity, 5);
    expect(p.onGround).toBe(false);
  });

  it('可変ジャンプ: 上昇中にボタンを離すと上昇速度が×0.45になる(SPEC 6.1)', () => {
    const t = makeTuning();
    const p = groundedPlayer(t);
    p.update(FIXED_DT, input({ jumpPressed: true, jumpHeld: true }), t, GROUND, WORLD_W);
    const vyBefore = p.vy;
    // ボタンを離す→フレーム内で重力適用後にカットが掛かる
    p.update(FIXED_DT, input({ jumpHeld: false }), t, GROUND, WORLD_W);
    expect(p.vy).toBeCloseTo((vyBefore + t.gravity * FIXED_DT) * t.jumpCutMultiplier, 3);
  });

  it('押しっぱなしなら減速されない', () => {
    const t = makeTuning();
    const p = groundedPlayer(t);
    p.update(FIXED_DT, input({ jumpPressed: true, jumpHeld: true }), t, GROUND, WORLD_W);
    const vyBefore = p.vy;
    p.update(FIXED_DT, input({ jumpHeld: true }), t, GROUND, WORLD_W);
    expect(p.vy).toBeCloseTo(vyBefore + t.gravity * FIXED_DT, 3);
  });
});

describe('Player(コヨーテタイム: SPEC 6.1 = 0.10s)', () => {
  it('足場を離れて0.10s以内ならジャンプできる', () => {
    const t = makeTuning();
    const p = groundedPlayer(t);
    // 地面を消して落下開始(足場から歩き出た状況の再現)
    for (let i = 0; i < 3; i++) p.update(FIXED_DT, input(), t, NO_GROUND, WORLD_W); // 0.05s経過
    p.update(FIXED_DT, input({ jumpPressed: true, jumpHeld: true }), t, NO_GROUND, WORLD_W);
    expect(p.vy).toBeCloseTo(-t.jumpVelocity, 5);
  });

  it('0.10sを超えたらジャンプできない', () => {
    const t = makeTuning();
    const p = groundedPlayer(t);
    for (let i = 0; i < 12; i++) p.update(FIXED_DT, input(), t, NO_GROUND, WORLD_W); // 0.2s経過
    p.update(FIXED_DT, input({ jumpPressed: true, jumpHeld: true }), t, NO_GROUND, WORLD_W);
    expect(p.vy).toBeGreaterThan(0); // 落下したまま
  });

  it('ジャンプ直後の上昇中にコヨーテで二段ジャンプできない', () => {
    const t = makeTuning();
    const p = groundedPlayer(t);
    p.update(FIXED_DT, input({ jumpPressed: true, jumpHeld: true }), t, GROUND, WORLD_W);
    const vyAfterJump = p.vy;
    p.update(FIXED_DT, input({ jumpPressed: true, jumpHeld: true }), t, GROUND, WORLD_W);
    // 2回目の入力でジャンプ初速がリセットされていない(重力分だけ変化)
    expect(p.vy).toBeCloseTo(vyAfterJump + t.gravity * FIXED_DT, 3);
  });
});

describe('Player(入力バッファ: SPEC 6.1 = 0.12s)', () => {
  // 200px上空から自由落下すると26フレーム目(≒0.43s)に着地する。
  // 落下開始からコヨーテタイム(0.1s)を十分過ぎた後に先行入力を出し、
  // 「着地時の発火」だけを検証する。

  it('着地の0.12s以内前に押したジャンプが着地時に発火する', () => {
    const t = makeTuning();
    const p = new Player(200, GROUND_Y - 80 - 200);
    // 21フレーム自由落下(コヨーテ期限切れ)
    for (let i = 0; i < 21; i++) p.update(FIXED_DT, input(), t, GROUND, WORLD_W);
    expect(p.onGround).toBe(false);
    // 着地の約0.067s前に空中で先行入力(この時点ではジャンプできない)
    p.update(FIXED_DT, input({ jumpPressed: true }), t, GROUND, WORLD_W);
    expect(p.vy).toBeGreaterThan(0);
    // 着地(26フレーム目)を跨いで進める → バッファが発火して上昇に転じる
    for (let i = 0; i < 8; i++) p.update(FIXED_DT, input(), t, GROUND, WORLD_W);
    expect(p.vy).toBeLessThan(0);
  });

  it('着地の0.12sより前に押した入力は失効して発火しない', () => {
    const t = makeTuning();
    const p = new Player(200, GROUND_Y - 80 - 200);
    // 11フレーム自由落下(コヨーテ期限切れ)
    for (let i = 0; i < 11; i++) p.update(FIXED_DT, input(), t, GROUND, WORLD_W);
    // 着地の約0.23s前に先行入力 → 着地前にバッファ(0.12s)が失効する
    p.update(FIXED_DT, input({ jumpPressed: true }), t, GROUND, WORLD_W);
    expect(p.vy).toBeGreaterThan(0);
    for (let i = 0; i < 20; i++) p.update(FIXED_DT, input(), t, GROUND, WORLD_W);
    expect(p.onGround).toBe(true);
    expect(p.vy).toBe(0); // ジャンプしていない
  });
});
