// HP「正」HUD(SPEC 7)。左上に「正」を描き、被弾すると最後の一画が
// 朱く弾けて消える。復活(HP全快)時は一画ずつ書き直される。
// 文字はGemini製の書き順グリッド(D-8改)をパイプラインで分割した
// 「状態画像」(1画〜5画の累積)をHPに応じて差し替える方式。
// 朱の弾けは隣り合う状態の差分画像(=その被弾で消えた一画)を重ねる。
// 未配置の間は筆致システムの仮表示で動く。HPの値はFSM(playerFsm.hp)が唯一の正。
// 灯籠タッチでは回復しない(SPEC 6.5を正とする。達也さん判断A 2026-07-10)。
import { Assets, Container, Graphics, Sprite } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { COLOR_SHU } from '../core/constants';
import { MAX_HP } from '../entities/playerFsm';
import { BrushStrokeView } from '../ink/brushRender';
import { buildStroke } from '../ink/brushStroke';

// 「正」の5画(書き順)。仮表示用の制御点(左上セーフエリア内の約70×60px)
const STROKE_DEFS: ReadonlyArray<{ pts: ReadonlyArray<readonly [number, number]>; seed: number }> =
  [
    { pts: [[28, 22], [92, 22]], seed: 21 }, // ①上の横画
    { pts: [[60, 26], [60, 74]], seed: 22 }, // ②中央の縦画
    { pts: [[62, 48], [90, 48]], seed: 23 }, // ③中の短い横画
    { pts: [[38, 44], [38, 74]], seed: 24 }, // ④左の短い縦画
    { pts: [[26, 76], [94, 76]], seed: 25 }, // ⑤下の横画
  ];

// 画像版: 失った一画の中心(パネルに対する割合)。朱の飛沫の発生位置。
// 0〜2,4はSplitSeiStatesの差分重心の実測値、3はゴースト混入のため目視補正
const IMG_CENTERS: ReadonlyArray<{ u: number; v: number }> = [
  { u: 0.45, v: 0.22 }, // ①上の横画
  { u: 0.52, v: 0.45 }, // ②中央の縦画
  { u: 0.65, v: 0.44 }, // ③中の短い横画
  { u: 0.3, v: 0.62 }, // ④左の短い縦画
  { u: 0.53, v: 0.71 }, // ⑤下の横画
];

