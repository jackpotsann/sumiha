// プレイシーン(Phase 1)。ロジック(Player/FSM/敵/飛沫)とPixi描画の橋渡しは
// このクラスだけが行う。敵のスポーンはPhase 1のデモ用ウェーブ(ステージJSON駆動はPhase 2)。
import { Container, Graphics } from 'pixi.js';
import type { Renderer } from 'pixi.js';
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

// 敵スポーン(Phase 1デモ用): 墨足軽は3体前後で群れる(SPEC 6.4)、飛墨は1羽
const MAX_ASHIGARU = 3;
const ASHIGARU_SPAWN_INTERVAL = 3.5;
const CROW_SPAWN_INTERVAL = 8;
const ASHIGARU_FIRST_SPAWN = 1.2; // シーン開始/復活からの初回出現までの猶予
const CROW_FIRST_SPAWN = 4;
const SPAWN_DISTANCE = 420; // プレイヤーからの出現距離
const CROW_TRAIL_INTERVAL = 0.12; // 飛行軌跡の飛沫間隔(SPEC 5.7)

// 死亡→自動リスタート(Phase 1簡易版)。残機制・書き損じ演出はPhase 2(SPEC 6.5)
const RESPAWN_DELAY = 1.6; // 死亡演出を見せてから復活するまでの秒数
const PLAYER_START_X = 200;
const DEATH_DUST_INTERVAL = 0.04; // 塵化: 体から墨の粒が剥がれる間隔(秒)

interface SlashEffect {
  view: BrushStrokeView;
  age: number;
}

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
  private slashSeed = 1; // 振りごとに変えて軌跡の表情を散らす
  private swingId = 0; // 同じ振りの多段ヒット防止
  private hitstopTimer = 0; // ヒットストップ(SPEC 6.1)中はロジックを止める
  private respawnTimer = 0; // 死亡してから復活までの残り秒数
  private dustTimer = 0; // 塵化パーティクルの放出間隔管理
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
    );
    this.rebuildGroundStroke();
    this.stage.addChild(this.container);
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
        moveX: raw.moveX,
        onGround: this.player.onGround,
      },
      tuning,
    );
    if (events.slashStarted !== 0) this.onSlashStarted(events.slashStarted);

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
    this.playerSprite.sync(dt, this.player, this.fsm);
    for (const [, view] of this.enemyViews) view.sync();
    this.splatterView.draw(this.splatter.particles);
    this.drawHitboxes();
  }

  exit(): void {
    this.stage.removeChild(this.container);
    for (const fx of this.slashEffects) fx.view.destroy();
    this.slashEffects.length = 0;
    for (const [, view] of this.enemyViews) view.destroy();
    this.enemyViews.clear();
    this.groundStroke?.destroy();
    this.playerSprite.destroy();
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
      const damage = this.fsm.state === 'slash3' ? 2 : 1; // 払いは重い
      for (const e of this.enemies) {
        if (e.hitBySwing === this.swingId) continue;
        const hb = e.hitbox();
        if (!hb || !aabbOverlap(attackBox, hb)) continue;
        e.hitBySwing = this.swingId;
        const died = e.applyHit(damage);
        this.hitstopTimer = tuning.hitstopNormalMs / 1000;

        // 手応えの飛沫(撃破時は四散、SPEC 5.5)
        const dir = e.x >= this.playerCenterX() ? 1 : -1;
        this.splatter.emit({
          x: e.x,
          y: e.y - e.h / 2,
          dirX: dir,
          dirY: -0.5,
          speed: tuning.splatterSpeed * (died ? 1.4 : 0.8),
          count: Math.round(tuning.splatterCount * (died ? 1.6 : 0.7)),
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

  /** 斬撃開始: 軌跡の筆致+方向に沿った飛沫+SE(SPEC 5.6/8) */
  private onSlashStarted(stage: 1 | 2 | 3): void {
    this.swingId++;
    const f = this.fsm.facing;
    const cx = this.playerCenterX();
    const feetY = this.player.y + this.player.height;

    // 段ごとの軌跡: 縦 → 横 → 払い(SPEC 6.2)。制御点はプレイヤー基準
    let points: Vec2[];
    let width: number;
    let splatterDir: Vec2;
    let power = 1;
    // ポーズ画像の刃筋に合わせた軌跡(Phase 1.5でスプライトの構えに再調整)
    if (stage === 1) {
      // 縦: 振りかぶり(頭上)から前方へ振り下ろす
      points = [
        { x: cx + f * 10, y: feetY - 155 },
        { x: cx + f * 80, y: feetY - 95 },
        { x: cx + f * 105, y: feetY - 18 },
      ];
      width = 15;
      splatterDir = { x: f * 0.5, y: 1 }; // 振り下ろし方向
    } else if (stage === 2) {
      // 横: 回転構えからの水平薙ぎ(胸の高さ)
      points = [
        { x: cx - f * 25, y: feetY - 85 },
        { x: cx + f * 70, y: feetY - 76 },
        { x: cx + f * 145, y: feetY - 62 },
      ];
      width = 17;
      splatterDir = { x: f, y: -0.15 };
    } else {
      // 払い: 地擦りから前方上方へ振り抜く
      points = [
        { x: cx - f * 35, y: feetY - 8 },
        { x: cx + f * 70, y: feetY - 22 },
        { x: cx + f * 160, y: feetY - 60 },
      ];
      width = 22;
      splatterDir = { x: f, y: -0.5 };
      power = 1.5; // 払いは飛沫も派手に
    }

    const geo = buildStroke(points, {
      seed: this.slashSeed++,
      baseWidth: width,
      entry: 'sharp',
      exit: 'harai',
      // 速い振りほどかすれる(SPEC 5.6)— 3段目は基準+0.15
      scratchiness: Math.min(1, tuning.strokeScratchiness + (stage === 3 ? 0.15 : 0.05)),
      // 刃筋はブレの少ない滑らかな弧にする(リアルさ: 手ブレ感はかすれ側で出す)
      wobble: 0.22,
      samples: 56,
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
