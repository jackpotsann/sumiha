// プレイシーン。ロジック(Player/FSM/敵/飛沫/ステージ)とPixi描画の橋渡しは
// このクラスだけが行う。Phase 2 Step C: ステージJSON駆動(SPEC 6.6)+横スクロールカメラ。
// 画面はworld(カメラで動く世界)とscreen固定UI(枠・溜めゲージ・クリア表示)の2層。
import { Assets, Container, Graphics, Sprite, Text } from 'pixi.js';
import type { Renderer, Texture } from 'pixi.js';
import { playParrySe, playSlashSe } from '../audio/slashSe';
import { aabbOverlap } from '../core/aabb';
import type { Rect } from '../core/aabb';
import { Camera } from '../core/camera';
import {
  COLOR_SHU,
  COLOR_SUMI_DARK,
  COLOR_SUMI_MID,
  COLOR_WASHI,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
} from '../core/constants';
import type { InputSnapshot, InputSource } from '../core/input';
import { LIVES_MAX, loseLife, resetLives } from '../core/lives';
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
import { InkRainLayer } from '../ink/inkRain';
import { InkSplatterView } from '../ink/inkSplatterView';
import { InkStainLayer } from '../ink/inkStain';
import { MiswriteView } from '../ink/miswriteView';
import { BOSS_MAX_HP, KyohitsuBoss, STROKE_GUIDE_SEC } from '../entities/boss';
import type { BossStroke } from '../entities/boss';
import { BossView } from '../entities/bossView';
import { CrumbleController } from '../stages/crumble';
import { ParallaxView } from '../stages/parallaxView';
import {
  advanceCheckpointX,
  findSpawnPlatform,
  groundYAt,
  parseStage,
  platformsAt,
  standingPlatformIndex,
} from '../stages/stageData';
import type { StageData, StagePlatform } from '../stages/stageData';
import { STAGE_INFO, STAGE_JSONS, stageRequest } from '../stages/stageList';
import { TerrainView } from '../stages/terrainView';
import { ChargeGauge } from '../ui/chargeGauge';
import { HpSeiHud } from '../ui/hpSei';
import { InkLivesHud } from '../ui/inkLives';

const SPLATTER_CAPACITY = 2000; // SPEC 9: 同時パーティクル上限
const SPLATTER_SEED = 0x5a17;
const LANDING_MIN_SPEED = 400; // これ未満の落下速度では飛沫を出さない
const LANDING_FULL_SPEED = 900; // この落下速度で飛沫数が最大になる
const GROUND_STROKE_SEED = 7;

// 斬撃軌跡エフェクトの時間割(描かれる→保持→薄れて消える)
const SLASH_DRAW_TIME = 0.07;
const SLASH_HOLD_TIME = 0.12;
const SLASH_FADE_TIME = 0.28;

// ステージスポーン(SPEC 6.6): プレイヤーがこの距離まで近づいたら発動(一度きり)
const SPAWN_ACTIVATION_DIST = 620;
// 道中の小鐘(SPEC 6.5 v1.5.3、視覚・ギミック定数)
const BELL_FRAME_H = 96; // 仮表示の木組みの高さ
const BELL_COOLDOWN_SEC = 6; // 一度鳴らしてから再度鳴らせるまで
const BELL_STUN_SEC = 2.5; // 周囲の敵の怯み時間
const BELL_STUN_RANGE = 430; // 怯みが届く水平距離
// ゴールの鐘(S3、SPEC 6.5 v1.5.3): 鐘楼(goal-temple)の鐘の当たり枠(画像内の相対位置から算出)
const GOAL_TEMPLE_HEIGHT_RATIO = 0.52; // terrainViewのGOAL_PROP_HEIGHT_RATIOと同値
const GOAL_BELL_TOP_RATIO = 0.62; // 構造物の高さに対する鐘の上端(下からの比)
const GOAL_BELL_H_RATIO = 0.34;
const GOAL_BELL_W = 130;
const SPAWN_GROUP_SPACING = 70; // count>1のとき横に並べる間隔(SPEC 6.4: 群れ)
const CROW_TRAIL_INTERVAL = 0.12; // 飛行軌跡の飛沫間隔(SPEC 5.7)

// 撃破時の飛沫量スケール(敵の強さに応じて派手に)。新しい敵はここに追加する
const DEATH_SPLATTER_SCALE: Record<EnemyKind, number> = {
  ashigaru: 1.2,
  crow: 0.8,
  yari: 1.2,
  oni: 1.8, // 大物は派手に散る
};
// 濃墨鬼の固有演出(SPEC 5.7): 輪郭から常時墨が滴り、立ち位置・歩行跡に染みが育つ
const ONI_DRIP_INTERVAL = 0.45;

// パリィ(SPEC 6.2/6.3)。受付・硬直はFSM側の定数、ここは演出と怯み
const PARRY_ENEMY_STUN_SEC = 1.0; // 成功で敵怯み(反撃確定)
const PARRY_BURST_SEC = 0.28; // 放射バーストの寿命

// 死亡→残機消費→チェックポイント復活。残機切れは書き損じ→ステージ最初から(SPEC 6.5)
const RESPAWN_DELAY = 1.6; // 死亡演出を見せてから復活(または書き損じ開始)までの秒数
const PLAYER_START_X = 200;
const DEATH_DUST_INTERVAL = 0.04; // 塵化: 体から墨の粒が剥がれる間隔(秒)
const FALL_DEATH_MARGIN = 200; // 画面下端をこれだけ越えたら落下死(Step C汎用処理)

// 一閃(SPEC 5.6/6.2): 画面振動と多段ヒットの刻み
const SHAKE_TIME = 0.35;
const ISSEN_TICK_INTERVAL = 0.12; // この間隔で同じ敵に再ヒットできる(多段)

