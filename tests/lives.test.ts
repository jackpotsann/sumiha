// 残機の純ロジック(SPEC 6.5)。仕様の文言と1対1で対応させる。
import { describe, expect, it } from 'vitest';
import { LIVES_MAX, loseLife, resetLives } from '../src/core/lives';

describe('残機(SPEC 6.5)', () => {
  it('残機は3から始まる', () => {
    expect(LIVES_MAX).toBe(3);
    expect(resetLives()).toBe(3);
  });

  it('死亡で1減り、残機が残っていればチェックポイント復活', () => {
    expect(loseLife(3)).toEqual({ lives: 2, outcome: 'checkpoint_respawn' });
    expect(loseLife(2)).toEqual({ lives: 1, outcome: 'checkpoint_respawn' });
  });

  it('残機を使い切る死亡は書き損じ(ステージ最初から)', () => {
    expect(loseLife(1)).toEqual({ lives: 0, outcome: 'miswrite_restart' });
  });

  it('残機0での死亡も書き損じのまま(負の残機にならない)', () => {
    expect(loseLife(0)).toEqual({ lives: 0, outcome: 'miswrite_restart' });
  });

  it('書き損じ後・クリア後のリセットで残機3に戻る', () => {
    const afterMiswrite = loseLife(1);
    expect(afterMiswrite.outcome).toBe('miswrite_restart');
    expect(resetLives()).toBe(LIVES_MAX);
  });
});
