// プレイヤーの状態機械(SPEC 6.3)。純ロジック — Pixiに依存しない。
// 待機/移動/空中/斬撃1〜3/回避/溜め/一閃/パリィ/被弾/死亡(Phase 3で全状態が揃った)。
// 遷移表(SPEC 6.3)の各行は tests/playerFsm.test.ts のケースに対応する。
import type { Rect } from '../core/aabb';
import type { Tuning } from '../core/tuning';

export type PlayerState =
  | 'idle'
  | 'run'
  | 'air'
  | 'slash1'
  | 'slash2'
  | 'slash3'
  | 'dodge'
  | 'charge'
  | 'issen'
  | 'parry'
  | 'parrySuccess'
  | 'parryFail'
  | 'hurt'
  | 'dead';

export type Facing = -1 | 1;

export interface FsmInput {
  slashPressed: boolean;
  slashHeld: boolean;
  dodgePressed: boolean;
  parryPressed: boolean;
  moveX: -1 | 0 | 1;
  onGround: boolean;
}

export interface FsmEvents {
  /** このフレームで斬撃が始まった段(0=なし) */
  slashStarted: 0 | 1 | 2 | 3;
  /** このフレームで回避が始まった(墨煙エフェクト用) */
  dodgeStarted: boolean;
  /** このフレームで一閃が発動した(巨大軌跡・画面振動・SE用) */
  issenStarted: boolean;
  /** このフレームでパリィの構えに入った(ポーズ・SE用) */
  parryStarted: boolean;
}

// 一閃(SPEC 6.2: 貫通・多段ヒット / 5.6: 画面横断)。前方に長い帯状の判定
const ISSEN_HITBOX: Rect = { x: 0, y: -100, w: 920, h: 95 };
const ISSEN_ACTIVE_FROM_SEC = 0.05; // 発動直後のわずかな溜めの後に判定が出る

// 遷移表(SPEC 6.3): 回避→斬撃は「終わり際0.1sから」
const DODGE_ATTACK_WINDOW = 0.1;

// パリィ(SPEC 6.2/6.3で確定値。6.1の調整対象ではないため定数)
const PARRY_WINDOW = 0.15; // 受付時間。この間に敵の攻撃を受けると成功
const PARRY_FAIL_STUN = 0.4; // 空振りの硬直(リスク)
const PARRY_SUCCESS_DURATION = 0.35; // 成功の構えの長さ(以内に反撃派生できる)
const PARRY_SUCCESS_INVULN = 0.4; // 成功直後の無敵(密着した敵の接触で即被弾しないため)

export type HitResult = 'ignored' | 'hurt' | 'dead';

export const MAX_HP = 5; // SPEC 6.1: 「正」の5画

// 斬撃の当たり判定(プレイヤー基準のローカル矩形)。段が進むほどリーチが伸びる。
// SPEC 6.1の調整対象ではないため定数(必要になればtuningへ昇格)。
const SLASH_HITBOXES: Record<'slash1' | 'slash2' | 'slash3', Rect> = {
  slash1: { x: 10, y: -75, w: 60, h: 85 }, // 縦: 頭上から足元へ
  slash2: { x: 5, y: -55, w: 95, h: 55 }, // 横: 前方へ広く
  slash3: { x: 0, y: -70, w: 135, h: 90 }, // 払い: 最大リーチ
};
// 空中袈裟斬り(SPEC 6.2 v1.3.1): 空中専用の強い一撃。前下方に大きく出る
const AIR_SLASH_HITBOX: Rect = { x: 0, y: -100, w: 95, h: 115 };

// 振り始めの「溜め」の間は判定を出さない(振りの前半30%以降が有効)
const HIT_ACTIVE_FROM = 0.3;

export class PlayerFsm {
  state: PlayerState = 'idle';
  hp = MAX_HP;
  facing: Facing = 1;
  private stateTime = 0;
  private invulnTimer = 0;
  private airSlashUsed = false;
  private slashBuffered = false;
  private airSlash = false; // 現在の斬撃が空中で出したものか
  private invulnIsDodge = false; // 現在の無敵が回避由来か(被弾由来と描画を分ける)

