// 地形と灯籠の見た目(Phase 2 Step D)。当たり判定は stageData.platforms(ロジック側)が
// 唯一の正で、ここは描画のみ。地形はGemini製画像のみで描く(docs/art_prompts.md D-3〜D-4)。
// コード描画の矩形フォールバックは「ブロック状で不自然」(達也さん判定 2026-07-10)のため
// 廃止し、画像が未配置の種類は何も描かない。
// 灯籠の点灯(琥珀)は差し色演出なのでコード側で重ねる(SPEC 5.2)。
import { Assets, Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { COLOR_KOHAKU, COLOR_SUMI_DARK, COLOR_WASHI, LOGICAL_HEIGHT } from '../core/constants';
import {
  advanceLanternLight,
  decoFlipX,
  decoVariantIndex,
  isLanternTouched,
  lanternFlicker,
  lanternGlowScale,
  lanternIgnitionRing,
  lanternLightEase,
} from './parallax';
import { groundYAt, movingPlatformOffset } from './stageData';
import type { StageData, StagePlatform } from './stageData';

// 視覚定数(手触り6.1の対象外)
const FLOAT_WIDTH_OVERHANG = 1.08; // 浮遊足場画像は判定より少し広く(払いのはみ出し分)
const FLOAT_HEIGHT_RATIO = 1.7; // 画像の見た目の厚み(判定hに対する倍率)
const GOAL_PROP_HEIGHT_RATIO = 0.52; // ゴールの寺(D-21)の表示高さ(画面比)
const GOAL_PROP_SINK = 8; // ゴールの寺の根元を地面に少し沈めて接地感を出す

// 浮遊足場のバリエーション(D-4採用分)。ステージidごとに合うプールを使い、
// 配置点の位置ハッシュでどれかが出る。
// natural=true は縦横比を保って下へ伸ばして描く(塀の胴まで見せる。乗る判定は上面のみで不変。
// 達也さん指定 2026-07-12「瓦だけ乗る判定にして壁まで描写」)
type PlatformSkin = { file: string; natural?: boolean };
const PLATFORM_POOLS: Record<string, readonly PlatformSkin[]> = {
  stage1_bamboo: [
    { file: 'platform-bamboo-0.png' },
    { file: 'platform-rock-0.png' },
    { file: 'platform-rock-1.png' },
    { file: 'platform-rock-2.png' },
  ],
  stage2_gorge: [
    { file: 'platform-cloud-0.png' },
    { file: 'platform-cloud-1.png' },
    { file: 'platform-wall-0.png' },
    { file: 'platform-wall-1.png' },
  ],
  // 荒寺(S3): 寺の塀(胴まで描く)+橋(達也さん指定 2026-07-11「あれ寺だから塀の素材」)
  stage3_temple: [
    { file: 'platform-wall-0.png', natural: true },
    { file: 'platform-wall-1.png', natural: true },
    { file: 'platform-bridge-0.png' },
    { file: 'platform-bridge-1.png' },
  ],
};
const DEFAULT_PLATFORM_POOL = PLATFORM_POOLS.stage1_bamboo;
// 動く足場の専用プール(達也さん指定 2026-07-11「動いている足場は雲のまま」)。
// 登録が無いステージは通常プールを使う
const MOVING_POOLS: Record<string, readonly PlatformSkin[]> = {
  stage3_temple: [{ file: 'platform-cloud-0.png' }, { file: 'platform-cloud-1.png' }],
};
// JSONの platform.skin による明示スキン(SPEC 6.6 v1.5.3)。wallは胴を地面まで描く
// (達也さん指定 2026-07-12「塀の一番下は地面につく」「全部を見せられない高さなら塀は使わない」)
const SKIN_FILES: Record<string, { files: readonly string[]; wall?: boolean }> = {
  wall: { files: ['platform-wall-0.png', 'platform-wall-1.png'], wall: true },
  bridge: { files: ['platform-bridge-0.png', 'platform-bridge-1.png'] },
  rock: { files: ['platform-rock-0.png', 'platform-rock-2.png'] },
  cloud: { files: ['platform-cloud-0.png', 'platform-cloud-1.png'] },
};
const WALL_GROUND_SINK = 24; // 塀の根元を地面へ沈めて接地させる
const LANTERN_HEIGHT = 130; // 仮表示・画像共通の灯籠の高さ
const LANTERN_LIGHT_Y = 77; // 根元から火袋(明かり窓)中心までの高さ
// 灯りの放射グラデーション近似(同心円を外側から重ねる): [半径, アルファ]
const GLOW_FALLOFF: ReadonlyArray<readonly [number, number]> = [
  [96, 0.05],
  [72, 0.08],
  [52, 0.12],
  [36, 0.2],
  [24, 0.45],
];
const RING_R = 30; // 点灯の瞬間に広がる輪の基準半径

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
  glow: Container; // 琥珀の灯り(火袋中心に配置。アルファ・スケールを毎フレーム更新)
  ring: Graphics; // 点灯の瞬間に外へ広がる琥珀の輪
  lit: Sprite | null; // 点灯差分画像(D-5)。消灯画像に重ね、点灯時にクロスフェード
  worldX: number;
  touched: boolean; // 一度触れたらtrue(以後消灯しない=チェックポイント)
  lightProgress: number; // 点灯フェードの進行(0〜1)
  litTime: number; // 触れてからの経過秒(輪の演出とまたたきに使う)
}

