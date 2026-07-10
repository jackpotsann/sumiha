// HP「正」HUD(SPEC 7)。左上に「正」を書き順どおり5画で描き、被弾すると
// 最後の一画が朱く弾けて消える。復活(HP全快)時は一画ずつ書き直される。
// 文字はGemini製の1枚(D-8)をパイプラインで5画+朱色版に分割した画像を使い、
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

// 画像版(sei-*.png)の各画の占有範囲(出力キャンバスに対する割合、ピクセル実測)。
// 書き直しアニメのマスク掃引(dir方向)と朱の飛沫の中心に使う
const IMG_RECTS: ReadonlyArray<{
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  dir: 'h' | 'v';
}> = [
  { u0: 0.22, u1: 0.81, v0: 0.1, v1: 0.29, dir: 'h' },
  { u0: 0.41, u1: 0.64, v0: 0.27, v1: 0.75, dir: 'v' },
  { u0: 0.62, u1: 0.79, v0: 0.41, v1: 0.55, dir: 'h' },
  { u0: 0.23, u1: 0.39, v0: 0.44, v1: 0.75, dir: 'v' },
  { u0: 0.13, u1: 0.91, v0: 0.7, v1: 0.9, dir: 'h' },
];

// 視覚定数(手触り6.1の対象外)
const SEI_X = 22; // 画像版「正」の左上
const SEI_Y = 8;
const SEI_H = 70; // 画像版の表示高さ
const STROKE_WIDTH = 7; // 仮表示の筆幅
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

/** 黒画の共通インターフェース(仮表示=筆致 / 本表示=分割画像) */
interface StrokeVisual {
  view: Container;
  setProgress(progress: number): void;
}

/** 画像1画ぶん。書き直しはマスク矩形を書き進む方向へ掃引して表現する */
class SpriteStroke implements StrokeVisual {
  readonly view = new Container();
  private readonly maskG = new Graphics();
  private readonly rect: { x: number; y: number; w: number; h: number };
  private lastP = -1;

  constructor(
    tex: Texture,
    imgRect: (typeof IMG_RECTS)[number],
    private readonly dir: 'h' | 'v',
    scale: number,
  ) {
    const s = new Sprite(tex);
    s.scale.set(scale);
    this.rect = {
      x: imgRect.u0 * tex.width * scale,
      y: imgRect.v0 * tex.height * scale,
      w: (imgRect.u1 - imgRect.u0) * tex.width * scale,
      h: (imgRect.v1 - imgRect.v0) * tex.height * scale,
    };
    s.mask = this.maskG;
    this.view.addChild(s, this.maskG);
    this.setProgress(1);
  }

  setProgress(progress: number): void {
    const p = Math.min(1, Math.max(0, progress));
    if (p === this.lastP) return;
    this.lastP = p;
    this.maskG.clear();
    const r = this.rect;
    if (p <= 0) return;
    if (this.dir === 'h') this.maskG.rect(r.x, r.y, r.w * p, r.h).fill(0xffffff);
    else this.maskG.rect(r.x, r.y, r.w, r.h * p).fill(0xffffff);
  }
}

export class HpSeiHud {
  readonly view = new Container();
  private black: StrokeVisual[] = [];
  private red: Array<{ view: Container }> = [];
  private centers: Array<{ x: number; y: number }> = [];
  private readonly burstFx = new Graphics();
  private readonly bursts: Burst[] = [];
  private readonly redTimers: number[] = new Array<number>(MAX_HP).fill(-1); // 負=非表示
  private rewriteT = -1; // 負=書き直し中でない
  private lastHp = MAX_HP; // 画像ロード完了時に表示を引き継ぐ
  private destroyed = false;

  constructor() {
    this.buildBrushFallback();
    this.view.addChild(this.burstFx);
    void this.loadImages();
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
      this.black.push(black);
      this.red.push(red);
      this.view.addChild(black.view, red.view);
      const mx = (def.pts[0][0] + def.pts[def.pts.length - 1][0]) / 2;
      const my = (def.pts[0][1] + def.pts[def.pts.length - 1][1]) / 2;
      this.centers.push({ x: mx, y: my });
    }
  }

  /** Gemini製「正」(D-8)の分割画像。読めなければ仮表示のまま動く */
  private async loadImages(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const load = async (url: string): Promise<Texture | null> => {
      try {
        return await Assets.load<Texture>(url);
      } catch {
        return null; // 未生成は想定内。仮表示フォールバックへ
      }
    };
    const textures = await Promise.all([
      ...IMG_RECTS.map((_, i) => load(`${base}art/ui/sei-${i}.png`)),
      ...IMG_RECTS.map((_, i) => load(`${base}art/ui/sei-red-${i}.png`)),
    ]);
    if (this.destroyed || textures.some((t) => t === null)) return;
    const loaded = textures as Texture[];

    // 仮表示を捨てて画像に差し替え、現在のHP表示を引き継ぐ
    for (const b of this.black) b.view.destroy({ children: true });
    for (const r of this.red) r.view.destroy({ children: true });
    this.black = [];
    this.red = [];
    this.centers = [];
    const scale = SEI_H / loaded[0].height;
    for (let i = 0; i < MAX_HP; i++) {
      const rect = IMG_RECTS[i];
      const black = new SpriteStroke(loaded[i], rect, rect.dir, scale);
      black.view.position.set(SEI_X, SEI_Y);
      const redSprite = new Sprite(loaded[MAX_HP + i]);
      redSprite.scale.set(scale);
      const red = new Container();
      red.addChild(redSprite);
      red.position.set(SEI_X, SEI_Y);
      red.visible = false;
      this.black.push(black);
      this.red.push({ view: red });
      this.view.addChild(black.view, red);
      this.centers.push({
        x: SEI_X + ((rect.u0 + rect.u1) / 2) * loaded[i].width * scale,
        y: SEI_Y + ((rect.v0 + rect.v1) / 2) * loaded[i].height * scale,
      });
    }
    this.view.addChild(this.burstFx); // 飛沫は最前面に戻す
    this.set(this.lastHp);
  }

  /** 即時反映(開始時・即死時用)。アニメはすべて打ち切る */
  set(hp: number): void {
    this.lastHp = hp;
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
    this.lastHp = hp;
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
    this.lastHp = MAX_HP;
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
    this.destroyed = true;
    // 各画のviewはthis.viewの子なので、まとめて破棄される
    this.view.destroy({ children: true });
  }
}