  /** 被弾後無敵の残り(HUD・点滅表示用に公開) */
  get invulnRemaining(): number {
    return this.invulnTimer;
  }

  /** 現在の斬撃が空中発動か(描画でポーズを切り替えるために公開) */
  get isAirSlash(): boolean {
    return this.airSlash;
  }

  /** 現在の無敵が回避由来か(描画の差別化用: 回避=半透明、被弾=点滅) */
  get isDodgeInvuln(): boolean {
    return this.invulnTimer > 0 && this.invulnIsDodge;
  }

  /** 溜めの経過秒(溜めゲージ表示用。溜め中以外は0) */
  get chargeElapsed(): number {
    return this.state === 'charge' ? this.stateTime : 0;
  }

  /** パリィ受付中か(playSceneが敵の攻撃との接触時に参照する) */
  get isParryActive(): boolean {
    return this.state === 'parry';
  }

  /**
   * パリィ成立(受付中に敵の攻撃を弾いた瞬間、playSceneが呼ぶ)。
   * 反撃確定の構えへ移り、密着した敵の接触で即被弾しないよう短い無敵を得る。
   */
  parrySucceed(): void {
    if (this.state !== 'parry') return;
    this.state = 'parrySuccess';
    this.stateTime = 0;
    this.invulnTimer = Math.max(this.invulnTimer, PARRY_SUCCESS_INVULN);
    this.invulnIsDodge = true; // 防御由来の無敵(被弾の点滅ではなく半透明表示)
  }

  private isSlashing(): boolean {
    return this.state === 'slash1' || this.state === 'slash2' || this.state === 'slash3';
  }

  /** 地上斬撃・回避・一閃・被弾・死亡中は移動をロックする(SPEC 6.3)。溜め中は移動可(速度50%は描画層) */
  blocksMovement(): boolean {
    if (this.isSlashing()) return !this.airSlash;
    return (
      this.state === 'dodge' ||
      this.state === 'issen' ||
      this.state === 'parry' ||
      this.state === 'parrySuccess' ||
      this.state === 'parryFail' ||
      this.state === 'hurt' ||
      this.state === 'dead'
    );
  }

  /** 遷移表: ジャンプ可は待機/移動/空中とパリィ成功(SPEC 6.3: パリィ成功→ジャンプ✅)のみ */
  blocksJump(): boolean {
    return (
      this.state !== 'idle' &&
      this.state !== 'run' &&
      this.state !== 'air' &&
      this.state !== 'parrySuccess'
    );
  }

