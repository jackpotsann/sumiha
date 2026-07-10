// HP「正」HUD(SPEC 7)。左上に「正」を描き、被弾すると最後の一画が
// 朱く弾けて消える。復活(HP全快)時は字全体が一斉にふっと書き戻る(v1.3.6)。
// 文字はGemini製グリッド(D-8改)の完成コマ1枚を書き順5画に分割した画像を重ねる。
// 全状態が同一ピクセル由来なので、画が消えても残る字は動かない(状態スワップは
// コマ間の筆形差でずれたため廃止)。未配置の間は筆致システムの仮表示で動く。
// HPの値はFSM(playerFsm.hp)が唯一の正。灯籠タッチでは回復しない(達也さん判断A)。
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

// 画像版: 各画の重心(キャンバスに対する割合)。SplitSeiの実測値。朱の飛沫の発生位置
const IMG_CENTERS: ReadonlyArray<{ u: number; v: number }> = [
  { u: 0.512, v: 0.228 }, // ①上の横画
  { u: 0.526, v: 0.485 }, // ②中央の縦画
  { u: 0.677, v: 0.467 }, // ③中の短い横画
  { u: 0.34, v: 0.553 }, // ④左の短い縦画
  { u: 0.511, v: 0.746 }, // ⑤下の横画
];

