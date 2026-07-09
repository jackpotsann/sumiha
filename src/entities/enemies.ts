// 敵ロジック(SPEC 6.4 / Phase 1: 墨足軽・飛墨)。純ロジック — Pixiに依存しない。
// 出現(0.6s)→活動→撃破(ほどけて四散)の共通ライフサイクルを持つ(SPEC 5.5)。
// 数値はPhase 1の暫定値。SPEC 6.1の調整対象ではないため定数(昇格は相談の上)。
import type { Rect } from '../core/aabb';

export type EnemyKind = 'ashigaru' | 'crow';
export type EnemyState = 'spawning' | 'active' | 'dying' | 'gone';

export const SPAWN_DURATION = 0.6; // SPEC 5.5: 雫→墨だまり→シルエット
export const DEATH_DURATION = 0.45; // ほどけて四散する時間(描画側もこの時間で崩す)

// 墨足軽(SPEC 6.4: 直進、接触ダメージ。3体前後で群れる)
const ASHIGARU = { hp: 2, speed: 60, w: 44, h: 58 };
// 飛墨(SPEC 6.4: 波状飛行、急降下攻撃)
const CROW = {
  hp: 1,
  w: 44,
  h: 26,
  flySpeed: 110,
  waveAmp: 42,
  waveFreq: 2.2, // rad/s
  baseAltitude: 230, // 地面からの基準高度
  diveRangeX: 130, // この水平距離で急降下に入る
  diveSpeed: 480,
  climbSpeed: 180,
};

export interface EnemyCtx {
  playerX: number; // プレイヤー中心X
  playerY: number; // プレイヤー中心Y
  groundY: number;
}

export type CrowMode = 'fly' | 'dive' | 'climb';

/** 足元中心(x, y=接地線/飛行中心)をアンカーとする敵の共通ロジック */
export class Enemy {
  state: EnemyState = 'spawning';
  x: number;
  y: number;
  hp: number;
  facing: -1 | 1 = -1;
  age = 0; // 生成からの経過秒(描画の揺らぎにも使う)
  stateTime = 0;
  /** 同じ振りで多段ヒットしないための識別(playSceneが振りごとに更新) */
  hitBySwing = -1;
  /** 飛墨の軌跡飛沫の間隔管理(SPEC 5.7)。playSceneが使う */
  trailTimer = 0;
  readonly kind: EnemyKind;
  readonly w: number;
  readonly h: number;
  private crowMode: CrowMode = 'fly';

  constructor(kind: EnemyKind, x: number, groundY: number) {
    this.kind = kind;
    if (kind === 'ashigaru') {
      this.w = ASHIGARU.w;
      this.h = ASHIGARU.h;
      this.hp = ASHIGARU.hp;
      this.y = groundY;
    } else {
      this.w = CROW.w;
      this.h = CROW.h;
      this.hp = CROW.hp;
      this.y = groundY - CROW.baseAltitude;
    }
    this.x = x;
  }

  update(dt: number, ctx: EnemyCtx): void {
    this.age += dt;
    this.stateTime += dt;
    switch (this.state) {
      case 'spawning':
        if (this.stateTime >= SPAWN_DURATION) this.setState('active');
        break;
      case 'active':
        if (this.kind === 'ashigaru') this.updateAshigaru(dt, ctx);
        else this.updateCrow(dt, ctx);
        break;
      case 'dying':
        if (this.stateTime >= DEATH_DURATION) this.setState('gone');
        break;
      case 'gone':
        break;
    }
  }

  /** 飛墨の飛行モード(描画がポーズを切り替えるために公開) */
  get flightMode(): CrowMode {
    return this.crowMode;
  }

  /** 本体の当たり判定(接触ダメージ・被斬撃の両方に使う)。活動中のみ */
  hitbox(): Rect | null {
    if (this.state !== 'active') return null;
    return { x: this.x - this.w / 2, y: this.y - this.h, w: this.w, h: this.h };
  }

  /** 斬られた。死んだら true(撃破演出へ) */
  applyHit(damage: number): boolean {
    if (this.state !== 'active') return false;
    this.hp -= damage;
    if (this.hp <= 0) {
      this.setState('dying');
      return true;
    }
    return false;
  }

  private setState(s: EnemyState): void {
    this.state = s;
    this.stateTime = 0;
  }

  private updateAshigaru(dt: number, ctx: EnemyCtx): void {
    // 直進: プレイヤーへ向かって歩く
    const dir = ctx.playerX >= this.x ? 1 : -1;
    this.facing = dir;
    this.x += dir * ASHIGARU.speed * dt;
    this.y = ctx.groundY;
  }

  private updateCrow(dt: number, ctx: EnemyCtx): void {
    const baseY = ctx.groundY - CROW.baseAltitude;
    if (this.crowMode === 'fly') {
      const dir = ctx.playerX >= this.x ? 1 : -1;
      this.facing = dir;
      this.x += dir * CROW.flySpeed * dt;
      // 波状飛行(SPEC 6.4)
      this.y = baseY + Math.sin(this.age * CROW.waveFreq) * CROW.waveAmp;
      if (Math.abs(ctx.playerX - this.x) < CROW.diveRangeX && ctx.playerY > this.y) {
        this.crowMode = 'dive';
      }
    } else if (this.crowMode === 'dive') {
      // 急降下: プレイヤーのいる方向へ斜めに突っ込む
      const dir = ctx.playerX >= this.x ? 1 : -1;
      this.facing = dir;
      this.x += dir * CROW.flySpeed * 1.4 * dt;
      this.y += CROW.diveSpeed * dt;
      if (this.y >= ctx.groundY - this.h / 2) this.crowMode = 'climb';
    } else {
      // 上昇して基準高度へ戻ったら波状飛行を再開
      this.y -= CROW.climbSpeed * dt;
      if (this.y <= baseY) this.crowMode = 'fly';
    }
  }
}