  /**
   * 1ロジックフレーム分の状態更新。
   * 物理(Player)の更新前に呼び、blocksMovement/blocksJump で入力を絞る。
   */
  update(dt: number, input: FsmInput, t: Tuning): FsmEvents {
    const events: FsmEvents = {
      slashStarted: 0,
      dodgeStarted: false,
      issenStarted: false,
      parryStarted: false,
    };
    this.stateTime += dt;
    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (input.onGround) this.airSlashUsed = false;

    if (this.state === 'dead') return events;

    // 向きの更新(行動がロックされていない時だけ)
    if (!this.blocksMovement() && input.moveX !== 0) this.facing = input.moveX;

    switch (this.state) {
      case 'idle':
      case 'run':
      case 'air': {
        // 回避・パリィは高優先(SPEC 6.3)。どちらも空中❌
        if (input.dodgePressed && input.onGround) {
          this.startDodge(t, events);
          break;
        }
        if (input.parryPressed && input.onGround) {
          this.startParry(events);
          break;
        }
        if (input.slashPressed && this.tryStartSlash(input.onGround, events)) break;
        // 非行動状態は物理の実態から導出する
        this.state = input.onGround ? (input.moveX !== 0 ? 'run' : 'idle') : 'air';
        break;
      }
      case 'slash1':
      case 'slash2': {
        // 遷移表: 斬撃1・2は回避/パリィでキャンセルできる(空中斬撃は不可)
        if (input.dodgePressed && !this.airSlash && input.onGround) {
          this.startDodge(t, events);
          break;
        }
        if (input.parryPressed && !this.airSlash && input.onGround) {
          this.startParry(events);
          break;
        }
        // 次段の先行入力(遷移表: 斬撃1→斬撃2、斬撃2→斬撃3 ✅)。空中は1段のみ
        if (input.slashPressed && !this.airSlash) this.slashBuffered = true;
        const dur = this.state === 'slash1' ? t.slash1Duration : t.slash2Duration;
        if (this.stateTime >= dur) {
          if (this.slashBuffered) {
            this.startSlash(this.state === 'slash1' ? 2 : 3, events);
          } else if (input.slashHeld && input.onGround && !this.airSlash) {
            // 押しっぱなしなら溜め(一閃)へ移行(SPEC 6.2: J長押し)
            this.state = 'charge';
            this.stateTime = 0;
          } else {
            this.toNeutral(input);
          }
        }
        break;
      }
      case 'slash3': {
        // 払いは振り切る(遷移表: 全て❌)。振り+後隙が明けるまで何も受け付けない
        if (this.stateTime >= t.slash3Duration + t.slash3Recovery) this.toNeutral(input);
        break;
      }
      case 'charge': {
        // 遷移表: 溜め→回避✅(溜め破棄)、ジャンプ❌、離すと発動
        if (input.dodgePressed && input.onGround) {
          this.startDodge(t, events);
          break;
        }
        if (!input.onGround) {
          this.toNeutral(input); // 足場を離れたら破棄
          break;
        }
        if (!input.slashHeld) {
          if (this.stateTime >= t.issenChargeTime) {
            this.state = 'issen';
            this.stateTime = 0;
            events.issenStarted = true;
          } else {
            this.toNeutral(input); // 溜め不足は破棄
          }
        }
        break;
      }
      case 'issen': {
        // 一閃は振り切る(遷移表: 全て❌)
        if (this.stateTime >= t.issenDuration) this.toNeutral(input);
        break;
      }
      case 'dodge': {
        // 遷移表: 回避→斬撃は終わり際0.1sから。他の割り込みは不可
        if (input.slashPressed && this.stateTime >= t.dodgeDuration - DODGE_ATTACK_WINDOW) {
          this.airSlash = false;
          this.startSlash(1, events);
          break;
        }
        if (this.stateTime >= t.dodgeDuration) this.toNeutral(input);
        break;
      }
      case 'parry': {
        // 受付0.15s(SPEC 6.2)。この間に敵の攻撃が触れれば playScene が parrySucceed を呼ぶ。
        // 何も弾けなければ空振り=硬直(リスク)
        if (this.stateTime >= PARRY_WINDOW) {
          this.state = 'parryFail';
          this.stateTime = 0;
        }
        break;
      }
      case 'parrySuccess': {
        // 遷移表: パリィ成功→斬撃(反撃派生)✅・回避✅・ジャンプ✅(ジャンプはblocksJump側)
        if (input.slashPressed) {
          this.airSlash = false;
          this.startSlash(1, events);
          break;
        }
        if (input.dodgePressed && input.onGround) {
          this.startDodge(t, events);
          break;
        }
        if (this.stateTime >= PARRY_SUCCESS_DURATION) this.toNeutral(input);
        break;
      }
      case 'parryFail': {
        // 遷移表: パリィ失敗は硬直0.4s、全て❌
        if (this.stateTime >= PARRY_FAIL_STUN) this.toNeutral(input);
        break;
      }
      case 'hurt': {
        if (this.stateTime >= t.hurtStun) this.toNeutral(input);
        break;
      }
    }
    return events;
  }

  /** パリィの構え(SPEC 6.2: 受付0.15s)。成功判定はplayScene側の接触チェックが担う */
  private startParry(events: FsmEvents): void {
    this.state = 'parry';
    this.stateTime = 0;
    this.slashBuffered = false;
    this.airSlash = false;
    events.parryStarted = true;
  }

  /** 回避開始(SPEC 6.2: 前方ステップ+無敵)。移動は描画層がfacing方向に適用する */
  private startDodge(t: Tuning, events: FsmEvents): void {
    this.state = 'dodge';
    this.stateTime = 0;
    this.slashBuffered = false;
    this.airSlash = false;
    // 回避無敵(SPEC 6.1: 0.3s)。被弾無敵が残っていれば長い方を採る
    this.invulnTimer = Math.max(this.invulnTimer, t.dodgeInvuln);
    this.invulnIsDodge = true;
    events.dodgeStarted = true;
  }