// 視覚定数(手触り6.1の対象外)
const SEI_X = 14; // 画像版パネルの左上(パネル自体に余白があるぶん内側に寄せる)
const SEI_Y = 2;
const SEI_H = 72; // 画像版パネルの表示高さ
const STROKE_WIDTH = 7; // 仮表示の筆幅
const RED_FLASH_SEC = 0.4; // 失った一画が朱く見えている時間
const BURST_COUNT = 6; // 朱の飛沫の粒数
const BURST_SEC = 0.45;
const BURST_SPEED = 90;
const REWRITE_STROKE_SEC = 0.12; // 仮表示: 一画を書く時間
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
  // 仮表示(筆致)。画像ロード後は破棄して空になる
  private brushBlack: BrushStrokeView[] = [];
  private brushRed: BrushStrokeView[] = [];
  private readonly redTimers: number[] = new Array<number>(MAX_HP).fill(-1); // 負=非表示
  // 画像版(状態スワップ)。nullの間は仮表示で動く
  private stateSprite: Sprite | null = null;
  private redSprite: Sprite | null = null;
  private stateTex: Texture[] = []; // [1..MAX_HP]が有効
  private redTex: Texture[] = []; // [0..MAX_HP-1]
  private centers: Array<{ x: number; y: number }> = [];
  private readonly burstFx = new Graphics();
  private readonly bursts: Burst[] = [];
  private rewriteT = -1; // 負=書き直し中でない
  private lastHp = MAX_HP; // 画像ロード完了時に表示を引き継ぐ
  private destroyed = false;

  constructor() {
    this.buildBrushFallback();
    this.view.addChild(this.burstFx);
    void this.loadImages();
  }

  private get useImages(): boolean {
    return this.stateSprite !== null;
  }

  /** 仮表示: 筆致システムで「正」を組む(画像が読めたら差し替わる) */
  private buildBrushFallback(): void {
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
      this.brushBlack.push(black);
      this.brushRed.push(red);
      this.view.addChild(black.view, red.view);
      const mx = (def.pts[0][0] + def.pts[def.pts.length - 1][0]) / 2;
      const my = (def.pts[0][1] + def.pts[def.pts.length - 1][1]) / 2;
      this.centers.push({ x: mx, y: my });
    }
  }

  /** Gemini製の書き順グリッド(D-8改)の分割画像。読めなければ仮表示のまま動く */
  private async loadImages(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const load = async (url: string): Promise<Texture | null> => {
      try {
        return await Assets.load<Texture>(url);
      } catch {
        return null; // 未生成は想定内。仮表示フォールバックへ
      }
    };
    const states = await Promise.all(
      Array.from({ length: MAX_HP }, (_, i) => load(`${base}art/ui/sei-state-${i + 1}.png`)),
    );
    const reds = await Promise.all(
      Array.from({ length: MAX_HP }, (_, i) => load(`${base}art/ui/sei-red-${i}.png`)),
    );
    if (this.destroyed || states.some((t) => !t) || reds.some((t) => !t)) return;

    // 仮表示を捨てて画像に差し替え、現在のHP表示を引き継ぐ
    for (const b of this.brushBlack) b.view.destroy({ children: true });
    for (const r of this.brushRed) r.view.destroy({ children: true });
    this.brushBlack = [];
    this.brushRed = [];
    this.stateTex = [null as unknown as Texture, ...(states as Texture[])]; // [1..5]で引く
    this.redTex = reds as Texture[];
    const full = this.stateTex[MAX_HP];
    const scale = SEI_H / full.height;
    this.stateSprite = new Sprite(full);
    this.stateSprite.scale.set(scale);
    this.stateSprite.position.set(SEI_X, SEI_Y);
    this.redSprite = new Sprite(this.redTex[0]);
    this.redSprite.scale.set(scale);
    this.redSprite.position.set(SEI_X, SEI_Y);
    this.redSprite.visible = false;
    this.view.addChild(this.stateSprite, this.redSprite);
    this.view.addChild(this.burstFx); // 飛沫は最前面に戻す
    this.centers = IMG_CENTERS.map((c) => ({
      x: SEI_X + c.u * full.width * scale,
      y: SEI_Y + c.v * full.height * scale,
    }));
    this.set(this.lastHp);
  }

  /** 現在のHPぶんの黒画を即時反映する(共通処理) */
  private applyHp(hp: number): void {
    if (this.stateSprite) {
      this.stateSprite.visible = hp > 0;
      if (hp > 0) this.stateSprite.texture = this.stateTex[Math.min(MAX_HP, hp)];
      return;
    }
    for (let i = 0; i < MAX_HP; i++) {
      this.brushBlack[i].setProgress(1);
      this.brushBlack[i].view.visible = i < hp;
    }
  }

  /** 即時反映(開始時・即死時用)。アニメはすべて打ち切る */
  set(hp: number): void {
    this.lastHp = hp;
    this.rewriteT = -1;
    this.bursts.length = 0;
    this.burstFx.clear();
    this.redTimers.fill(-1);
    if (this.redSprite) this.redSprite.visible = false;
    for (const r of this.brushRed) r.view.visible = false;
    this.applyHp(hp);
  }

  /** 被弾: 失った一画(=減少後hpの位置)が朱く弾けて消える。hpは減少後の値 */
  onDamaged(hp: number): void {
    this.lastHp = hp;
    this.rewriteT = -1; // 書き直し中の被弾は打ち切って現状のhpを正とする
    this.applyHp(hp);
    if (hp < 0 || hp >= MAX_HP) return;
    this.redTimers[hp] = 0;
    if (this.redSprite) {
      this.redSprite.texture = this.redTex[hp];
      this.redSprite.visible = true;
      this.redSprite.alpha = 1;
    } else {
      this.brushRed[hp].view.visible = true;
      this.brushRed[hp].view.alpha = 1;
    }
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
    this.lastHp = MAX_HP;
    this.rewriteT = 0;
    if (this.stateSprite) {
      this.stateSprite.visible = false; // 0画から書き始める
      return;
    }
    for (const b of this.brushBlack) {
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
      const target = this.redSprite ?? this.brushRed[i]?.view;
      if (p >= 1) {
        this.redTimers[i] = -1;
        if (target) target.visible = false;
      } else if (target) {
        target.alpha = 1 - p;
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
      if (this.useImages) {
        // 状態画像をコマ送り(1画→5画)
        const idx = Math.floor(this.rewriteT / REWRITE_GAP_SEC) + 1;
        this.applyHp(Math.min(MAX_HP, idx));
        if (idx >= MAX_HP) this.rewriteT = -1;
      } else {
        let allDone = true;
        for (let i = 0; i < MAX_HP; i++) {
          const p = (this.rewriteT - i * REWRITE_GAP_SEC) / REWRITE_STROKE_SEC;
          const clamped = Math.min(1, Math.max(0, p));
          this.brushBlack[i].view.visible = clamped > 0.02;
          this.brushBlack[i].setProgress(clamped);
          if (clamped < 1) allDone = false;
        }
        if (allDone) this.rewriteT = -1;
      }
    }
  }

  destroy(): void {
    this.destroyed = true;
    // 各表示はthis.viewの子なので、まとめて破棄される
    this.view.destroy({ children: true });
  }
}
