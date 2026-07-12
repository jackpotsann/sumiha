// ボス「狂筆」形態1(SPEC 6.4 / v1.5.5)の状態遷移と攻撃線のタイミング
import { describe, expect, it } from 'vitest';
import {
  BOSS_ENTER_SEC,
  BOSS_MAX_HP,
  BOSS_REST_SEC,
  BOSS_STUN_SEC,
  DOOM_EXTRA_GUIDE,
  KyohitsuBoss,
  STROKE_ACTIVE_SEC,
  STROKE_GUIDE_SEC,
} from '../src/entities/boss';
import type { BossCtx } from '../src/entities/boss';
import { FIXED_DT } from '../src/core/game';

const GROUND = 620;

function ctx(over: Partial<BossCtx> = {}): BossCtx {
  return { playerX: 400, playerY: 560, groundY: GROUND, minX: 0, maxX: 2400, ...over };
}

function advance(b: KyohitsuBoss, seconds: number, c: BossCtx = ctx()): void {
  const steps = Math.ceil(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) b.update(FIXED_DT, c);
}

/** hoverからwritingに入るまで進める */
function toWriting(b: KyohitsuBoss): void {
  for (let i = 0; i < 60 * 10 && b.phase !== 'writing'; i++) b.update(FIXED_DT, ctx());
  expect(b.phase).toBe('writing');
}

describe('狂筆: 登場と形態', () => {
  it('登場中は判定なし、1.2秒でhoverになる', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    expect(b.hitbox()).toBeNull();
    advance(b, BOSS_ENTER_SEC + FIXED_DT * 2);
    expect(b.phase).toBe('hover');
    expect(b.hitbox()).not.toBeNull();
  });

  it('形態はHPで3段階(24→形態1、16以下→2、8以下→3)', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    expect(b.form).toBe(1);
    b.hp = 16;
    expect(b.form).toBe(2);
    b.hp = 8;
    expect(b.form).toBe(3);
  });
});

describe('狂筆: 書き(ガイド→実体化)', () => {
  it('書き終わると墨線が生まれ、ガイド中は判定がなく、0.8秒後に実体化する', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    advance(b, BOSS_ENTER_SEC + FIXED_DT * 2);
    toWriting(b);
    advance(b, 0.75); // 書き動作完了→線が生まれる
    expect(b.strokes.length).toBe(1);
    expect(b.activeStrokes().length).toBe(0); // まだ予告(薄墨)
    advance(b, STROKE_GUIDE_SEC);
    expect(b.activeStrokes().length).toBe(1); // 実体化
    advance(b, STROKE_ACTIVE_SEC + FIXED_DT * 4);
    expect(b.strokes.length).toBe(0); // 消える
  });

  it('2回書くごとに床へ降りて休む(隙)→復帰する', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    advance(b, BOSS_ENTER_SEC + FIXED_DT * 2);
    toWriting(b);
    advance(b, 0.75);
    expect(b.phase).toBe('hover'); // 1回目はhoverへ
    toWriting(b);
    advance(b, 0.75);
    expect(b.phase).toBe('rest'); // 2回目で休む
    advance(b, BOSS_REST_SEC + FIXED_DT * 2);
    expect(b.phase).toBe('hover');
  });
});

describe('狂筆: 被弾・怯み・撃破', () => {
  it('登場中は斬れない。活動後はHPが減り、0で dying→gone', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    expect(b.applyHit(2)).toBe(false);
    expect(b.hp).toBe(BOSS_MAX_HP);
    advance(b, BOSS_ENTER_SEC + FIXED_DT * 2);
    expect(b.applyHit(2)).toBe(false);
    expect(b.hp).toBe(BOSS_MAX_HP - 2);
    b.hp = 1;
    expect(b.applyHit(2)).toBe(true); // 撃破
    expect(b.phase).toBe('dying');
    advance(b, 1.1);
    expect(b.isGone).toBe(true);
  });

  it('パリィで怯み、2.2秒で復帰する', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    advance(b, BOSS_ENTER_SEC + FIXED_DT * 2);
    b.stun();
    expect(b.phase).toBe('stunned');
    advance(b, BOSS_STUN_SEC + FIXED_DT * 2);
    expect(b.phase).toBe('hover');
  });
});

