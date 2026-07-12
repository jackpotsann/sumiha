// パララックス背景(Phase 2 Step D、SPEC 5.4)。遠景=山霞の横タイル、中景=竹の株。
// スクロール量の計算は parallax.ts(純ロジック)に分離。
// Gemini製画像(docs/art_prompts.md D-1/D-2)が public/art/stage/ に未配置の間は
// 何も描かない(=現状の見た目のまま)。配置すると次回起動から表示される。
import { Assets, Container, Sprite, Texture, TilingSprite } from 'pixi.js';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../core/constants';
import {
  PARALLAX_FAR,
  PARALLAX_MID,
  PARALLAX_MIST,
  PARALLAX_SKY,
  decoFlipX,
  decoVariantIndex,
  evenSpotXs,
  layerShiftX,
  midPropLayerX,
} from './parallax';
import type { StageData } from './stageData';

// 視覚定数(手触り6.1の対象外)
const FAR_HEIGHT_RATIO = 0.45; // 遠景タイルの高さ(画面比)。0.55は山が高すぎた(達也さん判定 2026-07-10)
// 遠景タイルの上端(画面比)。山の量感が「地面=0〜画面上端=100 の60あたり」に来る位置
// (達也さん指定 2026-07-10)。地面y≈620なので山の中心を画面y≈250に置く
const FAR_TOP_RATIO = 0.25;
const FAR_ALPHA = 0.9;
const MID_ALPHA = 0.75; // 中墨(キャラより薄く、遠景より濃く)
const MID_ROOT_SINK = 10; // 根元を地面上面より少し下げて接地感を出す

// 中景プロップのプール(D-2竹の株+D-6賑やかし)。ステージJSONの bamboo_cluster 配置点に
// 位置由来の決定的ハッシュでどれかが出る。heightRatio は種別ごとの表示高さ(画面比)。
// 画像を足したら art-inkcut.ps1 のステージ節にも加工行を足すこと
type DecoEntry = { file: string; heightRatio: number };
const STAGE1_DECO: readonly DecoEntry[] = [
  { file: 'bamboo-mid-0.png', heightRatio: 0.5 },
  { file: 'bamboo-mid-1.png', heightRatio: 0.5 },
  // 上端が切れた竹は heightRatio>1 の「竹林の壁」として使い、切れ目を画面外に追いやる
  // (生成AIが竹全体を画角に収められない癖への対策。達也さん了承 2026-07-10)
  { file: 'bamboo-tall-0.png', heightRatio: 1.08 },
  { file: 'deco-thicket-0.png', heightRatio: 1.05 },
  { file: 'deco-thicket-1.png', heightRatio: 1.05 },
  { file: 'deco-rock-0.png', heightRatio: 0.22 },
  { file: 'deco-pagoda-0.png', heightRatio: 0.32 },
  { file: 'deco-pagoda-1.png', heightRatio: 0.38 },
  { file: 'deco-fall-0.png', heightRatio: 0.6 },
  { file: 'deco-fall-1.png', heightRatio: 0.6 },
  { file: 'deco-fall-2.png', heightRatio: 0.6 },
];
// 渓谷(S2): 滝と岩を主役に、石塔を差し込む(竹はS1の顔なので出さない)
const STAGE2_DECO: readonly DecoEntry[] = [
  { file: 'deco-fall-0.png', heightRatio: 0.62 },
  { file: 'deco-fall-1.png', heightRatio: 0.62 },
  { file: 'deco-fall-2.png', heightRatio: 0.62 },
  { file: 'deco-rock-0.png', heightRatio: 0.24 },
  { file: 'deco-pagoda-1.png', heightRatio: 0.36 },
];
// 荒寺(S3): 石塔と岩で廃墟の気配(滝・竹はS1/S2の顔なので出さない)
const STAGE3_DECO: readonly DecoEntry[] = [
  { file: 'deco-pagoda-0.png', heightRatio: 0.34 },
  { file: 'deco-pagoda-1.png', heightRatio: 0.4 },
  { file: 'deco-rock-0.png', heightRatio: 0.24 },
];
const DECO_POOLS: Record<string, readonly DecoEntry[]> = {
  stage1_bamboo: STAGE1_DECO,
  stage2_gorge: STAGE2_DECO,
  stage3_temple: STAGE3_DECO,
};
// 遠景(D-1/D-11/D-16)。ステージidで切り替え。
// 1枚なら横タイル(TilingSprite)、複数枚なら順に並べ置いて「同じ景色の繰り返し」を消す
// (達也さん指摘 2026-07-11「同じ奴が何度も来て不自然」)
const FAR_FILES: Record<string, readonly string[]> = {
  stage1_bamboo: ['bg-far.png'],
  stage2_gorge: ['bg-far2.png'],
  stage3_temple: ['bg-far3-0.png', 'bg-far3-1.png', 'bg-far3-2.png'],
  stage4_hondo: ['bg-far4.png'], // 本堂の内観(D-26)。届くまで空
};
const FAR_SEQ_OVERLAP = 140; // 並べ置きの重なり幅(縁のぼかし同士を溶かす)
// 屋内ステージ(S4本堂): 遠景は画面の高さいっぱいの「部屋」として敷き、空の雲・霧は出さない
const INDOOR_STAGES: ReadonlySet<string> = new Set(['stage4_hondo']);

