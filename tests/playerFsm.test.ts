// プレイヤー状態機械(SPEC 6.3 遷移表)のテスト。
// CLAUDE.mdの規約どおり、遷移表の各行をテストケースに対応させる。
// Phase 1範囲: 待機/移動/空中/斬撃1〜3/被弾/死亡(回避・パリィ・溜めはPhase 2/3)。
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/core/game';
import type { Tuning } from '../src/core/tuning';
import { tuning as defaultTuning } from '../src/core/tuning';
import type { FsmInput } from '../src/entities/playerFsm';
import { MAX_HP, PlayerFsm } from '../src/entities/playerFsm';

function makeTuning(): Tuning {
  return { ...defaultTuning };
}

function input(over: Partial<FsmInput> = {}): FsmInput {
  return {
    slashPressed: false,
    slashHeld: false,
    dodgePressed: false,
    parryPressed: false,
    moveX: 0,
    onGround: true,
    ...over,
  };
}

/** 指定秒数ぶん更新して時間を進める */
function advance(fsm: PlayerFsm, t: Tuning, seconds: number, base: Partial<FsmInput> = {}): void {
  const steps = Math.ceil(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) fsm.update(FIXED_DT, input(base), t);
}

describe('遷移表: 待機/移動 → 斬撃・ジャンプ ✅', () => {
  it('待機から斬撃1に入る', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    const ev = fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(fsm.state).toBe('slash1');
    expect(ev.slashStarted).toBe(1);
  });

  it('移動から斬撃1に入る', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ moveX: 1 }), t);
    expect(fsm.state).toBe('run');
    fsm.update(FIXED_DT, input({ moveX: 1, slashPressed: true }), t);
    expect(fsm.state).toBe('slash1');
  });

  it('待機/移動はジャンプを妨げない', () => {
    const fsm = new PlayerFsm();
    expect(fsm.blocksJump()).toBe(false);
    expect(fsm.blocksMovement()).toBe(false);
  });
});

describe('遷移表: 空中 → 斬撃✅(1段のみ)', () => {
  it('空中で斬撃1が出る', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ onGround: false }), t);
    expect(fsm.state).toBe('air');
    const ev = fsm.update(FIXED_DT, input({ onGround: false, slashPressed: true }), t);
    expect(ev.slashStarted).toBe(1);
  });

  it('空中斬撃は2段目に派生しない(1段のみ)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ onGround: false }), t);
    fsm.update(FIXED_DT, input({ onGround: false, slashPressed: true }), t);
    expect(fsm.state).toBe('slash1');
    // 振り中に連打しても…
    fsm.update(FIXED_DT, input({ onGround: false, slashPressed: true }), t);
    advance(fsm, t, t.slash1Duration, { onGround: false });
    expect(fsm.state).toBe('air'); // 2段目に行かず空中に戻る
  });

  it('1回の滞空につき空中斬撃は1回まで(着地でリセット)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ onGround: false }), t);
    fsm.update(FIXED_DT, input({ onGround: false, slashPressed: true }), t);
    advance(fsm, t, t.slash1Duration + FIXED_DT, { onGround: false });
    // 同じ滞空中の2回目は拒否される
    const ev2 = fsm.update(FIXED_DT, input({ onGround: false, slashPressed: true }), t);
    expect(ev2.slashStarted).toBe(0);
    expect(fsm.state).toBe('air');
    // 着地すると再び出せる
    fsm.update(FIXED_DT, input({ onGround: true }), t);
    const ev3 = fsm.update(FIXED_DT, input({ onGround: false, slashPressed: true }), t);
    expect(ev3.slashStarted).toBe(1);
  });
});

describe('遷移表: 斬撃1→斬撃2→斬撃3 ✅ / 斬撃中ジャンプ❌', () => {
  it('斬撃1中の入力で斬撃2へ、さらに斬撃3へつながる', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    // 振り中に次段を先行入力
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    advance(fsm, t, t.slash1Duration);
    expect(fsm.state).toBe('slash2');
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    advance(fsm, t, t.slash2Duration);
    expect(fsm.state).toBe('slash3');
  });

  it('入力がなければコンボは途切れて待機に戻る', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    advance(fsm, t, t.slash1Duration + FIXED_DT);
    expect(fsm.state).toBe('idle');
  });

  it('斬撃中はジャンプ・移動がロックされる', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(fsm.blocksJump()).toBe(true);
    expect(fsm.blocksMovement()).toBe(true);
  });
});

