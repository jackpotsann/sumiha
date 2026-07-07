// InkSplatterSystem(SPEC 5.4)の検証。
// プール上限・サイズ混合比・着弾→焼き込み受け渡し・決定性をテストする。
import { describe, expect, it } from 'vitest';
import type { EmitOptions } from '../src/ink/inkSplatter';
import { InkSplatterSystem } from '../src/ink/inkSplatter';

const GROUND_Y = 620;

function emitOpts(overrides: Partial<EmitOptions> = {}): EmitOptions {
  return {
    x: 100,
    y: 500,
    dirX: 0,
    dirY: -1,
    speed: 400,
    count: 20,
    spread: 2.4,
    ...overrides,
  };
}

describe('InkSplatterSystem', () => {
  it('emitで指定数が有効化される', () => {
    const sys = new InkSplatterSystem(100, 1);
    const emitted = sys.emit(emitOpts({ count: 20 }));
    expect(emitted).toBe(20);
    expect(sys.activeCount()).toBe(20);
  });

  it('プール容量を超えて放出しない(SPEC 9の上限管理)', () => {
    const sys = new InkSplatterSystem(10, 1);
    const emitted = sys.emit(emitOpts({ count: 50 }));
    expect(emitted).toBe(10);
    expect(sys.activeCount()).toBe(10);
  });

  it('サイズ混合はおよそ 大1:中3:小10', () => {
    const sys = new InkSplatterSystem(1400, 1);
    sys.emit(emitOpts({ count: 1400 }));
    let large = 0;
    let mid = 0;
    let small = 0;
    for (const p of sys.particles) {
      if (!p.active) continue;
      if (p.size === 'large') large++;
      else if (p.size === 'mid') mid++;
      else small++;
    }
    // 期待値 large=100, mid=300, small=1000。乱数なので緩い幅で見る
    expect(large).toBeGreaterThan(50);
    expect(large).toBeLessThan(170);
    expect(mid).toBeGreaterThan(200);
    expect(mid).toBeLessThan(420);
    expect(small).toBeGreaterThan(850);
    expect(small).toBeLessThan(1150);
  });

  it('重力で落下し、地面に着弾するとLandedDropとして返り非活性化される', () => {
    const sys = new InkSplatterSystem(50, 1);
    sys.emit(emitOpts({ count: 30, y: GROUND_Y - 50 }));
    const landedAll: number[] = [];
    for (let i = 0; i < 600; i++) {
      const landed = sys.update(1 / 60, 1800, GROUND_Y);
      for (const d of landed) {
        expect(d.y).toBe(GROUND_Y);
        landedAll.push(d.x);
      }
    }
    expect(landedAll.length).toBeGreaterThan(0);
    expect(sys.activeCount()).toBe(0); // 全て着弾か寿命切れで消えている
  });

  it('着弾で空いたプールは再利用できる', () => {
    const sys = new InkSplatterSystem(10, 1);
    sys.emit(emitOpts({ count: 10, y: GROUND_Y - 5 }));
    for (let i = 0; i < 600; i++) sys.update(1 / 60, 1800, GROUND_Y);
    expect(sys.activeCount()).toBe(0);
    expect(sys.emit(emitOpts({ count: 10 }))).toBe(10);
  });

  it('地面に届かない粒は寿命切れで消え、焼き込み対象にならない', () => {
    const sys = new InkSplatterSystem(20, 1);
    sys.emit(emitOpts({ count: 20, dirY: -1, speed: 100 }));
    let landedTotal = 0;
    // 重力0なら永遠に落ちない → 寿命(最大2.5s)で全滅するはず
    for (let i = 0; i < 200; i++) {
      landedTotal += sys.update(1 / 60, 0, GROUND_Y).length;
    }
    expect(landedTotal).toBe(0);
    expect(sys.activeCount()).toBe(0);
  });

  it('同じシードなら同じ挙動(決定性)', () => {
    const a = new InkSplatterSystem(50, 7);
    const b = new InkSplatterSystem(50, 7);
    a.emit(emitOpts());
    b.emit(emitOpts());
    a.update(1 / 60, 1800, GROUND_Y);
    b.update(1 / 60, 1800, GROUND_Y);
    expect(a.particles).toEqual(b.particles);
  });
});
