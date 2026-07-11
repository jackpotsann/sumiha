// 敵ロジック(SPEC 6.4 / 5.5)の検証。
// 出現0.6s(判定なし)→活動(移動・当たり判定)→撃破(dying→gone)を押さえる。
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/core/game';
import type { EnemyCtx } from '../src/entities/enemies';
import { DEATH_DURATION, Enemy, SPAWN_DURATION } from '../src/entities/enemies';

const GROUND_Y = 620;

function ctx(over: Partial<EnemyCtx> = {}): EnemyCtx {
  return { playerX: 200, playerY: 560, groundY: GROUND_Y, ...over };
}

function advance(e: Enemy, seconds: number, c: EnemyCtx = ctx()): void {
  const steps = Math.ceil(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) e.update(FIXED_DT, c);
}

describe('出現演出(SPEC 5.5: 0.6s)', () => {
  it('出現中は当たり判定がなく、0.6sで活動状態になる', () => {
    const e = new Enemy('ashigaru', 800, GROUND_Y);
    expect(e.state).toBe('spawning');
    expect(e.hitbox()).toBeNull();
    advance(e, SPAWN_DURATION + FIXED_DT);
    expect(e.state).toBe('active');
    expect(e.hitbox()).not.toBeNull();
  });

  it('出現中は斬っても死なない(判定なしの整合)', () => {
    const e = new Enemy('ashigaru', 800, GROUND_Y);
    expect(e.applyHit(9)).toBe(false);
    expect(e.state).toBe('spawning');
  });
});

