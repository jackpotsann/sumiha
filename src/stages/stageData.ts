// ステージデータ(SPEC 6.6)。JSONのパース+バリデーション。純ロジック —
// Pixiに依存しない。「地形=矩形リスト、敵=スポーンリスト、装飾=props、イベント=triggers」。
// 外部データ(JSON)は信用せず、境界でフィールド名入りのエラーとして弾く。
import type { EnemyKind } from '../entities/enemies';
import { LANTERN_TOUCH_RANGE } from './parallax';

export type PlatformKind = 'ground' | 'floating';

/** 動く足場(SPEC 6.6 v1.3.7): 基準位置から(dx,dy)まで周期period秒で往復する */
export interface PlatformMove {
  dx: number;
  dy: number;
  period: number;
}

export interface StagePlatform {
  x: number;
  y: number; // 上面のY(乗れる高さ)
  w: number;
  h: number;
  kind: PlatformKind;
  move?: PlatformMove; // floatingのみ。基準位置(x,y)は可動範囲の端
  /** 見た目の明示指定(SPEC 6.6 v1.5.3: wall/bridge/rock/cloud)。省略時はステージのプールから位置ハッシュ */
  skin?: string;
  /** 崩れる足場(SPEC 6.6 v1.5.3)。乗ると揺れ→崩落→数秒で復活 */
  crumble?: boolean;
}

export interface StageSpawn {
  x: number;
  type: EnemyKind;
  count: number; // 省略時1。墨足軽は3体前後で群れる(SPEC 6.4)
  /** 湧き先の足場上面Y(SPEC 6.6 v1.5.2 二重ルート)。省略時は地面。
   * 指定時は同じ上面yを持つ静止floating足場の上に湧き、その足場の上だけを巡回する */
  y?: number;
}

export interface StageProp {
  x: number;
  type: string; // bamboo_cluster / lantern_checkpoint など(描画はPhase 2後続Step)
  layer: string; // far / mid / near(省略時 mid)
}

export interface StageTrigger {
  x: number;
  type: 'stage_clear';
}

/** 天候演出の種類(SPEC 6.5)。描画層(playScene)が解釈し、ロジックには影響しない */
export type StageWeather = 'ink_rain';

export interface StageData {
  id: string;
  name: string;
  width: number;
  platforms: StagePlatform[];
  spawns: StageSpawn[];
  props: StageProp[];
  triggers: StageTrigger[];
  /** 最も幅の広いground足場の上面。飛沫の落着面・接地のフォールバックに使う */
  baseGroundY: number;
  weather?: StageWeather;
}

const ENEMY_KINDS: readonly EnemyKind[] = ['ashigaru', 'crow', 'yari', 'oni'];

// floating足場の到達可能性チェック。現tuning(gravity 2700 / jumpVelocity 750)の
// ジャンプ最大高さは約98px。tuningを大きく変えたらここも見直すこと。
const REACH_MAX_RISE_PX = 90; // 足がかり上面からこの高さまでなら飛び乗れる(98pxへの安全マージン)
const REACH_MAX_GAP_X_PX = 200; // 足がかりとの水平ギャップの許容量
// 地面同士を直接飛び越えられる隙間の上限。水平ジャンプ距離は約155px
// (速度280×滞空0.55s)なので、直接越えは150px以下に制限する。
// これを超える隙間は浮遊足場が橋渡ししていること(S3で180px隙間が越えられなかった実害 2026-07-11)
const REACH_MAX_GROUND_GAP_PX = 150;

/** 2つの足場のX区間の隙間(重なっていれば0) */
function horizontalGap(a: StagePlatform, b: StagePlatform): number {
  if (a.x + a.w < b.x) return b.x - (a.x + a.w);
  if (b.x + b.w < a.x) return a.x - (b.x + b.w);
  return 0;
}

/** 全floating足場に「90px以内下・水平±200px以内」の足がかりがあることを保証する */
function validateReachability(platforms: StagePlatform[]): void {
  platforms.forEach((p, i) => {
    if (p.kind !== 'floating') return;
    const hasFoothold = platforms.some((f, j) => {
      if (j === i) return false;
      const rise = f.y - p.y; // 足がかり上面からこの足場上面までの上昇量
      return rise >= 0 && rise <= REACH_MAX_RISE_PX && horizontalGap(p, f) <= REACH_MAX_GAP_X_PX;
    });
    if (!hasFoothold) {
      fail(
        `stage.platforms[${i}]`,
        `にジャンプで到達できません(下${REACH_MAX_RISE_PX}px以内・水平${REACH_MAX_GAP_X_PX}px以内に足がかりが必要)`,
      );
    }
  });
  validateGroundGaps(platforms);
}

/** 隣り合う地面の隙間が直接ジャンプ可能(150px以下)か、浮遊足場が橋渡ししていることを保証する。
 * 動く足場は基準位置で判定(可動範囲の端が隙間に掛かっていれば渡れるとみなす) */