describe('狂筆: 強化(6b、達也さん要望 2026-07-12)', () => {
  function forceWrite(b: KyohitsuBoss): void {
    for (let i = 0; i < 60 * 12 && b.phase !== 'writing'; i++) b.update(FIXED_DT, ctx());
    expect(b.phase).toBe('writing');
    advance(b, 0.75);
  }
  it('形態2は2本同時に書く(同時攻撃)', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    advance(b, BOSS_ENTER_SEC + FIXED_DT * 2);
    b.hp = 16; // 形態2
    forceWrite(b);
    expect(b.strokes.length).toBe(2);
  });
  it('地を走る墨の波は実体化後に移動する(足元攻撃)', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    advance(b, BOSS_ENTER_SEC + FIXED_DT * 2);
    b.hp = 16;
    forceWrite(b); // 横+縦
    forceWrite(b); // 波+高线
    const wave = b.strokes.find((s) => s.kind === 'wave');
    expect(wave).toBeDefined();
    const x0 = wave?.x ?? 0;
    advance(b, STROKE_GUIDE_SEC + 0.3);
    expect(Math.abs((wave?.x ?? 0) - x0)).toBeGreaterThan(50);
  });
  it('形態3は3回に1度、画面幅の必殺「大払い」を放つ', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    advance(b, BOSS_ENTER_SEC + FIXED_DT * 2);
    b.hp = 8; // 形態3
    forceWrite(b);
    forceWrite(b);
    forceWrite(b); // 3回目=必殺
    const sp = b.strokes.find((s) => s.kind === 'special');
    expect(sp).toBeDefined();
    expect(sp?.w ?? 0).toBeGreaterThan(2000);
  });
});

describe('狂筆: 即死技「獄墨」(達也さん要望 2026-07-12)', () => {
  it('形態3で6回に1度、安全地帯を残して全域を飲み込む2枚の墨が出る', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    advance(b, BOSS_ENTER_SEC + FIXED_DT * 2);
    b.hp = 8; // 形態3
    for (let i = 0; i < 6; i++) {
      for (let k = 0; k < 60 * 12 && b.phase !== 'writing'; k++) b.update(FIXED_DT, ctx());
      advance(b, 0.75);
    }
    const dooms = b.strokes.filter((s) => s.kind === 'doom');
    expect(dooms.length).toBe(2);
    const [a, c] = dooms.sort((p, q) => p.x - q.x);
    const gap = c.x - (a.x + a.w);
    expect(gap).toBeGreaterThan(150); // 安全地帯が開いている
    expect(gap).toBeLessThan(320);
    // 描画の向き(D-28): 薄れる縁を安全地帯側へ向ける=右の壁だけ反転
    expect(a.flipX).toBeUndefined();
    expect(c.flipX).toBe(true);
  });

  it('予告は合計3.0秒(達也さん要望 2026-07-12)。予告中は判定がない', () => {
    const b = new KyohitsuBoss(1500, GROUND);
    advance(b, BOSS_ENTER_SEC + FIXED_DT * 2);
    b.hp = 8; // 形態3
    for (let i = 0; i < 6; i++) {
      for (let k = 0; k < 60 * 12 && b.phase !== 'writing'; k++) b.update(FIXED_DT, ctx());
      advance(b, 0.75);
    }
    const doom = b.strokes.find((s) => s.kind === 'doom');
    expect(doom).toBeDefined();
    // 書いた瞬間は t=-DOOM_EXTRA_GUIDE。実体化(t=STROKE_GUIDE_SEC)までが猶予=3.0s
    expect(STROKE_GUIDE_SEC + DOOM_EXTRA_GUIDE).toBeCloseTo(3.0, 5);
    expect(b.activeStrokes().some((s) => s.kind === 'doom')).toBe(false); // まだ予告
    advance(b, 3.0); // 書いた直後から3.0s(advanceのdt誤差ぶんだけ実体化を跨ぐ)
    expect(b.activeStrokes().some((s) => s.kind === 'doom')).toBe(true); // 実体化済み
  });
});