// 空の雲(D-7)と霧の帯(D-6d改)。どちらもスクロールが遅い層なので、ワールド座標では
// なく「レイヤー座標」(可視範囲 = ステージ幅×係数 + 画面幅)に等間隔で置く
const SKY_CANDIDATES: readonly string[] = ['cloud-sky-0.png', 'cloud-sky-1.png', 'cloud-sky-2.png'];
// S3は足場の雲との混同を避けるため専用の雨雲(D-24)を使う(生成が届くまで空は雲なし)
const SKY_POOLS: Record<string, readonly string[]> = {
  stage3_temple: [
    'cloud-storm-0.png',
    'cloud-storm-1.png',
    'cloud-storm-2.png',
    'cloud-storm-3.png',
  ],
};
// 空全体を覆う雲の帯(達也さん指定 2026-07-12「一部置くのではなく全体を雲に」)。
// 登録があるステージはスポット配置の代わりに横タイルの曇天を敷く
const SKY_COVER: Record<string, string> = {
  stage3_temple: 'cloud-cover.png',
};
const SKY_COVER_HEIGHT_RATIO = 0.46; // 曇天の高さ(画面比)。遠景の雲頂まで雲で埋める
const SKY_COVER_ALPHA = 0.92;
const MIST_CANDIDATES: readonly string[] = [
  'mist-0.png',
  'mist-1.png',
  'mist-2.png',
  'mist-3.png',
  'mist-4.png',
  'mist-5.png',
];
const SKY_INTERVAL = 640; // 雲同士のレイヤー座標間隔
const SKY_HEIGHT_RATIO = 0.13; // 雲1つの表示高さ(画面比)
const SKY_ALPHA = 0.5;
const SKY_Y_BASE = 80; // 雲の中心Yの基準(山の上端より上の空域)
const SKY_Y_STEP = 42; // 位置ハッシュで3段に散らす
const MIST_INTERVAL = 760;
const MIST_WIDTH = 1000; // 霧の帯1枚の表示幅
const MIST_MAX_HEIGHT = 340; // 縦に大きい原本の暴れを抑える上限
const MIST_ALPHA = 0.5;
const MIST_Y_BASE = 455; // 山の裾(遠景タイル下端)と地面の間
const MIST_Y_STEP = 38;

/** 画像が無ければnull(未生成でもゲームは動かす。生成依頼は art_prompts.md 参照) */
async function tryLoad(url: string): Promise<Texture | null> {
  try {
    return await Assets.load<Texture>(url);
  } catch {
    return null; // 未生成は想定内。フォールバック(非表示)へ
  }
}

export class ParallaxView {
  readonly view = new Container();
  private readonly skyLayer = new Container(); // 最奥: 空の雲
  private readonly mistLayer = new Container(); // 遠景と中景の間: 霧の帯
  private readonly midLayer = new Container();
  private farTile: TilingSprite | null = null;
  private readonly farLayer = new Container(); // 複数枚ミックス時の遠景(並べ置き)
  private skyCover: TilingSprite | null = null; // 空全体を覆う曇天の帯(S3)
  private destroyed = false;