function validateGroundGaps(platforms: StagePlatform[]): void {
  const grounds = platforms
    .filter((p) => p.kind === 'ground')
    .sort((a, b) => a.x - b.x);
  for (let i = 0; i + 1 < grounds.length; i++) {
    const left = grounds[i];
    const right = grounds[i + 1];
    const gap = right.x - (left.x + left.w);
    if (gap <= REACH_MAX_GROUND_GAP_PX) continue;
    // 隙間区間に横方向で掛かる浮遊足場があれば橋渡しとみなす
    const gapStart = left.x + left.w;
    const bridged = platforms.some(
      (f) => f.kind === 'floating' && f.x < right.x && f.x + f.w > gapStart,
    );
    if (!bridged) {
      fail(
        'stage.platforms',
        `の地面の隙間(x=${gapStart}〜${right.x}、${gap}px)が広すぎます` +
          `(直接ジャンプは${REACH_MAX_GROUND_GAP_PX}pxまで。超える場合は浮遊足場で橋渡しすること)`,
      );
    }
  }
}

function fail(path: string, message: string): never {
  throw new Error(`ステージデータ不正: ${path} ${message}`);
}

function asRecord(v: unknown, path: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    fail(path, 'はオブジェクトである必要があります');
  }
  return v as Record<string, unknown>;
}

function asArray(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) fail(path, 'は配列である必要があります');
  return v;
}

function asFiniteNumber(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(path, 'は数値である必要があります');
  return v;
}

function asPositiveNumber(v: unknown, path: string): number {
  const n = asFiniteNumber(v, path);
  if (n <= 0) fail(path, 'は正の数である必要があります');
  return n;
}

function asNonEmptyString(v: unknown, path: string): string {
  if (typeof v !== 'string' || v.length === 0) fail(path, 'は空でない文字列である必要があります');
  return v;
}

function parsePlatform(raw: unknown, path: string): StagePlatform {
  const r = asRecord(raw, path);
  const kind = r.type === undefined ? 'ground' : r.type;
  if (kind !== 'ground' && kind !== 'floating') {
    fail(`${path}.type`, `が未知の値です: ${String(r.type)}`);
  }
  if (r.crumble !== undefined && r.crumble !== true) {
    fail(`${path}.crumble`, 'はtrueのみ指定できます(崩れない足場はフィールドごと省略)');
  }
  const platform: StagePlatform = {
    x: asFiniteNumber(r.x, `${path}.x`),
    y: asFiniteNumber(r.y, `${path}.y`),
    w: asPositiveNumber(r.w, `${path}.w`),
    h: asPositiveNumber(r.h, `${path}.h`),
    skin: r.skin === undefined ? undefined : asNonEmptyString(r.skin, `${path}.skin`),
    crumble: r.crumble === undefined ? undefined : true,
    kind,
  };
  if (r.move !== undefined) {
    if (kind !== 'floating') fail(`${path}.move`, 'はfloating足場にのみ指定できます');
    const m = asRecord(r.move, `${path}.move`);
    platform.move = {
      dx: asFiniteNumber(m.dx, `${path}.move.dx`),
      dy: asFiniteNumber(m.dy, `${path}.move.dy`),
      period: asPositiveNumber(m.period, `${path}.move.period`),
    };
  }
  return platform;
}

function parseSpawn(raw: unknown, path: string): StageSpawn {
  const r = asRecord(raw, path);
  const type = r.type;
  if (typeof type !== 'string' || !(ENEMY_KINDS as readonly string[]).includes(type)) {
    fail(`${path}.type`, `が未知の敵です: ${String(type)}(有効: ${ENEMY_KINDS.join(', ')})`);
  }
  const count = r.count === undefined ? 1 : asFiniteNumber(r.count, `${path}.count`);
  if (!Number.isInteger(count) || count < 1) fail(`${path}.count`, 'は1以上の整数です');
  const y = r.y === undefined ? undefined : asFiniteNumber(r.y, `${path}.y`);
  return { x: asFiniteNumber(r.x, `${path}.x`), type: type as EnemyKind, count, y };
}

/** spawn(x, y指定)が乗る静止floating足場を返す(二重ルートの塀など)。無ければnull */
export function findSpawnPlatform(
  platforms: readonly StagePlatform[],
  x: number,
  y: number,
): StagePlatform | null {
  return (
    platforms.find(
      (p) => p.kind === 'floating' && !p.move && p.y === y && x >= p.x && x <= p.x + p.w,
    ) ?? null
  );
}

function parseProp(raw: unknown, path: string): StageProp {
  const r = asRecord(raw, path);
  return {
    x: asFiniteNumber(r.x, `${path}.x`),
    type: asNonEmptyString(r.type, `${path}.type`),
    layer: r.layer === undefined ? 'mid' : asNonEmptyString(r.layer, `${path}.layer`),
  };
}

function parseTrigger(raw: unknown, path: string): StageTrigger {
  const r = asRecord(raw, path);
  if (r.type !== 'stage_clear') fail(`${path}.type`, `が未知の値です: ${String(r.type)}`);
  return { x: asFiniteNumber(r.x, `${path}.x`), type: 'stage_clear' };
}

