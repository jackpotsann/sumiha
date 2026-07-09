// ステージJSON(SPEC 6.6)のパース+バリデーション。
// 不正なデータは黙って進めず、どのフィールドが悪いか分かるエラーで落とす。
import { describe, expect, it } from 'vitest';
import { groundYAt, parseStage } from '../src/stages/stageData';

/** SPEC 6.6 の形式に沿った最小の正しいステージ */
function validRaw(): Record<string, unknown> {
  return {
    id: 'stage_test',
    name: 'テスト',
    width: 4000,
    platforms: [
      { x: 0, y: 620, w: 4000, h: 100 },
      { x: 800, y: 480, w: 300, h: 36, type: 'floating' },
    ],
    spawns: [
      { x: 1200, type: 'ashigaru', count: 3 },
      { x: 2400, type: 'crow' },
    ],
    props: [{ x: 900, type: 'bamboo_cluster', layer: 'mid' }],
    triggers: [{ x: 3800, type: 'stage_clear' }],
  };
}

describe('parseStage(正常系)', () => {
  it('SPEC 6.6形式のデータを読み込める', () => {
    const s = parseStage(validRaw());
    expect(s.id).toBe('stage_test');
    expect(s.width).toBe(4000);
    expect(s.platforms).toHaveLength(2);
    expect(s.platforms[1].kind).toBe('floating');
    expect(s.spawns[0].count).toBe(3);
    expect(s.triggers[0].type).toBe('stage_clear');
  });

  it('spawnのcount省略は1として扱う', () => {
    const s = parseStage(validRaw());
    expect(s.spawns[1].count).toBe(1);
  });

  it('type指定なしの足場はground扱い', () => {
    const s = parseStage(validRaw());
    expect(s.platforms[0].kind).toBe('ground');
  });

  it('baseGroundYは最も幅の広いground足場の上面', () => {
    const s = parseStage(validRaw());
    expect(s.baseGroundY).toBe(620);
  });
});

describe('parseStage(異常系: フィールド名入りのエラーで落ちる)', () => {
  it('widthがない/数値でないと弾く', () => {
    const raw = validRaw();
    delete raw.width;
    expect(() => parseStage(raw)).toThrowError(/width/);
  });

  it('platformsが空だと弾く(立つ場所がない)', () => {
    const raw = validRaw();
    raw.platforms = [];
    expect(() => parseStage(raw)).toThrowError(/platforms/);
  });

  it('足場の幅が0以下だと弾く', () => {
    const raw = validRaw();
    raw.platforms = [{ x: 0, y: 620, w: 0, h: 100 }];
    expect(() => parseStage(raw)).toThrowError(/platforms\[0\]/);
  });

  it('未知の敵typeは弾く(タイポ検出)', () => {
    const raw = validRaw();
    raw.spawns = [{ x: 100, type: 'ashigaruu' }];
    expect(() => parseStage(raw)).toThrowError(/spawns\[0\]/);
  });

  it('stage_clearトリガーが1つもないと弾く(クリア不能ステージ防止)', () => {
    const raw = validRaw();
    raw.triggers = [];
    expect(() => parseStage(raw)).toThrowError(/stage_clear/);
  });

  it('オブジェクトでない入力は弾く', () => {
    expect(() => parseStage(null)).toThrowError();
    expect(() => parseStage('stage')).toThrowError();
  });
});

describe('groundYAt(敵の接地・染みの落着位置に使う)', () => {
  it('その位置にあるground足場の上面を返す(floatingは無視)', () => {
    const s = parseStage(validRaw());
    expect(groundYAt(s, 900)).toBe(620); // floating(y=480)の真下でもground
  });

  it('ground足場の外ではbaseGroundYへフォールバック', () => {
    const raw = validRaw();
    raw.platforms = [
      { x: 0, y: 620, w: 1000, h: 100 },
      { x: 2000, y: 560, w: 500, h: 100 },
    ];
    const s = parseStage(raw);
    expect(groundYAt(s, 2100)).toBe(560);
    expect(groundYAt(s, 1500)).toBe(620); // 隙間はbaseGroundY(広い方=620)
  });
});
