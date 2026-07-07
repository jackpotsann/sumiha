// プレイヤーの筆致描画(Pixi層)。SPEC 5.7: 深い編笠+着流し、目は描かない。
// ref_player_idle.png(静かな立ち姿、待機中は呼吸程度の微動のみ)を目標にする。
// 判定は持たない — 物理は Player(40×80の矩形)のまま、その上に筆致を重ねる。
import { Container } from 'pixi.js';
import { BrushStrokeView } from '../ink/brushRender';
import { buildStroke } from '../ink/brushStroke';
import type { StrokeStyle, Vec2 } from '../ink/brushStroke';
import type { Player } from './player';
import type { PlayerFsm } from './playerFsm';

interface StrokeDef {
  points: Vec2[];
  style: StrokeStyle;
}

// ローカル座標: 足元中心=原点、前方=+x(facingはscale.xで反転)
const STROKES: StrokeDef[] = [
  {
    // 編笠(深く、顔を隠す。SPEC 5.7: プレイヤーは目を描かない)
    points: [
      { x: -26, y: -64 },
      { x: 0, y: -78 },
      { x: 26, y: -64 },
    ],
    style: {
      seed: 11,
      baseWidth: 13,
      entry: 'blunt',
      exit: 'tome',
      scratchiness: 0.2,
      wobble: 0.35,
      samples: 26,
    },
  },
  {
    // 着流しの胴(裾へ払い抜く)
    points: [
      { x: 0, y: -60 },
      { x: -3, y: -36 },
      { x: 4, y: -4 },
    ],
    style: {
      seed: 12,
      baseWidth: 20,
      entry: 'blunt',
      exit: 'harai',
      scratchiness: 0.3,
      wobble: 0.5,
      samples: 30,
    },
  },
  {
    // 腰の刀(鞘)
    points: [
      { x: 4, y: -36 },
      { x: -26, y: -44 },
    ],
    style: {
      seed: 13,
      baseWidth: 4,
      entry: 'sharp',
      exit: 'harai',
      scratchiness: 0.15,
      wobble: 0.2,
      samples: 12,
    },
  },
];

const BREATH_FREQ = 2.4; // rad/s(呼吸程度の微動)
const BREATH_AMP = 0.008;
const RUN_LEAN = 0.08; // 走り中の前傾(rad)
const BLINK_FREQ = 18; // 無敵中の点滅

export class PlayerBrushView {
  readonly view = new Container();
  private readonly strokes: BrushStrokeView[] = [];
  private time = 0;

  constructor() {
    for (const def of STROKES) {
      const v = new BrushStrokeView(buildStroke(def.points, def.style), { nijimi: false });
      this.strokes.push(v);
      this.view.addChild(v.view);
    }
  }

  /** 物理とFSMの状態を反映する(毎フレーム) */
  sync(dt: number, player: Player, fsm: PlayerFsm): void {
    this.time += dt;
    this.view.position.set(player.x + player.width / 2, player.y + player.height);
    this.view.scale.x = fsm.facing;

    // 待機=呼吸、走り=前傾、空中=直立
    const running = fsm.state === 'run';
    this.view.rotation = running ? RUN_LEAN * fsm.facing : 0;
    this.view.scale.y =
      fsm.state === 'idle' ? 1 + Math.sin(this.time * BREATH_FREQ) * BREATH_AMP : 1;

    // 被弾後無敵は点滅、死亡は薄く沈む
    if (fsm.state === 'dead') {
      this.view.alpha = 0.35;
    } else if (fsm.invulnRemaining > 0) {
      this.view.alpha = Math.sin(this.time * BLINK_FREQ) > 0 ? 1 : 0.35;
    } else {
      this.view.alpha = 1;
    }
  }

  destroy(): void {
    for (const s of this.strokes) s.destroy();
    this.view.destroy({ children: true });
  }
}
