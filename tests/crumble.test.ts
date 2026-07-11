// 崩れる足場(SPEC 6.6 v1.5.3)の状態遷移: intact→(乗る)→shaking→(1s)→gone→(4s)→intact
import { describe, expect, it } from 'vitest';
import {
  CRUMBLE_RESPAWN_SEC,
  CRUMBLE_SHAKE_SEC,
  CrumbleController,
} from '../src/stages/crumble';

const DT = 1 / 60;

function advance(c: CrumbleController, seconds: number, standing = -1): number[] {
  const collapsed: number[] = [];
  const steps = Math.ceil(seconds / DT);
  for (let i = 0; i < steps; i++) collapsed.push(...c.update(DT, standing));
  return collapsed;
}

describe('CrumbleController', () => {
  it('乗るまではintactのまま', () => {
    const c = new CrumbleController([5]);
    advance(c, 2, -1);
    expect(c.phaseOf(5)).toBe('intact');
  });

  it('乗ると揺れ始め、1秒で崩落する(離れても止まらない)', () => {
    const c = new CrumbleController([5]);
    c.update(DT, 5); // 一度乗る
    expect(c.phaseOf(5)).toBe('shaking');
    expect(c.shakeOf(5)).toBeGreaterThan(0);
    const collapsed = advance(c, CRUMBLE_SHAKE_SEC + DT * 2, -1); // 離れて待つ
    expect(collapsed).toContain(5);
    expect(c.phaseOf(5)).toBe('gone');
  });

  it('崩落から4秒で復活する', () => {
    const c = new CrumbleController([5]);
    c.update(DT, 5);
    advance(c, CRUMBLE_SHAKE_SEC + DT * 2);
    expect(c.phaseOf(5)).toBe('gone');
    advance(c, CRUMBLE_RESPAWN_SEC + DT * 2);
    expect(c.phaseOf(5)).toBe('intact');
  });

  it('対象外のインデックスはintact扱い・揺れなし', () => {
    const c = new CrumbleController([5]);
    expect(c.phaseOf(99)).toBe('intact');
    expect(c.shakeOf(99)).toBe(0);
  });
});
