// プレイシーン(Phase 1進行中)。和紙背景の上に筆致の地面と矩形プレイヤーを描く。
// ロジック(Player/InkSplatterSystem)とPixi描画の橋渡しはこのクラスだけが行う。
import { Container, Graphics } from 'pixi.js';
import type { Renderer } from 'pixi.js';
import {
  COLOR_SUMI_DARK,
  COLOR_SUMI_MID,
  GROUND_Y,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
} from '../core/constants';
import { playSlashSe } from '../audio/slashSe';
import type { InputSnapshot, InputSource } from '../core/input';
import type { Scene } from '../core/scene';
import { tuning } from '../core/tuning';
import { Player } from '../entities/player';
import { PlayerFsm } from '../entities/playerFsm';
import { BrushStrokeView } from '../ink/brushRender';
import { buildStroke } from '../ink/brushStroke';
import type { Vec2 } from '../ink/brushStroke';
import { InkSplatterSystem } from '../ink/inkSplatter';
import { InkSplatterView } from '../ink/inkSplatterView';
import { InkStainLayer } from '../ink/inkStain';

const SPLATTER_CAPACITY = 2000; // SPEC 9: 同時パーティクル上限
const SPLATTER_SEED = 0x5a17;
const LANDING_MIN_SPEED = 400; // これ未満の落下速度では飛沫を出さない
const LANDING_FULL_SPEED = 900; // この落下速度で飛沫数が最大になる
const GROUND_STROKE_SEED = 7;

// 斬撃軌跡エフェクトの時間割(描かれる→保持→薄れて消える)
const SLASH_DRAW_TIME = 0.07;
const SLASH_HOLD_TIME = 0.12;
const SLASH_FADE_TIME = 0.28;

interface SlashEffect {
  view: BrushStrokeView;
  age: number;
}

export class PlayScene implements Scene {
  private readonly container = new Container();
  private readonly player: Player;
  private readonly playerView = new Graphics();
  private readonly splatter = new InkSplatterSystem(SPLATTER_CAPACITY, SPLATTER_SEED);
  private readonly splatterView = new InkSplatterView();
  private readonly stains: InkStainLayer;
  private readonly fsm = new PlayerFsm();
  private readonly slashEffects: SlashEffect[] = [];
  private slashSeed = 1; // 振りごとに変えて軌跡の表情を散らす
  private groundStroke: BrushStrokeView | null = null;
  private groundScratchiness = -1; // スライダー変更検知用
  private wasOnGround = false;

  constructor(
    private readonly stage: Container,
    private readonly input: InputSource,
    renderer: Renderer,
  ) {
    this.player = new Player(200, GROUND_Y - 80);
    this.stains = new InkStainLayer(renderer, LOGICAL_WIDTH, LOGICAL_HEIGHT);
  }

  enter(): void {
    // レターボックスの境界を薄墨の枠で示す(論理領域の可視化)
    const frame = new Graphics()
      .rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT)
      .stroke({ width: 2, color: COLOR_SUMI_MID, alpha: 0.15 });

    // 地面: 濃墨の帯 + 上端に一筆の払い(筆致の実地確認を兼ねる)
    const ground = new Graphics()
      .rect(0, GROUND_Y + 6, LOGICAL_WIDTH, LOGICAL_HEIGHT - GROUND_Y - 6)
      .fill({ color: COLOR_SUMI_DARK, alpha: 0.9 });

    // 矩形プレイヤー(Step Cで筆致化)
    this.playerView
      .rect(0, 0, this.player.width, this.player.height)
      .fill({ color: COLOR_SUMI_DARK });