describe('遷移表: 斬撃3(払い)は振り切る(全て❌、後隙0.3s)', () => {
  function toSlash3(fsm: PlayerFsm, t: Tuning): void {
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    advance(fsm, t, t.slash1Duration);
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    advance(fsm, t, t.slash2Duration);
    expect(fsm.state).toBe('slash3');
  }

  it('斬撃3中の斬撃入力は無視される(4段目は存在しない)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    toSlash3(fsm, t);
    const ev = fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(ev.slashStarted).toBe(0);
    expect(fsm.state).toBe('slash3');
  });

  it('振り時間+後隙が明けるまで斬撃3のまま、明けたら待機に戻る', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    toSlash3(fsm, t);
    // 後隙の途中はまだslash3(連打しても無視)
    advance(fsm, t, t.slash3Duration + t.slash3Recovery * 0.5, { slashPressed: true });
    expect(fsm.state).toBe('slash3');
    advance(fsm, t, t.slash3Recovery, {});
    expect(fsm.state).toBe('idle');
  });
});

describe('遷移表: 被弾(のけぞり0.3s→無敵0.8s)・死亡', () => {
  it('被弾は斬撃中にも割り込む', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(fsm.state).toBe('slash1');
    expect(fsm.applyHit(t)).toBe('hurt');
    expect(fsm.state).toBe('hurt');
    expect(fsm.hp).toBe(MAX_HP - 1);
  });

  it('被弾中は全アクション不可、のけぞり明けで復帰する', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.applyHit(t);
    expect(fsm.blocksMovement()).toBe(true);
    expect(fsm.blocksJump()).toBe(true);
    advance(fsm, t, t.hurtStun + FIXED_DT);
    expect(fsm.state).toBe('idle');
  });

  it('無敵時間中の追撃は無効(SPEC 6.1: 0.8s)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    expect(fsm.applyHit(t)).toBe('hurt');
    expect(fsm.applyHit(t)).toBe('ignored'); // 直後
    advance(fsm, t, t.invulnTime * 0.8);
    expect(fsm.applyHit(t)).toBe('ignored'); // まだ無敵内
    advance(fsm, t, t.invulnTime * 0.3);
    expect(fsm.applyHit(t)).toBe('hurt'); // 無敵明け
  });

  it('HPが尽きると死亡し、以後の被弾・入力を受け付けない', () => {
    const t = makeTuning();
    t.invulnTime = 0; // テスト簡略化: 無敵なしで連続被弾させる
    const fsm = new PlayerFsm();
    for (let i = 0; i < MAX_HP - 1; i++) {
      expect(fsm.applyHit(t)).toBe('hurt');
      advance(fsm, t, t.hurtStun + FIXED_DT);
    }
    expect(fsm.applyHit(t)).toBe('dead');
    expect(fsm.state).toBe('dead');
    expect(fsm.applyHit(t)).toBe('ignored');
    const ev = fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(ev.slashStarted).toBe(0);
    expect(fsm.state).toBe('dead');
  });
});