/** ステージJSON(unknown)を検証済みStageDataに変換する。不正なら即エラー */
export function parseStage(raw: unknown): StageData {
  const r = asRecord(raw, 'stage');
  const width = asPositiveNumber(r.width, 'stage.width');

  const platforms = asArray(r.platforms, 'stage.platforms').map((p, i) =>
    parsePlatform(p, `stage.platforms[${i}]`),
  );
  if (platforms.length === 0) fail('stage.platforms', 'が空です(立つ場所がありません)');

  const spawns = asArray(r.spawns ?? [], 'stage.spawns').map((s, i) =>
    parseSpawn(s, `stage.spawns[${i}]`),
  );
  // y指定のスポーンは静止floating足場(塀ルート)の上にあること(SPEC 6.6 v1.5.2)
  spawns.forEach((s, i) => {
    if (s.y !== undefined && !findSpawnPlatform(platforms, s.x, s.y)) {
      fail(
        `stage.spawns[${i}].y`,
        `に一致する静止floating足場がありません(x=${s.x}, y=${s.y}。動く足場の上は不可)`,
      );
    }
  });
  const props = asArray(r.props ?? [], 'stage.props').map((p, i) =>
    parseProp(p, `stage.props[${i}]`),
  );
  const triggers = asArray(r.triggers ?? [], 'stage.triggers').map((t, i) =>
    parseTrigger(t, `stage.triggers[${i}]`),
  );
  if (!triggers.some((t) => t.type === 'stage_clear')) {
    fail('stage.triggers', 'に stage_clear がありません(クリアできないステージ)');
  }

  // 最も幅の広いground足場を「基準の地面」とみなす
  const grounds = platforms.filter((p) => p.kind === 'ground');
  if (grounds.length === 0) fail('stage.platforms', 'にground足場が1つもありません');
  const widest = grounds.reduce((a, b) => (b.w > a.w ? b : a));

  validateReachability(platforms);

  let weather: StageWeather | undefined;
  if (r.weather !== undefined) {
    if (r.weather !== 'ink_rain') fail('stage.weather', `が未知の値です: ${String(r.weather)}`);
    weather = r.weather;
  }

  return {
    id: asNonEmptyString(r.id, 'stage.id'),
    name: asNonEmptyString(r.name, 'stage.name'),
    width,
    platforms,
    spawns,
    props,
    triggers,
    baseGroundY: widest.y,
    weather,
  };
}

/** 動く足場の時刻tのオフセット。正弦の往復(0 →(dx,dy)→ 0、周期period秒) */
export function movingPlatformOffset(move: PlatformMove, tSec: number): { x: number; y: number } {
  const s = (1 - Math.cos((tSec / move.period) * Math.PI * 2)) / 2; // 0→1→0
  return { x: move.dx * s, y: move.dy * s };
}

/** 全足場の時刻tにおける実効位置(動く足場はオフセット適用)。順序は入力どおり */
export function platformsAt(platforms: readonly StagePlatform[], tSec: number): StagePlatform[] {
  return platforms.map((p) => {
    if (!p.move) return p;
    const off = movingPlatformOffset(p.move, tSec);
    return { ...p, x: p.x + off.x, y: p.y + off.y };
  });
}

/**
 * プレイヤーが乗っている足場のindex(足元が上面に接し、X区間が重なる)。無ければ-1。
 * 動く足場の搬送(乗ったまま運ばれる)の判定に使う。
 */
export function standingPlatformIndex(
  playerX: number,
  playerW: number,
  playerBottom: number,
  platforms: readonly StagePlatform[],
): number {
  for (let i = 0; i < platforms.length; i++) {
    const p = platforms[i];
    if (Math.abs(playerBottom - p.y) > 2) continue;
    if (playerX + playerW <= p.x || playerX >= p.x + p.w) continue;
    return i;
  }
  return -1;
}

/** X位置の地面(ground足場の上面)。敵の接地・染みの落着に使う。外れたらbaseGroundY */
export function groundYAt(stage: StageData, x: number): number {
  let best: number | null = null;
  for (const p of stage.platforms) {
    if (p.kind !== 'ground' || x < p.x || x > p.x + p.w) continue;
    if (best === null || p.y < best) best = p.y;
  }
  return best ?? stage.baseGroundY;
}

/**
 * チェックポイント更新(SPEC 6.5)。プレイヤーが触れた灯籠のうち最も右のXを復活地点にする。
 * 座標はどちらも「中心X」。触れていなければ現在値のまま(後戻りしない)。
 */
export function advanceCheckpointX(
  currentCenterX: number,
  playerCenterX: number,
  props: readonly StageProp[],
): number {
  let best = currentCenterX;
  for (const p of props) {
    if (p.type !== 'lantern_checkpoint') continue;
    if (Math.abs(playerCenterX - p.x) <= LANTERN_TOUCH_RANGE && p.x > best) best = p.x;
  }
  return best;
}