// 視覚定数(手触り6.1の対象外)
const SEI_X = 14; // 画像版キャンバスの左上(キャンバス自体に余白があるぶん内側に寄せる)
const SEI_Y = 2;
const SEI_H = 72; // 画像版キャンバスの表示高さ
const STROKE_WIDTH = 7; // 仮表示の筆幅
const RED_FLASH_SEC = 0.4; // 失った一画が朱く見えている時間
const BURST_COUNT = 6; // 朱の飛沫の粒数
const BURST_SEC = 0.45;
const BURST_SPEED = 90;
const REWRITE_FADE_SEC = 0.3; // 復活: 字全体が一斉にふっと書き戻る時間(SPEC 7 v1.3.6)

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
  // 画像版(画数スプライト合成)。空の間は仮表示で動く
  private imgStrokes: Sprite[] = [];
  private imgReds: Sprite[] = [];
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
      this.brushBlack.push(black);
      this.brushRed.push(red);
      this.view.addChild(black.view, red.view);
      const mx = (def.pts[0][0] + def.pts[def.pts.length - 1][0]) / 2;
      const my = (def.pts[0][1] + def.pts[def.pts.length - 1][1]) / 2;
      this.centers.push({ x: mx, y: my });
    }
  }

  /** Gemini製「正」(D-8改)の画数分割画像。読めなければ仮表示のまま動く */
  private async loadImages(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const load = async (url: string): Promise<Texture | null> => {
      try {
        return await Assets.load<Texture>(url);
      } catch {
        return null; // 未生成は想定内。仮表示フォールバックへ
      }
    };
    const blacks = await Promise.all(
      Array.from({ length: MAX_HP }, (_, i) => load(`${base}art/ui/sei-${i}.png`)),
    );
    const reds = await Promise.all(
      Array.from({ length: MAX_HP }, (_, i) => load(`${base}art/ui/sei-red-${i}.png`)),
    );
    if (this.destroyed || blacks.some((t) => !t) || reds.some((t) => !t)) return;

    // 仮表示を捨てて画像に差し替え、現在のHP表示を引き継ぐ
    for (const b of this.brushBlack) b.view.destroy({ children: true });
    for (const r of this.brushRed) r.view.destroy({ children: true });
    this.brushBlack = [];
    this.brushRed = [];
    this.centers = [];
    const scale = SEI_H / (blacks[0] as Texture).height;
    for (let i = 0; i < MAX_HP; i++) {
      const s = new Sprite(blacks[i] as Texture);
      s.scale.set(scale);
      s.position.set(SEI_X, SEI_Y);
      this.imgStrokes.push(s);
      this.view.addChild(s);
      const c = IMG_CENTERS[i];
      this.centers.push({
        x: SEI_X + c.u * s.texture.width * scale,
        y: SEI_Y + c.v * s.texture.height * scale,
      });
    }
    for (let i = 0; i < MAX_HP; i++) {
      const r = new Sprite(reds[i] as Texture);
      r.scale.set(scale);
      r.position.set(SEI_X, SEI_Y);
      r.visible = false;
      this.imgReds.push(r);
      this.view.addChild(r); // 朱は黒の上に重ねる
    }
    this.view.addChild(this.burstFx); // 飛沫は最前面に戻す
    this.set(this.lastHp);
  }

  /** 現在のHPぶんの黒画を即時反映する(共通処理) */
  private applyHp(hp: number): void {
    if (this.imgStrokes.length > 0) {
      for (let i = 0; i < MAX_HP; i++) this.imgStrokes[i].visible = i < hp;
      return;
    }
    for (let i = 0; i < MAX_HP; i++) {
      this.brushBlack[i].setProgress(1);
      this.brushBlack[i].view.visible = i < hp;
    }
  }

  /** 黒画全体の不透明度(復活のふっと書き戻るフェードに使う) */
  private setCharAlpha(alpha: number): void {
    if (this.imgStrokes.length > 0) {
      for (const s of this.imgStrokes) s.alpha = alpha;
      return;
    }
    for (const b of this.brushBlack) b.view.alpha = alpha;
  }

  /** 失った一画の朱の表示対象(画像版=朱スプライト、仮表示=朱の筆致) */
  private redViewAt(i: number): Container | Sprite | undefined {
    return this.imgReds.length > 0 ? this.imgReds[i] : this.brushRed[i]?.view;
  }

  /** 即時反映(開始時・即死時用)。アニメはすべて打ち切る */
  set(hp: number): void {
    this.lastHp = hp;
    this.rewriteT = -1;
    this.bursts.length = 0;
    this.burstFx.clear();
    this.redTimers.fill(-1);
    for (let i = 0; i < MAX_HP; i++) {
      const r = this.redViewAt(i);
      if (r) r.visible = false;
    }
    this.setCharAlpha(1);
    this.applyHp(hp);
  }

  /** 被弾: 失った一画(=減少後hpの位置)が朱く弾けて消える。hpは減少後の値 */
  onDamaged(hp: number): void {
    this.lastHp = hp;
    this.rewriteT = -1; // 書き直し中の被弾は打ち切って現状のhpを正とする
    this.setCharAlpha(1);
    this.applyHp(hp);
    if (hp < 0 || hp >= MAX_HP) return;
    this.redTimers[hp] = 0;
    const r = this.redViewAt(hp);
    if (r) {
      r.visible = true;
      r.alpha = 1;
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

  /** 復活(HP全快): 字全体が一斉にふっと書き戻る(SPEC 7 v1.3.6) */
  rewrite(): void {
    this.lastHp = MAX_HP;
    this.rewriteT = 0;
    this.applyHp(MAX_HP);
    this.setCharAlpha(0); // syncのフェードで一斉に浮かび上がる
  }

  /** アニメの進行(毎フレーム) */
  sync(dt: number): void {
    // 朱の残像: 薄れて消える
    for (let i = 0; i < MAX_HP; i++) {
      if (this.redTimers[i] < 0) continue;
      this.redTimers[i] += dt;
      const p = this.redTimers[i] / RED_FLASH_SEC;
      const target = this.redViewAt(i);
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

    // 復活の書き戻り: 全画が一斉にふっと浮かび上がる(SPEC 7 v1.3.6)
    if (this.rewriteT >= 0) {
      this.rewriteT += dt;
      const alpha = Math.min(1, this.rewriteT / REWRITE_FADE_SEC);
      this.setCharAlpha(alpha);
      if (alpha >= 1) this.rewriteT = -1;
    }
  }

  destroy(): void {
    this.destroyed = true;
    // 各表示はthis.viewの子なので、まとめて破棄される
    this.view.destroy({ children: true });
  }
}