describe('遷移表: 回避(SPEC 6.2/6.3、Phase 2)', () => {
  it('待機/移動から回避に入り、時間経過で待機に戻る', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    const ev = fsm.update(FIXED_DT, input({ dodgePressed: true }), t);
    expect(fsm.state).toBe('dodge');
    expect(ev.dodgeStarted).toBe(true);
    expect(fsm.blocksMovement()).toBe(true);
    expect(fsm.blocksJump()).toBe(true);
    advance(fsm, t, t.dodgeDuration + FIXED_DT);
    expect(fsm.state).toBe('idle');
  });

  it('空中では回避できない(遷移表: 空中→回避❌)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ onGround: false }), t);
    const ev = fsm.update(FIXED_DT, input({ onGround: false, dodgePressed: true }), t);
    expect(ev.dodgeStarted).toBe(false);
    expect(fsm.state).toBe('air');
  });

  it('斬撃1・2は回避でキャンセルできる(遷移表 ✅)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(fsm.state).toBe('slash1');
    fsm.update(FIXED_DT, input({ dodgePressed: true }), t);
    expect(fsm.state).toBe('dodge');
  });

  it('斬撃3(払い)は回避でキャンセルできない(遷移表 ❌)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    advance(fsm, t, t.slash1Duration);
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    advance(fsm, t, t.slash2Duration);
    expect(fsm.state).toBe('slash3');
    fsm.update(FIXED_DT, input({ dodgePressed: true }), t);
    expect(fsm.state).toBe('slash3');
  });

  it('回避→斬撃は終わり際0.1sから派生できる(遷移表)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ dodgePressed: true }), t);
    // 出始めは斬撃を受け付けない
    const early = fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(early.slashStarted).toBe(0);
    expect(fsm.state).toBe('dodge');
    // 終わり際(残り0.1s以内)は斬撃に派生できる
    advance(fsm, t, t.dodgeDuration - 0.1);
    const late = fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(late.slashStarted).toBe(1);
    expect(fsm.state).toBe('slash1');
  });

  it('回避開始から無敵(SPEC 6.1: 0.3s)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ dodgePressed: true }), t);
    expect(fsm.applyHit(t)).toBe('ignored');
    expect(fsm.invulnRemaining).toBeGreaterThan(0);
  });

  it('無敵の由来を区別できる(回避=isDodgeInvuln、被弾=false)', () => {
    const t = makeTuning();
    const dodge = new PlayerFsm();
    dodge.update(FIXED_DT, input({ dodgePressed: true }), t);
    expect(dodge.isDodgeInvuln).toBe(true);

    const hurt = new PlayerFsm();
    hurt.applyHit(t);
    expect(hurt.invulnRemaining).toBeGreaterThan(0);
    expect(hurt.isDodgeInvuln).toBe(false);
  });
});

describe('遷移表: 溜め・一閃(SPEC 6.2/6.3、Phase 2)', () => {
  /** J押しっぱなしで斬撃1→溜めに入れる */
  function toCharge(fsm: PlayerFsm, t: Tuning): void {
    fsm.update(FIXED_DT, input({ slashPressed: true, slashHeld: true }), t);
    advance(fsm, t, t.slash1Duration + FIXED_DT, { slashHeld: true });
    expect(fsm.state).toBe('charge');
  }

  it('斬撃1の後もJを押しっぱなしだと溜めに入る', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    toCharge(fsm, t);
  });

  it('溜め不足で離すと破棄されて待機に戻る', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    toCharge(fsm, t);
    const ev = fsm.update(FIXED_DT, input({ slashHeld: false }), t);
    expect(ev.issenStarted).toBe(false);
    expect(fsm.state).toBe('idle');
  });

  it('溜め切って離すと一閃が発動し、振り切って待機に戻る', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    toCharge(fsm, t);
    advance(fsm, t, t.issenChargeTime + FIXED_DT, { slashHeld: true });
    const ev = fsm.update(FIXED_DT, input({ slashHeld: false }), t);
    expect(ev.issenStarted).toBe(true);
    expect(fsm.state).toBe('issen');
    // 一閃は振り切る(遷移表: 全て❌)
    fsm.update(FIXED_DT, input({ slashPressed: true, dodgePressed: true }), t);
    expect(fsm.state).toBe('issen');
    advance(fsm, t, t.issenDuration + FIXED_DT);
    expect(fsm.state).toBe('idle');
  });

  it('溜め中の回避は✅(溜め破棄して回避)、ジャンプは❌', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    toCharge(fsm, t);
    expect(fsm.blocksJump()).toBe(true);
    fsm.update(FIXED_DT, input({ slashHeld: true, dodgePressed: true }), t);
    expect(fsm.state).toBe('dodge');
  });

  it('一閃は前方に長い貫通判定を持つ', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    toCharge(fsm, t);
    advance(fsm, t, t.issenChargeTime + FIXED_DT, { slashHeld: true });
    fsm.update(FIXED_DT, input({ slashHeld: false }), t);
    advance(fsm, t, 0.1);
    const box = fsm.attackHitbox(100, 540, 40, 80, t);
    expect(box).not.toBeNull();
    expect(box!.w).toBeGreaterThan(500); // 画面横断級のリーチ
  });
});

