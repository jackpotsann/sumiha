// 矩形プレイヤーの物理(移動・重力・可変ジャンプ・コヨーテタイム・入力バッファ)。
// 純ロジック — Pixiに依存しない(CLAUDE.md規約)。状態はPlayerFsm(SPEC 6.3)が持つ。
// 地形はステージJSON由来の足場リスト(SPEC 6.6)との片面AABB判定(Phase 2 Step C)。
import type { Rect } from '../core/aabb';
import type { InputSnapshot } from '../core/input';
import { findLanding } from '../core/platforms';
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
   * platforms はステージJSON由来の足場矩形リスト。上面のみの片面判定なので、
   * 下から飛び乗れる(SPEC 6.6: floating足場)。
   */
  update(
    dt: number,
    input: InputSnapshot,
    t: Tuning,
    platforms: readonly Rect[],
    worldWidth: number,
  ): void {
    // 先行入力: 押した瞬間からinputBufferTimeの間だけ有効
    if (input.jumpPressed) this.jumpBufferTimer = t.inputBufferTime;

    // 水平移動(加減速なしの即応)
    this.vx = input.moveX * t.moveSpeed;
    this.x = clamp(this.x + this.vx * dt, 0, worldWidth - this.width);

    // 重力(垂直移動前の足元位置を控え、上面をまたいだかで着地を判定する)
    const prevBottom = this.y + this.height;
    this.vy += t.gravity * dt;
    this.y += this.vy * dt;

    // 着地判定(片面)。上昇中(vy<0)は landing が成立しないのですり抜ける
    const landing = findLanding(this.x, this.x + this.width, prevBottom, this.y + this.height, platforms);
    if (landing !== null) {
      this.y = landing - this.height;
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
