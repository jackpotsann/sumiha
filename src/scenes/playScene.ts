// プレイシーン(Phase 1)。ロジック(Player/FSM/敵/飛沫)とPixi描画の橋渡しは
// このクラスだけが行う。敵のスポーンはPhase 1のデモ用ウェーブ(ステージJSON駆動はPhase 2)。
import { Assets, Container, Graphics, Sprite } from 'pixi.js';
import type { Renderer, Texture } from 'pixi.js';
import { playSlashSe } from '../audio/slashSe';
import { aabbOverlap } from '../core/aabb';
import {
  COLOR_SHU,
  COLOR_SUMI_DARK,
  COLOR_SUMI_MID,
  GROUND_Y,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
} from '../core/constants';
import type { InputSnapshot, InputSource } from '../core/input';
import type { Scene } from '../core/scene';
import { debugFlags, tuning } from '../core/tuning';
import { Enemy } from '../entities/enemies';
import type { EnemyKind } from '../entities/enemies';
import { EnemyView } from '../entities/enemyView';
import { Player } from '../entities/player';
import { PlayerFsm } from '../entities/playerFsm';
import { PlayerSpriteView } from '../entities/playerSpriteView';
import { BrushStrokeView } from '../ink/brushRender';
import { buildStroke } from '../ink/brushStroke';
import { InkSplatterSystem } from '../ink/inkSplatter';
import { InkSplatterView } from '../ink/inkSplatterView';
import { InkStainLayer } from '../ink/inkStain';
import { ChargeGauge } from '../ui/chargeGauge';

const SPLATTER_CAPACITY = 2000; // SPEC 9: 同時パーティクル上限
const SPLATTER_SEED = 0x5a17;
const LANDING_MIN_SPEED = 400; // これ未満の落下速度では飛沫を出さない
const LANDING_FULL_SPEED = 900; // この落下速度で飛沫数が最大になる
const GROUND_STROKE_SEED = 7;

// 斬撃軌跡エフェクトの時間割(描かれる→保持→薄れて消える)
const SLASH_DRAW_TIME = 0.07;
const SLASH_HOLD_TIME = 0.12;
const SLASH_FADE_TIME = 0.28;

// 敵スポーン(Phase 1デモ用): 墨足軽は3体前後で群れる(SPEC 6.4)、飛墨は1羽
const MAX_ASHIGARU = 3;
const ASHIGARU_SPAWN_INTERVAL = 3.5;
const CROW_SPAWN_INTERVAL = 8;
const ASHIGARU_FIRST_SPAWN = 1.2; // シーン開始/復活からの初回出現までの猶予
const CROW_FIRST_SPAWN = 4;
const SPAWN_DISTANCE = 420; // プレイヤーからの出現距離
const CROW_TRAIL_INTERVAL = 0.12; // 飛行軌跡の飛沫間隔(SPEC 5.7)

// 撃破時の飛沫量スケール(敵の強さに応じて派手に)。新しい敵はここに追加する
const DEATH_SPLATTER_SCALE: Record<EnemyKind, number> = { ashigaru: 1.2, crow: 0.8 };

// 死亡→自動リスタート(Phase 1簡易版)。残機制・書き損じ演出はPhase 2(SPEC 6.5)
const RESPAWN_DELAY = 1.6; // 死亡演出を見せてから復活するまでの秒数
const PLAYER_START_X = 200;
const DEATH_DUST_INTERVAL = 0.04; // 塵化: 体から墨の粒が剥がれる間隔(秒)

// 一閃(SPEC 5.6/6.2): 画面振動と多段ヒットの刻み
const SHAKE_TIME = 0.35;
const ISSEN_TICK_INTERVAL = 0.12; // この間隔で同じ敵に再ヒットできる(多段)

interface SlashEffect {
  sprite: Sprite;
  age: number;
  sx: number; // 基準スケール(向き反転込み)
  sy: number;
}

