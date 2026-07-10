// 残機HUD「墨玉」(SPEC 7)。画面固定の左上に墨玉を並べ、死亡すると
// 一滴垂れて消える。HP「正」は未実装のため位置は左上セーフエリア基準
// (「正」実装時にその右横へ寄せる)。エフェクトは方針通りコード生成。
import { Container, Graphics } from 'pixi.js';
import { COLOR_SUMI_DARK } from '../core/constants';
import { LIVES_MAX } from '../core/lives';

// 視覚定数(手触り6.1の対象外)
const ORB_X = 34; // 1つ目の墨玉の中心X(左上セーフエリア内)
const ORB_Y = 34;
const ORB_SPACING = 30;
const ORB_R = 8;
const NIJIMI_R = 12; // 墨玉のにじみ(薄い縁)
const DROP_SEC = 0.7; // 消える演出: 一滴垂れて消えるまでの秒数
const DROP_FALL = 46; // 雫の落下距離(px)

interface DropAnim {
  g: Graphics;
  x: number;
  t: number; // 経過秒
}

export class InkLivesHud {
  readonly view = new Container();
  private readonly orbs = new Graphics();
  private readonly drops: DropAnim[] = [];
  private shown = -1; // 直前に描いた残機数(無駄な再描画を避ける)

  constructor() {
    this.view.addChild(this.orbs);
    this.set(LIVES_MAX);
  }

  /** 残機数を表示に反映する(演出なしの即時反映。開始時・リセット時用) */
  set(lives: number): void {
    if (lives === this.shown) return;
    this.shown = lives;
    this.orbs.clear();
    for (let i = 0; i < lives; i++) {
      const x = ORB_X + i * ORB_SPACING;
      this.orbs.circle(x, ORB_Y, NIJIMI_R).fill({ color: COLOR_SUMI_DARK, alpha: 0.18 });
      this.orbs.circle(x, ORB_Y, ORB_R).fill({ color: COLOR_SUMI_DARK, alpha: 0.9 });
    }
  }

  /** 死亡: 失った墨玉が一滴垂れて消える(SPEC 7)。livesは減少後の残機数 */
  loseOne(lives: number): void {
    const lostIndex = lives; // 減少後の残機数=消える玉のインデックス(右端の玉)
    const g = new Graphics();
    this.view.addChild(g);
    this.drops.push({ g, x: ORB_X + lostIndex * ORB_SPACING, t: 0 });
    this.set(lives);
  }

  /** 雫アニメの進行(毎フレーム) */
  sync(dt: number): void {
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.t += dt;
      const p = Math.min(1, d.t / DROP_SEC);
      if (p >= 1) {
        d.g.destroy();
        this.drops.splice(i, 1);
        continue;
      }
      // 玉が縦に伸びながら垂れ落ち、薄れて消える(重力風に加速)
      const fall = DROP_FALL * p * p;
      const alpha = 0.9 * (1 - p);
      d.g.clear();
      d.g
        .ellipse(d.x, ORB_Y + fall, ORB_R * (1 - 0.35 * p), ORB_R * (1 + 0.8 * p))
        .fill({ color: COLOR_SUMI_DARK, alpha });
      // 尾を引く細い糸
      d.g
        .ellipse(d.x, ORB_Y + fall * 0.5, 1.4, fall * 0.5 + 2)
        .fill({ color: COLOR_SUMI_DARK, alpha: alpha * 0.5 });
    }
  }

  destroy(): void {
    this.view.destroy({ children: true });
  }
}