describe('空中袈裟斬り(SPEC 6.2 v1.3.1): 空中専用の強い一撃', () => {
  it('空中斬撃は地上1段より大きい専用の当たり判定を持つ', () => {
    const t = makeTuning();
    const ground = new PlayerFsm();
    ground.update(FIXED_DT, input({ slashPressed: true }), t);
    advance(ground, t, t.slash1Duration * 0.4);
    const gBox = ground.attackHitbox(100, 540, 40, 80, t);
    expect(gBox).not.toBeNull();

    const air = new PlayerFsm();
    air.update(FIXED_DT, input({ onGround: false }), t);
    air.update(FIXED_DT, input({ onGround: false, slashPressed: true }), t);
    expect(air.isAirSlash).toBe(true);
    advance(air, t, t.slash1Duration * 0.35, { onGround: false });
    const aBox = air.attackHitbox(100, 540, 40, 80, t);
    expect(aBox).not.toBeNull();
    expect(aBox!.w * aBox!.h).toBeGreaterThan(gBox!.w * gBox!.h);
  });
});

describe('reset(死亡→自動リスタート、Phase 1。残機制はPhase 2)', () => {
  /** 無敵なし設定で連続被弾させて死亡状態まで持っていく */
  function kill(fsm: PlayerFsm, t: Tuning): void {
    for (let i = 0; i < MAX_HP; i++) {
      fsm.applyHit(t);
      advance(fsm, t, t.hurtStun + FIXED_DT);
    }
    expect(fsm.state).toBe('dead');
  }

  it('死亡後のresetで待機・HP全快に戻る', () => {
    const t = makeTuning();
    t.invulnTime = 0;
    const fsm = new PlayerFsm();
    kill(fsm, t);
    fsm.reset();
    expect(fsm.state).toBe('idle');
    expect(fsm.hp).toBe(MAX_HP);
  });

  it('reset後は再び斬撃・被弾を受け付ける', () => {
    const t = makeTuning();
    t.invulnTime = 0;
    const fsm = new PlayerFsm();
    kill(fsm, t);
    fsm.reset();
    const ev = fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(ev.slashStarted).toBe(1);
    expect(fsm.applyHit(t)).toBe('hurt');
  });

  it('resetで被弾後無敵も解除される(復活直後から通常のダメージ判定)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.applyHit(t);
    expect(fsm.invulnRemaining).toBeGreaterThan(0);
    fsm.reset();
    expect(fsm.invulnRemaining).toBe(0);
    expect(fsm.applyHit(t)).toBe('hurt'); // 無敵が残っていればignoredになるはず
  });
});

describe('斬撃の当たり判定(attackHitbox)', () => {
  it('振りの前半30%は判定なし、有効フレームで前方に出る', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(fsm.attackHitbox(100, 540, 40, 80, t)).toBeNull(); // 出始め
    advance(fsm, t, t.slash1Duration * 0.4);
    const box = fsm.attackHitbox(100, 540, 40, 80, t);
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThan(100 + 40 / 2); // 右向き: 中心より前方
  });

  it('左向きなら判定も左側に反転する', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ moveX: -1 }), t); // 左を向く
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    advance(fsm, t, t.slash1Duration * 0.4);
    const box = fsm.attackHitbox(100, 540, 40, 80, t);
    expect(box).not.toBeNull();
    expect(box!.x + box!.w).toBeLessThan(100 + 40 / 2 + 1); // 中心より左側
  });

  it('非斬撃状態では判定なし', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    expect(fsm.attackHitbox(100, 540, 40, 80, t)).toBeNull();
  });
});

describe('kill(落下死: Phase 2 Step C)', () => {
  it('どの状態からでも即死し、HPは0になる', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ slashPressed: true }), t); // 斬撃中でも
    fsm.kill();
    expect(fsm.state).toBe('dead');
    expect(fsm.hp).toBe(0);
  });

  it('回避無敵中でも防げない(HPを介さない死)', () => {
    const t = makeTuning();
    const fsm = new PlayerFsm();
    fsm.update(FIXED_DT, input({ dodgePressed: true }), t);
    expect(fsm.isDodgeInvuln).toBe(true);
    fsm.kill();
    expect(fsm.state).toBe('dead');
  });

  it('死亡後はresetで全快復活できる', () => {
    const fsm = new PlayerFsm();
    fsm.kill();
    fsm.reset();
    expect(fsm.state).toBe('idle');
    expect(fsm.hp).toBe(MAX_HP);
  });
});