// 段ごとの軌跡スプライト設定。dx/dyはプレイヤー足元中心からのオフセット(論理px)。
// 元画像(trail-*.png)は左向きに振った軌跡として扱い、右向きは反転する。
// 軌跡の割当: 1=縦振り、2=円弧(回転構えの振り回し)、3=横一文字(突きの剣筋)。
// 各段とも複数バリエーションからランダムに1枚選ぶ(同じ絵の使い回し感を消す)。
// rot: 剣筋に合わせる回転(左向き基準。右向きは符号を反転して鏡映を保つ)。
// flipY: 弧の上下反転(180°回転だと筆の入り位置まで逆になるため反転で対処)。
interface TrailVariant {
  file: string;
  rot: number;
  flipY: boolean;
}
interface TrailStageConf {
  width: number;
  dx: number;
  dy: number;
  splatX: number;
  splatY: number;
  power: number;
  variants: TrailVariant[];
}
// 空中袈裟斬り用: 体の前に大きな弧、飛沫は斬り下ろし方向(前下)へ
const AIR_TRAIL_CONF: TrailStageConf = {
  width: 300,
  dx: 45,
  dy: -55,
  splatX: 0.8,
  splatY: 0.7,
  power: 1.4,
  variants: [
    { file: 'trail-arc', rot: 0, flipY: false },
    { file: 'trail-arc2', rot: 0, flipY: false },
  ],
};

