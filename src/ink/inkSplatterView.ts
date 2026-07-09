// 飛沫の描画(Pixi層)。InkSplatterSystem のパーティクルを毎フレーム反映する。
// 中粒・大粒はGemini製の墨滴テクスチャ(SPEC 5.8)、小粒は丸のまま(点にテクスチャは
// 効果がなく、Graphicsの方が軽い)。テクスチャ読み込み前は全粒を従来の丸+尾で描く。
import { Assets, Container, Graphics, Sprite } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { COLOR_SUMI_DARK } from '../core/constants';
import type { SplatterParticle } from './inkSplatter';

const STRETCH_TIME = 0.035; // 尾の長さ = 速度 × この秒数(フォールバック描画用)
// 採用する粒(public/art/fx/drop-N.png)。丸系のみ — 星型・爆発型は墨に見えず、
// 尾引き・雫型も不自然、複雑な飛び散りはギザギザ感が過剰のため除外(達也さん判定 2026-07-09)
const DROP_FILES = [1, 5, 10];
const TEXTURE_SIZE_RATIO = 2.4; // 中粒: 半径→スプライト高さの倍率(絵の余白ぶん大きめ)
const TEXTURE_SIZE_RATIO_LARGE = 1.3; // 大粒: 倍率2.4だと不自然に大きいため控えめに
const LARGE_STRETCH = 1.25; // 大粒は速度方向に伸ばす(モーションストレッチ、SPEC 5.4)

export class InkSplatterView {
  readonly view = new Container();
  private readonly dots = new Graphics();
  private sprites: (Sprite | null)[] = [];
  private textures: Texture[] | null = null;
  private destroyed = false;

  constructor() {
    this.view.addChild(this.dots);
    void this.load();
  }

  private async load(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const textures = await Promise.all(
      DROP_FILES.map((i) => Assets.load<Texture>(`${base}art/fx/drop-${i}.png`)),
    );
    if (!this.destroyed) this.textures = textures;
  }

  draw(particles: readonly SplatterParticle[]): void {
    if (this.sprites.length !== particles.length) {
      this.sprites = particles.map(() => null);
    }
    const g = this.dots;
    g.clear();

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const spr = this.sprites[i];
      if (!p.active) {
        if (spr) spr.visible = false;
        continue;
      }

      if (!this.textures || p.size === 'small') {
        if (spr) spr.visible = false;
        if (p.size === 'large') {
          // フォールバック: 尾を引く太線(テクスチャ読み込み前の大粒)
          g.moveTo(p.x - p.vx * STRETCH_TIME, p.y - p.vy * STRETCH_TIME)
            .lineTo(p.x, p.y)
            .stroke({ width: p.radius * 2, color: COLOR_SUMI_DARK, alpha: 0.9, cap: 'round' });
        } else {
          g.circle(p.x, p.y, p.radius).fill({ color: COLOR_SUMI_DARK, alpha: 0.9 });
        }
        continue;
      }

      const sprite = spr ?? this.createSprite(i);
      // 粒ごとに形を固定する(半径は放出時に決まる乱数なので疑似乱数の種に使える)
      const tex = this.textures[Math.floor(p.radius * 37) % this.textures.length];
      if (sprite.texture !== tex) sprite.texture = tex;
      sprite.visible = true;
      sprite.position.set(p.x, p.y);
      const ratio = p.size === 'large' ? TEXTURE_SIZE_RATIO_LARGE : TEXTURE_SIZE_RATIO;
      const scale = (p.radius * ratio * 2) / tex.height;
      if (p.size === 'large') {
        // 大粒は飛ぶ向きに回転+伸び(尾を引く勢い)
        sprite.rotation = Math.atan2(p.vy, p.vx);
        sprite.scale.set(scale * LARGE_STRETCH, scale);
      } else {
        sprite.rotation = 0;
        sprite.scale.set(scale, scale);
      }
    }
  }

  private createSprite(index: number): Sprite {
    const sprite = new Sprite();
    sprite.anchor.set(0.5);
    sprite.alpha = 0.9;
    this.sprites[index] = sprite;
    this.view.addChild(sprite);
    return sprite;
  }

  destroy(): void {
    this.destroyed = true;
    this.view.destroy({ children: true });
    this.sprites = [];
  }
}