describe('遷移表: パリィ(SPEC 6.2/6.3、Phase 3)', () => {
  it('待機からKで構えに入る(受付中は移動・ジャンプ不可)', () => {
    const fsm = new PlayerFsm();
    const t = makeTuning();
    const ev = fsm.update(FIXED_DT, input({ parryPressed: true }), t);
    expect(fsm.state).toBe('parry');
    expect(ev.parryStarted).toBe(true);
    expect(fsm.isParryActive).toBe(true);
    expect(fsm.blocksMovement()).toBe(true);
    expect(fsm.blocksJump()).toBe(true);
  });

  it('空中では出せない(遷移表: 空中→パリィ❌)', () => {
    const fsm = new PlayerFsm();
    const t = makeTuning();
    fsm.update(FIXED_DT, input({ parryPressed: true, onGround: false }), t);
    expect(fsm.state).toBe('air');
  });

  it('空振りすると硬直0.4s(全て❌)→待機へ戻る', () => {
    const fsm = new PlayerFsm();
    const t = makeTuning();
    fsm.update(FIXED_DT, input({ parryPressed: true }), t);
    advance(fsm, t, 0.16); // 受付0.15sが明ける
    expect(fsm.state).toBe('parryFail');
    // 硬直中は斬撃・回避・パリィのどれも受け付けない
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(fsm.state).toBe('parryFail');
    fsm.update(FIXED_DT, input({ dodgePressed: true }), t);
    expect(fsm.state).toBe('parryFail');
    advance(fsm, t, 0.4 + FIXED_DT);
    expect(fsm.state).toBe('idle');
  });

  it('受付中に弾くと成功: 無敵を得て、被弾しない', () => {
    const fsm = new PlayerFsm();
    const t = makeTuning();
    fsm.update(FIXED_DT, input({ parryPressed: true }), t);
    fsm.parrySucceed();
    expect(fsm.state).toBe('parrySuccess');
    expect(fsm.applyHit(t)).toBe('ignored'); // 成功直後の無敵
    expect(fsm.hp).toBe(MAX_HP);
  });

  it('パリィ成功→斬撃(反撃派生)✅・ジャンプ✅、時間切れで待機へ', () => {
    const fsm = new PlayerFsm();
    const t = makeTuning();
    fsm.update(FIXED_DT, input({ parryPressed: true }), t);
    fsm.parrySucceed();
    expect(fsm.blocksJump()).toBe(false); // 遷移表: パリィ成功→ジャンプ✅
    const ev = fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(fsm.state).toBe('slash1');
    expect(ev.slashStarted).toBe(1);

    const fsm2 = new PlayerFsm();
    fsm2.update(FIXED_DT, input({ parryPressed: true }), t);
    fsm2.parrySucceed();
    advance(fsm2, t, 0.36); // 構え0.35sが明ける
    expect(fsm2.state).toBe('idle');
  });

  it('斬撃1・2はパリィでキャンセルできるが、斬撃3(払い)は振り切る', () => {
    const fsm = new PlayerFsm();
    const t = makeTuning();
    fsm.update(FIXED_DT, input({ slashPressed: true }), t);
    expect(fsm.state).toBe('slash1');
    fsm.update(FIXED_DT, input({ parryPressed: true }), t);
    expect(fsm.state).toBe('parry');

    const fsm2 = new PlayerFsm();
    fsm2.update(FIXED_DT, input({ slashPressed: true }), t);
    advance(fsm2, t, t.slash1Duration + FIXED_DT, { slashPressed: true }); // 2段へ
    advance(fsm2, t, t.slash2Duration, { slashPressed: true }); // 3段へ
    expect(fsm2.state).toBe('slash3');
    fsm2.update(FIXED_DT, input({ parryPressed: true }), t);
    expect(fsm2.state).toBe('slash3'); // 払いは振り切る
  });

  it('受付が明けた後の被弾は通常どおり通る(失敗のリスク)', () => {
    const fsm = new PlayerFsm();
    const t = makeTuning();
    fsm.update(FIXED_DT, input({ parryPressed: true }), t);
    advance(fsm, t, 0.16);
    expect(fsm.state).toBe('parryFail');
    expect(fsm.applyHit(t)).toBe('hurt'); // 硬直中は無敵ではない
  });
});
