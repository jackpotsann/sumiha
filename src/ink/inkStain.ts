// 染みの焼き込み(SPEC 5.4)。Pixi描画層。
// 着弾した飛沫を RenderTexture に焼き込み、染みとして永続化する(SPEC 9)。
// Phase 2 Step C: 横スクロール対応のため、ステージ全幅を1280px幅のタイルに分割し
// 世界座標で焼き込む(1枚の巨大RTはモバイルGPUの最大テクスチャサイズを超えるため)。
// タイルは染みが最初に落ちた時に遅延生成する(空のタイルはVRAMを使わない)。
// 上限超過時は全タイルの染みを「旧テクスチャをalpha(1-FADE_ALPHA)で新テクスチャに
// 描き写す」ことでフェード — 個別の染みは追跡せず「古い染みほど累積して薄くなる」近似。
// 注意(2026-07-10に実測したバグ2件):
//  - 和紙色/白の上塗りフェードは透明部分に膜が積もり、背景層を覆い隠す
//  - blendMode 'erase' はWebGLで効かず通常合成にフォールバックする(advanced-blend-modes
//    をimportしても不可)。ブレンドモードに頼らない描き写し方式にすること。
import { Container, Graphics, RenderTexture, Sprite } from 'pixi.js';
import type { Renderer } from 'pixi.js';
import { COLOR_SUMI_DARK, LOGICAL_WIDTH } from '../core/constants';
import type { LandedDrop } from './inkSplatter';

const TILE_WIDTH = LOGICAL_WIDTH; // タイル1枚=論理画面幅(最大テクスチャサイズに収まる)
const STAIN_FADE_THRESHOLD = 400; // この焼き込み数を超えたらフェードを挟む
const FADE_ALPHA = 0.08; // 1回のフェードで被せる和紙色の濃さ
const STRETCH_MAX = 1.8; // 横速度による染みの伸びの上限
const STAIN_ALPHA = 0.85;
const EDGE_MARGIN = 30; // 染みの最大はみ出し幅。境界付近の粒は隣のタイルにも焼く

interface StainTile {
  texture: RenderTexture;
  sprite: Sprite;
}

export class InkStainLayer {
  /** ワールドコンテナに追加する。タイルのspriteは世界座標に並ぶ */
  readonly view = new Container();
  private readonly tiles = new Map<number, StainTile>();
  private readonly brush = new Graphics();
  private readonly maxTileIndex: number;
  private bakedCount = 0;

  constructor(
    private readonly renderer: Renderer,
    worldWidth: number,
    private readonly height: number,
  ) {
    this.maxTileIndex = Math.max(0, Math.ceil(worldWidth / TILE_WIDTH) - 1);
  }

  /** このフレームの着弾粒を焼き込む(粒の座標は世界座標) */
  bake(drops: readonly LandedDrop[]): void {
    if (drops.length === 0) return;

    // タイルごとに粒をまとめる。境界をまたぎうる粒は両側のタイルに焼く
    const byTile = new Map<number, LandedDrop[]>();
    for (const d of drops) {
      const first = Math.floor((d.x - EDGE_MARGIN) / TILE_WIDTH);
      const last = Math.floor((d.x + EDGE_MARGIN) / TILE_WIDTH);
      for (let i = Math.max(0, first); i <= Math.min(this.maxTileIndex, last); i++) {
        const list = byTile.get(i);
        if (list) list.push(d);
        else byTile.set(i, [d]);
      }
    }

    for (const [index, tileDrops] of byTile) {
      const tile = this.tileAt(index);
      this.brush.clear();
      const offsetX = index * TILE_WIDTH;
      for (const d of tileDrops) this.drawDrop(d, offsetX);
      this.renderer.render({ container: this.brush, target: tile.texture, clear: false });
    }

    this.bakedCount += drops.length;
    if (this.bakedCount > STAIN_FADE_THRESHOLD) this.fade();
  }

  destroy(): void {
    for (const [, tile] of this.tiles) {
      tile.sprite.destroy();
      tile.texture.destroy(true);
    }
    this.tiles.clear();
    this.brush.destroy();
    this.view.destroy();
  }

  /** 1粒ぶんの染みを描く(タイルのローカル座標へ変換して描画) */
  private drawDrop(d: LandedDrop, offsetX: number): void {
    const x = d.x - offsetX;
    // 横速度が大きいほど飛んだ方向へ楕円に伸びる(勢いの痕跡)
    const stretch = 1 + Math.min(STRETCH_MAX, Math.abs(d.vx) / 400);
    const rx = d.radius * stretch;
    const ry = d.radius * 0.6;
    this.brush.ellipse(x, d.y, rx, ry).fill({ color: COLOR_SUMI_DARK, alpha: STAIN_ALPHA });

    // 大粒は進行方向に小さな衛星滴を添える(はねの表現)
    if (d.radius > 4) {
      const dir = Math.sign(d.vx) || 1;
      const wob = (Math.abs(d.x * 13.37) % 1) * 2; // 位置由来の決定的なゆらぎ
      this.brush
        .circle(x + dir * (rx + 2 + wob), d.y - 1, d.radius * 0.25)
        .fill({ color: COLOR_SUMI_DARK, alpha: STAIN_ALPHA * 0.9 });
    }
  }

  /** タイルを取得(なければ生成して世界座標に配置) */
  private tileAt(index: number): StainTile {
    const existing = this.tiles.get(index);
    if (existing) return existing;
    const texture = RenderTexture.create({ width: TILE_WIDTH, height: this.height });
    const sprite = new Sprite(texture);
    sprite.position.set(index * TILE_WIDTH, 0);
    this.view.addChild(sprite);
    const tile: StainTile = { texture, sprite };
    this.tiles.set(index, tile);
    return tile;
  }

  /** 全タイルの染みをわずかに薄める(古い染みから消えていく近似)。
   * 旧テクスチャを alpha=(1-FADE_ALPHA) で透明クリアした新テクスチャへ描き写す。
   * 透明部分は透明のまま、染みの濃さ(アルファ)だけが一律に減る */
  private fade(): void {
    for (const [, tile] of this.tiles) {
      const next = RenderTexture.create({ width: TILE_WIDTH, height: this.height });
      const copier = new Sprite(tile.texture);
      copier.alpha = 1 - FADE_ALPHA;
      this.renderer.render({ container: copier, target: next, clear: true, clearColor: [0, 0, 0, 0] });
      copier.destroy();
      tile.sprite.texture = next; // 表示スプライトを新テクスチャへ差し替えてから旧を破棄
      tile.texture.destroy(true);
      tile.texture = next;
    }
    // 全部は消えないので、カウンタを一部戻して次のフェードまで間隔を空ける
    this.bakedCount = Math.floor(STAIN_FADE_THRESHOLD * 0.7);
  }
}