describe('墨足軽(SPEC 6.4: 直進・接触ダメージ)', () => {
  it('プレイヤーへ向かって歩き、向きが追従する', () => {
    const e = new Enemy('ashigaru', 800, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    const x0 = e.x;
    advance(e, 0.5, ctx({ playerX: 200 }));
    expect(e.x).toBeLessThan(x0); // 左のプレイヤーへ接近
    expect(e.facing).toBe(-1);
    advance(e, 0.5, ctx({ playerX: 1200 }));
    expect(e.facing).toBe(1);
  });

  it('HP2: 1発耐えて2発目で撃破される', () => {
    const e = new Enemy('ashigaru', 800, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    expect(e.applyHit(1)).toBe(false);
    expect(e.state).toBe('active');
    expect(e.applyHit(1)).toBe(true);
    expect(e.state).toBe('dying');
  });

  it('撃破後はdying(判定なし)→goneになる', () => {
    const e = new Enemy('ashigaru', 800, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    e.applyHit(2);
    expect(e.hitbox()).toBeNull(); // 死に際は当たらない
    expect(e.applyHit(1)).toBe(false); // 多重撃破なし
    advance(e, DEATH_DURATION + FIXED_DT);
    expect(e.state).toBe('gone');
  });
});

describe('飛墨(SPEC 6.4: 波状飛行・急降下)', () => {
  it('基準高度のまわりを波状に飛ぶ', () => {
    const e = new Enemy('crow', 1000, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    const c = ctx({ playerX: 0, playerY: 560 }); // 遠くのプレイヤーへ飛行継続
    const ys: number[] = [];
    for (let i = 0; i < 120; i++) {
      e.update(FIXED_DT, c);
      ys.push(e.y);
    }
    const min = Math.min(...ys);
    const max = Math.max(...ys);
    expect(max - min).toBeGreaterThan(30); // 上下に波打つ
    expect(min).toBeGreaterThan(GROUND_Y - 320); // 高度圏内
  });

  it('プレイヤーが近づくと急降下して高度が下がる', () => {
    const e = new Enemy('crow', 300, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    // プレイヤー直上に配置 → 急降下開始
    const c = ctx({ playerX: 300, playerY: GROUND_Y - 40 });
    const y0 = e.y;
    advance(e, 0.4, c);
    expect(e.y).toBeGreaterThan(y0 + 100); // 急速に降下
  });

  it('HP1: 一撃で墨に還る', () => {
    const e = new Enemy('crow', 300, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    expect(e.applyHit(1)).toBe(true);
    expect(e.state).toBe('dying');
  });
});

describe('墨足軽の攻撃サイクル(SPEC 6.4 v1.3.3)', () => {
  it('間合いに入ると振りかぶり→斬りかかり→隙と遷移する', () => {
    const e = new Enemy('ashigaru', 230, GROUND_Y); // playerX=200との距離30 < 間合い62
    advance(e, SPAWN_DURATION + FIXED_DT);
    expect(e.state).toBe('active');
    e.update(FIXED_DT, ctx());
    expect(e.meleeAction).toBe('raise');
    advance(e, 0.3); // 振りかぶり0.28sが明ける
    expect(e.meleeAction).toBe('slash');
    advance(e, 0.25); // 斬りかかり0.22sが明ける
    expect(e.meleeAction).toBe('cooldown');
  });
});

describe('竹槍兵(SPEC 6.4: 間合いを取り突き)', () => {
  it('遠いと近づき、近すぎると下がる(間合い管理)', () => {
    const far = new Enemy('yari', 1000, GROUND_Y);
    advance(far, SPAWN_DURATION + FIXED_DT);
    const x0 = far.x;
    advance(far, 0.4, ctx({ playerX: 200 })); // 距離800 > 250
    expect(far.x).toBeLessThan(x0); // 接近
    expect(far.facing).toBe(-1);

    const near = new Enemy('yari', 300, GROUND_Y);
    advance(near, SPAWN_DURATION + FIXED_DT);
    const x1 = near.x;
    advance(near, 0.3, ctx({ playerX: 200 })); // 距離100 < 170
    expect(near.x).toBeGreaterThan(x1); // 後退(プレイヤーと逆へ)
  });

  it('間合いの帯に入ると溜め→引き絞り→突き→隙→構えに戻る', () => {
    const e = new Enemy('yari', 410, GROUND_Y); // 距離210=好みの間合い
    advance(e, SPAWN_DURATION + FIXED_DT);
    expect(e.yariAction).toBe('keep');
    advance(e, 0.55); // keepBeforeAttack 0.5s
    expect(e.yariAction).toBe('windup');
    expect(e.attackHitbox()).toBeNull(); // 予備動作中は槍判定なし
    advance(e, 0.55); // windup 0.5s
    expect(e.yariAction).toBe('thrust');
    advance(e, 0.25); // thrust 0.22s
    expect(e.yariAction).toBe('cooldown');
    advance(e, 1.25); // cooldown 1.2s
    expect(e.yariAction).toBe('keep');
  });

  it('突き中だけ前方に槍判定が伸び、踏み込みで前進する', () => {
    const e = new Enemy('yari', 410, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    advance(e, 0.55 + 0.55); // 溜め→引き絞りを終えて突きへ
    expect(e.yariAction).toBe('thrust');
    const spear = e.attackHitbox();
    expect(spear).not.toBeNull();
    // 左向き(プレイヤーは左)なので槍は体より左へ伸びる
    expect(spear!.x + spear!.w).toBeLessThanOrEqual(e.x - e.w / 2 + 1);
    const x0 = e.x;
    advance(e, 0.1);
    expect(e.x).toBeLessThan(x0); // 左へ踏み込む
  });

  it('突き以外(構え・隙)では槍判定がない', () => {
    const e = new Enemy('yari', 410, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    expect(e.attackHitbox()).toBeNull(); // keep
    advance(e, 0.55 + 0.55 + 0.25); // cooldownまで進める
    expect(e.yariAction).toBe('cooldown');
    expect(e.attackHitbox()).toBeNull();
  });
});

describe('怯み(SPEC 6.2: パリィ成功で敵怯み+反撃確定)', () => {
  it('怯み中は行動が止まり、時間が明けると再開する(斬られ判定は生きる)', () => {
    const e = new Enemy('ashigaru', 800, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    e.stun(1.0);
    expect(e.isStunned).toBe(true);
    expect(e.hitbox()).not.toBeNull(); // 反撃で斬れる
    const x0 = e.x;
    advance(e, 0.5, ctx({ playerX: 200 }));
    expect(e.x).toBe(x0); // 動かない
    advance(e, 0.6, ctx({ playerX: 200 }));
    expect(e.isStunned).toBe(false);
    advance(e, 0.3, ctx({ playerX: 200 }));
    expect(e.x).toBeLessThan(x0); // 再開して接近
  });

  it('竹槍兵の突きは怯みで中断され、槍判定が消える', () => {
    const e = new Enemy('yari', 410, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    advance(e, 0.55 + 0.55); // 突きへ
    expect(e.yariAction).toBe('thrust');
    expect(e.attackHitbox()).not.toBeNull();
    e.stun(1.0);
    expect(e.attackHitbox()).toBeNull(); // 突きが中断される
    expect(e.yariAction).toBe('cooldown');
  });
});

describe('濃墨鬼(SPEC 6.4: 遅いが高HP、範囲薙ぎ払い)', () => {
  it('のっそり近づき、間合いで振りかぶり→薙ぎ→大きな隙のサイクル', () => {
    const e = new Enemy('oni', 800, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    const x0 = e.x;
    advance(e, 0.5, ctx({ playerX: 200 }));
    expect(e.x).toBeLessThan(x0); // 接近(遅い)
    expect(x0 - e.x).toBeLessThan(30); // 速度40なので0.5sで20px程度
    // 十分な時間で間合い(150px)の縁まで到達し、それ以上は詰めない(攻撃サイクルへ)
    advance(e, 20, ctx({ playerX: 200 }));
    expect(e.x).toBeLessThanOrEqual(200 + 150 + 1);
    expect(e.x).toBeGreaterThan(200); // 通り過ぎない
  });

  it('薙ぎ払いの瞬間だけ前方に判定が出る(予備動作・隙は判定なし)', () => {
    const e = new Enemy('oni', 340, GROUND_Y); // 距離140 < 150で即振りかぶり
    advance(e, SPAWN_DURATION + FIXED_DT);
    e.update(FIXED_DT, ctx({ playerX: 200 }));
    expect(e.meleeAction).toBe('raise');
    expect(e.attackHitbox()).toBeNull(); // 予備動作中は判定なし
    advance(e, 0.62, ctx({ playerX: 200 })); // 振りかぶり0.6sが明ける
    expect(e.meleeAction).toBe('slash');
    const atk = e.attackHitbox();
    expect(atk).not.toBeNull();
    expect(atk!.x + atk!.w).toBeLessThanOrEqual(e.x); // 左向きなので前方=左へ伸びる
    advance(e, 0.3, ctx({ playerX: 200 })); // 薙ぎ0.25sが明ける
    expect(e.meleeAction).toBe('cooldown');
    expect(e.attackHitbox()).toBeNull();
  });

  it('HP8: 一閃級のダメージを重ねないと沈まない高耐久', () => {
    const e = new Enemy('oni', 800, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    for (let i = 0; i < 3; i++) expect(e.applyHit(2)).toBe(false); // 2×3=6ではまだ
    expect(e.applyHit(2)).toBe(true); // 8で撃破
  });

  it('薙ぎ払いは怯み(パリィ)で中断される', () => {
    const e = new Enemy('oni', 340, GROUND_Y);
    advance(e, SPAWN_DURATION + FIXED_DT);
    advance(e, 0.65, ctx({ playerX: 200 })); // slashへ
    expect(e.meleeAction).toBe('slash');
    e.stun(1.0);
    expect(e.meleeAction).toBe('cooldown');
    expect(e.attackHitbox()).toBeNull();
  });
});

describe('ホーム足場(SPEC 6.6 v1.5.2 二重ルート: 端で引き返し落ちない)', () => {
  it('足軽はホーム範囲の右端でクランプされる', () => {
    const e = new Enemy('ashigaru', 900, 490);
    e.home = { minX: 800, maxX: 1000, surfaceY: 490 };
    advance(e, SPAWN_DURATION + FIXED_DT);
    advance(e, 5, ctx({ playerX: 3000, playerY: 430, groundY: 490 }));
    expect(e.x).toBeLessThanOrEqual(1000 - e.w / 2);
    expect(e.y).toBe(490); // 足場上面に接地したまま
  });

  it('飛墨もホーム範囲の左端でクランプされる', () => {
    const e = new Enemy('crow', 900, 490);
    e.home = { minX: 800, maxX: 1000, surfaceY: 490 };
    advance(e, SPAWN_DURATION + FIXED_DT);
    advance(e, 5, ctx({ playerX: -2000, playerY: 430, groundY: 490 }));
    expect(e.x).toBeGreaterThanOrEqual(800 + e.w / 2);
  });
});
