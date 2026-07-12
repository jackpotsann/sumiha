// ボス「狂筆」(SPEC 6.4、v1.5.5設計を達也さん承認 2026-07-12)。純ロジック(Pixi非依存)。
// 6a=形態1「書」: 宙を舞い、空中にガイド線(薄墨の予告)→実体化する墨線で攻撃。
// 2回書くごとに床へ降りて墨を吸う(隙)。書き殴りの穂をパリィすると長めの怯み。
// 形態2「文字」・形態3「狂」は6bで拡張する(formの器だけ先に用意)。

export type BossPhase = 'entering' | 'hover' | 'writing' | 'rest' | 'stunned' | 'dying' | 'gone';
export type StrokeKind = 'horizontal' | 'vertical' | 'high' | 'wave' | 'special' | 'doom';

export interface BossStroke {
  kind: StrokeKind;
  x: number; // 判定矩形(AABB)
  y: number;
  w: number;
  h: number;
  t: number; // 経過秒(GUIDEまで予告、GUIDE〜が実体。specialは負から始めて予告を長く)
  vx?: number; // wave(地を走る墨の波)のみ: 実体化後の走行速度
  flipX?: boolean; // doomのみ: 描画の左右反転(薄れる縁を安全地帯側へ向ける)
}

export interface BossCtx {
  playerX: number;
  playerY: number;
  groundY: number;
  minX: number;
  maxX: number;
}

export const BOSS_MAX_HP = 24;
export const STROKE_GUIDE_SEC = 0.8; // 予告(薄墨)の長さ
export const STROKE_ACTIVE_SEC = 0.45; // 実体(当たり判定あり)の長さ
export const BOSS_ENTER_SEC = 1.2;
export const BOSS_REST_SEC = 2.0; // 床に降りて墨を吸う隙
export const BOSS_STUN_SEC = 2.2; // パリィ怯み
/** hoverから次の書きまで(形態1/2/3。達也さん要望 2026-07-12「間隔が早くなる」) */
export const FORM_WRITE_INTERVAL: readonly [number, number, number] = [2.4, 1.8, 1.3];
export const WAVE_ACTIVE_SEC = 2.6; // 波の実体が走り続ける時間
export const SPECIAL_EXTRA_GUIDE = 0.5; // 必殺「大払い」の追加予告(合計1.3s)
export const DOOM_EXTRA_GUIDE = 2.2; // 即死技「獄墨」の追加予告(合計3.0s。安全地帯へ走る猶予。達也さん要望 2026-07-12「猶予時間を3秒に」)
export const DOOM_GAP_W = 230; // 獄墨の安全地帯の幅
const DOOM_H = 560; // 獄墨が飲み込む高さ(ジャンプでは逃げられない)
const DOOM_GAP_DIST = 480; // 安全地帯をプレイヤーから離す距離(走らせる)
const WAVE_SPEED = 430; // 波の走行速度
const SPECIAL_LINE_ALT = 130; // 大払いの高さ(ジャンプで越える)
const WRITE_CAST_SEC = 0.7; // 書いている動作時間(この間に穂の薙ぎ判定が出る)
const SWEEP_FROM = 0.3; // 書き動作中の穂の薙ぎ判定の窓
const SWEEP_TO = 0.55;
const HOVER_SPEED = 150;
const HOVER_KEEP_DIST = 300; // プレイヤーと保つ距離
const BODY_W = 150;
const BODY_H = 230;
const HOVER_ALT = 250; // 浮遊時の体中心の高さ(地面から)
const REST_ALT = 115; // 降りた時の体中心の高さ
const BOB_AMP = 16; // 浮遊のゆらぎ
const BOB_SPEED = 2.2;
const STROKE_THICK = 40; // 墨線の判定の太さ
const STROKE_LEN_H = 560; // 横一文字の長さ
const STROKE_LEN_V = 340; // 縦の払いの長さ(地面まで)
const HIGH_LINE_ALT = 170; // 「高い横線」の高さ(ジャンプ抑止)

export class KyohitsuBoss {
  hp = BOSS_MAX_HP;
  phase: BossPhase = 'entering';
  x: number;
  yCenter: number;
  facing: 1 | -1 = -1;
  readonly strokes: BossStroke[] = [];
  private t = 0;
  private age = 0;
  private writeCount = 0;
  private nextKind = 0; // 攻撃の順繰り(h→v→high)

  constructor(x: number, groundY: number) {
    this.x = x;
    this.yCenter = groundY - HOVER_ALT;
  }