const TRAIL_CONF: Record<1 | 2 | 3, TrailStageConf> = {
  1: {
    width: 190,
    dx: 55,
    dy: -90,
    splatX: 0.5,
    splatY: 1,
    power: 1,
    variants: [
      { file: 'trail-v', rot: 0, flipY: false },
      { file: 'trail-v2', rot: 0, flipY: false },
    ],
  },
  2: {
    width: 260,
    dx: 60,
    dy: -75,
    splatX: 1,
    splatY: -0.15,
    power: 1,
    variants: [
      { file: 'trail-arc', rot: 0, flipY: false },
      { file: 'trail-arc2', rot: 0, flipY: false },
    ],
  },
  3: {
    width: 260,
    dx: 90,
    dy: -100,
    splatX: 1,
    splatY: -0.5,
    power: 1.5,
    variants: [
      { file: 'trail-h', rot: -0.5, flipY: false },
      { file: 'trail-h2', rot: 0, flipY: false },
    ],
  },
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class PlayScene implements Scene {
  private readonly container = new Container();
  private readonly player: Player;
  private readonly playerSprite = new PlayerSpriteView();
  private readonly splatter = new InkSplatterSystem(SPLATTER_CAPACITY, SPLATTER_SEED);
  private readonly splatterView = new InkSplatterView();
  private readonly stains: InkStainLayer;
  private readonly fsm = new PlayerFsm();
  private readonly slashEffects: SlashEffect[] = [];
  private readonly enemies: Enemy[] = [];
  private readonly enemyViews = new Map<Enemy, EnemyView>();
  private readonly enemyLayer = new Container();
  private readonly hitboxOverlay = new Graphics();
  private trailTextures: Map<string, Texture> | null = null; // 斬撃軌跡(Gemini製、非同期ロード)
  private swingId = 0; // 同じ振りの多段ヒット防止
  private hitstopTimer = 0; // ヒットストップ(SPEC 6.1)中はロジックを止める
  private respawnTimer = 0; // 死亡してから復活までの残り秒数
  private dustTimer = 0; // 塵化パーティクルの放出間隔管理
  private readonly chargeGauge = new ChargeGauge();
  private shakeTimer = 0; // 一閃の画面振動の残り秒数
  private issenTick = 0; // 一閃の多段ヒット刻み
  private uiTime = 0; // UIの明滅用経過秒
  private chargeMoteTimer = 0; // 溜め中に立ち上る墨の粒の間隔
  private chargeWasFull = false; // 満タン演出を一度だけ出すためのフラグ
  private ashigaruTimer = ASHIGARU_FIRST_SPAWN;
  private crowTimer = CROW_FIRST_SPAWN;
  private groundStroke: BrushStrokeView | null = null;
  private groundScratchiness = -1; // スライダー変更検知用
  private wasOnGround = false;

  constructor(
    private readonly stage: Container,
    private readonly input: InputSource,
    renderer: Renderer,
  ) {
    this.player = new Player(PLAYER_START_X, GROUND_Y - 80);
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

    this.container.addChild(
      frame,
      ground,
      this.stains.sprite,
      this.enemyLayer,
      this.playerSprite.view,
      this.splatterView.view,
      this.hitboxOverlay,
      this.chargeGauge.view,
    );
    this.rebuildGroundStroke();
    this.stage.addChild(this.container);
    void this.loadTrailTextures();
  }

  /** Gemini製の斬撃軌跡テクスチャ(SPEC 5.8)。読み込み完了までは飛沫とSEのみで振れる */
  private async loadTrailTextures(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const files = [
      ...new Set(Object.values(TRAIL_CONF).flatMap((c) => c.variants.map((v) => v.file))),
    ];
    const textures = await Promise.all(
      files.map((n) => Assets.load<Texture>(`${base}art/fx/${n}.png`)),
    );
    this.trailTextures = new Map(files.map((n, i) => [n, textures[i]]));
  }

  update(dt: number): void {
    // ヒットストップ: 世界ごと一瞬止める(描画は直前の状態で静止)
    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      return;
    }

    const raw = this.input.read();

    // 状態機械を物理より先に更新し、状態に応じて物理への入力を絞る(SPEC 6.3)
    const events = this.fsm.update(
      dt,
      {
        slashPressed: raw.slashPressed,
        slashHeld: raw.slashHeld,
        dodgePressed: raw.dodgePressed,
        moveX: raw.moveX,
        onGround: this.player.onGround,
      },
      tuning,
    );
    if (events.slashStarted !== 0) this.onSlashStarted(events.slashStarted);
    if (events.issenStarted) this.onIssenStarted();
    if (events.dodgeStarted) {
      // 回避開始の墨煙(後方へ弾ける、SPEC 6.2)
      this.splatter.emit({
        x: this.playerCenterX() - this.fsm.facing * 16,
        y: this.player.y + this.player.height - 10,
        dirX: -this.fsm.facing,
        dirY: -0.4,
        speed: 130,
        count: 8,
        spread: 1.8,
      });
    }

    // 死亡中: 塵になって崩れながら消え、演出後に自動リスタート(Phase 1。残機制はPhase 2)
    if (this.fsm.state === 'dead') {
      this.respawnTimer -= dt;
      // 塵化(SPEC 5.5「筆致がほどけて墨に還る」のプレイヤー版): 体から墨の粒が舞う
      this.dustTimer -= dt;
      if (this.dustTimer <= 0 && this.respawnTimer > RESPAWN_DELAY * 0.2) {
        this.dustTimer = DEATH_DUST_INTERVAL;
        this.splatter.emit({
          x: this.playerCenterX() + (Math.random() - 0.5) * 36,
          y: this.player.y + Math.random() * this.player.height,
          dirX: -this.fsm.facing * 0.3,
          dirY: -1,
          speed: 90,
          count: 3,
          spread: 2.5,
        });
      }
      if (this.respawnTimer <= 0) this.respawn();
    }

    const filtered: InputSnapshot = {
      moveX: this.fsm.blocksMovement() ? 0 : raw.moveX,
      jumpPressed: this.fsm.blocksJump() ? false : raw.jumpPressed,
      jumpHeld: raw.jumpHeld, // 可変ジャンプのカット誤発火を防ぐため保持は素通し
      slashPressed: raw.slashPressed,
      slashHeld: raw.slashHeld,
      dodgePressed: false, // 回避はFSM側で処理済み(物理層は使わない)
    };

    const fallSpeed = this.player.vy; // 着地判定用に更新前の落下速度を控える
    // 溜め中は移動速度50%(SPEC 6.3)
    const moveTuning =
      this.fsm.state === 'charge' ? { ...tuning, moveSpeed: tuning.moveSpeed * 0.5 } : tuning;
    this.player.update(dt, filtered, moveTuning, GROUND_Y, LOGICAL_WIDTH);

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

    // 回避: 前方へステップし、足元に墨煙を点々と残す(SPEC 6.2)
    if (this.fsm.state === 'dodge') {
      this.player.x = clamp(
        this.player.x + this.fsm.facing * tuning.dodgeSpeed * dt,
        0,
        LOGICAL_WIDTH - this.player.width,
      );
      this.splatter.emit({
        x: this.playerCenterX() - this.fsm.facing * 14,
        y: this.player.y + this.player.height - 6,
        dirX: -this.fsm.facing,
        dirY: -0.5,
        speed: 80,
        count: 2,
        spread: 1.6,
      });
    }

    // 溜め中: 体の周りから墨の粒が立ち上る(溜まるほど激しく)+満タンの瞬間に弾ける
    if (this.fsm.state === 'charge') {
      const ratio = Math.min(1, this.fsm.chargeElapsed / tuning.issenChargeTime);
      const cx = this.playerCenterX();
      const feetY = this.player.y + this.player.height;
      this.chargeMoteTimer -= dt;
      if (this.chargeMoteTimer <= 0) {
        this.chargeMoteTimer = 0.1 - 0.06 * ratio;
        this.splatter.emit({
          x: cx + (Math.random() - 0.5) * 44,
          y: feetY - Math.random() * 20,
          dirX: 0,
          dirY: -1,
          speed: 70 + 110 * ratio,
          count: 1 + Math.round(ratio * 2),
          spread: 0.7,
        });
      }
      if (ratio >= 1 && !this.chargeWasFull) {
        this.chargeWasFull = true;
        // 満タンの合図: 体から放射状に弾ける+軽い音
        this.splatter.emit({
          x: cx,
          y: feetY - 50,
          dirX: 0,
          dirY: -0.3,
          speed: 240,
          count: 14,
          spread: 6.3,
        });
        playSlashSe(1, { ...tuning, seVolume: tuning.seVolume * 0.6, seBrightness: 2800 });
      }
    } else {
      this.chargeWasFull = false;
    }

    // 一閃: 多段ヒット(一定間隔で同じ敵に再ヒット可能にする、SPEC 6.2)
    if (this.fsm.state === 'issen') {
      this.issenTick -= dt;
      if (this.issenTick <= 0) {
        this.issenTick = ISSEN_TICK_INTERVAL;
        this.swingId++;
      }
    }
    // 画面振動(SPEC 5.6: 一閃)。減衰しながらランダムに揺らす
    if (this.shakeTimer > 0) {
      this.shakeTimer -= dt;
      const k = Math.max(0, this.shakeTimer / SHAKE_TIME) * 8;
      this.container.position.set((Math.random() - 0.5) * 2 * k, (Math.random() - 0.5) * 2 * k);
    } else {
      this.container.position.set(0, 0);
    }

    this.updateEnemies(dt);
    this.updateCombat();
    // 死亡中は増援を止める(復活直後に敵が密集するのを防ぐ)
    if (this.fsm.state !== 'dead') this.updateSpawner(dt);

    const landed = this.splatter.update(dt, tuning.splatterGravity, GROUND_Y + 4);
    this.stains.bake(landed);
    this.updateSlashEffects(dt);

    // かすれ率スライダーが動いたら地面の筆致を作り直す(変更時のみ)
    if (tuning.strokeScratchiness !== this.groundScratchiness) this.rebuildGroundStroke();

    // 描画への反映
    this.uiTime += dt;
    this.chargeGauge.update(
      this.fsm.state === 'charge' ? this.fsm.chargeElapsed / tuning.issenChargeTime : 0,
      this.uiTime,
    );
    this.playerSprite.sync(dt, this.player, this.fsm);
    for (const [, view] of this.enemyViews) view.sync();
    this.splatterView.draw(this.splatter.particles);
    this.drawHitboxes();
  }

  exit(): void {
    this.stage.removeChild(this.container);
    for (const fx of this.slashEffects) fx.sprite.destroy();
    this.slashEffects.length = 0;
    for (const [, view] of this.enemyViews) view.destroy();
    this.enemyViews.clear();
    this.groundStroke?.destroy();
    this.playerSprite.destroy();
    this.chargeGauge.destroy();
    this.splatterView.destroy();
    this.stains.destroy();
    this.container.destroy({ children: true });
  }

  private playerCenterX(): number {
    return this.player.x + this.player.width / 2;
  }

  /** 敵の更新・飛墨の軌跡飛沫・消滅した敵の掃除 */
  private updateEnemies(dt: number): void {
    const ctx = {
      playerX: this.playerCenterX(),
      playerY: this.player.y + this.player.height / 2,
      groundY: GROUND_Y,
    };
    for (const e of this.enemies) {
      e.update(dt, ctx);
      // 飛墨は飛行軌跡に小さな飛沫を点々と落とす(SPEC 5.7: 予兆の視覚化)
      if (e.kind === 'crow' && e.state === 'active') {
        e.trailTimer += dt;
        if (e.trailTimer >= CROW_TRAIL_INTERVAL) {
          e.trailTimer = 0;
          this.splatter.emit({
            x: e.x,
            y: e.y - e.h / 2,
            dirX: 0,
            dirY: 1,
            speed: 30,
            count: 1,
            spread: 0.6,
          });
        }
      }
    }
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.state === 'gone') {
        this.enemyViews.get(e)?.destroy();
        this.enemyViews.delete(e);
        this.enemies.splice(i, 1);
      }
    }
  }

  /** 斬撃→敵、敵→プレイヤー(接触ダメージ)の当たり判定 */
  private updateCombat(): void {
    const attackBox = this.fsm.attackHitbox(
      this.player.x,
      this.player.y,
      this.player.width,
      this.player.height,
      tuning,
    );
    if (attackBox) {
      const isIssen = this.fsm.state === 'issen';
      const damage = this.fsm.state === 'slash3' || isIssen || this.fsm.isAirSlash ? 2 : 1; // 払い・一閃・空中袈裟斬りは重い
      for (const e of this.enemies) {
        if (e.hitBySwing === this.swingId) continue;
        const hb = e.hitbox();
        if (!hb || !aabbOverlap(attackBox, hb)) continue;
        e.hitBySwing = this.swingId;
        const died = e.applyHit(damage);
        this.hitstopTimer = (isIssen ? tuning.hitstopIssenMs : tuning.hitstopNormalMs) / 1000;

        // 手応えの飛沫(撃破時は四散、SPEC 5.5)
        const dir = e.x >= this.playerCenterX() ? 1 : -1;
        this.splatter.emit({
          x: e.x,
          y: e.y - e.h / 2,
          dirX: dir,
          dirY: -0.5,
          speed: tuning.splatterSpeed * (died ? 1.4 : 0.8),
          count: Math.round(tuning.splatterCount * (died ? 1.6 * DEATH_SPLATTER_SCALE[e.kind] : 0.7)),
          spread: died ? 5 : 1.6,
        });
        // 地上の敵は足元に大きな染みを残す(SPEC 5.5: 撃破)
        if (died && e.kind === 'ashigaru') {
          this.stains.bake([{ x: e.x, y: GROUND_Y + 4, radius: 11, vx: dir * 120, vy: 0 }]);
        }
      }
    }

    // 接触ダメージ(無敵チートON時は素通り)
    if (!debugFlags.invincible) {
      const pRect = {
        x: this.player.x,
        y: this.player.y,
        w: this.player.width,
        h: this.player.height,
      };
      for (const e of this.enemies) {
        const hb = e.hitbox();
        if (!hb || !aabbOverlap(pRect, hb)) continue;
        const result = this.fsm.applyHit(tuning);
        if (result !== 'ignored') {
          // 被弾の飛沫(後方へ弾ける)
          this.splatter.emit({
            x: this.playerCenterX(),
            y: this.player.y + 30,
            dirX: -this.fsm.facing,
            dirY: -0.6,
            speed: tuning.splatterSpeed * 0.7,
            count: 8,
            spread: 1.2,
          });
          if (result === 'dead') this.onPlayerDied();
          break;
        }
      }
    }
  }

  /** 死亡の瞬間: 筆致が崩れるイメージの大きな飛沫+足元に染み(SPEC 5.5の撃破に準ずる) */
  private onPlayerDied(): void {
    this.respawnTimer = RESPAWN_DELAY;
    const cx = this.playerCenterX();
    this.splatter.emit({
      x: cx,
      y: this.player.y + this.player.height / 2,
      dirX: 0,
      dirY: -0.6,
      speed: tuning.splatterSpeed * 1.3,
      count: Math.round(tuning.splatterCount * 1.5),
      spread: 5,
    });
    this.stains.bake([{ x: cx, y: GROUND_Y + 4, radius: 14, vx: -this.fsm.facing * 100, vy: 0 }]);
  }

  /** 自動リスタート: プレイヤー初期位置・HP全快、敵は仕切り直し(SPEC 6.5: 復活で敵は復活) */
  private respawn(): void {
    this.fsm.reset();
    this.player.x = PLAYER_START_X;
    this.player.y = GROUND_Y - this.player.height;
    this.player.vx = 0;
    this.player.vy = 0;
    for (const [, view] of this.enemyViews) view.destroy();
    this.enemyViews.clear();
    this.enemies.length = 0;
    this.ashigaruTimer = ASHIGARU_FIRST_SPAWN;
    this.crowTimer = CROW_FIRST_SPAWN;
  }

  /** Phase 1のデモ用スポーナー(ステージデータ駆動はPhase 2で置き換え) */
  private updateSpawner(dt: number): void {
    this.ashigaruTimer -= dt;
    this.crowTimer -= dt;
    const cx = this.playerCenterX();
    const spawnX = (): number =>
      clamp(
        cx < LOGICAL_WIDTH / 2 ? cx + SPAWN_DISTANCE : cx - SPAWN_DISTANCE,
        60,
        LOGICAL_WIDTH - 60,
      );

    if (this.ashigaruTimer <= 0) {
      this.ashigaruTimer = ASHIGARU_SPAWN_INTERVAL;
      const count = this.enemies.filter((e) => e.kind === 'ashigaru').length;
      if (count < MAX_ASHIGARU) this.spawnEnemy('ashigaru', spawnX());
    }
    if (this.crowTimer <= 0) {
      this.crowTimer = CROW_SPAWN_INTERVAL;
      if (!this.enemies.some((e) => e.kind === 'crow')) this.spawnEnemy('crow', spawnX());
    }
  }

  private spawnEnemy(kind: EnemyKind, x: number): void {
    const enemy = new Enemy(kind, x, GROUND_Y);
    const view = new EnemyView(enemy);
    this.enemies.push(enemy);
    this.enemyViews.set(enemy, view);
    this.enemyLayer.addChild(view.view);
  }

  /** 一閃発動: 画面横断の巨大横一文字+画面振動+大量飛沫+重いSE(SPEC 5.6) */
  private onIssenStarted(): void {
    this.swingId++;
    this.issenTick = ISSEN_TICK_INTERVAL;
    this.shakeTimer = SHAKE_TIME;
    const f = this.fsm.facing;
    const cx = this.playerCenterX();
    const feetY = this.player.y + this.player.height;

    const tex = this.trailTextures?.get('trail-h2');
    if (tex) {
      const sprite = new Sprite(tex);
      sprite.anchor.set(0.5);
      const s = 1000 / tex.width; // 画面を横断する特大スケール
      sprite.position.set(cx + f * 470, feetY - 95);
      sprite.scale.set(-f * s, s);
      sprite.alpha = 0;
      this.container.addChild(sprite);
      this.slashEffects.push({ sprite, age: 0, sx: -f * s, sy: s });
    }
    this.splatter.emit({
      x: cx + f * 90,
      y: feetY - 95,
      dirX: f,
      dirY: -0.2,
      speed: tuning.splatterSpeed * 1.8,
      count: Math.round(tuning.splatterCount * 2.5),
      spread: 0.9,
    });
    // 最重量のSE(エフェクト序列: 通常 < パリィ < 一閃、SPEC 5.6)
    playSlashSe(3, { ...tuning, seVolume: Math.min(1, tuning.seVolume * 1.5), seWeight: 1 });
  }

  /** 斬撃開始: Gemini製の軌跡スプライト+方向に沿った飛沫+SE(SPEC 5.6/5.8/8) */
  private onSlashStarted(stage: 1 | 2 | 3): void {
    this.swingId++;
    const f = this.fsm.facing;
    const cx = this.playerCenterX();
    const feetY = this.player.y + this.player.height;
    // 空中袈裟斬り(SPEC 6.2 v1.3.1)は専用の大きな弧+重いSE
    const isAir = stage === 1 && this.fsm.isAirSlash;
    const conf = isAir ? AIR_TRAIL_CONF : TRAIL_CONF[stage];

    // バリエーションからランダムに1枚(新旧のプール)
    const variant = conf.variants[Math.floor(Math.random() * conf.variants.length)];
    const tex = this.trailTextures?.get(variant.file);
    if (tex) {
      const sprite = new Sprite(tex);
      sprite.anchor.set(0.5);
      const s = conf.width / tex.width;
      const sy = variant.flipY ? -s : s;
      sprite.position.set(cx + f * conf.dx, feetY + conf.dy);
      sprite.scale.set(-f * s, sy); // 元画像は左向きの振りとして扱う
      // 右向き(鏡映)時は回転の符号も反転し、左右で剣筋を対称に揃える
      sprite.rotation = -f * variant.rot;
      sprite.alpha = 0;
      this.container.addChild(sprite);
      this.slashEffects.push({ sprite, age: 0, sx: -f * s, sy });
    }

    this.splatter.emit({
      x: cx + f * 60,
      y: feetY - 60,
      dirX: f * conf.splatX,
      dirY: conf.splatY,
      speed: tuning.splatterSpeed * conf.power,
      count: Math.round(tuning.splatterCount * conf.power),
      spread: 1.1,
    });
    playSlashSe(isAir ? 3 : stage, tuning);
  }

  /** 軌跡のアニメ: すっと現れ(僅かに拡大)→保持→薄れて消える */
  private updateSlashEffects(dt: number): void {
    for (let i = this.slashEffects.length - 1; i >= 0; i--) {
      const fx = this.slashEffects[i];
      fx.age += dt;
      const draw = Math.min(1, fx.age / SLASH_DRAW_TIME);
      fx.sprite.alpha = draw;
      const pop = 0.9 + 0.1 * draw;
      fx.sprite.scale.set(fx.sx * pop, fx.sy * pop);
      const fadeAge = fx.age - SLASH_DRAW_TIME - SLASH_HOLD_TIME;
      if (fadeAge > 0) fx.sprite.alpha = Math.max(0, 1 - fadeAge / SLASH_FADE_TIME);
      if (fadeAge > SLASH_FADE_TIME) {
        fx.sprite.destroy();
        this.slashEffects.splice(i, 1);
      }
    }
  }

  /** 当たり判定の可視化(デバッグパネルのチェックボックス) */
  private drawHitboxes(): void {
    const g = this.hitboxOverlay;
    g.clear();
    if (!debugFlags.showHitboxes) return;
    g.rect(this.player.x, this.player.y, this.player.width, this.player.height).stroke({
      width: 1,
      color: COLOR_SUMI_MID,
    });
    const attack = this.fsm.attackHitbox(
      this.player.x,
      this.player.y,
      this.player.width,
      this.player.height,
      tuning,
    );
    if (attack) {
      g.rect(attack.x, attack.y, attack.w, attack.h).stroke({ width: 1, color: COLOR_SHU });
    }
    for (const e of this.enemies) {
      const hb = e.hitbox();
      if (hb) g.rect(hb.x, hb.y, hb.w, hb.h).stroke({ width: 1, color: COLOR_SHU, alpha: 0.6 });
    }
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
}