// ステージクリア(仮演出)。タイトル/クリア画面・落款はPhase 3(SPEC 10)
const CLEAR_RESTART_DELAY = 3.0;
// クリア演出の時間割: 一筆が書かれる→書き終わりに飛沫→書(制圧)がドンと現れる
const CLEAR_STROKE_WRITE_SEC = 0.45;
const CLEAR_BURST_SEC = 0.4; // 書き終わりの飛沫の寿命
const CLEAR_WORD_DELAY = 0.55; // 書が現れ始めるまで
const CLEAR_WORD_IN_SEC = 0.25;
const CLEAR_WORD_WIDTH = 640; // 書の表示幅(Gemini画像 D-9)
const CLEAR_STROKE_END = { x: 1220, y: 447 } as const; // 一筆の抜き先(飛沫の中心)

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
  /** カメラで動く世界。地形・染み・敵・プレイヤー・飛沫はここに入る */
  private readonly world = new Container();
  private readonly strokeLayer = new Container(); // 足場上面の筆致(かすれ率変更で作り直す)
  private readonly stageData: StageData;
  private readonly camera = new Camera();
  private readonly parallax: ParallaxView; // 遠景・中景(カメラより遅く動く)
  private readonly terrain: TerrainView; // 地形+灯籠の見た目(判定はstageData側)
  private readonly rain: InkRainLayer | null; // 墨の雨(weatherを持つステージのみ)
  private readonly player: Player;
  private readonly playerSprite = new PlayerSpriteView();
  private readonly splatter = new InkSplatterSystem(SPLATTER_CAPACITY, SPLATTER_SEED);
  private readonly splatterView = new InkSplatterView();
  private readonly stains: InkStainLayer;
  private checkpointCenterX: number; // 復活地点(中心X)。触れた灯籠で更新(SPEC 6.5)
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
  private stageTime = 0; // 動く足場の位相(ヒットストップ中は進まない=世界時間)
  private stageNameView: Text | null = null; // ステージ名(ライフ付近に常時表示、達也さん指定)
  private goalGuide: Sprite | null = null; // 一画斬りのガイド(最後の一画、薄墨)
  private goalRect: Rect | null = null; // ガイドのワールド判定
  private goalDone = false; // 一画を斬った(完成演出中)
  private goalT = 0;
  private goalFx: Graphics | null = null; // 完成の墨の波紋
  private readonly crumble: CrumbleController | null; // 崩れる足場(S3)
  // ボス「狂筆」(v1.5.5、goalKind==='boss'のステージのみ)
  private boss: KyohitsuBoss | null = null;
  private bossView: BossView | null = null;
  private readonly bossStrokeG = new Graphics(); // ボスの墨線(画像未配置時の墨帯)
  private readonly bossStrokeLayer = new Container(); // ボスの墨線(Gemini画像 D-27)
  private readonly bossStrokeTexs: { h?: Texture; v?: Texture; wave?: Texture; doom?: Texture } = {};
  private readonly bossStrokeSprites = new Map<BossStroke, Sprite>();
  // ボス撃破演出(SPEC 6.4の締め、v1.5.8): 穂ほどけの飛沫→「終」書き上げ→落款→クリア
  private bossDefeatFired = false; // dying移行時の飛沫+アセット先読みを一度だけ
  private bossDefeatT = -1; // 消滅(gone)からの経過秒。-1=未開始
  private bossDefeatTexs: { base?: Texture; last?: Texture; rakkan?: Texture } = {};
  private bossDefeatView: Container | null = null;
  private bossDefeatMask: Graphics | null = null; // 「終」の書き上げ(左→右)用
  private bossDefeatLast: Sprite | null = null; // 最後の一画(遅れて入る)
  private bossDefeatRakkan: Container | null = null;
  private bossDefeatWordW = 0;
  private bossDefeatLastDone = false;
  private bossDefeatRakkanDone = false;
  private readonly bossHpG = new Graphics(); // 筆形HPゲージ(HUD)
  private bossHitSwing = -1; // 1振り1ヒットの管理(敵と同じ方式)
  // 道中の小鐘(SPEC 6.5 v1.5.3): 斬ると波紋+周囲の敵が怯む
  private bells: { x: number; y: number; rect: Rect; cooldown: number }[] = [];
  private bellFx: Graphics | null = null; // 小鐘の波紋
  private bellRings: { x: number; y: number; t: number }[] = [];
  private paused = false; // ポーズ「休筆」(SPEC 7 v1.5)
  private pauseOverlay: Container | null = null;
  private currentPlatforms: StagePlatform[]; // 前フレームの実効足場(搬送の判定に使う)
  private dustTimer = 0; // 塵化パーティクルの放出間隔管理
  private readonly chargeGauge = new ChargeGauge();
  private lives = LIVES_MAX; // 残機(SPEC 6.5)。純ロジックは core/lives.ts
  private pendingMiswrite = false; // 残機切れ死亡→書き損じ演出待ち
  private readonly parryBursts: Array<{ g: Graphics; t: number }> = []; // パリィ成功の放射
  private readonly hpHud = new HpSeiHud(); // HP「正」HUD(SPEC 7)
  private readonly livesHud = new InkLivesHud(); // 墨玉HUD(SPEC 7)
  private readonly miswrite = new MiswriteView(); // 書き損じ演出(画面固定)
  private shakeTimer = 0; // 一閃の画面振動の残り秒数
  private issenTick = 0; // 一閃の多段ヒット刻み
  private uiTime = 0; // UIの明滅用経過秒
  private chargeMoteTimer = 0; // 溜め中に立ち上る墨の粒の間隔
  private chargeWasFull = false; // 満タン演出を一度だけ出すためのフラグ
  private readonly spawnFired: boolean[]; // ステージスポーンの発動済みフラグ
  private cleared = false; // stage_clearトリガー通過済み
  private clearTimer = 0; // クリア表示→リスタートまでの残り秒数
  private clearOverlay: Container | null = null;
  private clearStroke: BrushStrokeView | null = null;
  private clearWordTex: Texture | null = null; // クリアの書「制圧」(D-9、非同期ロード)
  private clearStrokeTexs: Texture[] = []; // 下線の一筆プール(D-9b×4、クリアごとにランダム)
  private clearWordView: Container | null = null; // 書のラッパー(スケール・アルファ演出用)
  private clearStrokeSprite: Sprite | null = null; // 画像版の一筆(マスク掃引で書かれる)
  private clearStrokeMask: Graphics | null = null;
  private clearFx: Graphics | null = null; // 一筆の書き終わりの飛沫
  private groundStrokes: Array<{ idx: number; view: BrushStrokeView }> = [];
  private groundScratchiness = -1; // スライダー変更検知用
  private wasOnGround = false;

  constructor(
    private readonly stage: Container,
    private readonly input: InputSource,
    renderer: Renderer,
    private readonly stageIndex = 0,
    private readonly changeStage: (next: number | 'ending' | 'title') => void = () => {},
  ) {
    // ステージJSONは信用せず起動時に検証(不正ならここで明示エラー)
    this.stageData = parseStage(STAGE_JSONS[this.stageIndex]);
    this.currentPlatforms = this.stageData.platforms;
    stageRequest.current = this.stageIndex; // デバッグパネルの現在地ハイライト用
    this.spawnFired = this.stageData.spawns.map(() => false);
    this.player = new Player(PLAYER_START_X, groundYAt(this.stageData, PLAYER_START_X) - 80);
    this.checkpointCenterX = PLAYER_START_X + this.player.width / 2;
    this.stains = new InkStainLayer(renderer, this.stageData.width, LOGICAL_HEIGHT);
    this.parallax = new ParallaxView(this.stageData);
    // ボスステージは鐘楼を置かない(撃破クリアで鐘は使わない。達也さん指定 2026-07-12)
    this.terrain = new TerrainView(this.stageData, STAGE_INFO[this.stageIndex]?.goalKind !== 'boss');
    // 墨の雨(SPEC 6.5): weatherを持つステージだけ生成
    this.rain = this.stageData.weather === 'ink_rain' ? new InkRainLayer() : null;
    // 崩れる足場(SPEC 6.6 v1.5.3)
    const crumbleIdx = this.stageData.platforms
      .map((p, i) => (p.crumble ? i : -1))
      .filter((i) => i >= 0);
    this.crumble = crumbleIdx.length > 0 ? new CrumbleController(crumbleIdx) : null;
    // ボス戦ステージ(v1.5.5)
    if (STAGE_INFO[this.stageIndex]?.goalKind === 'boss') this.initBoss(false);
  }

  enter(): void {
    // レターボックスの境界を薄墨の枠で示す(論理領域の可視化、画面固定)
    const frame = new Graphics()
      .rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT)
      .stroke({ width: 2, color: COLOR_SUMI_MID, alpha: 0.15 });

    // 地形の見た目はTerrainViewへ分離(Step D)。判定はstageData.platformsが唯一の正
    this.world.addChild(
      this.terrain.view,
      this.strokeLayer,
      this.stains.view,
      this.enemyLayer,
      this.playerSprite.view,
      this.splatterView.view,
      this.hitboxOverlay,
    );
    void this.buildBells();
    if (this.boss && this.bossView) {
      this.world.addChild(this.bossStrokeG, this.bossStrokeLayer);
      this.enemyLayer.addChild(this.bossView.view);
      this.container.addChild(this.bossHpG);
      void this.loadBossStrokeArt();
    }
    // パララックス背景はworldより奥(カメラより遅く動くのでworldの外に置く)
    this.container.addChild(this.parallax.view, this.world);
    // 墨の雨は世界の手前・HUDの奥(画面全体に降らせる)
    if (this.rain) this.container.addChild(this.rain.view);
    this.container.addChild(
      frame,
      this.chargeGauge.view,
      this.hpHud.view,
      this.livesHud.view,
      this.miswrite.view, // 書き損じは最前面(UIごと墨で覆う)
    );
    this.rebuildPlatformStrokes();
    this.camera.snap(this.playerCenterX(), this.fsm.facing, this.stageData.width, tuning);
    // ステージ名(SPEC 6.5 v1.5): ライフ付近に小さく常時表示(達也さん指定)。
    // Gemini書道版(D-18)が届いたらloadClearWordで画像に差し替わる
    const info = STAGE_INFO[this.stageIndex];
    const nameLabel = new Text({
      text: info ? `${info.chapter} ${info.name}` : this.stageData.name,
      style: { fontFamily: 'serif', fontSize: 22, fill: COLOR_SUMI_DARK },
    });
    nameLabel.anchor.set(0, 0.5);
    nameLabel.position.set(124, 16); // 墨玉(3つの命)の真上(達也さん指定)
    nameLabel.alpha = 0.85;
    this.stageNameView = nameLabel;
    this.container.addChild(nameLabel);

    // ポーズ「休筆」(SPEC 7 v1.5)。半透明の紙+墨文字。最前面
    const pause = new Container();
    pause
      .addChild(new Graphics().rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT))
      .clear()
      .rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT)
      .fill({ color: COLOR_WASHI, alpha: 0.6 });
    const pauseWord = new Text({
      text: '休筆',
      style: { fontFamily: 'serif', fontSize: 92, fill: COLOR_SUMI_DARK },
    });
    pauseWord.anchor.set(0.5);
    pauseWord.position.set(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.42);
    const pauseHint = new Text({
      text: 'Esc / P で再開　　Q でタイトルへ',
      style: { fontFamily: 'serif', fontSize: 26, fill: COLOR_SUMI_DARK },
    });
    pauseHint.anchor.set(0.5);
    pauseHint.position.set(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.6);
    pause.addChild(pauseWord, pauseHint);
    pause.visible = false;
    this.pauseOverlay = pause;
    this.container.addChild(pause);

    this.stage.addChild(this.container);
    void this.loadTrailTextures();
    void this.loadClearWord();
  }

  /** クリアの書「制圧」(D-9)と下線の一筆(D-9b)。未配置なら手続き描画にフォールバック */
  private async loadClearWord(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    try {
      this.clearWordTex = await Assets.load<Texture>(`${base}art/ui/clear-word.png`);
    } catch {
      this.clearWordTex = null; // 未生成は想定内
    }
    const loaded = await Promise.all(
      [0, 1, 2, 3].map(async (i) => {
        try {
          return await Assets.load<Texture>(`${base}art/ui/clear-stroke-${i}.png`);
        } catch {
          return null; // 未生成は想定内(読めた分だけプールになる)
        }
      }),
    );
    this.clearStrokeTexs = loaded.filter((t): t is Texture => t !== null);

    // ステージ名の書(D-18)。届いていればフォント表示を画像に差し替える
    try {
      const nameTex = await Assets.load<Texture>(`${base}art/ui/stage-name-${this.stageIndex}.png`);
      if (this.stageNameView) {
        const s = new Sprite(nameTex);
        s.anchor.set(0, 0.5);
        s.scale.set(26 / nameTex.height); // 墨玉の上に収まる小ささ
        s.position.copyFrom(this.stageNameView.position);
        s.alpha = 0.9;
        this.container.addChild(s);
        this.stageNameView.destroy();
        this.stageNameView = null;
      }
    } catch {
      // 未生成は想定内(フォント表示のまま)
    }

    // ゴールの的(SPEC 6.5): 鐘ゴール(S3、鐘楼の鐘を斬る)か、章文字の一画斬り
    const info = STAGE_INFO[this.stageIndex];
    if (info?.goalKind === 'bell') {
      this.buildBellGoal();
    } else if (info && info.goalKind !== 'boss') {
      const art = info.goalArt;
      try {
        const [goalBase, goalLast] = await Promise.all([
          Assets.load<Texture>(`${base}art/ui/goal-${art}-0.png`),
          Assets.load<Texture>(`${base}art/ui/goal-${art}-1.png`),
        ]);
        this.buildGoal(goalBase, goalLast);
      } catch {
        // 未生成は想定内(従来どおり通過でクリア)
      }
    }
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
    const raw = this.input.read();

    // ポーズ「休筆」(SPEC 7 v1.5): Esc/Pで世界ごと止める。Qでタイトルへ
    if (raw.pausePressed) {
      this.paused = !this.paused;
      if (this.pauseOverlay) this.pauseOverlay.visible = this.paused;
    }
    if (this.paused) {
      if (raw.quitPressed) this.changeStage('title');
      return;
    }

    // ヒットストップ: 世界ごと一瞬止める(描画は直前の状態で静止)
    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      return;
    }

    // 状態機械を物理より先に更新し、状態に応じて物理への入力を絞る(SPEC 6.3)
    const events = this.fsm.update(
      dt,
      {
        slashPressed: raw.slashPressed,
        slashHeld: raw.slashHeld,
        dodgePressed: raw.dodgePressed,
        parryPressed: raw.parryPressed,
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

    // 死亡中: 塵になって崩れながら消え、演出後に復活。残機切れは書き損じ(SPEC 6.5)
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
      if (this.respawnTimer <= 0) {
        if (this.pendingMiswrite) {
          // 書き損じ: 大きな墨が画面を覆った裏でステージ最初+残機3に巻き戻す
          if (!this.miswrite.active) {
            this.miswrite.start(() => {
              this.pendingMiswrite = false;
              this.checkpointCenterX = PLAYER_START_X + this.player.width / 2;
              this.lives = resetLives();
              this.livesHud.set(this.lives);
              this.respawn();
            });
          }
        } else {
          this.respawn();
        }
      }
    }

    const filtered: InputSnapshot = {
      moveX: this.fsm.blocksMovement() ? 0 : raw.moveX,
      jumpPressed: this.fsm.blocksJump() ? false : raw.jumpPressed,
      jumpHeld: raw.jumpHeld, // 可変ジャンプのカット誤発火を防ぐため保持は素通し
      slashPressed: raw.slashPressed,
      slashHeld: raw.slashHeld,
      dodgePressed: false, // 回避はFSM側で処理済み(物理層は使わない)
      parryPressed: false, // パリィも同様にFSM側で処理済み
      pausePressed: false, // ポーズはシーン冒頭で処理済み
      quitPressed: false,
    };

    const fallSpeed = this.player.vy; // 着地判定用に更新前の落下速度を控える
    // 溜め中は移動速度50%(SPEC 6.3)
    const moveTuning =
      this.fsm.state === 'charge' ? { ...tuning, moveSpeed: tuning.moveSpeed * 0.5 } : tuning;
    // 動く足場(SPEC 6.6 v1.3.7): 実効位置を計算し、乗っていれば足場と一緒に運ぶ
    this.stageTime += dt;
    const platformsNow = platformsAt(this.stageData.platforms, this.stageTime);
    const standIdx = standingPlatformIndex(
      this.player.x,
      this.player.width,
      this.player.y + this.player.height,
      this.currentPlatforms,
    );
    if (standIdx >= 0 && this.stageData.platforms[standIdx].move) {
      this.player.x += platformsNow[standIdx].x - this.currentPlatforms[standIdx].x;
      this.player.y += platformsNow[standIdx].y - this.currentPlatforms[standIdx].y;
    }
    // 崩れる足場(SPEC 6.6 v1.5.3): 乗ると揺れ→崩落(判定を無効化)→数秒で復活
    if (this.crumble) {
      const collapsed = this.crumble.update(dt, standIdx);
      for (const i of collapsed) {
        const p = this.stageData.platforms[i];
        // この塀をホームにしている敵は拘束を解いて地面へ落とす(達也さん指定 2026-07-12)
        for (const e of this.enemies) {
          if (e.home && e.home.surfaceY === p.y && e.home.minX === p.x) e.home = null;
        }
        this.splatter.emit({
          x: p.x + p.w / 2,
          y: p.y + 8,
          dirX: 0,
          dirY: 0.3,
          speed: tuning.splatterSpeed * 0.9,
          count: Math.round(tuning.splatterCount * 1.2),
          spread: 5,
        });
      }
      const states = this.crumble.indices().map((i) => {
        const phase = this.crumble?.phaseOf(i) ?? 'intact';
        if (phase === 'gone') {
          // 判定を画面外へ逃がして無効化(インデックスを保つため要素は残す)
          platformsNow[i] = { ...platformsNow[i], y: 100000 };
        }
        // 上面の筆致ストロークも一緒に消す(達也さん指摘 2026-07-12「黒いものが残る」)
        for (const gs of this.groundStrokes) {
          if (gs.idx === i) gs.view.view.visible = phase !== 'gone';
        }
        const shake = this.crumble?.shakeOf(i) ?? 0;
        return {
          index: i,
          visible: phase !== 'gone',
          shakeX: shake > 0 ? (Math.random() - 0.5) * 2 * shake * 5 : 0,
        };
      });
      this.terrain.updateCrumble(states);
    }
    this.currentPlatforms = platformsNow;
    this.player.update(dt, filtered, moveTuning, platformsNow, this.stageData.width);

    // 落下死(汎用処理): 画面下端を大きく越えたら即死(ステージ1では発動しない)
    if (this.fsm.state !== 'dead' && this.player.y > LOGICAL_HEIGHT + FALL_DEATH_MARGIN) {
      this.fsm.kill();
      this.respawnTimer = RESPAWN_DELAY;
      this.consumeLife(); // 落下死も残機を消費(SPEC 6.5)
      this.hpHud.set(0); // 即死はHPを介さないため表示だけ空にする
    }

    // 着地の瞬間: 落下の勢いに応じて足元から飛沫(SPEC 5.4)
    if (this.player.onGround && !this.wasOnGround && fallSpeed > LANDING_MIN_SPEED) {
      const power = Math.min(1, fallSpeed / LANDING_FULL_SPEED);
      this.splatter.emit({
        x: this.player.x + this.player.width / 2,
        y: this.player.y + this.player.height - 2,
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
        this.stageData.width - this.player.width,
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

    // チェックポイント: 触れた灯籠を復活地点にする(見た目の点灯はTerrainView側)
    this.checkpointCenterX = advanceCheckpointX(
      this.checkpointCenterX,
      this.playerCenterX(),
      this.stageData.props,
    );

    this.updateEnemies(dt);
    this.updateBoss(dt);
    if (!this.cleared) {
      this.updateCombat();
      // 死亡中は増援を止める(復活直後に敵が密集するのを防ぐ)
      if (this.fsm.state !== 'dead') this.updateStageSpawns();
      // デバッグ: パネルのチェックで竹槍兵/濃墨鬼を1体湧かせる(未登場ステージでの動作確認用)
      if (debugFlags.spawnYari) {
        debugFlags.spawnYari = false;
        this.spawnEnemy('yari', clamp(this.playerCenterX() + 420, 60, this.stageData.width - 60));
      }
      if (debugFlags.spawnOni) {
        debugFlags.spawnOni = false;
        this.spawnEnemy('oni', clamp(this.playerCenterX() + 420, 60, this.stageData.width - 60));
      }
      // デバッグ: パネルのステージ選択(CLAUDE.mdのパネル要件)
      if (stageRequest.index !== null) {
        const idx = stageRequest.index;
        stageRequest.index = null;
        if (idx !== this.stageIndex && idx >= 0 && idx < STAGE_JSONS.length) {
          this.changeStage(idx);
          return;
        }
      }
      this.checkClearTrigger();
    } else {
      this.updateClear(dt);
    }

    const landed = this.splatter.update(dt, tuning.splatterGravity, this.stageData.baseGroundY + 4);
    this.stains.bake(landed);
    this.updateSlashEffects(dt);

    // かすれ率スライダーが動いたら足場の筆致を作り直す(変更時のみ)
    if (tuning.strokeScratchiness !== this.groundScratchiness) this.rebuildPlatformStrokes();

    // カメラ追従 + 一閃の画面振動(減衰しながらランダムに揺らす)
    this.camera.update(dt, this.playerCenterX(), this.fsm.facing, this.stageData.width, tuning);
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTimer > 0) {
      this.shakeTimer -= dt;
      const k = Math.max(0, this.shakeTimer / SHAKE_TIME) * 8;
      shakeX = (Math.random() - 0.5) * 2 * k;
      shakeY = (Math.random() - 0.5) * 2 * k;
    }
    this.world.position.set(-this.camera.x + shakeX, shakeY);
    this.parallax.sync(this.camera.x);
    this.terrain.sync(this.playerCenterX(), dt); // 灯籠: 触れたら点灯(以後消えない)
    this.rain?.update(dt, this.camera.x); // 墨の雨(ポーズ中はupdate自体が止まる)

    // 描画への反映
    this.uiTime += dt;
    this.chargeGauge.update(
      this.fsm.state === 'charge' ? this.fsm.chargeElapsed / tuning.issenChargeTime : 0,
      this.uiTime,
    );
    this.playerSprite.sync(dt, this.player, this.fsm);
    for (const [, view] of this.enemyViews) view.sync();
    this.splatterView.draw(this.splatter.particles);
    // パリィ成功バースト: 広がりながら薄れて消える
    for (let i = this.parryBursts.length - 1; i >= 0; i--) {
      const b = this.parryBursts[i];
      b.t += dt;
      const p = b.t / PARRY_BURST_SEC;
      if (p >= 1) {
        b.g.destroy();
        this.parryBursts.splice(i, 1);
        continue;
      }
      b.g.scale.set(0.6 + 0.55 * (1 - (1 - p) ** 3));
      b.g.alpha = 1 - p;
    }
    // 一画斬り(SPEC 6.5 v1.5): ガイドは薄墨で明滅し、斬ると濃く書き上がり波紋が広がる
    if (this.goalGuide && !this.goalDone) {
      this.goalGuide.alpha = 0.16 + 0.08 * Math.sin(this.uiTime * 3);
    }
    if (this.goalDone && this.goalFx && this.goalRect && !this.cleared) {
      this.goalT += dt;
      if (this.goalGuide) this.goalGuide.alpha = Math.min(1, 0.24 + this.goalT / 0.15);
      this.goalFx.clear();
      const cx = this.goalRect.x + this.goalRect.w / 2;
      const cy = this.goalRect.y + this.goalRect.h * 0.5;
      for (const [delay, width] of [
        [0, 3],
        [0.15, 2],
      ] as const) {
        const rt = this.goalT - delay;
        if (rt > 0 && rt < 0.8) {
          this.goalFx
            .circle(cx, cy, 40 + rt * 640)
            .stroke({ color: COLOR_SUMI_DARK, width, alpha: 0.5 * (1 - rt / 0.8) });
        }
      }
      if (this.goalT >= 0.95) {
        this.goalFx.clear();
        this.startClear();
      }
    }
    this.updateBells(dt); // 道中の小鐘(SPEC 6.5 v1.5.3)
    this.hpHud.sync(dt); // 「正」の朱の弾け・書き直しアニメ
    this.livesHud.sync(dt); // 墨玉の雫アニメ
    this.miswrite.update(dt); // 書き損じ演出(非再生時は何もしない)
    this.drawHitboxes();
  }

  exit(): void {
    this.stage.removeChild(this.container);
    for (const fx of this.slashEffects) fx.sprite.destroy();
    this.slashEffects.length = 0;
    for (const b of this.parryBursts) b.g.destroy();
    this.parryBursts.length = 0;
    for (const [, view] of this.enemyViews) view.destroy();
    this.enemyViews.clear();
    for (const s of this.groundStrokes) s.view.destroy();
    this.groundStrokes = [];
    this.destroyClearOverlay();
    this.playerSprite.destroy();
    this.parallax.destroy();
    this.terrain.destroy();
    this.rain?.destroy();
    this.bossView?.destroy();
    this.chargeGauge.destroy();
    this.hpHud.destroy();
    this.livesHud.destroy();
    this.miswrite.destroy();
    this.splatterView.destroy();
    this.stains.destroy();
    this.container.destroy({ children: true });
  }

  private playerCenterX(): number {
    return this.player.x + this.player.width / 2;
  }

  /** 敵の更新・飛墨の軌跡飛沫・消滅した敵の掃除 */
  private updateEnemies(dt: number): void {
    const playerX = this.playerCenterX();
    const playerY = this.player.y + this.player.height / 2;
    for (const e of this.enemies) {
      // 接地面は敵ごとの位置で引く(SPEC 6.6: 地形は矩形リスト)
      // ホーム足場(塀ルート)の敵は自分の足場上面を地面として動く
      e.update(dt, {
        playerX,
        playerY,
        groundY: e.home ? e.home.surfaceY : groundYAt(this.stageData, e.x),
      });
      // 濃墨鬼: 輪郭から墨が滴り、立ち位置・歩行跡に染みが育つ(SPEC 5.7の固有演出)
      if (e.kind === 'oni' && e.state === 'active') {
        e.dripTimer -= dt;
        if (e.dripTimer <= 0) {
          e.dripTimer = ONI_DRIP_INTERVAL;
          this.stains.bake([
            {
              x: e.x + (Math.random() - 0.5) * e.w * 0.7,
              y: groundYAt(this.stageData, e.x) + 4,
              radius: 5 + Math.random() * 5,
              vx: 0,
              vy: 0,
            },
          ]);
        }
      }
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
          this.stains.bake([
            { x: e.x, y: groundYAt(this.stageData, e.x) + 4, radius: 11, vx: dir * 120, vy: 0 },
          ]);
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
        if (e.isStunned) continue; // 怯み中の敵は攻撃していない(パリィの反撃確定を保証)
        const hb = e.hitbox();
        const atk = e.attackHitbox(); // 敵の攻撃判定(竹槍兵の突き・濃墨鬼の薙ぎ)。本体とは別
        const touched =
          (hb !== null && aabbOverlap(pRect, hb)) || (atk !== null && aabbOverlap(pRect, atk));
        if (!touched) continue;
        // パリィ受付中の接触は被弾ではなく「弾き」(SPEC 6.2: 成功で敵怯み+反撃確定)
        if (this.fsm.isParryActive) {
          this.onParrySuccess(e);
          break;
        }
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
          this.hpHud.onDamaged(this.fsm.hp); // 「正」の一画が朱く弾ける(SPEC 7)
          if (result === 'dead') this.onPlayerDied();
          break;
        }
      }
    }
  }

  /** ボスの墨線画像(D-27)。未生成は想定内(墨帯で動く) */
  private async loadBossStrokeArt(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const files: Array<[keyof typeof this.bossStrokeTexs, string]> = [
      ['h', 'boss-stroke-h.png'],
      ['v', 'boss-stroke-v.png'],
      ['wave', 'boss-stroke-wave.png'],
      ['doom', 'boss-stroke-doom.png'], // 即死技「獄墨」(D-28)
    ];
    for (const [key, f] of files) {
      try {
        this.bossStrokeTexs[key] = await Assets.load<Texture>(`${base}art/enemy/${f}`);
      } catch {
        // 未生成はスキップ
      }
    }
  }

  /** ボスの生成/湧き直し(リスタート時)。attach=trueでビューをレイヤーへ載せ直す */
  private initBoss(attach: boolean): void {
    this.bossView?.destroy();
    this.boss = new KyohitsuBoss(this.stageData.width * 0.7, this.stageData.baseGroundY);
    this.bossView = new BossView(this.boss);
    if (attach) this.enemyLayer.addChild(this.bossView.view);
    // 撃破演出の仕切り直し(dying中に獄墨等で死んだ場合の湧き直しに備える)
    this.bossDefeatFired = false;
    this.bossDefeatT = -1;
    this.bossDefeatLastDone = false;
    this.bossDefeatRakkanDone = false;
    this.bossDefeatView?.destroy();
    this.bossDefeatView = null;
    this.bossDefeatMask = null;
    this.bossDefeatLast = null;
    this.bossDefeatRakkan = null;
  }

  /** 撃破演出のアセット(「終」=goal-shu分割2枚と落款)。dying中(1秒)に先読みする */
  private async loadBossDefeatArt(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const load = async (f: string): Promise<Texture | undefined> => {
      try {
        return await Assets.load<Texture>(`${base}art/ui/${f}`);
      } catch {
        return undefined; // 未生成は想定内(その部品を出さずに進める)
      }
    };
    const [wordBase, wordLast, rakkan] = await Promise.all([
      load('goal-shu-0.png'),
      load('goal-shu-1.png'),
      load('rakkan.png'),
    ]);
    this.bossDefeatTexs = { base: wordBase, last: wordLast, rakkan };
  }

  /** 撃破演出の舞台を組む: 画面中央の「終」(書き上げ用マスク付き)と落款(非表示で待機) */
  private buildBossDefeatView(): void {
    const { base, last, rakkan } = this.bossDefeatTexs;
    const view = new Container();
    const cx = LOGICAL_WIDTH / 2;
    const cy = 320;
    const wordH = 340;
    if (base) {
      const s = new Sprite(base);
      s.anchor.set(0.5);
      const sc = wordH / base.height;
      s.scale.set(sc);
      s.position.set(cx, cy);
      this.bossDefeatWordW = base.width * sc;
      const m = new Graphics();
      s.mask = m;
      view.addChild(s, m);
      this.bossDefeatMask = m;
    }
    if (last && base) {
      // 分割2枚は同じキャンバス寸法(SplitStrokes)なので、同じ配置で重なる
      const s = new Sprite(last);
      s.anchor.set(0.5);
      s.scale.set(wordH / base.height);
      s.position.set(cx, cy);
      s.alpha = 0;
      view.addChild(s);
      this.bossDefeatLast = s;
    }
    if (rakkan) {
      // タイトルの落款と同じ「バン」(和紙色の下地+朱)を右下へ
      const size = 92;
      const seal = new Container();
      const back = new Graphics()
        .roundRect(-size / 2, -size / 2, size, size, 8)
        .fill({ color: COLOR_WASHI, alpha: 0.85 });
      const s = new Sprite(rakkan);
      s.anchor.set(0.5);
      s.scale.set(size / rakkan.width);
      seal.addChild(back, s);
      seal.position.set(cx + this.bossDefeatWordW / 2 + 90, cy + wordH / 2 - 40);
      seal.visible = false;
      view.addChild(seal);
      this.bossDefeatRakkan = seal;
    }
    this.container.addChild(view);
    this.bossDefeatView = view;
  }

  /** 撃破演出の進行(消滅後、毎フレーム)。終わったら通常のクリア演出へ渡す */
  private updateBossDefeat(dt: number): void {
    const WRITE_SEC = 0.75; // 「終」の書き上げ(左→右)
    const LAST_AT = 0.85; // 最後の一画が入る
    const RAKKAN_AT = 1.35; // 落款「バン」
    const CLEAR_AT = 2.4; // クリア演出へ
    if (this.bossDefeatT < 0) {
      this.bossDefeatT = 0;
      this.buildBossDefeatView();
    }
    this.bossDefeatT += dt;
    const t = this.bossDefeatT;
    if (this.bossDefeatMask) {
      const p = Math.min(1, t / WRITE_SEC);
      const eased = 1 - (1 - p) * (1 - p); // 起筆が速く終筆で抜く
      const cx = LOGICAL_WIDTH / 2;
      const w = this.bossDefeatWordW + 40;
      this.bossDefeatMask
        .clear()
        .rect(cx - w / 2, 320 - 170 - 20, w * eased, 340 + 40)
        .fill(0xffffff);
    }
    if (this.bossDefeatLast) {
      const p = Math.min(1, Math.max(0, (t - LAST_AT) / 0.15));
      this.bossDefeatLast.alpha = p;
      if (p >= 1 && !this.bossDefeatLastDone) {
        this.bossDefeatLastDone = true;
        playSlashSe(2, tuning); // 一画の払い
      }
    }
    if (this.bossDefeatRakkan && t >= RAKKAN_AT) {
      const p = Math.min(1, (t - RAKKAN_AT) / 0.18);
      this.bossDefeatRakkan.visible = true;
      this.bossDefeatRakkan.scale.set(1.9 - 0.9 * p * p); // 勢いよく落ちてくる(タイトルと同じ)
      this.bossDefeatRakkan.alpha = 0.4 + 0.6 * p;
      if (p >= 1 && !this.bossDefeatRakkanDone) {
        this.bossDefeatRakkanDone = true;
        this.hitstopTimer = tuning.hitstopNormalMs / 1000;
        playSlashSe(3, tuning); // 着印の「バン」
      }
    }
    if (t >= CLEAR_AT) {
      // クリア演出(制圧の書)と重ならないよう舞台ごと引き上げる
      this.bossDefeatView?.destroy();
      this.bossDefeatView = null;
      this.bossDefeatMask = null;
      this.bossDefeatLast = null;
      this.bossDefeatRakkan = null;
      this.startClear();
    }
  }

  /** ボス戦(v1.5.5 6a=形態1「書」): 墨線の予告→実体化、穂のパリィ、撃破でクリア */
  private updateBoss(dt: number): void {
    const b = this.boss;
    if (!b || !this.bossView) return;
    b.update(dt, {
      playerX: this.playerCenterX(),
      playerY: this.player.y + this.player.height / 2,
      groundY: this.stageData.baseGroundY,
      minX: 40,
      maxX: this.stageData.width - 40,
    });
    this.bossView.sync();

    // 墨線: 予告=薄墨の明滅、実体=濃墨(SPEC 6.4「書いた線が実体化して襲う」)。
    // Gemini画像(D-27)が届いていれば伸縮して使い、無い種類は墨帯で描く
    this.bossStrokeG.clear();
    const seen = new Set<BossStroke>();
    for (const s of b.strokes) {
      const guide = s.t < STROKE_GUIDE_SEC;
      const alpha = guide ? 0.15 + 0.08 * Math.sin(this.uiTime * 10) : 0.95;
      const tex =
        s.kind === 'doom'
          ? this.bossStrokeTexs.doom // 獄墨(D-28)。未着は墨帯で飲み込む
          : s.kind === 'vertical'
            ? this.bossStrokeTexs.v
            : s.kind === 'wave'
              ? this.bossStrokeTexs.wave
              : this.bossStrokeTexs.h;
      if (tex) {
        seen.add(s);
        let sp = this.bossStrokeSprites.get(s);
        if (!sp) {
          sp = new Sprite(tex);
          sp.anchor.set(0.5);
          this.bossStrokeLayer.addChild(sp);
          this.bossStrokeSprites.set(s, sp);
        }
        sp.position.set(s.x + s.w / 2, s.y + s.h / 2);
        sp.width = s.w + 26;
        sp.height = s.h + 26;
        if ((s.vx !== undefined && s.vx < 0) || s.flipX) sp.scale.x = -Math.abs(sp.scale.x);
        sp.alpha = alpha;
      } else if (guide) {
        this.bossStrokeG
          .roundRect(s.x, s.y, s.w, s.h, Math.min(s.w, s.h) / 2)
          .fill({ color: COLOR_SUMI_DARK, alpha });
      } else {
        this.bossStrokeG
          .roundRect(s.x - 6, s.y - 4, s.w + 12, s.h + 8, Math.min(s.w, s.h) / 2)
          .fill({ color: COLOR_SUMI_DARK, alpha: 0.92 });
      }
    }
    for (const [s, sp] of this.bossStrokeSprites) {
      if (!seen.has(s)) {
        sp.destroy();
        this.bossStrokeSprites.delete(s);
      }
    }

    // 筆形HPゲージ(HUD上部中央)。朱の刻み=形態の境界
    this.bossHpG.clear();
    if (b.phase !== 'gone') {
      const bw = 420;
      const bx = (LOGICAL_WIDTH - bw) / 2;
      const by = 24;
      const bh = 12;
      this.bossHpG.roundRect(bx, by, bw, bh, 6).fill({ color: COLOR_SUMI_DARK, alpha: 0.16 });
      const ratio = b.hp / BOSS_MAX_HP;
      if (ratio > 0) {
        this.bossHpG
          .roundRect(bx, by, bw * ratio, bh, 6)
          .fill({ color: COLOR_SUMI_DARK, alpha: 0.85 });
        this.bossHpG
          .moveTo(bx, by - 5)
          .lineTo(bx - 22, by + bh / 2)
          .lineTo(bx, by + bh + 5)
          .fill({ color: COLOR_SUMI_DARK, alpha: 0.85 }); // 穂先
      }
      for (const f of [1 / 3, 2 / 3]) {
        this.bossHpG.rect(bx + bw * f - 1, by - 2, 2, bh + 4).fill({ color: COLOR_SHU, alpha: 0.7 });
      }
    }

    if (this.cleared) return;
    // 撃破演出(v1.5.8): dying移行の瞬間に穂ほどけの飛沫、消滅後に「終」→落款→クリア
    if (b.phase === 'dying' && !this.bossDefeatFired) {
      this.bossDefeatFired = true;
      this.hitstopTimer = tuning.hitstopParryMs / 1000;
      playSlashSe(3, tuning);
      this.splatter.emit({
        x: b.x,
        y: b.yCenter,
        dirX: 0,
        dirY: -0.8,
        speed: tuning.splatterSpeed * 1.2,
        count: Math.round(tuning.splatterCount * 2.2),
        spread: 6,
      });
      void this.loadBossDefeatArt(); // dyingの1秒で先読み
    }
    if (b.isGone) {
      this.updateBossDefeat(dt); // 「終」書き上げ→落款→startClear()
      return;
    }
    if (this.fsm.state === 'dead') return;

    // ボス→プレイヤー(墨線・穂の薙ぎ)。穂はパリィで弾ける(SPEC 6.4)
    if (!debugFlags.invincible) {
      const pRect = {
        x: this.player.x,
        y: this.player.y,
        w: this.player.width,
        h: this.player.height,
      };
      const sweep = b.sweepHitbox();
      if (sweep && aabbOverlap(pRect, sweep) && this.fsm.isParryActive) {
        this.fsm.parrySucceed();
        b.stun(); // 穂が乱れて長めの怯み
        this.hitstopTimer = tuning.hitstopParryMs / 1000;
        this.spawnParryBurst((this.playerCenterX() + b.x) / 2, this.player.y + 30);
        playParrySe(tuning);
      } else {
        // 即死技「獄墨」は無敵も貫通(安全地帯へ走るのが唯一の回避。落下死と同じkill経路)
        const doomHit = b
          .activeStrokes()
          .some((s) => s.kind === 'doom' && aabbOverlap(pRect, s));
        if (doomHit) {
          this.fsm.kill();
          this.hpHud.onDamaged(0);
          this.onPlayerDied();
          return;
        }
        const hits = [
          ...b.activeStrokes().filter((s) => s.kind !== 'doom'),
          ...(sweep ? [sweep] : []),
        ];
        for (const hbx of hits) {
          if (!aabbOverlap(pRect, hbx)) continue;
          const result = this.fsm.applyHit(tuning);
          if (result !== 'ignored') {
            this.splatter.emit({
              x: this.playerCenterX(),
              y: this.player.y + 30,
              dirX: -this.fsm.facing,
              dirY: -0.6,
              speed: tuning.splatterSpeed * 0.7,
              count: 8,
              spread: 1.2,
            });
            this.hpHud.onDamaged(this.fsm.hp);
            if (result === 'dead') {
              this.onPlayerDied();
              return;
            }
          }
          break;
        }
      }
    }

    // 斬撃→ボス(1振り1ヒット、敵と同じ方式)
    const attackBox = this.fsm.attackHitbox(
      this.player.x,
      this.player.y,
      this.player.width,
      this.player.height,
      tuning,
    );
    const hb = b.hitbox();
    if (attackBox && hb && this.bossHitSwing !== this.swingId && aabbOverlap(attackBox, hb)) {
      this.bossHitSwing = this.swingId;
      const isIssen = this.fsm.state === 'issen';
      const damage = this.fsm.state === 'slash3' || isIssen || this.fsm.isAirSlash ? 2 : 1;
      const died = b.applyHit(damage);
      this.hitstopTimer = (isIssen ? tuning.hitstopIssenMs : tuning.hitstopNormalMs) / 1000;
      this.splatter.emit({
        x: b.x,
        y: b.yCenter,
        dirX: b.x >= this.playerCenterX() ? 1 : -1,
        dirY: -0.5,
        speed: tuning.splatterSpeed * (died ? 1.5 : 0.9),
        count: Math.round(tuning.splatterCount * (died ? 2.4 : 0.8)),
        spread: died ? 6 : 1.8,
      });
    }
  }

  /** パリィ成立: 敵怯み1.0s+ヒットストップ80ms+放射バースト+弾きSE(SPEC 5.6/6.2) */
  private onParrySuccess(e: Enemy): void {
    this.fsm.parrySucceed();
    e.stun(PARRY_ENEMY_STUN_SEC);
    this.hitstopTimer = tuning.hitstopParryMs / 1000;
    this.spawnParryBurst((this.playerCenterX() + e.x) / 2, this.player.y + 30);
    playParrySe(tuning);
  }

  /**
   * パリィ成功の放射バースト(SPEC 5.6: 核+針状の放射+外周の飛沫の3層)。
   * 密度は控えめにして、弾いた敵が見えることを最優先する(反撃チャンスのため)
   */
  private spawnParryBurst(x: number, y: number): void {
    const g = new Graphics();
    const rays = Math.max(1, Math.round(tuning.parryRayCount));
    g.circle(0, 0, 7).fill({ color: COLOR_SUMI_DARK, alpha: 0.95 }); // 核(濃い墨溜まり)
    for (let i = 0; i < rays; i++) {
      const ang = (i / rays) * Math.PI * 2 + 0.3;
      const len = 26 + (i % 3) * 9; // 針状の放射(長さに揺らぎ)
      g.moveTo(Math.cos(ang) * 8, Math.sin(ang) * 8)
        .lineTo(Math.cos(ang) * len, Math.sin(ang) * len)
        .stroke({ color: COLOR_SUMI_DARK, width: 2.4, alpha: 0.9 });
    }
    g.position.set(x, y);
    this.world.addChild(g);
    this.parryBursts.push({ g, t: 0 });
    // 外周の飛沫
    this.splatter.emit({
      x,
      y,
      dirX: 0,
      dirY: -0.3,
      speed: tuning.splatterSpeed * 0.9,
      count: 10,
      spread: 6,
    });
  }

  /** 死亡による残機消費(SPEC 6.5)。墨玉が一滴垂れ、残機切れなら書き損じ待ちにする */
  private consumeLife(): void {
    const result = loseLife(this.lives);
    this.lives = result.lives;
    this.livesHud.loseOne(this.lives);
    this.pendingMiswrite = result.outcome === 'miswrite_restart';
  }

  /** 死亡の瞬間: 筆致が崩れるイメージの大きな飛沫+足元に染み(SPEC 5.5の撃破に準ずる) */
  private onPlayerDied(): void {
    this.respawnTimer = RESPAWN_DELAY;
    this.consumeLife();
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
    this.stains.bake([
      {
        x: cx,
        y: groundYAt(this.stageData, cx) + 4,
        radius: 14,
        vx: -this.fsm.facing * 100,
        vy: 0,
      },
    ]);
  }

  /** リスタート: チェックポイントから復活・HP全快、敵とスポーンは仕切り直し(SPEC 6.5: 復活で敵は復活) */
  private respawn(): void {
    this.fsm.reset();
    this.hpHud.rewrite(); // HP全快: 「正」が一画ずつ書き直される(SPEC 7)
    this.player.x = this.checkpointCenterX - this.player.width / 2;
    this.player.y = groundYAt(this.stageData, this.checkpointCenterX) - this.player.height;
    this.player.vx = 0;
    this.player.vy = 0;
    for (const [, view] of this.enemyViews) view.destroy();
    this.enemyViews.clear();
    this.enemies.length = 0;
    this.spawnFired.fill(false);
    // ボス戦はボスも仕切り直し(HP全快・形態1から)
    if (this.boss) this.initBoss(true);
    this.camera.snap(this.playerCenterX(), this.fsm.facing, this.stageData.width, tuning);
  }

  /** ステージスポーン(SPEC 6.6): プレイヤーが近づいたら一度だけ湧く */
  private updateStageSpawns(): void {
    const px = this.playerCenterX();
    for (let i = 0; i < this.stageData.spawns.length; i++) {
      if (this.spawnFired[i]) continue;
      const s = this.stageData.spawns[i];
      if (Math.abs(s.x - px) > SPAWN_ACTIVATION_DIST) continue;
      this.spawnFired[i] = true;
      // y指定=塀ルートの湧き(SPEC 6.6 v1.5.2)。ホーム足場の上に限定して並べる
      const home =
        s.y === undefined ? null : findSpawnPlatform(this.stageData.platforms, s.x, s.y);
      for (let k = 0; k < s.count; k++) {
        let x = clamp(
          s.x + (k - (s.count - 1) / 2) * SPAWN_GROUP_SPACING,
          60,
          this.stageData.width - 60,
        );
        if (home) x = clamp(x, home.x + 30, home.x + home.w - 30);
        this.spawnEnemy(s.type, x, home);
      }
    }
  }

  private spawnEnemy(kind: EnemyKind, x: number, home: StagePlatform | null = null): void {
    const surfaceY = home ? home.y : groundYAt(this.stageData, x);
    const enemy = new Enemy(kind, x, surfaceY);
    if (home) enemy.home = { minX: home.x, maxX: home.x + home.w, surfaceY: home.y };
    const view = new EnemyView(enemy);
    this.enemies.push(enemy);
    this.enemyViews.set(enemy, view);
    this.enemyLayer.addChild(view.view);
  }

  /**
   * クリア条件のチェック。ゴール画像(一画斬り、SPEC 6.5 v1.5)がある間は
   * 「最後の一画を斬撃で書き上げる」ことでクリア。未配置なら従来どおり通過でクリア。
   */
  private checkClearTrigger(): void {
    if (this.fsm.state === 'dead') return;
    if (this.boss) return; // ボス戦は撃破のみでクリア(v1.5.5)
    if (this.goalRect) {
      if (this.goalDone) return; // 完成演出中(波紋の後にstartClearが呼ばれる)
      const atk = this.fsm.attackHitbox(
        this.player.x,
        this.player.y,
        this.player.width,
        this.player.height,
        tuning,
      );
      if (atk && aabbOverlap(atk, this.goalRect)) this.completeGoal();
      return;
    }
    const px = this.playerCenterX();
    if (!this.stageData.triggers.some((t) => t.type === 'stage_clear' && px >= t.x)) return;
    this.startClear();
  }

  /** 一画斬りの成立: 手応え(ヒットストップ+重いSE+飛沫)→波紋→クリアへ */
  private completeGoal(): void {
    this.goalDone = true;
    this.goalT = 0;
    this.hitstopTimer = tuning.hitstopNormalMs / 1000;
    playSlashSe(3, tuning);
    if (this.goalRect) {
      this.splatter.emit({
        x: this.goalRect.x + this.goalRect.w / 2,
        y: this.goalRect.y + this.goalRect.h * 0.5,
        dirX: 0,
        dirY: -0.5,
        speed: tuning.splatterSpeed,
        count: Math.round(tuning.splatterCount * 1.2),
        spread: 6,
      });
    }
  }

  /** 道中の小鐘(SPEC 6.5 v1.5.3)を組み立てる。
   * Gemini生成(D-23、bell.png)があればそれを使い、無い間は仮表示(コード描画) */
  private async buildBells(): Promise<void> {
    const bellProps = this.stageData.props.filter((p) => p.type === 'bell');
    if (bellProps.length === 0) return;
    const base = import.meta.env.BASE_URL;
    let bellTex: Texture | null = null;
    try {
      bellTex = await Assets.load<Texture>(`${base}art/stage/bell.png`);
    } catch {
      // 未生成は想定内(仮表示で動く)
    }
    this.bellFx = new Graphics();
    this.world.addChild(this.bellFx);
    for (const p of bellProps) {
      const gy = groundYAt(this.stageData, p.x);
      if (bellTex) {
        const s = new Sprite(bellTex);
        s.anchor.set(0.5, 1);
        s.scale.set((BELL_FRAME_H + 34) / bellTex.height);
        s.position.set(p.x, gy + 6);
        this.enemyLayer.addChildAt(s, 0); // 敵より奥・地形より手前
      } else {
        const g = new Graphics();
        // 仮表示: 木組み+釣り鐘のシルエット
        g.moveTo(-36, 0).lineTo(-27, -BELL_FRAME_H).stroke({ color: COLOR_SUMI_DARK, width: 6, alpha: 0.85 });
        g.moveTo(36, 0).lineTo(27, -BELL_FRAME_H).stroke({ color: COLOR_SUMI_DARK, width: 6, alpha: 0.85 });
        g.rect(-42, -BELL_FRAME_H - 8, 84, 9).fill({ color: COLOR_SUMI_DARK, alpha: 0.85 });
        g.ellipse(0, -BELL_FRAME_H + 34, 17, 24).fill({ color: COLOR_SUMI_DARK, alpha: 0.92 });
        g.rect(-19, -BELL_FRAME_H + 54, 38, 6).fill({ color: COLOR_SUMI_DARK, alpha: 0.92 });
        g.position.set(p.x, gy);
        this.enemyLayer.addChildAt(g, 0);
      }
      this.bells.push({
        x: p.x,
        y: gy - BELL_FRAME_H + 34,
        rect: { x: p.x - 26, y: gy - BELL_FRAME_H + 6, w: 52, h: 58 },
        cooldown: 0,
      });
    }
  }

  /** 小鐘の判定と波紋(SPEC 6.5 v1.5.3): 斬ると「ゴォーン」+波紋で周囲の敵が数秒怯む */
  private updateBells(dt: number): void {
    if (this.bells.length === 0 || !this.bellFx) return;
    const atk =
      this.fsm.state === 'dead'
        ? null
        : this.fsm.attackHitbox(this.player.x, this.player.y, this.player.width, this.player.height, tuning);
    for (const b of this.bells) {
      b.cooldown = Math.max(0, b.cooldown - dt);
      if (atk && b.cooldown <= 0 && aabbOverlap(atk, b.rect)) {
        b.cooldown = BELL_COOLDOWN_SEC;
        this.bellRings.push({ x: b.x, y: b.y, t: 0 });
        this.hitstopTimer = tuning.hitstopNormalMs / 1000;
        playSlashSe(3, tuning); // ゴーン(重い一撃と同じ手続きSEで代用。専用SEは磨き込みで)
        for (const e of this.enemies) {
          if (e.state === 'active' && Math.abs(e.x - b.x) <= BELL_STUN_RANGE) e.stun(BELL_STUN_SEC);
        }
      }
    }
    // 波紋(ゴール完成と同じ描き味)
    this.bellFx.clear();
    for (let i = this.bellRings.length - 1; i >= 0; i--) {
      const r = this.bellRings[i];
      r.t += dt;
      if (r.t >= 0.9) {
        this.bellRings.splice(i, 1);
        continue;
      }
      for (const [delay, width] of [
        [0, 3],
        [0.15, 2],
      ] as const) {
        const rt = r.t - delay;
        if (rt > 0 && rt < 0.8) {
          this.bellFx
            .circle(r.x, r.y, 40 + rt * 640)
            .stroke({ color: COLOR_SUMI_DARK, width, alpha: 0.5 * (1 - rt / 0.8) });
        }
      }
    }
  }

  /** クリア開始(演出の起動)。一画斬り完成後、または(画像未配置時の)トリガー通過で呼ばれる */
  private startClear(): void {
    this.cleared = true;
    this.clearTimer = CLEAR_RESTART_DELAY;
    this.buildClearOverlay();
    // 祝いの飛沫(クリアの一筆に添える)
    this.splatter.emit({
      x: this.playerCenterX(),
      y: this.player.y + 20,
      dirX: 0,
      dirY: -1,
      speed: tuning.splatterSpeed,
      count: Math.round(tuning.splatterCount * 1.5),
      spread: 4,
    });
  }

  /** ゴールの鐘(S3、SPEC 6.5 v1.5.3): 鐘楼(goal-temple)の鐘を斬ると波紋→クリア。
   * 章文字は出さない(達也さん指定 2026-07-12「代わりに文字は削除」) */
  private buildBellGoal(): void {
    const trigger = this.stageData.triggers.find((t) => t.type === 'stage_clear');
    if (!trigger) return;
    const groundY = groundYAt(this.stageData, trigger.x);
    const h = LOGICAL_HEIGHT * GOAL_TEMPLE_HEIGHT_RATIO;
    this.goalFx = new Graphics();
    this.world.addChild(this.goalFx);
    this.goalRect = {
      x: trigger.x - GOAL_BELL_W / 2,
      y: groundY - h * GOAL_BELL_TOP_RATIO,
      w: GOAL_BELL_W,
      h: h * GOAL_BELL_H_RATIO,
    };
  }

  /** ゴール「一画斬り」の的を組み立てる(章の文字=本体+最後の一画のガイド) */
  private buildGoal(baseTex: Texture, lastTex: Texture): void {
    const trigger = this.stageData.triggers.find((t) => t.type === 'stage_clear');
    if (!trigger) return;
    const x = trigger.x;
    const y = groundYAt(this.stageData, x) - 40; // 地面から少し浮かせて漂わせる
    const h = 250;
    const sc = h / baseTex.height;
    const base = new Sprite(baseTex);
    base.anchor.set(0.5, 1);
    base.scale.set(sc);
    base.position.set(x, y);
    base.alpha = 0.85;
    const guide = new Sprite(lastTex);
    guide.anchor.set(0.5, 1);
    guide.scale.set(sc);
    guide.position.set(x, y);
    guide.alpha = 0.2;
    this.goalFx = new Graphics();
    this.world.addChild(base, guide, this.goalFx);
    this.goalGuide = guide;
    const w = baseTex.width * sc;
    this.goalRect = { x: x - w / 2, y: y - h, w, h };
  }

  /** クリア仮演出: 一筆が勢いよく書かれ、書「制圧」がドンと現れる。本演出(落款)はPhase 3 */
  private buildClearOverlay(): void {
    const overlay = new Container();
    // 下線の一筆(書の下をくぐる)。Gemini製(D-9b)のプールからランダムに1本選び
    // マスク掃引で「書く」。未配置なら筆致システムのsetProgressで代用
    const strokeTex =
      this.clearStrokeTexs.length > 0
        ? this.clearStrokeTexs[Math.floor(Math.random() * this.clearStrokeTexs.length)]
        : null;
    if (strokeTex) {
      const s = new Sprite(strokeTex);
      s.anchor.set(0, 0.5);
      s.position.set(60, 452);
      s.scale.set((CLEAR_STROKE_END.x + 60 - 60) / strokeTex.width);
      const mask = new Graphics();
      s.mask = mask;
      this.clearStrokeSprite = s;
      this.clearStrokeMask = mask;
      overlay.addChild(s, mask);
    } else {
      const geo = buildStroke(
        [
          { x: 60, y: 455 },
          { x: 420, y: 443 },
          { x: 840, y: 461 },
          { x: CLEAR_STROKE_END.x, y: CLEAR_STROKE_END.y },
        ],
        {
          seed: 11,
          baseWidth: 46,
          entry: 'sharp',
          exit: 'harai',
          scratchiness: tuning.strokeScratchiness,
          wobble: 0.6,
          samples: 128,
        },
      );
      this.clearStroke = new BrushStrokeView(geo);
      this.clearStroke.setProgress(0);
    }

    // 書「制圧」(D-9)。画像が未配置ならフォントで代用
    const word = new Container();
    word.position.set(LOGICAL_WIDTH / 2, 300);
    if (this.clearWordTex) {
      const s = new Sprite(this.clearWordTex);
      s.anchor.set(0.5);
      s.scale.set(CLEAR_WORD_WIDTH / this.clearWordTex.width);
      word.addChild(s);
    } else {
      const label = new Text({
        text: '制圧',
        style: { fontFamily: 'serif', fontSize: 120, fill: COLOR_SUMI_DARK },
      });
      label.anchor.set(0.5);
      word.addChild(label);
    }
    word.alpha = 0;
    this.clearWordView = word;

    this.clearFx = new Graphics();
    if (this.clearStroke) overlay.addChild(this.clearStroke.view); // 仮表示の一筆のみ
    overlay.addChild(word, this.clearFx);
    this.clearOverlay = overlay;
    this.container.addChild(overlay);
  }

  /** クリア中: 一筆→飛沫→書の登場を時間で進め、時間が来たらステージ最初からやり直す */
  private updateClear(dt: number): void {
    this.clearTimer -= dt;
    const elapsed = CLEAR_RESTART_DELAY - this.clearTimer;

    // 一筆が勢いよく書かれる(ease-out: 速く走って抜く)
    const strokeP = 1 - (1 - Math.min(1, elapsed / CLEAR_STROKE_WRITE_SEC)) ** 3;
    if (this.clearStrokeSprite && this.clearStrokeMask) {
      // 画像版: マスク矩形を左から右へ掃引して「書く」
      const w = this.clearStrokeSprite.width;
      const h = this.clearStrokeSprite.height;
      this.clearStrokeMask
        .clear()
        .rect(40, 452 - h, (w + 40) * strokeP, h * 2)
        .fill(0xffffff);
    } else {
      this.clearStroke?.setProgress(strokeP);
    }

    // 書き終わりの飛沫: 抜き先から扇状に散って消える(経過時間から毎フレーム描き直す)
    if (this.clearFx) {
      this.clearFx.clear();
      const bt = elapsed - CLEAR_STROKE_WRITE_SEC;
      if (bt > 0 && bt < CLEAR_BURST_SEC) {
        const q = bt / CLEAR_BURST_SEC;
        const spread = 1 - (1 - q) ** 2;
        for (let i = 0; i < 7; i++) {
          const ang = -0.95 + i * 0.27; // 払いの方向(右上)を中心にした扇
          const d = 20 + 130 * spread;
          this.clearFx
            .circle(
              CLEAR_STROKE_END.x + Math.cos(ang) * d,
              CLEAR_STROKE_END.y + Math.sin(ang) * d * 0.7,
              3.5 * (1 - q) + 0.8,
            )
            .fill({ color: COLOR_SUMI_DARK, alpha: 0.85 * (1 - q) });
        }
      }
    }

    // 書「制圧」: 少し大きめから締まりながらドンと現れる
    if (this.clearWordView) {
      const p = Math.min(1, Math.max(0, (elapsed - CLEAR_WORD_DELAY) / CLEAR_WORD_IN_SEC));
      const e = 1 - (1 - p) ** 3;
      this.clearWordView.alpha = e;
      this.clearWordView.scale.set(1.12 - 0.12 * e);
    }

    if (this.clearTimer <= 0) {
      this.destroyClearOverlay();
      this.cleared = false;
      // クリアで次のステージへ。最終ステージならエンディング(完+落款)へ(SPEC 10)
      const isLast = this.stageIndex >= STAGE_JSONS.length - 1;
      this.changeStage(isLast ? 'ending' : this.stageIndex + 1);
    }
  }

  private destroyClearOverlay(): void {
    if (!this.clearOverlay) return;
    this.container.removeChild(this.clearOverlay);
    this.clearStroke?.destroy();
    this.clearStroke = null;
    this.clearWordView = null; // overlayの子なのでまとめて破棄される
    this.clearStrokeSprite = null;
    this.clearStrokeMask = null;
    this.clearFx = null;
    this.clearOverlay.destroy({ children: true });
    this.clearOverlay = null;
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
      this.world.addChild(sprite);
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
      this.world.addChild(sprite);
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
      const atk = e.attackHitbox();
      if (atk) {
        g.rect(atk.x, atk.y, atk.w, atk.h).stroke({ width: 1, color: COLOR_SHU, alpha: 0.6 });
      }
    }
  }

  /** 全足場の上面に一筆の払いを描く(筆致の実地確認を兼ねる)。かすれ率変更で作り直す */
  private rebuildPlatformStrokes(): void {
    this.groundScratchiness = tuning.strokeScratchiness;
    for (const s of this.groundStrokes) s.view.destroy();
    this.groundStrokes = [];

    for (let idx = 0; idx < this.stageData.platforms.length; idx++) {
      const p = this.stageData.platforms[idx];
      if (p.move) continue; // 動く足場は筆致が置き去りになるため描かない(画像が本体)
      const x0 = p.x - 20;
      const x1 = p.x + p.w + 20;
      // 中間点を約320px間隔で置き、位置由来の決定的なゆらぎを与える
      const segments = Math.max(2, Math.ceil((x1 - x0) / 320));
      const points = [];
      for (let i = 0; i <= segments; i++) {
        const wobbleY = ((i * 37 + idx * 101) % 9) - 4;
        points.push({ x: x0 + ((x1 - x0) * i) / segments, y: p.y + 8 + wobbleY });
      }
      const geo = buildStroke(points, {
        seed: GROUND_STROKE_SEED + idx,
        baseWidth: p.kind === 'ground' ? 22 : 14,
        entry: 'sharp',
        exit: 'harai',
        scratchiness: tuning.strokeScratchiness,
        wobble: 0.5,
        samples: Math.round(clamp((x1 - x0) / 13, 32, 512)),
      });
      const view = new BrushStrokeView(geo);
      this.groundStrokes.push({ idx, view });
      this.strokeLayer.addChild(view.view);
    }
  }
}
