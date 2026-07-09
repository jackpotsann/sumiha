// 溜めゲージ(SPEC 7): 柄+刀身の細長い形が墨で満ちていく。溜め中のみ表示。
// 配置は左上セーフエリア内(SPEC 4)。HP「正」実装後(Phase 2 Step F)はその下に移す。
import { Container, Graphics } from 'pixi.js';
import { COLOR_SUMI_DARK, COLOR_SUMI_MID } from '../core/constants';

const POS_X = 64; // セーフエリア(画面端5%)内
const POS_Y = 64;
const HANDLE_LEN = 24; // 柄
const BLADE_LEN = 120; // 刀身
const BLADE_H = 8;
const FULL_BLINK_FREQ = 20; // 満タン時の明滅(rad/s)

export class ChargeGauge {
  readonly view = new Container();
  private readonly fill = new Graphics();

  constructor() {
    // 柄(塗り)+刀身(輪郭)。満ちる墨は fill に毎フレーム描く
    const frame = new Graphics()
      .rect(0, 1, HANDLE_LEN, BLADE_H - 2)
      .fill({ color: COLOR_SUMI_DARK })
      .rect(HANDLE_LEN + 3, 0, BLADE_LEN, BLADE_H)
      .stroke({ width: 1.5, color: COLOR_SUMI_MID });
    this.view.addChild(this.fill, frame);
    this.view.position.set(POS_X, POS_Y);
    this.view.visible = false;
  }

  /** ratio: 溜め割合(0で非表示、1以上で満タン=明滅)。time: 明滅用の経過秒 */
  update(ratio: number, time: number): void {
    if (ratio <= 0) {
      this.view.visible = false;
      return;
    }
    this.view.visible = true;
    const r = Math.min(1, ratio);
    const full = ratio >= 1;
    this.fill
      .clear()
      .rect(HANDLE_LEN + 3, 0, BLADE_LEN * r, BLADE_H)
      .fill({
        color: COLOR_SUMI_DARK,
        alpha: full ? (Math.sin(time * FULL_BLINK_FREQ) > 0 ? 1 : 0.5) : 0.85,
      });
  }

  destroy(): void {
    this.view.destroy({ children: true });
  }
}