  /** 復活(Phase 1: 死亡後の自動リスタート用。残機制はPhase 2で実装) */
  reset(): void {
    this.state = 'idle';
    this.hp = MAX_HP;
    this.stateTime = 0;
    this.invulnTimer = 0;
    this.airSlashUsed = false;
    this.slashBuffered = false;
    this.airSlash = false;
  }

  /**
   * 被弾(敵との接触など)。無敵時間中を除き全状態に割り込む(SPEC 6.3)。
   * 無敵はのけぞりを覆うよう被弾の瞬間から数える(のけぞり中の連続被弾防止)。
   */
  applyHit(t: Tuning): HitResult {
    if (this.state === 'dead' || this.invulnTimer > 0) return 'ignored';
    this.hp -= 1;
    this.slashBuffered = false;
    this.stateTime = 0;
    if (this.hp <= 0) {
      this.state = 'dead';
      return 'dead';
    }
    this.state = 'hurt';
    this.invulnTimer = t.invulnTime;
    this.invulnIsDodge = false;
    return 'hurt';
  }

  /**
   * 即死(落下死など、HPを介さない死)。無敵状態でも防げない。
   * 遷移表の「被弾は全状態に割り込む」の死亡版(Phase 2 Step C: 落下死用)。
   */
  kill(): void {
    if (this.state === 'dead') return;
    this.hp = 0;
    this.state = 'dead';
    this.stateTime = 0;
    this.slashBuffered = false;
  }

  /**
   * 現在の斬撃の当たり判定(ワールド座標)。有効フレーム外なら null。
   * px,py はプレイヤー矩形の左上、w,h はその大きさ。
   */
  attackHitbox(px: number, py: number, w: number, h: number, t: Tuning): Rect | null {
    // 一閃: 発動直後から振り終わりまで、前方に長い帯の判定(貫通)
    if (this.state === 'issen') {
      if (this.stateTime < ISSEN_ACTIVE_FROM_SEC) return null;
      const c = px + w / 2;
      const fy = py + h;
      const x = this.facing === 1 ? c + ISSEN_HITBOX.x : c - ISSEN_HITBOX.x - ISSEN_HITBOX.w;
      return { x, y: fy + ISSEN_HITBOX.y, w: ISSEN_HITBOX.w, h: ISSEN_HITBOX.h };
    }
    if (!this.isSlashing()) return null;
    const dur =
      this.state === 'slash1'
        ? t.slash1Duration
        : this.state === 'slash2'
          ? t.slash2Duration
          : t.slash3Duration;
    if (this.stateTime < dur * HIT_ACTIVE_FROM || this.stateTime > dur) return null;

    const local =
      this.airSlash && this.state === 'slash1'
        ? AIR_SLASH_HITBOX
        : SLASH_HITBOXES[this.state as 'slash1' | 'slash2' | 'slash3'];
    const cx = px + w / 2;
    const feetY = py + h;
    // facing=1 なら右へ、-1 なら左へ反転(localのxは前方距離)
    const x = this.facing === 1 ? cx + local.x : cx - local.x - local.w;
    return { x, y: feetY + local.y, w: local.w, h: local.h };
  }

  private tryStartSlash(onGround: boolean, events: FsmEvents): boolean {
    if (!onGround) {
      // 遷移表: 空中は斬撃1段のみ(1回の滞空につき1回)
      if (this.airSlashUsed) return false;
      this.airSlashUsed = true;
      this.airSlash = true;
      this.startSlash(1, events);
      return true;
    }
    this.airSlash = false;
    this.startSlash(1, events);
    return true;
  }

  private startSlash(stage: 1 | 2 | 3, events: FsmEvents): void {
    this.state = stage === 1 ? 'slash1' : stage === 2 ? 'slash2' : 'slash3';
    this.stateTime = 0;
    this.slashBuffered = false;
    events.slashStarted = stage;
  }

  private toNeutral(input: FsmInput): void {
    this.state = input.onGround ? (input.moveX !== 0 ? 'run' : 'idle') : 'air';
    this.stateTime = 0;
    this.airSlash = false;
    this.slashBuffered = false;
  }
}