  /** 形態(SPEC: 3形態)。6aでは1のみ使用、2/3は6bで行動が変わる */
  get form(): 1 | 2 | 3 {
    if (this.hp > (BOSS_MAX_HP * 2) / 3) return 1;
    if (this.hp > BOSS_MAX_HP / 3) return 2;
    return 3;
  }

  get isGone(): boolean {
    return this.phase === 'gone';
  }

  update(dt: number, ctx: BossCtx): void {
    this.t += dt;
    this.age += dt;
    // 実体化済みの墨線も含めて時間を進める(phaseに関わらず流れる)
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i];
      s.t += dt;
      // 波は実体化後に地を走る(足元攻撃。達也さん要望 2026-07-12)
      if (s.kind === 'wave' && s.t >= STROKE_GUIDE_SEC && s.vx !== undefined) {
        s.x += s.vx * dt;
      }
      const life =
        STROKE_GUIDE_SEC + (s.kind === 'wave' ? WAVE_ACTIVE_SEC : STROKE_ACTIVE_SEC);
      const offField = s.x + s.w < ctx.minX - 200 || s.x > ctx.maxX + 200;
      if (s.t >= life || offField) this.strokes.splice(i, 1);
    }

    this.facing = ctx.playerX >= this.x ? 1 : -1;
    switch (this.phase) {
      case 'entering':
        if (this.t >= BOSS_ENTER_SEC) this.setPhase('hover');
        break;
      case 'hover': {
        // プレイヤーと一定距離を保ちながら浮遊
        const targetX = ctx.playerX - this.facing * HOVER_KEEP_DIST;
        const dx = targetX - this.x;
        const step = Math.sign(dx) * Math.min(Math.abs(dx), HOVER_SPEED * dt);
        this.x = Math.min(ctx.maxX - BODY_W / 2, Math.max(ctx.minX + BODY_W / 2, this.x + step));
        this.yCenter = ctx.groundY - HOVER_ALT + Math.sin(this.age * BOB_SPEED) * BOB_AMP;
        if (this.t >= FORM_WRITE_INTERVAL[this.form - 1]) this.setPhase('writing');
        break;
      }
      case 'writing':
        if (this.t >= WRITE_CAST_SEC) {
          // 形態3: 6回に1度は即死技「獄墨」、3回に1度は必殺「大払い」(達也さん要望 2026-07-12)
          if (this.form === 3 && this.writeCount % 6 === 5) {
            this.castDoom(ctx);
          } else if (this.form === 3 && this.writeCount % 3 === 2) {
            this.castSpecial(ctx);
          } else {
            this.castStroke(ctx);
            // 形態2以降は2本同時(達也さん要望「同時攻撃」)
            if (this.form >= 2) this.castStroke(ctx);
          }
          this.writeCount++;
          this.setPhase(this.writeCount % 2 === 0 ? 'rest' : 'hover');
        }
        break;
      case 'rest':
        // 床へ降りて墨を吸う(隙)。降下はイージング
        this.yCenter += (ctx.groundY - REST_ALT - this.yCenter) * Math.min(1, dt * 6);
        if (this.t >= BOSS_REST_SEC) this.setPhase('hover');
        break;
      case 'stunned':
        if (this.t >= BOSS_STUN_SEC) this.setPhase('hover');
        break;
      case 'dying':
        if (this.t >= 1.0) this.setPhase('gone');
        break;
      case 'gone':
        break;
    }
  }

  /** 即死技「獄墨」: 安全地帯(白い隙間)以外の全域が墨に飲まれる。
   * 安全地帯はプレイヤーから離れた場所に開く=走り込みを強いる */
  private castDoom(ctx: BossCtx): void {
    const mid = (ctx.minX + ctx.maxX) / 2;
    const gapCenter = Math.min(
      ctx.maxX - DOOM_GAP_W,
      Math.max(
        ctx.minX + DOOM_GAP_W,
        ctx.playerX + (ctx.playerX < mid ? DOOM_GAP_DIST : -DOOM_GAP_DIST),
      ),
    );
    const y = ctx.groundY - DOOM_H;
    const gap0 = gapCenter - DOOM_GAP_W / 2;
    const gap1 = gapCenter + DOOM_GAP_W / 2;
    // flipX: 画像(D-28)は「右端が薄れて途切れる墨の壁」前提。左の壁はそのまま
    // (薄い縁が安全地帯=右を向く)、右の壁は反転して薄い縁を安全地帯=左へ向ける
    this.strokes.push(
      { kind: 'doom', x: ctx.minX - 100, y, w: gap0 - (ctx.minX - 100), h: DOOM_H, t: -DOOM_EXTRA_GUIDE },
      { kind: 'doom', x: gap1, y, w: ctx.maxX + 100 - gap1, h: DOOM_H, t: -DOOM_EXTRA_GUIDE, flipX: true },
    );
  }

  /** 必殺「大払い」: 画面幅の横薙ぎ(長い予告→ジャンプで凌ぐ) */
  private castSpecial(ctx: BossCtx): void {
    this.strokes.push({
      kind: 'special',
      x: ctx.minX,
      y: ctx.groundY - SPECIAL_LINE_ALT,
      w: ctx.maxX - ctx.minX,
      h: 46,
      t: -SPECIAL_EXTRA_GUIDE,
    });
  }

  /** 空中に墨線を書く(ガイド→実体)。狙いは書いた瞬間のプレイヤー位置 */
  private castStroke(ctx: BossCtx): void {
    const kinds: StrokeKind[] = ['horizontal', 'vertical', 'wave', 'high'];
    const kind = kinds[this.nextKind % kinds.length];
    this.nextKind++;
    if (kind === 'wave') {
      // 地を走る墨の波(足元攻撃): ボスの足元からプレイヤー方向へ走る
      this.strokes.push({
        kind,
        x: this.x - 65,
        y: ctx.groundY - 58,
        w: 130,
        h: 58,
        t: 0,
        vx: (ctx.playerX >= this.x ? 1 : -1) * WAVE_SPEED,
      });
      return;
    }
    if (kind === 'horizontal') {
      // 足元の横一文字(ジャンプで回避)
      this.strokes.push({
        kind,
        x: ctx.playerX - STROKE_LEN_H / 2,
        y: ctx.groundY - STROKE_THICK - 6,
        w: STROKE_LEN_H,
        h: STROKE_THICK,
        t: 0,
      });
    } else if (kind === 'vertical') {
      // 頭上からの縦の払い(横移動で回避)
      this.strokes.push({
        kind,
        x: ctx.playerX - STROKE_THICK / 2,
        y: ctx.groundY - STROKE_LEN_V,
        w: STROKE_THICK,
        h: STROKE_LEN_V,
        t: 0,
      });
    } else {
      // 高めの横線(ジャンプ抑止。立ったままなら当たらない)
      this.strokes.push({
        kind,
        x: ctx.playerX - STROKE_LEN_H / 2,
        y: ctx.groundY - HIGH_LINE_ALT - STROKE_THICK,
        w: STROKE_LEN_H,
        h: STROKE_THICK,
        t: 0,
      });
    }
  }

  /** 実体化中(当たり判定あり)の墨線 */
  activeStrokes(): BossStroke[] {
    return this.strokes.filter(
      (s) =>
        s.t >= STROKE_GUIDE_SEC &&
        s.t < STROKE_GUIDE_SEC + (s.kind === 'wave' ? WAVE_ACTIVE_SEC : STROKE_ACTIVE_SEC),
    );
  }

  /** 本体の当たり判定(斬撃を受ける)。登場中と消滅後はなし */
  hitbox(): { x: number; y: number; w: number; h: number } | null {
    if (this.phase === 'entering' || this.phase === 'dying' || this.phase === 'gone') return null;
    return { x: this.x - BODY_W / 2, y: this.yCenter - BODY_H / 2, w: BODY_W, h: BODY_H };
  }

  /** 書き動作中の穂の薙ぎ(パリィ対象)。窓の間だけ前方に出る */
  sweepHitbox(): { x: number; y: number; w: number; h: number } | null {
    if (this.phase !== 'writing' || this.t < SWEEP_FROM || this.t > SWEEP_TO) return null;
    const w = 190;
    return {
      x: this.facing === 1 ? this.x + BODY_W / 2 - 20 : this.x - BODY_W / 2 - w + 20,
      y: this.yCenter - 90,
      w,
      h: 200,
    };
  }

  /** 斬撃を受ける。倒した瞬間はtrue */
  applyHit(damage: number): boolean {
    if (this.phase === 'entering' || this.phase === 'dying' || this.phase === 'gone') return false;
    this.hp = Math.max(0, this.hp - damage);
    if (this.hp === 0) {
      this.setPhase('dying');
      return true;
    }
    return false;
  }

  /** パリィ成立: 穂が乱れて長めの怯み(SPEC 6.4) */
  stun(): void {
    if (this.phase === 'hover' || this.phase === 'writing' || this.phase === 'rest') {
      this.setPhase('stunned');
    }
  }

  private setPhase(p: BossPhase): void {
    this.phase = p;
    this.t = 0;
  }
}
