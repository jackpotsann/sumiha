// パララックス背景(Phase 2 Step D、SPEC 5.4)。遠景=山霞の横タイル、中景=竹の株。
// スクロール量の計算は parallax.ts(純ロジック)に分離。
// Gemini製画像(docs/art_prompts.md D-1/D-2)が public/art/stage/ に未配置の間は
// 何も描かない(=現状の見た目のまま)。配置すると次回起動から表示される。
import { Assets, Container, Sprite, Texture, TilingSprite } from 'pixi.js';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../core/constants';
import {
  PARALLAX_FAR,
  PARALLAX_MID,
  decoFlipX,
  decoVariantIndex,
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
const DECO_CANDIDATES: ReadonlyArray<{ file: string; heightRatio: number }> = [
  { file: 'bamboo-mid-0.png', heightRatio: 0.5 },
  { file: 'bamboo-mid-1.png', heightRatio: 0.5 },
  // deco-thicket-0/1 は竹が画像上端で切れていて不格好なため除外(D-6a改で再生成待ち)
  { file: 'deco-rock-0.png', heightRatio: 0.22 },
  { file: 'deco-pagoda-0.png', heightRatio: 0.32 },
  { file: 'deco-pagoda-1.png', heightRatio: 0.38 },
  { file: 'deco-fall-0.png', heightRatio: 0.6 },
  { file: 'deco-fall-1.png', heightRatio: 0.6 },
  { file: 'deco-fall-2.png', heightRatio: 0.6 },
];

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
  private readonly midLayer = new Container();
  private farTile: TilingSprite | null = null;
  private destroyed = false;

  constructor(stage: StageData) {
    void this.load(stage);
  }

  private async load(stage: StageData): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const [far, ...decoTextures] = await Promise.all([
      tryLoad(`${base}art/stage/bg-far.png`),
      ...DECO_CANDIDATES.map((c) => tryLoad(`${base}art/stage/${c.file}`)),
    ]);
    if (this.destroyed) return;

    if (far) {
      const height = LOGICAL_HEIGHT * FAR_HEIGHT_RATIO;
      this.farTile = new TilingSprite({ texture: far, width: LOGICAL_WIDTH, height });
      const sc = height / far.height;
      this.farTile.tileScale.set(sc, sc);
      this.farTile.alpha = FAR_ALPHA;
      this.farTile.position.y = LOGICAL_HEIGHT * FAR_TOP_RATIO;
      this.view.addChild(this.farTile);
    }

    // 読み込めた画像だけでプールを作る(未生成分は自然に抜ける)
    const pool = decoTextures
      .map((tex, i) => (tex ? { tex, heightRatio: DECO_CANDIDATES[i].heightRatio } : null))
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

  /** カメラ位置に応じて各層をずらす(毎フレーム) */
  sync(cameraX: number): void {
    if (this.farTile) this.farTile.tilePosition.x = layerShiftX(cameraX, PARALLAX_FAR);
    this.midLayer.x = layerShiftX(cameraX, PARALLAX_MID);
  }

  destroy(): void {
    this.destroyed = true;
    this.view.destroy({ children: true });
  }
}
