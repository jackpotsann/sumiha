// 入力抽象化(SPEC 4 / Phase 0)。
// 物理入力(キーボード/タッチ)を論理入力 InputSnapshot に変換し、
// ロジック層はこのスナップショットだけを見る。
// タッチUI(バーチャルスティック+ボタン)は同じ InputSource を実装して
// Phase 2以降で追加する。

export interface InputSnapshot {
  moveX: -1 | 0 | 1;
  jumpPressed: boolean; // このロジックフレームで押された(エッジ)
  jumpHeld: boolean; // 押しっぱなし
  slashPressed: boolean; // 斬撃(SPEC 6.2: J / ボタン②)
  slashHeld: boolean; // 押しっぱなし(溜め斬り=一閃の判定用)
  dodgePressed: boolean; // 回避(SPEC 6.2: Shift / ボタン③フリック)
  parryPressed: boolean; // パリィ(SPEC 6.2: K / ボタン③タップ、Phase 3)
  pausePressed: boolean; // ポーズ開閉(SPEC 7 v1.5: Esc / P)
  quitPressed: boolean; // ポーズ中のタイトルへ(SPEC 7 v1.5: Q)
}

export interface InputSource {
  read(): InputSnapshot;
  /** ロジック更新が走ったフレームの末尾で呼ぶ。エッジ検出をリセットする */
  endFrame(): void;
}

const KEYS_LEFT = ['ArrowLeft', 'KeyA'];
const KEYS_RIGHT = ['ArrowRight', 'KeyD'];
const KEYS_JUMP = ['Space'];
const KEYS_SLASH = ['KeyJ'];
const KEYS_DODGE = ['ShiftLeft', 'ShiftRight'];
const KEYS_PARRY = ['KeyK'];
const KEYS_PAUSE = ['Escape', 'KeyP'];
const KEYS_QUIT = ['KeyQ'];

// DOMイベントに依存しない純ロジック部。テストは handleKeyDown/Up を直接叩く。
export class KeyboardState implements InputSource {
  private down = new Set<string>();
  private jumpPressedEdge = false;
  private slashPressedEdge = false;
  private dodgePressedEdge = false;
  private parryPressedEdge = false;
  private pausePressedEdge = false;
  private quitPressedEdge = false;
  /** キーボードが一度でも使われたか(タッチUI自動非表示の判定用、SPEC 4) */
  used = false;

  handleKeyDown(code: string, repeat: boolean): void {
    this.used = true;
    if (repeat) return;
    this.down.add(code);
    if (KEYS_JUMP.includes(code)) this.jumpPressedEdge = true;
    if (KEYS_SLASH.includes(code)) this.slashPressedEdge = true;
    if (KEYS_DODGE.includes(code)) this.dodgePressedEdge = true;
    if (KEYS_PARRY.includes(code)) this.parryPressedEdge = true;
    if (KEYS_PAUSE.includes(code)) this.pausePressedEdge = true;
    if (KEYS_QUIT.includes(code)) this.quitPressedEdge = true;
  }

  handleKeyUp(code: string): void {
    this.down.delete(code);
  }

  read(): InputSnapshot {
    const left = KEYS_LEFT.some((c) => this.down.has(c));
    const right = KEYS_RIGHT.some((c) => this.down.has(c));
    const moveX: -1 | 0 | 1 = left === right ? 0 : left ? -1 : 1;
    return {
      moveX,
      jumpPressed: this.jumpPressedEdge,
      jumpHeld: KEYS_JUMP.some((c) => this.down.has(c)),
      slashPressed: this.slashPressedEdge,
      slashHeld: KEYS_SLASH.some((c) => this.down.has(c)),
      dodgePressed: this.dodgePressedEdge,
      parryPressed: this.parryPressedEdge,
      pausePressed: this.pausePressedEdge,
      quitPressed: this.quitPressedEdge,
    };
  }

  endFrame(): void {
    this.jumpPressedEdge = false;
    this.slashPressedEdge = false;
    this.dodgePressedEdge = false;
    this.parryPressedEdge = false;
    this.pausePressedEdge = false;
    this.quitPressedEdge = false;
  }
}

// ゲーム操作キーのブラウザ既定動作(スクロール等)を止める対象
const GAME_KEYS = [
  ...KEYS_LEFT,
  ...KEYS_RIGHT,
  ...KEYS_JUMP,
  ...KEYS_SLASH,
  ...KEYS_DODGE,
  ...KEYS_PARRY,
  ...KEYS_PAUSE,
  ...KEYS_QUIT,
  'ArrowUp',
  'ArrowDown',
];

/** DOMイベントを KeyboardState に接続する(描画層から呼ぶ) */
export function attachKeyboard(target: Window, state: KeyboardState): void {
  target.addEventListener('keydown', (e) => {
    if (GAME_KEYS.includes(e.code)) e.preventDefault();
    state.handleKeyDown(e.code, e.repeat);
  });
  target.addEventListener('keyup', (e) => {
    state.handleKeyUp(e.code);
  });
}
