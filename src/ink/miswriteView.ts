// 書き損じ演出(SPEC 6.5)。残機を使い切ったとき、画面に大きな墨が
// 「べしゃっと」落ちて画面の大半を覆い、その裏でステージ最初に戻す。
// 画面固定層に置く(worldのカメラ移動の影響を受けない)。コード生成(SPEC 5.8)。
import { Container, Graphics } from 'pixi.js';
import { COLOR_SUMI_DARK, LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../core/constants';

// 演出の時間割(視覚定数。手触り6.1の対象外)
const DROP_SEC = 0.35; // 大きな雫が画面上から落ちる
const SPREAD_SEC = 0.35; // 着弾して墨だまりが画面を覆う
const HOLD_SEC = 0.35; // 覆ったまま静止(この間にステージを巻き戻す)
const FADE_SEC = 0.6; // 墨が紙に吸われるように薄れて明ける
const CX = LOGICAL_WIDTH / 2;
const CY = LOGICAL_HEIGHT * 0.55;

// 墨だまりの形: 中心+周囲の楕円を重ねた不定形(決定的な配置で毎回同じ「べしゃ」)
const BLOBS: ReadonlyArray<readonly [number, number, number, number]> = [
  // [中心からのdx, dy, 横半径, 縦半径]
  [0, 0, 620, 420],
  [-430, -160, 260, 160],
  [420, -120, 300, 190],
  [-360, 200, 280, 150],
  [390, 220, 250, 140],
  [-120, -330, 230, 130],
  [150, 340, 260, 120],
];
// 着弾時に外へ飛ぶ飛沫(角度は固定=決定的)
const SPLASH_COUNT = 9;

export class MiswriteView {
  readonly view = new Container();
  private readonly g = new Graphics();
  private t = -1; // 負=非再生
  private covered = false;
  private onCovered: (() => void) | null = null;

  constructor() {
    this.view.addChild(this.g);
    this.view.visible = false;
  }

  get active(): boolean {
    return this.t >= 0;
  }

  /** 再生開始。onCovered は画面が墨で覆われた瞬間に一度だけ呼ばれる(裏で巻き戻す用) */
  start(onCovered: () => void): void {
    this.t = 0;
    this.covered = false;
    this.onCovered = onCovered;
    this.view.visible = true;
  }

  /** 毎フレーム進行。再生していないときは何もしない */
  update(dt: number): void {
    if (this.t < 0) return;
    this.t += dt;
    const g = this.g;
    g.clear();

    if (this.t < DROP_SEC) {
      // 巨大な雫が加速しながら落ちる(尾を引く)
      const p = this.t / DROP_SEC;
      const y = -80 + (CY + 80) * p * p;
      g.ellipse(CX, y, 46, 64).fill({ color: COLOR_SUMI_DARK, alpha: 0.95 });
      g.ellipse(CX, y - 90, 10, 70).fill({ color: COLOR_SUMI_DARK, alpha: 0.5 });
      return;
    }

    const spreadT = this.t - DROP_SEC;
    if (!this.covered && spreadT >= SPREAD_SEC) {
      // 覆いきった瞬間に一度だけ巻き戻しを実行(墨の裏で世界が入れ替わる)
      this.covered = true;
      this.onCovered?.();
      this.onCovered = null;
    }

    const fadeT = this.t - DROP_SEC - SPREAD_SEC - HOLD_SEC;
    if (fadeT >= FADE_SEC) {
      // 終了
      this.t = -1;
      this.view.visible = false;
      g.clear();
      return;
    }

    // 着弾後: 墨だまりが勢いよく広がって止まり(ease-out)、静止し、薄れて明ける
    const spread = 1 - (1 - Math.min(1, spreadT / SPREAD_SEC)) ** 3;
    const alpha = fadeT > 0 ? 0.97 * (1 - fadeT / FADE_SEC) : 0.97;
    for (const [dx, dy, rx, ry] of BLOBS) {
      g.ellipse(CX + dx * spread, CY + dy * spread, rx * spread, ry * spread).fill({
        color: COLOR_SUMI_DARK,
        alpha,
      });
    }
    // 着弾直後だけ外周へ飛沫が散る
    if (spreadT < SPREAD_SEC) {
      for (let i = 0; i < SPLASH_COUNT; i++) {
        const ang = (i / SPLASH_COUNT) * Math.PI * 2 + 0.4;
        const dist = (560 + (i % 3) * 90) * spread;
        const r = 10 - (i % 3) * 2.5;
        g.circle(CX + Math.cos(ang) * dist, CY + Math.sin(ang) * dist * 0.62, r).fill({
          color: COLOR_SUMI_DARK,
          alpha: 0.8 * (1 - spread * 0.6),
        });
      }
    }
  }

  destroy(): void {
    this.view.destroy({ children: true });
  }
}
