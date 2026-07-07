import { describe, expect, it } from 'vitest';
import { KeyboardState } from '../src/core/input';

describe('KeyboardState(論理入力への変換)', () => {
  it('A/Dと矢印キーがmoveXにマッピングされる(SPEC 6.2)', () => {
    const kb = new KeyboardState();
    kb.handleKeyDown('KeyD', false);
    expect(kb.read().moveX).toBe(1);
    kb.handleKeyUp('KeyD');
    kb.handleKeyDown('ArrowLeft', false);
    expect(kb.read().moveX).toBe(-1);
  });

  it('左右同時押しはmoveX=0', () => {
    const kb = new KeyboardState();
    kb.handleKeyDown('KeyA', false);
    kb.handleKeyDown('KeyD', false);
    expect(kb.read().moveX).toBe(0);
  });

  it('ジャンプはエッジ(pressed)と保持(held)を区別する', () => {
    const kb = new KeyboardState();
    kb.handleKeyDown('Space', false);
    expect(kb.read().jumpPressed).toBe(true);
    expect(kb.read().jumpHeld).toBe(true);

    kb.endFrame(); // フレーム末でエッジは消える
    expect(kb.read().jumpPressed).toBe(false);
    expect(kb.read().jumpHeld).toBe(true); // 押しっぱなしは残る

    kb.handleKeyUp('Space');
    expect(kb.read().jumpHeld).toBe(false);
  });

  it('キーリピートではpressedが再発火しない', () => {
    const kb = new KeyboardState();
    kb.handleKeyDown('Space', false);
    kb.endFrame();
    kb.handleKeyDown('Space', true); // OS由来のリピート
    expect(kb.read().jumpPressed).toBe(false);
  });

  it('斬撃(J)はエッジ検出され、フレーム末で消える(SPEC 6.2)', () => {
    const kb = new KeyboardState();
    kb.handleKeyDown('KeyJ', false);
    expect(kb.read().slashPressed).toBe(true);
    kb.endFrame();
    expect(kb.read().slashPressed).toBe(false); // 押しっぱなしでも再発火しない
  });
});
