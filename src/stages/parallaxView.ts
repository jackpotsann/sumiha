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
const FAR_HEIGHT_RATIO = 0.55; // 遠景タイルの高さ(画面比)
const FAR_ALPHA = 0.9;
const MID_HEIGHT_RATIO = 0.5; // 竹の株の高さ(画面比)
const MID_ALPHA = 0.75; // 中墨(キャラより薄く、遠景より濃く)
const MID_ROOT_SINK = 10; // 根元を地面上面より少し下げて接地感を出す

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
    const [far, bamboo0, bamboo1] = await Promise.all([
      tryLoad(`${base}art/stage/bg-far.png`),
      tryLoad(`${base}art/stage/bamboo-mid-0.png`),
      tryLoad(`${base}art/stage/bamboo-mid-1.png`),
    ]);
    if (this.destroyed) return;

    if (far) {
      const height = LOGICAL_HEIGHT * FAR_HEIGHT_RATIO;
      this.farTile = new TilingSprite({ texture: far, width: LOGICAL_WIDTH, height });
      const sc = height / far.height;
      this.farTile.tileScale.set(sc, sc);
      this.farTile.alpha = FAR_ALPHA;
      this.view.addChild(this.farTile);
    }

    // バリエーションのプール。D-6の賑やかし画像(茂み・岩・滝・五輪塔など)が
    // 増えたらここに足すと、位置由来の決定的ハッシュでランダムに散らばって出る
    const pool = [bamboo0, bamboo1].filter((t): t is Texture => t !== null);
    if (pool.length > 0) {
      const clusters = stage.props.filter((p) => p.type === 'bamboo_cluster');
      for (const p of clusters) {
        const tex = pool[decoVariantIndex(p.x, pool.length)];
        const s = new Sprite(tex);
        s.anchor.set(0.5, 1); // 根元基準
        const sc = (LOGICAL_HEIGHT * MID_HEIGHT_RATIO) / tex.height;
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