export class TerrainView {
  readonly view = new Container();
  private readonly imageLayer = new Container();
  private readonly lanternLayer = new Container();
  private readonly lanterns: LanternNode[] = [];
  private readonly movingFloats: Array<{ sprite: Container; base: StagePlatform }> = [];
  private t = 0; // 動く足場の位相(playSceneのstageTimeと同じ刻みで進む)
  private destroyed = false;

  // 崩れる足場のビュー同期用(stage.platformsのインデックス→スプライト)
  private readonly floatSprites = new Map<number, { sprite: Container; baseX: number }>();

  // bellGoal=false: 鐘楼(goal-temple)を置かない(ボスステージ=撃破クリアで鐘は使わない。
  // 達也さん指定 2026-07-12「本堂のゴール用の鐘はいらない」)
  constructor(
    private readonly stage: StageData,
    private readonly bellGoal = true,
  ) {
    this.buildLanterns();
    this.view.addChild(this.imageLayer, this.lanternLayer);
    void this.load();
  }

  /** 崩れる足場(SPEC 6.6 v1.5.3)の見た目: 揺れ・崩落(非表示)・復活。playSceneが毎フレーム呼ぶ */
  updateCrumble(states: ReadonlyArray<{ index: number; visible: boolean; shakeX: number }>): void {
    for (const st of states) {
      const entry = this.floatSprites.get(st.index);
      if (!entry) continue;
      entry.sprite.visible = st.visible;
      entry.sprite.position.x = entry.baseX + st.shakeX;
    }
  }