  constructor(stage: StageData) {
    void this.load(stage);
  }

  private async load(stage: StageData): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const decoPool = DECO_POOLS[stage.id] ?? STAGE1_DECO;
    const farFiles = FAR_FILES[stage.id] ?? FAR_FILES.stage1_bamboo;
    const skyFiles = SKY_POOLS[stage.id] ?? SKY_CANDIDATES;
    const coverFile = SKY_COVER[stage.id];
    const [farTextures, skyTextures, mistTextures, decoTextures, skyCoverTex] = await Promise.all([
      Promise.all(farFiles.map((f) => tryLoad(`${base}art/stage/${f}`))),
      Promise.all(skyFiles.map((f) => tryLoad(`${base}art/stage/${f}`))),
      Promise.all(MIST_CANDIDATES.map((f) => tryLoad(`${base}art/stage/${f}`))),
      Promise.all(decoPool.map((c) => tryLoad(`${base}art/stage/${c.file}`))),
      coverFile ? tryLoad(`${base}art/stage/${coverFile}`) : Promise.resolve(null),
    ]);
    if (this.destroyed) return;
    const fars = farTextures.filter((t): t is Texture => t !== null);
    const indoor = INDOOR_STAGES.has(stage.id);
    const far = fars.length === 1 && !indoor ? fars[0] : null;

    // 空の雲(最奥なので山より先に追加)。SKY_COVERがあるステージは
    // 空全体を覆う曇天の帯(横タイル)、それ以外はスポット配置
    if (indoor) {
      // 屋内は空を描かない
    } else if (skyCoverTex) {
      const h = LOGICAL_HEIGHT * SKY_COVER_HEIGHT_RATIO;
      this.skyCover = new TilingSprite({ texture: skyCoverTex, width: LOGICAL_WIDTH, height: h });
      const sc = h / skyCoverTex.height;
      this.skyCover.tileScale.set(sc, sc);
      this.skyCover.alpha = SKY_COVER_ALPHA;
      this.view.addChild(this.skyCover);
    } else {
      this.buildSpotSprites(this.skyLayer, skyTextures, stage.width, PARALLAX_SKY, {
        interval: SKY_INTERVAL,
        alpha: SKY_ALPHA,
        yBase: SKY_Y_BASE,
        yStep: SKY_Y_STEP,
        scaleOf: (tex) => (LOGICAL_HEIGHT * SKY_HEIGHT_RATIO) / tex.height,
      });
    }
    this.view.addChild(this.skyLayer);

    if (far) {
      const height = LOGICAL_HEIGHT * FAR_HEIGHT_RATIO;
      this.farTile = new TilingSprite({ texture: far, width: LOGICAL_WIDTH, height });
      const sc = height / far.height;
      this.farTile.tileScale.set(sc, sc);
      this.farTile.alpha = FAR_ALPHA;
      this.farTile.position.y = LOGICAL_HEIGHT * FAR_TOP_RATIO;
      this.view.addChild(this.farTile);
    } else if (fars.length >= 1) {
      // 複数枚の並べ置きミックス、または屋内(部屋の下端=地面に合わせて敷く。
      // 達也さん指定 2026-07-12「背景の一番下が地面に来るように」)
      const height = indoor ? stage.baseGroundY : LOGICAL_HEIGHT * FAR_HEIGHT_RATIO;
      const top = indoor ? 0 : LOGICAL_HEIGHT * FAR_TOP_RATIO;
      const alpha = indoor ? 1 : FAR_ALPHA;
      const span = stage.width * PARALLAX_FAR + LOGICAL_WIDTH + FAR_SEQ_OVERLAP;
      let cursor = 0;
      for (let i = 0; cursor < span; i++) {
        const tex = fars[i % fars.length];
        const s = new Sprite(tex);
        const sc = height / tex.height;
        s.scale.set(sc);
        s.alpha = alpha;
        s.position.set(cursor, top);
        this.farLayer.addChild(s);
        cursor += tex.width * sc - FAR_SEQ_OVERLAP;
      }
      this.view.addChild(this.farLayer);
    }

