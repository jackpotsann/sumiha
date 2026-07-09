// ステージデータ(SPEC 6.6)。JSONのパース+バリデーション。純ロジック —
// Pixiに依存しない。「地形=矩形リスト、敵=スポーンリスト、装飾=props、イベント=triggers」。
// 外部データ(JSON)は信用せず、境界でフィールド名入りのエラーとして弾く。
import type { EnemyKind } from '../entities/enemies';

export type PlatformKind = 'ground' | 'floating';

export interface StagePlatform {
  x: number;
  y: number; // 上面のY(乗れる高さ)
  w: number;
  h: number;
  kind: PlatformKind;
}

export interface StageSpawn {
  x: number;
  type: EnemyKind;
  count: number; // 省略時1。墨足軽は3体前後で群れる(SPEC 6.4)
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
}

const ENEMY_KINDS: readonly EnemyKind[] = ['ashigaru', 'crow'];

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
  return {
    x: asFiniteNumber(r.x, `${path}.x`),
    y: asFiniteNumber(r.y, `${path}.y`),
    w: asPositiveNumber(r.w, `${path}.w`),
    h: asPositiveNumber(r.h, `${path}.h`),
    kind,
  };
}

function parseSpawn(raw: unknown, path: string): StageSpawn {
  const r = asRecord(raw, path);
  const type = r.type;
  if (typeof type !== 'string' || !(ENEMY_KINDS as readonly string[]).includes(type)) {
    fail(`${path}.type`, `が未知の敵です: ${String(type)}(有効: ${ENEMY_KINDS.join(', ')})`);
  }
  const count = r.count === undefined ? 1 : asFiniteNumber(r.count, `${path}.count`);
  if (!Number.isInteger(count) || count < 1) fail(`${path}.count`, 'は1以上の整数です');
  return { x: asFiniteNumber(r.x, `${path}.x`), type: type as EnemyKind, count };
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

  return {
    id: asNonEmptyString(r.id, 'stage.id'),
    name: asNonEmptyString(r.name, 'stage.name'),
    width,
    platforms,
    spawns,
    props,
    triggers,
    baseGroundY: widest.y,
  };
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