    this.container.addChild(
      frame,
      ground,
      this.stains.sprite,
      this.playerView,
      this.splatterView.view,
    );
    this.rebuildGroundStroke();
    this.stage.addChild(this.container);
    this.syncView();
  }

  update(dt: number): void {
    const raw = this.input.read();

    // 状態機械を物理より先に更新し、状態に応じて物理への入力を絞る(SPEC 6.3)
    const events = this.fsm.update(dt, {
      slashPressed: raw.slashPressed,
      moveX: raw.moveX,
      onGround: this.player.onGround,
    }, tuning);
    if (events.slashStarted !== 0) this.onSlashStarted(events.slashStarted);

    const filtered: InputSnapshot = {
      moveX: this.fsm.blocksMovement() ? 0 : raw.moveX,
      jumpPressed: this.fsm.blocksJump() ? false : raw.jumpPressed,
      jumpHeld: raw.jumpHeld, // 可変ジャンプのカット誤発火を防ぐため保持は素通し
      slashPressed: raw.slashPressed,
    };

    const fallSpeed = this.player.vy; // 着地判定用に更新前の落下速度を控える
    this.player.update(dt, filtered, tuning, GROUND_Y, LOGICAL_WIDTH);

    // 着地の瞬間: 落下の勢いに応じて足元から飛沫(SPEC 5.4)
    if (this.player.onGround && !this.wasOnGround && fallSpeed > LANDING_MIN_SPEED) {
      const power = Math.min(1, fallSpeed / LANDING_FULL_SPEED);
      this.splatter.emit({
        x: this.player.x + this.player.width / 2,
        y: GROUND_Y - 2,
        dirX: 0,
        dirY: -1, // 上向きに弾け、重力で落ちて染みになる
        speed: tuning.splatterSpeed * power,
        count: Math.round(tuning.splatterCount * power),
        spread: 2.4,
      });
    }
    this.wasOnGround = this.player.onGround;

    const landed = this.splatter.update(dt, tuning.splatterGravity, GROUND_Y + 4);
    this.stains.bake(landed);
    this.updateSlashEffects(dt);

    // かすれ率スライダーが動いたら地面の筆致を作り直す(変更時のみ)
    if (tuning.strokeScratchiness !== this.groundScratchiness) this.rebuildGroundStroke();

    this.syncView();
    this.splatterView.draw(this.splatter.particles);
  }

  /** 斬撃開始: 軌跡の筆致+方向に沿った飛沫+SE(SPEC 5.6/8) */
  private onSlashStarted(stage: 1 | 2 | 3): void {
    const f = this.fsm.facing;
    const cx = this.player.x + this.player.width / 2;
    const feetY = this.player.y + this.player.height;

    // 段ごとの軌跡: 縦 → 横 → 払い(SPEC 6.2)。制御点はプレイヤー基準
    let points: Vec2[];
    let width: number;
    let splatterDir: Vec2;
    let power = 1;
    if (stage === 1) {
      points = [
        { x: cx + f * 10, y: feetY - 95 },
        { x: cx + f * 45, y: feetY - 50 },
        { x: cx + f * 60, y: feetY - 8 },
      ];
      width = 13;
      splatterDir = { x: f * 0.4, y: 1 }; // 振り下ろし方向
    } else if (stage === 2) {
      points = [
        { x: cx - f * 5, y: feetY - 52 },
        { x: cx + f * 50, y: feetY - 58 },
        { x: cx + f * 100, y: feetY - 48 },
      ];
      width = 15;
      splatterDir = { x: f, y: -0.1 };
    } else {
      points = [
        { x: cx - f * 15, y: feetY - 15 },
        { x: cx + f * 55, y: feetY - 45 },
        { x: cx + f * 135, y: feetY - 72 },
      ];
      width = 20;
      splatterDir = { x: f, y: -0.45 };
      power = 1.5; // 払いは飛沫も派手に
    }

    const geo = buildStroke(points, {
      seed: this.slashSeed++,
      baseWidth: width,
      entry: 'sharp',
      exit: 'harai',
      // 速い振りほどかすれる(SPEC 5.6)— 3段目は基準+0.15
      scratchiness: Math.min(1, tuning.strokeScratchiness + (stage === 3 ? 0.15 : 0.05)),
      wobble: 0.35,
      samples: 40,
    });
    const view = new BrushStrokeView(geo, { nijimi: stage === 3 });
    view.setProgress(0);
    this.container.addChild(view.view);
    this.slashEffects.push({ view, age: 0 });

    this.splatter.emit({
      x: cx + f * 50,
      y: feetY - 45,
      dirX: splatterDir.x,
      dirY: splatterDir.y,
      speed: tuning.splatterSpeed * power,
      count: Math.round(tuning.splatterCount * power),
      spread: 1.1,
    });
    playSlashSe(stage, tuning);
  }

  /** 軌跡の描き順アニメ→保持→フェードアウト */
  private updateSlashEffects(dt: number): void {
    for (let i = this.slashEffects.length - 1; i >= 0; i--) {
      const fx = this.slashEffects[i];
      fx.age += dt;
      fx.view.setProgress(Math.min(1, fx.age / SLASH_DRAW_TIME));
      const fadeAge = fx.age - SLASH_DRAW_TIME - SLASH_HOLD_TIME;
      if (fadeAge > 0) fx.view.view.alpha = Math.max(0, 1 - fadeAge / SLASH_FADE_TIME);
      if (fadeAge > SLASH_FADE_TIME) {
        fx.view.destroy();
        this.slashEffects.splice(i, 1);
      }
    }
  }

  exit(): void {
    this.stage.removeChild(this.container);
    for (const fx of this.slashEffects) fx.view.destroy();
    this.slashEffects.length = 0;
    this.groundStroke?.destroy();
    this.splatterView.destroy();
    this.stains.destroy();
    this.container.destroy({ children: true });
  }

  private rebuildGroundStroke(): void {
    this.groundScratchiness = tuning.strokeScratchiness;
    this.groundStroke?.destroy();
    const geo = buildStroke(
      [
        { x: -30, y: GROUND_Y + 10 },
        { x: 320, y: GROUND_Y + 6 },
        { x: 640, y: GROUND_Y + 12 },
        { x: 960, y: GROUND_Y + 5 },
        { x: LOGICAL_WIDTH + 30, y: GROUND_Y + 9 },
      ],
      {
        seed: GROUND_STROKE_SEED,
        baseWidth: 22,
        entry: 'sharp',
        exit: 'harai',
        scratchiness: tuning.strokeScratchiness,
        wobble: 0.5,
        samples: 96,
      },
    );
    this.groundStroke = new BrushStrokeView(geo);
    // 地面帯のすぐ上(染みスプライトの下)に差し込む
    this.container.addChildAt(this.groundStroke.view, 2);
  }

  private syncView(): void {
    this.playerView.position.set(this.player.x, this.player.y);
  }
}
