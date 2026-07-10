// 地形と灯籠の見た目(Phase 2 Step D)。当たり判定は stageData.platforms(ロジック側)が
// 唯一の正で、ここは描画のみ。Gemini製画像(docs/art_prompts.md D-3〜D-5)があれば画像、
// 未配置の間は従来の仮表示(濃墨の帯・板+簡易灯籠)で動く。
// 灯籠の点灯(琥珀)は差し色演出なのでコード側で重ねる(SPEC 5.2)。
import { Assets, Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { COLOR_KOHAKU, COLOR_SUMI_DARK, COLOR_WASHI, LOGICAL_HEIGHT } from '../core/constants';
import { advanceLanternLight, isLanternTouched } from './parallax';
import { groundYAt, type StageData } from './stageData';

// 視覚定数(手触り6.1の対象外)
const FLOAT_WIDTH_OVERHANG = 1.08; // 浮遊足場画像は判定より少し広く(払いのはみ出し分)
const FLOAT_HEIGHT_RATIO = 1.7; // 画像の見た目の厚み(判定hに対する倍率)
const LANTERN_HEIGHT = 130; // 仮表示・画像共通の灯籠の高さ
const LANTERN_LIGHT_Y = 77; // 根元から火袋(明かり窓)中心までの高さ
const GLOW_CORE_R = 26;
const GLOW_HALO_R = 80;

/** 画像が無ければnull(未生成でもゲームは動かす。生成依頼は art_prompts.md 参照) */
async function tryLoad(url: string): Promise<Texture | null> {
  try {
    return await Assets.load<Texture>(url);
  } catch {
    return null; // 未生成は想定内。仮表示フォールバックへ
  }
}

interface LanternNode {
  body: Container; // 仮表示Graphicsまたは画像スプライトの親
  glow: Container; // 琥珀の点灯(アルファを毎フレーム更新)
  lit: Sprite | null; // 点灯差分画像(D-5)。消灯画像に重ね、点灯時にクロスフェード
  worldX: number;
  touched: boolean; // 一度触れたらtrue(以後消灯しない=チェックポイント)
  lightProgress: number; // 点灯フェードの進行(0〜1)
}

export class TerrainView {
  readonly view = new Container();
  private readonly fallback = new Graphics();
  private readonly imageLayer = new Container();
  private readonly lanternLayer = new Container();
  private readonly lanterns: LanternNode[] = [];
  private destroyed = false;

  constructor(private readonly stage: StageData) {
    this.redrawFallback(true, true);
    this.buildLanterns();
    this.view.addChild(this.fallback, this.imageLayer, this.lanternLayer);
    void this.load();
  }

  /** 仮表示(濃墨の帯・板)。画像が読めた種類は描かない */
  private redrawFallback(drawGround: boolean, drawFloating: boolean): void {
    this.fallback.clear();
    for (const p of this.stage.platforms) {
      if (p.kind === 'ground' && drawGround) {
        this.fallback
          .rect(p.x, p.y + 6, p.w, LOGICAL_HEIGHT - p.y - 6)
          .fill({ color: COLOR_SUMI_DARK, alpha: 0.9 });
      } else if (p.kind === 'floating' && drawFloating) {
        this.fallback.rect(p.x, p.y + 4, p.w, p.h - 4).fill({ color: COLOR_SUMI_DARK, alpha: 0.85 });
      }
    }
  }

  private async load(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const [ground, float, lantern, lanternLit] = await Promise.all([
      tryLoad(`${base}art/stage/ground-strip.png`),
      tryLoad(`${base}art/stage/platform-float.png`),
      tryLoad(`${base}art/stage/lantern.png`),
      tryLoad(`${base}art/stage/lantern-lit.png`),
    ]);
    if (this.destroyed) return;

    for (const p of this.stage.platforms) {
      if (p.kind === 'ground' && ground) {
        const bandH = LOGICAL_HEIGHT - p.y;
        const tile = new TilingSprite({ texture: ground, width: p.w, height: bandH });
        const sc = bandH / ground.height;
        tile.tileScale.set(sc, sc);
        tile.position.set(p.x, p.y);
        this.imageLayer.addChild(tile);
      } else if (p.kind === 'floating' && float) {
        const s = new Sprite(float);
        s.anchor.set(0.5, 0);
        s.width = p.w * FLOAT_WIDTH_OVERHANG;
        s.height = p.h * FLOAT_HEIGHT_RATIO;
        s.position.set(p.x + p.w / 2, p.y - 4);
        this.imageLayer.addChild(s);
      }
    }
    this.redrawFallback(!ground, !float);

    if (lantern) {
      for (const node of this.lanterns) {
        node.body.removeChildren().forEach((c) => c.destroy());
        const s = new Sprite(lantern);
        s.anchor.set(0.5, 1);
        const sc = LANTERN_HEIGHT / lantern.height;
        s.scale.set(sc);
        node.body.addChild(s);
        // 点灯差分は消灯画像に重ね、接近でアルファを上げる(消灯画像がある時のみ)
        if (lanternLit) {
          const lit = new Sprite(lanternLit);
          lit.anchor.set(0.5, 1);
          lit.scale.set(LANTERN_HEIGHT / lanternLit.height);
          lit.alpha = 0;
          node.body.addChild(lit);
          node.lit = lit;
        }
      }
    }
  }

  /** チェックポイント灯籠。本体は仮表示→画像に差し替え、点灯はコード演出 */
  private buildLanterns(): void {
    for (const prop of this.stage.props) {
      if (prop.type !== 'lantern_checkpoint') continue;
      const root = new Container();
      root.position.set(prop.x, groundYAt(this.stage, prop.x));

      const body = new Container();
      body.addChild(this.buildFallbackLanternShape());

      // 琥珀の灯り: 火袋の芯+外側のにじみ(アルファはsyncで距離連動)
      const glow = new Container();
      const halo = new Graphics()
        .circle(0, -LANTERN_LIGHT_Y, GLOW_HALO_R)
        .fill({ color: COLOR_KOHAKU, alpha: 0.22 });
      const core = new Graphics()
        .circle(0, -LANTERN_LIGHT_Y, GLOW_CORE_R)
        .fill({ color: COLOR_KOHAKU, alpha: 0.6 });
      glow.addChild(halo, core);
      glow.alpha = 0;

      root.addChild(glow, body);
      this.lanternLayer.addChild(root);
      this.lanterns.push({
        body,
        glow,
        lit: null,
        worldX: prop.x,
        touched: false,
        lightProgress: 0,
      });
    }
  }

  /** 仮表示の石灯籠(D-5の画像が来たら差し替わる) */
  private buildFallbackLanternShape(): Graphics {
    const g = new Graphics();
    g.rect(-26, -12, 52, 12) // 台座
      .rect(-7, -52, 14, 40) // 柱
      .rect(-20, -62, 40, 10) // 中台
      .rect(-16, -92, 32, 30) // 火袋
      .fill({ color: COLOR_SUMI_DARK, alpha: 0.92 });
    g.rect(-9, -85, 18, 16).fill({ color: COLOR_WASHI, alpha: 1 }); // 明かり窓(白抜き)
    g.poly([-30, -92, 30, -92, 0, -118]).fill({ color: COLOR_SUMI_DARK, alpha: 0.92 }); // 笠
    g.circle(0, -122, 6).fill({ color: COLOR_SUMI_DARK, alpha: 0.92 }); // 宝珠
    return g;
  }

  /** 触れた灯籠を琥珀に点灯させる(毎フレーム)。一度点いたら以後消えない */
  sync(playerX: number, dt: number): void {
    for (const node of this.lanterns) {
      if (!node.touched && isLanternTouched(playerX, node.worldX)) node.touched = true;
      node.lightProgress = advanceLanternLight(node.lightProgress, node.touched, dt);
      node.glow.alpha = node.lightProgress;
      if (node.lit) node.lit.alpha = node.lightProgress; // 消灯→点灯画像のクロスフェード
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.view.destroy({ children: true });
  }
}