    // 霧の帯(山の裾と中景の間に漂わせる)。屋内は出さない
    if (!indoor)
      this.buildSpotSprites(this.mistLayer, mistTextures, stage.width, PARALLAX_MIST, {
      interval: MIST_INTERVAL,
      alpha: MIST_ALPHA,
      yBase: MIST_Y_BASE,
      yStep: MIST_Y_STEP,
      scaleOf: (tex) => Math.min(MIST_WIDTH / tex.width, MIST_MAX_HEIGHT / tex.height),
    });
    this.view.addChild(this.mistLayer);

    // 読み込めた画像だけでプールを作る(未生成分は自然に抜ける)
    const pool = decoTextures
      .map((tex, i) => (tex ? { tex, heightRatio: decoPool[i].heightRatio } : null))
      .filter((e): e is { tex: Texture; heightRatio: number } => e !== null);
    if (pool.length > 0) {
      const clusters = stage.props.filter((p) => p.type === 'bamboo_cluster');
      for (const p of clusters) {
        const entry = pool[decoVariantIndex(p.x, pool.length)];
        const s = new Sprite(entry.tex);
        s.anchor.set(0.5, 1); // 根元基準
        const sc = (LOGICAL_HEIGHT * entry.heightRatio) / entry.tex.height;
        s.scale.set(decoFlipX(p.x) ? -sc : sc, sc); // 左右反転もランダムで反復感を消す
        s.position.set(
          midPropLayerX(p.x, PARALLAX_MID, LOGICAL_WIDTH),
          stage.baseGroundY + MID_ROOT_SINK,
        );
        s.alpha = MID_ALPHA;
        this.midLayer.addChild(s);
      }
    }
    this.view.addChild(this.midLayer);
  }

  /**
   * 雲・霧のように「ステージ全域へ等間隔・ランダム見た目で散らす」層を組み立てる。
   * スクロールが遅い層はワールド座標だと画面上で潰れるため、レイヤー座標
   * (可視範囲 = ステージ幅×係数 + 画面幅)に直接置く。
   */
  private buildSpotSprites(
    layer: Container,
    textures: ReadonlyArray<Texture | null>,
    stageWidth: number,
    factor: number,
    opt: {
      interval: number;
      alpha: number;
      yBase: number;
      yStep: number;
      scaleOf: (tex: Texture) => number;
    },
  ): void {
    const pool = textures.filter((t): t is Texture => t !== null);
    if (pool.length === 0) return; // 未生成なら層ごと非表示(従来の見た目のまま)
    const span = stageWidth * factor + LOGICAL_WIDTH;
    for (const x of evenSpotXs(span, opt.interval, opt.interval / 2)) {
      const tex = pool[decoVariantIndex(x, pool.length)];
      const s = new Sprite(tex);
      s.anchor.set(0.5);
      const sc = opt.scaleOf(tex);
      s.scale.set(decoFlipX(x) ? -sc : sc, sc);
      // 高さは位置ハッシュで3段に散らして反復感を消す
      s.position.set(x, opt.yBase + opt.yStep * decoVariantIndex(x + 17, 3));
      s.alpha = opt.alpha;
      layer.addChild(s);
    }
  }

  /** カメラ位置に応じて各層をずらす(毎フレーム) */
  sync(cameraX: number): void {
    this.skyLayer.x = layerShiftX(cameraX, PARALLAX_SKY);
    if (this.skyCover) this.skyCover.tilePosition.x = layerShiftX(cameraX, PARALLAX_SKY);
    if (this.farTile) this.farTile.tilePosition.x = layerShiftX(cameraX, PARALLAX_FAR);
    this.farLayer.x = layerShiftX(cameraX, PARALLAX_FAR);
    this.mistLayer.x = layerShiftX(cameraX, PARALLAX_MIST);
    this.midLayer.x = layerShiftX(cameraX, PARALLAX_MID);
  }

  destroy(): void {
    this.destroyed = true;
    this.view.destroy({ children: true });
  }
}
