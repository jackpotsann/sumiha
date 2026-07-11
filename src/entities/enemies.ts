// 敵ロジック(SPEC 6.4 / Phase 1: 墨足軽・飛墨)。純ロジック — Pixiに依存しない。
// 出現(0.6s)→活動→撃破(ほどけて四散)の共通ライフサイクルを持つ(SPEC 5.5)。
// 数値はPhase 1の暫定値。SPEC 6.1の調整対象ではないため定数(昇格は相談の上)。
import type { Rect } from '../core/aabb';

export type EnemyKind = 'ashigaru' | 'crow' | 'yari' | 'oni';
export type EnemyState = 'spawning' | 'active' | 'dying' | 'gone';

export const SPAWN_DURATION = 0.6; // SPEC 5.5: 雫→墨だまり→シルエット
export const DEATH_DURATION = 0.45; // ほどけて四散する時間(描画側もこの時間で崩す)

// 墨足軽(SPEC 6.4: 直進+接近で短刀を振る。接触ダメージ。3体前後で群れる)
// 判定はスプライトの見た目(高さ95px)に合わせる
const ASHIGARU = { hp: 2, speed: 60, w: 52, h: 80 };
// 攻撃サイクル: 接近→振りかぶり(予備動作)→斬りかかり(踏み込み)→隙。
// ダメージは従来どおり接触判定(踏み込みで当たりに行く)
const ASHIGARU_ATTACK = { range: 62, raise: 0.28, slash: 0.22, lunge: 150, cooldown: 0.9 };
export type AshigaruAction = 'walk' | 'raise' | 'slash' | 'cooldown';
// 竹槍兵(SPEC 6.4: 間合いを取り突き。パリィの練習相手。S2〜)
// 好みの間合いを保ち、引き絞り(読める予備動作)→鋭い突き→大きな隙、のサイクル
const YARI = { hp: 2, speed: 80, w: 50, h: 88 };
const YARI_ATTACK = {
  preferRange: 210, // 保とうとする間合い
  rangeSlack: 40, // 間合いの許容幅(±)。この帯の中では歩かない
  keepBeforeAttack: 0.5, // 間合いを保ってから突きに移るまでの溜め
  windup: 0.5, // 引き絞り(予備動作)
  thrust: 0.22, // 突き(踏み込み)
  lungeSpeed: 460, // 突きの踏み込み速度
  cooldown: 1.2, // 突き後の隙(反撃チャンス)
  spearReach: 130, // 突き中の槍判定の長さ(体の前面から)
  spearThickness: 20, // 槍判定の縦幅
  spearHeight: 0.62, // 槍の高さ(足元から体高のこの割合が判定の中心)
};
export type YariAction = 'keep' | 'windup' | 'thrust' | 'cooldown';

