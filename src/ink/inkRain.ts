// 墨の雨(SPEC 6.5 ステージ3「荒寺」の舞台演出)。Pixi描画層。
// 画面座標に斜めの雨筋を流す手続き生成エフェクト。ロジック(判定・状態)には一切関与しない。
// 濃淡・太さの違う筋を混ぜて「細い墨の雨筋」(D-16の絵と同じ傾き方向)に見せる。
import { Assets, Container, Graphics, Sprite } from 'pixi.js';
import type { Texture } from 'pixi.js';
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
// 墨の稲妻(SPEC 6.5 v1.5.3「嵐の間」、達也さん採用 2026-07-12)
const STRIKE_MIN_INTERVAL = 7; // 次の稲妻までの最短秒
const STRIKE_RAND_INTERVAL = 9; // 追加のランダム幅
const FLASH_SEC = 0.14; // 画面が和紙色に抜ける時間
const BOLT_SEC = 0.32; // 稲妻の残像
const SURGE_SEC = 3.0; // 雨が強まる時間
const SURGE_MULT = 1.9; // 強まり中の雨速倍率
const FLASH_ALPHA = 0.65;
const COLOR_WASHI = 0xf5f0e6;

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
  private readonly fx = new Graphics(); // 稲妻と閃光
  private readonly drops: RainDrop[] = [];
  private lastCameraX: number | null = null;
  private nextStrike = 4; // 最初の一撃は早めに(嵐の空気を先に見せる)
  private strikeT = 999; // 現在の稲妻の経過秒(999=非発生)
  private surgeT = 0; // 雨が強まる残り秒
  private bolt: { x: number; y: number }[] = [];
  private boltTextures: Texture[] = []; // Gemini製の稲妻(D-25)。無い間はコード描画
  private boltSprite: Sprite | null = null;

  private readonly rainOn: boolean;
  private readonly autoStrike: boolean;

  /** rain=false: 雨筋なし(稲妻のみ)。autoStrike=false: 間隔での自動発火なし(strike()で撃つ)。
   * どちらもS4ボス戦「形態3の稲妻連動」用(SPEC v1.5.9)。省略時は従来のS3嵐と同じ */
  constructor(opts: { rain?: boolean; autoStrike?: boolean } = {}) {
    this.rainOn = opts.rain !== false;
    this.autoStrike = opts.autoStrike !== false;
    this.view.addChild(this.g, this.fx);
    for (let i = 0; i < DROP_COUNT; i++) this.drops.push(newDrop());
    void this.loadBoltArt();
  }

  /** 稲妻を一撃落とす(閃光→残像→数秒の豪雨)。screenXを渡すとその近くに落ちる(ボス連動用) */
  strike(screenX?: number): void {
    this.strikeT = 0;
    this.surgeT = SURGE_SEC;
    const x = Math.min(
      LOGICAL_WIDTH - MARGIN,
      Math.max(MARGIN, screenX ?? MARGIN + Math.random() * (LOGICAL_WIDTH - MARGIN * 2)),
    );
    if (this.boltTextures.length > 0) {
      // Gemini製の稲妻(D-25、達也さん指定 2026-07-12)
      if (this.boltSprite) this.boltSprite.destroy();
      const tex = this.boltTextures[Math.floor(Math.random() * this.boltTextures.length)];
      const s = new Sprite(tex);
      s.anchor.set(0.5, 0);
      const sc = (LOGICAL_HEIGHT * 0.85) / tex.height;
      s.scale.set(Math.random() < 0.5 ? -sc : sc, sc);
      s.position.set(x, -6);
      this.view.addChild(s);
      this.boltSprite = s;
      this.bolt = []; // コード描画の稲妻は使わない
    } else {
      this.makeBolt(x);
    }
  }

  /** Gemini製の稲妻(D-25)。未生成は想定内(コード描画で動く) */
  private async loadBoltArt(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    for (const f of ['lightning-0.png', 'lightning-1.png']) {
      try {
        this.boltTextures.push(await Assets.load<Texture>(`${base}art/stage/${f}`));
      } catch {
        // 未生成はスキップ
      }
    }
  }

  /** 稲妻の折れ線を作る(上端から地面近くまでジグザグに降ろす) */
  private makeBolt(x0: number): void {
    this.bolt = [];
    let x = x0;
    for (let y = -10; y < LOGICAL_HEIGHT * 0.82; y += 46 + Math.random() * 40) {
      this.bolt.push({ x, y });
      x += (Math.random() - 0.5) * 130;
    }
  }

  /** 毎フレーム呼ぶ。cameraXはワールドのカメラ位置(雨を逆方向に流して奥行きを出す) */
  update(dt: number, cameraX: number): void {
    const dxCam = this.lastCameraX === null ? 0 : (cameraX - this.lastCameraX) * CAMERA_DRIFT;
    this.lastCameraX = cameraX;

    // 墨の稲妻(嵐の間): 閃光→稲妻の残像→数秒の豪雨。
    // 自動発火はS3の嵐のみ(ボス連動モードはstrike()から撃つ)
    if (this.autoStrike) {
      this.nextStrike -= dt;
      if (this.nextStrike <= 0) {
        this.nextStrike = STRIKE_MIN_INTERVAL + Math.random() * STRIKE_RAND_INTERVAL;
        this.strike();
      }
    }
    this.strikeT += dt;
    this.surgeT = Math.max(0, this.surgeT - dt);
    this.fx.clear();
    if (this.strikeT < FLASH_SEC) {
      this.fx
        .rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT)
        .fill({ color: COLOR_WASHI, alpha: FLASH_ALPHA * (1 - this.strikeT / FLASH_SEC) });
    }
    if (this.boltSprite) {
      this.boltSprite.visible = this.strikeT < BOLT_SEC;
      this.boltSprite.alpha = Math.max(0, 1 - this.strikeT / BOLT_SEC);
    }
    if (this.strikeT < BOLT_SEC && this.bolt.length > 1) {
      const a = 0.9 * (1 - this.strikeT / BOLT_SEC);
      this.fx.moveTo(this.bolt[0].x, this.bolt[0].y);
      for (const pt of this.bolt.slice(1)) this.fx.lineTo(pt.x, pt.y);
      this.fx.stroke({ color: COLOR_SUMI_DARK, width: 3.5, alpha: a });
    }
    const m = this.surgeT > 0 ? SURGE_MULT : 1;

    if (!this.rainOn) return; // 稲妻のみモード(S4ボス戦)は雨筋を描かない
    this.g.clear();
    for (const d of this.drops) {
      d.y += d.speed * m * COS_A * dt;
      d.x += d.speed * m * SIN_A * dt - dxCam;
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
