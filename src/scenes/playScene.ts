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
import type { InputSource } from '../core/input';
import type { Scene } from '../core/scene';
import { tuning } from '../core/tuning';
import { Player } from '../entities/player';
import { BrushStrokeView } from '../ink/brushRender';
import { buildStroke } from '../ink/brushStroke';
import { InkSplatterSystem } from '../ink/inkSplatter';
import { InkSplatterView } from '../ink/inkSplatterView';
import { InkStainLayer } from '../ink/inkStain';

const SPLATTER_CAPACITY = 2000; // SPEC 9: 同時パーティクル上限
const SPLATTER_SEED = 0x5a17;
const LANDING_MIN_SPEED = 400; // これ未満の落下速度では飛沫を出さない
const LANDING_FULL_SPEED = 900; // この落下速度で飛沫数が最大になる
const GROUND_STROKE_SEED = 7;

export class PlayScene implements Scene {
  private readonly container = new Container();
  private readonly player: Player;
  private readonly playerView = new Graphics();
  private readonly splatter = new InkSplatterSystem(SPLATTER_CAPACITY, SPLATTER_SEED);
  private readonly splatterView = new InkSplatterView();
  private readonly stains: InkStainLayer;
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
    const fallSpeed = this.player.vy; // 着地判定用に更新前の落下速度を控える
    this.player.update(dt, this.input.read(), tuning, GROUND_Y, LOGICAL_WIDTH);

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

    // かすれ率スライダーが動いたら地面の筆致を作り直す(変更時のみ)
    if (tuning.strokeScratchiness !== this.groundScratchiness) this.rebuildGroundStroke();

    this.syncView();
    this.splatterView.draw(this.splatter.particles);
  }

  exit(): void {
    this.stage.removeChild(this.container);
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
