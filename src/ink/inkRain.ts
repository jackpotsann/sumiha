// 墨の雨(SPEC 6.5 ステージ3「荒寺」の舞台演出)。Pixi描画層。
// 画面座標に斜めの雨筋を流す手続き生成エフェクト。ロジック(判定・状態)には一切関与しない。
// 濃淡・太さの違う筋を混ぜて「細い墨の雨筋」(D-16の絵と同じ傾き方向)に見せる。
import { Container, Graphics } from 'pixi.js';
import { COLOR_SUMI_DARK, LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../core/constants';

// 視覚定数(手触りパラメータではないのでtuning対象外)
const DROP_COUNT = 70; // 同時に降る筋の数
const ANGLE_RAD = 0.2; // 傾き(左上→右下)
const SPEED_MIN = 950; // px/s
const SPEED_MAX = 1500;
const LEN_MIN = 45; // 筋の長さ
const LEN_MAX = 100;
const ALPHA_MIN = 0.08;
const ALPHA_MAX = 0.2;
const WIDTH_MIN = 1;
const WIDTH_MAX = 2.2;
const CAMERA_DRIFT = 0.3; // カメラ移動に対する雨の流れ係数(奥行き感)
const MARGIN = 120; // 画面外に余分に敷く幅(傾き+カメラ流れで端が空くのを防ぐ)

interface RainDrop {
  x: number; // 画面座標(ラップして使い回す)
  y: number;
  speed: number;
  len: number;
  alpha: number;
  width: number;
}

const SIN_A = Math.sin(ANGLE_RAD);
const COS_A = Math.cos(ANGLE_RAD);
const SPAN_X = LOGICAL_WIDTH + MARGIN * 2;

function newDrop(): RainDrop {
  return {
    x: Math.random() * SPAN_X - MARGIN,
    y: Math.random() * (LOGICAL_HEIGHT + MARGIN * 2) - MARGIN,
    speed: SPEED_MIN + Math.random() * (SPEED_MAX - SPEED_MIN),
    len: LEN_MIN + Math.random() * (LEN_MAX - LEN_MIN),
    alpha: ALPHA_MIN + Math.random() * (ALPHA_MAX - ALPHA_MIN),
    width: WIDTH_MIN + Math.random() * (WIDTH_MAX - WIDTH_MIN),
  };
}

export class InkRainLayer {
  readonly view = new Container();
  private readonly g = new Graphics();
  private readonly drops: RainDrop[] = [];
  private lastCameraX: number | null = null;

  constructor() {
    this.view.addChild(this.g);
    for (let i = 0; i < DROP_COUNT; i++) this.drops.push(newDrop());
  }

  /** 毎フレーム呼ぶ。cameraXはワールドのカメラ位置(雨を逆方向に流して奥行きを出す) */
  update(dt: number, cameraX: number): void {
    const dxCam = this.lastCameraX === null ? 0 : (cameraX - this.lastCameraX) * CAMERA_DRIFT;
    this.lastCameraX = cameraX;

    this.g.clear();
    for (const d of this.drops) {
      d.y += d.speed * COS_A * dt;
      d.x += d.speed * SIN_A * dt - dxCam;
      // 下端を抜けたら上へ戻し、左右へ出たらラップ(粒は使い回す)
      if (d.y - d.len > LOGICAL_HEIGHT + MARGIN) {
        const fresh = newDrop();
        fresh.y = -MARGIN;
        Object.assign(d, fresh);
      }
      if (d.x < -MARGIN) d.x += SPAN_X;
      else if (d.x > LOGICAL_WIDTH + MARGIN) d.x -= SPAN_X;

      this.g
        .moveTo(d.x, d.y)
        .lineTo(d.x - SIN_A * d.len, d.y - COS_A * d.len)
        .stroke({ color: COLOR_SUMI_DARK, alpha: d.alpha, width: d.width });
    }
  }

  destroy(): void {
    this.view.destroy({ children: true });
  }
}
