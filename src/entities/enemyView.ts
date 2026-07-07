// 敵の筆致描画(Pixi層)。SPEC 5.5(出現・撃破演出)/ 5.7(造形ルール)。
// 墨足軽=平たい陣笠+猫背+短刀、飛墨=払いの翼。目は和紙色の白抜き。
// ロジック(enemies.ts)の状態を毎フレーム sync で反映するだけで、判定は持たない。
import { Container, Graphics } from 'pixi.js';
import { COLOR_SUMI_DARK, COLOR_WASHI } from '../core/constants';
import { BrushStrokeView } from '../ink/brushRender';
import { buildStroke } from '../ink/brushStroke';
import type { StrokeStyle, Vec2 } from '../ink/brushStroke';
import { DEATH_DURATION, SPAWN_DURATION } from './enemies';
import type { Enemy } from './enemies';

// 出現演出の時間割(SPEC 5.5: 雫→墨だまり→筆致が立ち上がる)
const DROP_END = 0.25; // 雫の落下
const PUDDLE_END = 0.4; // 墨だまりが広がる
const DROP_START_HEIGHT = 90;

interface StrokeDef {
  points: Vec2[];
  style: Omit<StrokeStyle, 'seed'>;
}

// 造形はローカル座標(足元中心=原点、前方=+x)。facingはコンテナのscale.xで反転
const ASHIGARU_STROKES: StrokeDef[] = [
  {
    // 陣笠(平たい)
    points: [
      { x: -26, y: -50 },
      { x: 0, y: -58 },
      { x: 26, y: -50 },
    ],
    style: { baseWidth: 9, entry: 'blunt', exit: 'tome', scratchiness: 0.25, wobble: 0.4, samples: 24 },
  },
  {
    // 猫背の胴(前かがみ)
    points: [
      { x: 2, y: -46 },
      { x: 10, y: -28 },
      { x: 4, y: -4 },
    ],
    style: { baseWidth: 17, entry: 'blunt', exit: 'tome', scratchiness: 0.3, wobble: 0.5, samples: 28 },
  },
  {
    // 短刀
    points: [
      { x: 10, y: -26 },
      { x: 30, y: -30 },
    ],
    style: { baseWidth: 4, entry: 'sharp', exit: 'harai', scratchiness: 0.2, wobble: 0.2, samples: 12 },
  },
];

const CROW_WING_STROKES: StrokeDef[] = [
  {
    // 左翼(払い)
    points: [
      { x: 0, y: -14 },
      { x: -16, y: -24 },
      { x: -32, y: -30 },
    ],
    style: { baseWidth: 8, entry: 'blunt', exit: 'harai', scratchiness: 0.35, wobble: 0.4, samples: 20 },
  },
  {
    // 右翼(払い)
    points: [
      { x: 0, y: -14 },
      { x: 16, y: -26 },
      { x: 34, y: -34 },
    ],
    style: { baseWidth: 8, entry: 'blunt', exit: 'harai', scratchiness: 0.35, wobble: 0.4, samples: 20 },
  },
];

export class EnemyView {
  readonly view = new Container();
  private readonly spawnFx = new Graphics(); // 雫・墨だまり
  private readonly bodyStrokes: BrushStrokeView[] = [];
  private readonly wings = new Container(); // 飛墨の羽ばたき用
  private readonly eyes = new Graphics();

  constructor(private readonly enemy: Enemy) {
    this.view.addChild(this.spawnFx);

    if (enemy.kind === 'ashigaru') {
      for (const def of ASHIGARU_STROKES) this.addStroke(def, this.view);
      // 白抜きの目(SPEC 5.7)。陣笠の下、進行方向側
      this.eyes.circle(11, -42, 2.6).fill({ color: COLOR_WASHI });
    } else {
      // 胴体(小さな墨塊)
      const body = new Graphics().ellipse(0, -13, 13, 9).fill({ color: COLOR_SUMI_DARK });
      this.view.addChild(this.wings);
      this.view.addChild(body);
      for (const def of CROW_WING_STROKES) this.addStroke(def, this.wings);
      this.eyes.circle(7, -14, 2).fill({ color: COLOR_WASHI });
    }
    this.view.addChild(this.eyes);
    this.setBodyProgress(0);
  }

  /** ロジックの状態を描画へ反映する(毎フレーム) */
  sync(): void {
    const e = this.enemy;
    this.view.position.set(e.x, e.y);
    this.view.scale.x = e.facing;

    if (e.state === 'spawning') {
      this.drawSpawn(e.stateTime);
    } else if (e.state === 'active') {
      this.spawnFx.clear();
      this.setBodyProgress(1);
      this.view.alpha = 1;
      if (e.kind === 'crow') {
        // 羽ばたき(上下にひらめく)
        this.wings.scale.y = 1 + Math.sin(e.age * 12) * 0.28;
      } else {
        // 歩きの上下動(わずか)
        this.view.scale.y = 1 + Math.sin(e.age * 9) * 0.02;
      }
    } else if (e.state === 'dying') {
      // ほどけて崩れる: 薄れながら筆致の描き順を巻き戻す(SPEC 5.5 撃破)
      const p = Math.min(1, e.stateTime / DEATH_DURATION);
      this.view.alpha = 1 - p;
      this.setBodyProgress(1 - p * 0.7);
      this.eyes.alpha = Math.max(0, 1 - p * 2); // 目は先に消える
    }
  }

  destroy(): void {
    for (const s of this.bodyStrokes) s.destroy();
    this.view.destroy({ children: true });
  }

  private addStroke(def: StrokeDef, parent: Container): void {
    // シードは形の座標から決める(同じ敵種は同じ筆致=記号性、SPEC 5.1)
    const seed = Math.round(def.points[0].x * 31 + def.points[0].y * 7 + def.style.baseWidth);
    const geo = buildStroke(def.points, { ...def.style, seed });
    const v = new BrushStrokeView(geo, { nijimi: false });
    this.bodyStrokes.push(v);
    parent.addChild(v.view);
  }

  private setBodyProgress(p: number): void {
    for (const s of this.bodyStrokes) s.setProgress(p);
    this.eyes.visible = p >= 1;
  }

  /** 出現: 雫が落ち→墨だまり→筆致が立ち上がる(SPEC 5.5, 0.6s) */
  private drawSpawn(t: number): void {
    const g = this.spawnFx;
    g.clear();
    if (t < DROP_END) {
      // 雫の落下(上から原点へ)
      const p = t / DROP_END;
      const y = -DROP_START_HEIGHT * (1 - p * p);
      g.circle(0, y - 6, 5 + p * 2).fill({ color: COLOR_SUMI_DARK });
    }
    if (t >= DROP_END * 0.9) {
      // 墨だまりが広がる
      const p = Math.min(1, (t - DROP_END * 0.9) / (PUDDLE_END - DROP_END * 0.9));
      g.ellipse(0, -2, 10 + 18 * p, 3 + 3 * p).fill({ color: COLOR_SUMI_DARK, alpha: 0.9 });
    }
    // シルエットが立ち上がる(描き順アニメ)
    const bodyP = t < PUDDLE_END ? 0 : (t - PUDDLE_END) / (SPAWN_DURATION - PUDDLE_END);
    this.setBodyProgress(Math.max(0, Math.min(1, bodyP)));
  }
}