  private async load(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const staticFiles = PLATFORM_POOLS[this.stage.id] ?? DEFAULT_PLATFORM_POOL;
    const movingFiles = MOVING_POOLS[this.stage.id] ?? [];
    // 明示スキン(platform.skin)が使う画像も集めて一緒にロードする
    const skinFiles = [
      ...new Set(
        this.stage.platforms.flatMap((p) =>
          p.skin && SKIN_FILES[p.skin] ? SKIN_FILES[p.skin].files : [],
        ),
      ),
    ];
    const [ground, lantern, lanternLit, goalProp, ...poolTextures] = await Promise.all([
      tryLoad(`${base}art/stage/ground-strip.png`),
      tryLoad(`${base}art/stage/lantern.png`),
      tryLoad(`${base}art/stage/lantern-lit.png`),
      tryLoad(`${base}art/stage/goal-temple.png`),
      ...[...staticFiles, ...movingFiles].map((f) => tryLoad(`${base}art/stage/${f.file}`)),
      ...skinFiles.map((f) => tryLoad(`${base}art/stage/${f}`)),
    ]);
    if (this.destroyed) return;
    const toPool = (skins: readonly PlatformSkin[], texs: (Texture | null)[]) =>
      texs
        .map((tex, i) => (tex ? { tex, natural: skins[i].natural === true } : null))
        .filter((e): e is { tex: Texture; natural: boolean } => e !== null);
    const floatPool = toPool(staticFiles, poolTextures.slice(0, staticFiles.length));
    const movingPool = toPool(
      movingFiles,
      poolTextures.slice(staticFiles.length, staticFiles.length + movingFiles.length),
    );
    const skinTex = new Map(
      skinFiles.map((f, i) => [f, poolTextures[staticFiles.length + movingFiles.length + i]]),
    );

    // ゴールの寺(D-21)。stage_clearトリガーの位置に据える(未生成なら何も出ない)。
    // 薄墨部分から背景が透けて鐘が見づらいため、和紙色の不透明な下地を敷く
    // (達也さん指摘 2026-07-12「ゴールの鐘に背景が重なっている」)
    if (goalProp && this.bellGoal) {
      const trigger = this.stage.triggers.find((t) => t.type === 'stage_clear');
      if (trigger) {
        const gy = groundYAt(this.stage, trigger.x) + GOAL_PROP_SINK;
        const s = new Sprite(goalProp);
        s.anchor.set(0.5, 1);
        const sc = (LOGICAL_HEIGHT * GOAL_PROP_HEIGHT_RATIO) / goalProp.height;
        s.scale.set(sc);
        s.position.set(trigger.x, gy);
        // 下地はくっきりした矩形だと「切り抜き」に見えるため、外周を段階的に
        // 透明へ落として和紙にとかす(達也さん指摘 2026-07-12「透過の部分がめだつ」)
        const backW = goalProp.width * sc * 0.84;
        const backH = LOGICAL_HEIGHT * GOAL_PROP_HEIGHT_RATIO * 0.9;
        const feather = 90;
        const back = new Graphics();
        const steps = 8;
        for (let i = steps; i >= 1; i--) {
          const t = i / steps;
          const w = backW + feather * t;
          const h = backH + (feather / 2) * t;
          back
            .roundRect(trigger.x - w / 2, gy - h, w, h, 46)
            .fill({ color: COLOR_WASHI, alpha: 0.18 });
        }
        back
          .roundRect(trigger.x - backW / 2, gy - backH, backW, backH, 30)
          .fill({ color: COLOR_WASHI });
        this.imageLayer.addChild(back, s);
      }
    }

    for (const [pi, p] of this.stage.platforms.entries()) {
      if (p.kind === 'ground' && ground) {
        const bandH = LOGICAL_HEIGHT - p.y;
        const tile = new TilingSprite({ texture: ground, width: p.w, height: bandH });
        const sc = bandH / ground.height;
        tile.tileScale.set(sc, sc);
        tile.position.set(p.x, p.y);
        this.imageLayer.addChild(tile);
      } else if (p.kind === 'floating') {
        // 明示スキン(JSON指定)を最優先、なければ動く足場=雲プール、通常=ステージプール
        let tex: Texture | null = null;
        let isWall = false;
        const skinDef = p.skin ? SKIN_FILES[p.skin] : undefined;
        if (skinDef) {
          const cand = skinDef.files
            .map((f) => skinTex.get(f) ?? null)
            .filter((t): t is Texture => t !== null);
          if (cand.length > 0) {
            tex = cand[decoVariantIndex(p.x, cand.length)];
            isWall = skinDef.wall === true;
          }
        }
        if (!tex) {
          const pool = p.move && movingPool.length > 0 ? movingPool : floatPool;
          if (pool.length === 0) continue;
          const entry = pool[decoVariantIndex(p.x, pool.length)];
          tex = entry.tex;
          isWall = entry.natural;
        }
        const s = new Sprite(tex);
        s.anchor.set(0.5, 0);
        s.width = p.w * FLOAT_WIDTH_OVERHANG;
        let node: Container = s;
        if (isWall) {
          // 塀: 胴を地面まで描いて接地させる(乗る判定は上面のみで不変)。
          // 胴の薄墨は透過するので、和紙色の不透明な下地を敷いて背景の透けを防ぐ
          // (達也さん指摘 2026-07-12「瓦でないところが透けて不自然」)
          const bodyH = groundYAt(this.stage, p.x + p.w / 2) + WALL_GROUND_SINK - (p.y - 4);
          s.height = bodyH;
          const group = new Container();
          const backW = p.w * FLOAT_WIDTH_OVERHANG * 0.9;
          const back = new Graphics()
            .rect(-backW / 2, 10, backW, bodyH - 10)
            .fill({ color: COLOR_WASHI });
          s.position.set(0, 0);
          group.addChild(back, s);
          node = group;
        } else {
          s.height = p.h * FLOAT_HEIGHT_RATIO;
        }
        if (decoFlipX(p.x)) s.scale.x = -s.scale.x; // 左右反転もランダムで反復感を消す
        node.position.set(p.x + p.w / 2, p.y - 4);
        // 塀は地面の帯より奥に描く(根元が帯に隠れて接地が自然になる。
        // 崩落復活時に地面の手前へポンと出る違和感の修正 2026-07-12)
        if (isWall) this.imageLayer.addChildAt(node, 0);
        else this.imageLayer.addChild(node);
        this.floatSprites.set(pi, { sprite: node, baseX: p.x + p.w / 2 });
        if (p.move) this.movingFloats.push({ sprite: node, base: p }); // 実効位置はsyncで追従
      }
    }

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

      // 琥珀の灯り: 同心円の重ねで放射グラデーションを近似(火袋中心。点灯でふくらむ)
      const glow = new Container();
      glow.position.set(0, -LANTERN_LIGHT_Y);
      const glowFill = new Graphics();
      for (const [r, a] of GLOW_FALLOFF) {
        glowFill.circle(0, 0, r).fill({ color: COLOR_KOHAKU, alpha: a });
      }
      glow.addChild(glowFill);
      glow.alpha = 0;

      // 点灯の瞬間に外へ広がる琥珀の輪(アルファ・スケールはsyncで更新)
      const ring = new Graphics()
        .circle(0, 0, RING_R)
        .stroke({ color: COLOR_KOHAKU, width: 3, alpha: 1 });
      ring.position.set(0, -LANTERN_LIGHT_Y);
      ring.alpha = 0;

      root.addChild(glow, body, ring);
      this.lanternLayer.addChild(root);
      this.lanterns.push({
        body,
        glow,
        ring,
        lit: null,
        worldX: prop.x,
        touched: false,
        lightProgress: 0,
        litTime: 0,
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
    // 動く足場のスプライトを実効位置へ(判定側=playSceneのplatformsAtと同じ式)
    this.t += dt;
    for (const m of this.movingFloats) {
      const off = movingPlatformOffset(m.base.move as NonNullable<StagePlatform['move']>, this.t);
      m.sprite.position.set(m.base.x + m.base.w / 2 + off.x, m.base.y + off.y - 4);
    }
    for (const node of this.lanterns) {
      if (!node.touched && isLanternTouched(playerX, node.worldX)) node.touched = true;
      node.lightProgress = advanceLanternLight(node.lightProgress, node.touched, dt);
      if (node.touched) node.litTime += dt;

      // ふわっと灯って一度ふくらみ、以後は炎のようにまたたく。点灯の瞬間は輪が広がる
      const eased = lanternLightEase(node.lightProgress);
      node.glow.alpha = Math.min(1, eased * lanternFlicker(node.litTime));
      node.glow.scale.set(lanternGlowScale(node.lightProgress));
      const ring = lanternIgnitionRing(node.litTime);
      node.ring.scale.set(ring.scale);
      node.ring.alpha = ring.alpha;
      if (node.lit) node.lit.alpha = eased; // 消灯→点灯画像のクロスフェード
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.view.destroy({ children: true });
  }
}
