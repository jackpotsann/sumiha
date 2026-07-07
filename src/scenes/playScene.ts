// プレイシーン(Phase 0)。和紙背景の上に仮地面と矩形プレイヤーを描く。
// ロジック(Player)とPixi描画の橋渡しはこのクラスだけが行う。
import { Container, Graphics } from 'pixi.js';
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

export class PlayScene implements Scene {
  private readonly container = new Container();
  private readonly player: Player;
  private readonly playerView = new Graphics();

  constructor(
    private readonly stage: Container,
    private readonly input: InputSource,
  ) {
    this.player = new Player(200, GROUND_Y - 80);
  }

  enter(): void {
    // レターボックスの境界を薄墨の枠で示す(論理領域の可視化)
    const frame = new Graphics()
      .rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT)
      .stroke({ width: 2, color: COLOR_SUMI_MID, alpha: 0.15 });

    // 仮地面(濃墨の帯)
    const ground = new Graphics()
      .rect(0, GROUND_Y, LOGICAL_WIDTH, LOGICAL_HEIGHT - GROUND_Y)
      .fill({ color: COLOR_SUMI_DARK, alpha: 0.9 });

    // 矩形プレイヤー(Phase 1で筆致化)
    this.playerView
      .rect(0, 0, this.player.width, this.player.height)
      .fill({ color: COLOR_SUMI_DARK });

    this.container.addChild(frame, ground, this.playerView);
    this.stage.addChild(this.container);
    this.syncView();
  }

  update(dt: number): void {
    this.player.update(dt, this.input.read(), tuning, GROUND_Y, LOGICAL_WIDTH);
    this.syncView();
  }

  exit(): void {
    this.stage.removeChild(this.container);
    this.container.destroy({ children: true });
  }

  private syncView(): void {
    this.playerView.position.set(this.player.x, this.player.y);
  }
}
