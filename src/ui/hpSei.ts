// HP「正」HUD(SPEC 7)。左上に「正」を書き順どおり5画の筆致で描き、
// 被弾すると最後の一画が朱く弾けて消える。復活(HP全快)時は一画ずつ
// 書き直される。HPの値はFSM(playerFsm.hp)が唯一の正で、ここは表示のみ。
// 灯籠タッチでは回復しない(SPEC 6.5を正とする。達也さん判断A 2026-07-10)。
import { Container, Graphics } from 'pixi.js';
import { COLOR_SHU } from '../core/constants';
import { MAX_HP } from '../entities/playerFsm';
import { BrushStrokeView } from '../ink/brushRender';
import { buildStroke } from '../ink/brushStroke';

// 「正」の5画(書き順)。左上セーフエリア内の約70×60pxに収める
const STROKE_DEFS: ReadonlyArray<{ pts: ReadonlyArray<readonly [number, number]>; seed: number }> =
  [
    { pts: [[28, 22], [92, 22]], seed: 21 }, // ①上の横画
    { pts: [[60, 26], [60, 74]], seed: 22 }, // ②中央の縦画
    { pts: [[62, 48], [90, 48]], seed: 23 }, // ③中の短い横画
    { pts: [[38, 44], [38, 74]], seed: 24 }, // ④左の短い縦画
    { pts: [[26, 76], [94, 76]], seed: 25 }, // ⑤下の横画
  ];

// 視覚定数(手触り6.1の対象外)
const STROKE_WIDTH = 7;
const RED_FLASH_SEC = 0.4; // 失った一画が朱く見えている時間
const BURST_COUNT = 6; // 朱の飛沫の粒数
const BURST_SEC = 0.45;
const BURST_SPEED = 90;
const REWRITE_STROKE_SEC = 0.12; // 一画を書く時間
const REWRITE_GAP_SEC = 0.14; // 次の画を書き始めるまでの間隔

interface Burst {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
}

export class HpSeiHud {
  readonly view = new Container();
  private readonly black: BrushStrokeView[] = [];
  private readonly red: BrushStrokeView[] = [];
  private readonly centers: Array<{ x: number; y: number }> = [];
  private readonly burstFx = new Graphics();
  private readonly bursts: Burst[] = [];
  private readonly redTimers: number[] = new Array<number>(MAX_HP).fill(-1); // 負=非表示
  private rewriteT = -1; // 負=書き直し中でない

  constructor() {
    for (const def of STROKE_DEFS) {
      const geo = buildStroke(
        def.pts.map(([x, y]) => ({ x, y })),
        {
          seed: def.seed,
          baseWidth: STROKE_WIDTH,
          entry: 'sharp',
          exit: 'tome',
          scratchiness: 0.35,
          wobble: 0.35,
          samples: 24,
        },
      );
      // HUDサイズではにじみ層は潰れるため省略
      const black = new BrushStrokeView(geo, { nijimi: false });
      const red = new BrushStrokeView(geo, { color: COLOR_SHU, nijimi: false });
      red.view.visible = false;
      this.black.push(black);
      this.red.push(red);
      this.view.addChild(black.view, red.view);
      const mx = (def.pts[0][0] + def.pts[def.pts.length - 1][0]) / 2;
      const my = (def.pts[0][1] + def.pts[def.pts.length - 1][1]) / 2;
      this.centers.push({ x: mx, y: my });
    }
    this.view.addChild(this.burstFx);
  }

  /** 即時反映(開始時・即死時用)。アニメはすべて打ち切る */
  set(hp: number): void {
    this.rewriteT = -1;
    this.bursts.length = 0;
    this.burstFx.clear();
    for (let i = 0; i < MAX_HP; i++) {
      this.redTimers[i] = -1;
      this.red[i].view.visible = false;
      this.black[i].setProgress(1);
      this.black[i].view.visible = i < hp;
    }
  }

  /** 被弾: 失った一画(=減少後hpの位置)が朱く弾けて消える。hpは減少後の値 */
  onDamaged(hp: number): void {
    this.rewriteT = -1; // 書き直し中の被弾は打ち切って現状のhpを正とする
    for (let i = 0; i < MAX_HP; i++) {
      this.black[i].setProgress(1);
      this.black[i].view.visible = i < hp;
    }
    if (hp < 0 || hp >= MAX_HP) return;
    this.redTimers[hp] = 0;
    this.red[hp].view.visible = true;
    this.red[hp].view.alpha = 1;
    const c = this.centers[hp];
    for (let i = 0; i < BURST_COUNT; i++) {
      const ang = (i / BURST_COUNT) * Math.PI * 2 + 0.6;
      this.bursts.push({
        x: c.x,
        y: c.y,
        vx: Math.cos(ang) * BURST_SPEED * (0.7 + (i % 3) * 0.25),
        vy: Math.sin(ang) * BURST_SPEED * 0.8 - 30,
        t: 0,
      });
    }
  }

  /** 復活(HP全快): 一画ずつ書き直される(SPEC 7) */
  rewrite(): void {
    this.rewriteT = 0;
    for (const b of this.black) {
      b.view.visible = false;
      b.setProgress(0);
    }
  }

  /** アニメの進行(毎フレーム) */
  sync(dt: number): void {
    // 朱の残像: 薄れて消える
    for (let i = 0; i < MAX_HP; i++) {
      if (this.redTimers[i] < 0) continue;
      this.redTimers[i] += dt;
      const p = this.redTimers[i] / RED_FLASH_SEC;
      if (p >= 1) {
        this.redTimers[i] = -1;
        this.red[i].view.visible = false;
      } else {
        this.red[i].view.alpha = 1 - p;
      }
    }

    // 朱の飛沫: 弧を描いて散り、薄れて消える
    this.burstFx.clear();
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.t += dt;
      if (b.t >= BURST_SEC) {
        this.bursts.splice(i, 1);
        continue;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.vy += 360 * dt; // 軽い重力
      const fade = 1 - b.t / BURST_SEC;
      this.burstFx.circle(b.x, b.y, 2.4 * fade + 0.6).fill({ color: COLOR_SHU, alpha: fade });
    }

    // 書き直し: 一画ずつ順に書く
    if (this.rewriteT >= 0) {
      this.rewriteT += dt;
      let allDone = true;
      for (let i = 0; i < MAX_HP; i++) {
        const p = (this.rewriteT - i * REWRITE_GAP_SEC) / REWRITE_STROKE_SEC;
        const clamped = Math.min(1, Math.max(0, p));
        this.black[i].view.visible = clamped > 0.02;
        this.black[i].setProgress(clamped);
        if (clamped < 1) allDone = false;
      }
      if (allDone) this.rewriteT = -1;
    }
  }

  destroy(): void {
    // BrushStrokeViewのviewはthis.viewの子なので、まとめて破棄される
    this.view.destroy({ children: true });
  }
}
