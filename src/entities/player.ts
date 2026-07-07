// 矩形プレイヤー(Phase 0)。移動・重力・可変ジャンプ・コヨーテタイム・
// 入力バッファを持つ純ロジック。Pixiに依存しない(CLAUDE.md規約)。
// Phase 1で状態機械(SPEC 6.3)に置き換わる予定だが、物理部分はここが土台。
import type { InputSnapshot } from '../core/input';
import type { Tuning } from '../core/tuning';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class Player {
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  readonly width = 40;
  readonly height = 80;
  onGround = false;

  private coyoteTimer = 0; // 足場を離れてからの経過秒
  private jumpBufferTimer = 0; // 先行入力の残り有効秒
  private jumpCutApplied = false; // 可変ジャンプの減速を適用済みか

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  /**
   * 1ロジックフレーム分の更新。
   * Phase 0 の地形は水平な地面1枚(groundY)のみ。Phase 2でステージJSONの
   * 矩形リストとのAABB判定に差し替える。
   */
  update(dt: number, input: InputSnapshot, t: Tuning, groundY: number, worldWidth: number): void {
    // 先行入力: 押した瞬間からinputBufferTimeの間だけ有効
    if (input.jumpPressed) this.jumpBufferTimer = t.inputBufferTime;

    // 水平移動(Phase 0は加減速なしの即応。手触り調整はPhase 1)
    this.vx = input.moveX * t.moveSpeed;
    this.x = clamp(this.x + this.vx * dt, 0, worldWidth - this.width);

    // 重力
    this.vy += t.gravity * dt;
    this.y += this.vy * dt;

    // 地面判定
    if (this.y + this.height >= groundY) {
      this.y = groundY - this.height;
      this.vy = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }

    // コヨーテタイム: 接地中は0、離れたら加算
    if (this.onGround) this.coyoteTimer = 0;
    else this.coyoteTimer += dt;

    // ジャンプ発動: 接地中、または離地後coyoteTime以内(落下中のみ)
    const canJump = this.onGround || (this.coyoteTimer <= t.coyoteTime && this.vy >= 0);
    if (this.jumpBufferTimer > 0 && canJump) {
      this.vy = -t.jumpVelocity;
      this.onGround = false;
      this.coyoteTimer = t.coyoteTime + 1; // 空中での再ジャンプ防止
      this.jumpBufferTimer = 0;
      this.jumpCutApplied = false;
    }

    // 可変ジャンプ: 上昇中にボタンを離したら一度だけ減速(SPEC 6.1)
    if (!input.jumpHeld && this.vy < 0 && !this.jumpCutApplied) {
      this.vy *= t.jumpCutMultiplier;
      this.jumpCutApplied = true;
    }

    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
  }
}