// 濃墨鬼(SPEC 6.4: 濃い墨塊。遅いが高HP、範囲薙ぎ払い。一閃が有効。S3〜)
// のっそり近づき、大きく振りかぶってから前方を薙ぎ払う。行動は墨足軽と同じ型
// (walk/raise/slash/cooldown)を使い、数値と「その場で振る」点だけ異なる
const ONI = { hp: 8, speed: 40, w: 100, h: 148 }; // 見た目185pxに合わせた判定(主人公より大)
const ONI_ATTACK = {
  range: 150, // この間合いで振りかぶりに入る
  windup: 0.6, // 予備動作(大きく見える=よけ時間)
  sweep: 0.25, // 薙ぎ払いの振り抜き(attackHitboxが生きる)
  cooldown: 1.4, // 大きな隙(反撃チャンス)
  reach: 165, // 薙ぎ判定の前方リーチ
  height: 135, // 薙ぎ判定の高さ(地面から。体格アップに追随)
};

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
  private action: AshigaruAction = 'walk';
  private actionTime = 0;
  private yariState: YariAction = 'keep';
  private keepTime = 0; // 間合いを保っている時間(溜まると突きへ)
  private stunTimer = 0; // 怯み(パリィ成功で付与)。正の間は行動しない
  /** 竹槍兵が今フレーム歩いたか(描画のポーズ切り替え用) */
  isStepping = false;
  /** 濃墨鬼の滴り演出の間隔管理(SPEC 5.7: 常時墨が滴り跡に染みが育つ)。playSceneが使う */
  dripTimer = 0;
  /** ホーム足場(SPEC 6.6 v1.5.2 二重ルート)。設定時はこの範囲だけを巡回し、
   * 端で引き返す(落ちない)。groundYはplaySceneがsurfaceYを渡す */
  home: { minX: number; maxX: number; surfaceY: number } | null = null;

  constructor(kind: EnemyKind, x: number, groundY: number) {
    this.kind = kind;
    if (kind === 'ashigaru') {
      this.w = ASHIGARU.w;
      this.h = ASHIGARU.h;
      this.hp = ASHIGARU.hp;
      this.y = groundY;
    } else if (kind === 'yari') {
      this.w = YARI.w;
      this.h = YARI.h;
      this.hp = YARI.hp;
      this.y = groundY;
    } else if (kind === 'oni') {
      this.w = ONI.w;
      this.h = ONI.h;
      this.hp = ONI.hp;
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
        // 怯み中(SPEC 6.2: パリィ成功で怯み+反撃確定)は行動が止まる。
        // stateはactiveのままなので斬られ判定(hitbox)は生きる=反撃できる
        if (this.stunTimer > 0) {
          this.stunTimer = Math.max(0, this.stunTimer - dt);
          break;
        }
        if (this.kind === 'ashigaru') this.updateAshigaru(dt, ctx);
        else if (this.kind === 'yari') this.updateYari(dt, ctx);
        else if (this.kind === 'oni') this.updateOni(dt, ctx);
        else this.updateCrow(dt, ctx);
        break;
      case 'dying':
        if (this.stateTime >= DEATH_DURATION) this.setState('gone');
        break;
      case 'gone':
        break;
    }
    // ホーム足場の端で引き返す(達也さん指定 2026-07-12: 塀ルートの敵は落ちてこない)
    if (this.home) {
      const half = this.w / 2;
      if (this.x < this.home.minX + half) this.x = this.home.minX + half;
      else if (this.x > this.home.maxX - half) this.x = this.home.maxX - half;
    }
  }

  /** 飛墨の飛行モード(描画がポーズを切り替えるために公開) */
  get flightMode(): CrowMode {
    return this.crowMode;
  }

  /** 近接勢(墨足軽・濃墨鬼)の行動(描画がポーズを切り替えるために公開) */
  get meleeAction(): AshigaruAction {
    return this.action;
  }

  /** 竹槍兵の行動(描画がポーズを切り替えるために公開) */
  get yariAction(): YariAction {
    return this.yariState;
  }

  /**
   * 攻撃の当たり判定(竹槍兵の突き・濃墨鬼の薙ぎ払い)。攻撃の瞬間以外・非活動中は
   * null。本体の接触判定(hitbox)とは別に重ねて使う。
   */
  attackHitbox(): Rect | null {
    if (this.state !== 'active') return null;
    if (this.kind === 'yari' && this.yariState === 'thrust') {
      const front =
        this.facing > 0 ? this.x + this.w / 2 : this.x - this.w / 2 - YARI_ATTACK.spearReach;
      const centerY = this.y - this.h * YARI_ATTACK.spearHeight;
      return {
        x: front,
        y: centerY - YARI_ATTACK.spearThickness / 2,
        w: YARI_ATTACK.spearReach,
        h: YARI_ATTACK.spearThickness,
      };
    }
    if (this.kind === 'oni' && this.action === 'slash') {
      const front =
        this.facing > 0 ? this.x + this.w * 0.2 : this.x - this.w * 0.2 - ONI_ATTACK.reach;
      return { x: front, y: this.y - ONI_ATTACK.height, w: ONI_ATTACK.reach, h: ONI_ATTACK.height };
    }
    return null;
  }

  /** 本体の当たり判定(接触ダメージ・被斬撃の両方に使う)。活動中のみ */
  hitbox(): Rect | null {
    if (this.state !== 'active') return null;
    return { x: this.x - this.w / 2, y: this.y - this.h, w: this.w, h: this.h };
  }

  /** 怯み中か(接触ダメージの無効化・描画ののけぞり表現用) */
  get isStunned(): boolean {
    return this.stunTimer > 0;
  }

  /**
   * 怯み(SPEC 6.2: パリィ成功で敵怯み+反撃確定)。行動が止まり、
   * 竹槍兵の突き・墨足軽の斬りかかりは中断される(攻撃判定も消える)。
   */
  stun(seconds: number): void {
    if (this.state !== 'active') return;
    this.stunTimer = Math.max(this.stunTimer, seconds);
    if (this.kind === 'yari' && this.yariState === 'thrust') this.setYariState('cooldown');
    if ((this.kind === 'ashigaru' || this.kind === 'oni') && this.action === 'slash') {
      this.setAction('cooldown');
    }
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
    this.actionTime += dt;
    const dx = ctx.playerX - this.x;
    if (this.action === 'walk') {
      // 直進: プレイヤーへ向かって歩き、間合いに入ったら振りかぶる
      const dir = dx >= 0 ? 1 : -1;
      this.facing = dir;
      this.x += dir * ASHIGARU.speed * dt;
      if (Math.abs(dx) < ASHIGARU_ATTACK.range) this.setAction('raise');
    } else if (this.action === 'raise') {
      // 振りかぶり(予備動作): 立ち止まる=プレイヤーが回避を読める時間
      if (this.actionTime >= ASHIGARU_ATTACK.raise) this.setAction('slash');
    } else if (this.action === 'slash') {
      // 斬りかかり: 前へ踏み込む(接触判定で当たりに行く)
      this.x += this.facing * ASHIGARU_ATTACK.lunge * dt;
      if (this.actionTime >= ASHIGARU_ATTACK.slash) this.setAction('cooldown');
    } else if (this.actionTime >= ASHIGARU_ATTACK.cooldown) {
      this.setAction('walk');
    }
    this.y = ctx.groundY;
  }

  private setAction(a: AshigaruAction): void {
    this.action = a;
    this.actionTime = 0;
  }

  private setYariState(s: YariAction): void {
    this.yariState = s;
    this.actionTime = 0;
    if (s !== 'keep') this.keepTime = 0;
  }

  private updateYari(dt: number, ctx: EnemyCtx): void {
    this.actionTime += dt;
    this.isStepping = false;
    const dx = ctx.playerX - this.x;
    if (this.yariState === 'keep') {
      // 間合い管理: 遠ければ詰め、近すぎれば下がる。帯の中では構えて溜める
      this.facing = dx >= 0 ? 1 : -1;
      const dist = Math.abs(dx);
      if (dist > YARI_ATTACK.preferRange + YARI_ATTACK.rangeSlack) {
        this.x += this.facing * YARI.speed * dt;
        this.isStepping = true;
        this.keepTime = 0;
      } else if (dist < YARI_ATTACK.preferRange - YARI_ATTACK.rangeSlack) {
        this.x -= this.facing * YARI.speed * dt;
        this.isStepping = true;
        this.keepTime = 0;
      } else {
        this.keepTime += dt;
        if (this.keepTime >= YARI_ATTACK.keepBeforeAttack) this.setYariState('windup');
      }
    } else if (this.yariState === 'windup') {
      // 引き絞り(予備動作): 立ち止まる=プレイヤーが回避を読める時間
      if (this.actionTime >= YARI_ATTACK.windup) this.setYariState('thrust');
    } else if (this.yariState === 'thrust') {
      // 突き: 前へ鋭く踏み込む(槍判定 attackHitbox が生きる)
      this.x += this.facing * YARI_ATTACK.lungeSpeed * dt;
      if (this.actionTime >= YARI_ATTACK.thrust) this.setYariState('cooldown');
    } else if (this.actionTime >= YARI_ATTACK.cooldown) {
      this.setYariState('keep');
    }
    this.y = ctx.groundY;
  }

  private updateOni(dt: number, ctx: EnemyCtx): void {
    this.actionTime += dt;
    const dx = ctx.playerX - this.x;
    if (this.action === 'walk') {
      // のっそり直進。間合いに入ったら大きく振りかぶる
      const dir = dx >= 0 ? 1 : -1;
      this.facing = dir;
      this.x += dir * ONI.speed * dt;
      if (Math.abs(dx) < ONI_ATTACK.range) this.setAction('raise');
    } else if (this.action === 'raise') {
      // 予備動作: 大きく見える=プレイヤーがよける・パリィする時間
      if (this.actionTime >= ONI_ATTACK.windup) this.setAction('slash');
    } else if (this.action === 'slash') {
      // 薙ぎ払い: その場で振り抜く(判定は attackHitbox。踏み込まない)
      if (this.actionTime >= ONI_ATTACK.sweep) this.setAction('cooldown');
    } else if (this.actionTime >= ONI_ATTACK.cooldown) {
      this.setAction('walk');
    }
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
