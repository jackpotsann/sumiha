// ステージJSON(SPEC 6.6)のパース+バリデーション。
// 不正なデータは黙って進めず、どのフィールドが悪いか分かるエラーで落とす。
import { describe, expect, it } from 'vitest';
import stage1Json from '../src/stages/stage1_bamboo.json';
import stage2Json from '../src/stages/stage2_gorge.json';
import stage3Json from '../src/stages/stage3_temple.json';
import { LANTERN_TOUCH_RANGE } from '../src/stages/parallax';
import {
  advanceCheckpointX,
  groundYAt,
  movingPlatformOffset,
  parseStage,
  platformsAt,
  standingPlatformIndex,
} from '../src/stages/stageData';

describe('advanceCheckpointX(チェックポイント更新、SPEC 6.5)', () => {
  const props = [
    { x: 4000, type: 'lantern_checkpoint', layer: 'mid' },
    { x: 1200, type: 'bamboo_cluster', layer: 'mid' },
  ];

  it('灯籠に触れていなければ現在値のまま', () => {
    expect(advanceCheckpointX(260, 1000, props)).toBe(260);
  });

  it('触れ距離内に入ると灯籠のXに更新される(境界含む)', () => {
    expect(advanceCheckpointX(260, 4000 + LANTERN_TOUCH_RANGE, props)).toBe(4000);
  });

  it('灯籠以外のプロップ(竹の株)では更新されない', () => {
    expect(advanceCheckpointX(260, 1200, props)).toBe(260);
  });

  it('一度更新されたら左へは戻らない(スタート地点に戻っても維持)', () => {
    expect(advanceCheckpointX(4000, 260, props)).toBe(4000);
  });
});

/** SPEC 6.6 の形式に沿った最小の正しいステージ */
function validRaw(): Record<string, unknown> {
  return {
    id: 'stage_test',
    name: 'テスト',
    width: 4000,
    platforms: [
      { x: 0, y: 620, w: 4000, h: 100 },
      { x: 800, y: 530, w: 300, h: 36, type: 'floating' },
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

describe('parseStage(floating足場の到達可能性: ジャンプ最大高さ98pxに対しマージン90px)', () => {
  it('地面から90px上のfloating足場はOK(境界値)', () => {
    const raw = validRaw();
    raw.platforms = [
      { x: 0, y: 620, w: 4000, h: 100 },
      { x: 800, y: 530, w: 300, h: 36, type: 'floating' }, // 620-530=90
    ];
    expect(() => parseStage(raw)).not.toThrow();
  });

  it('地面から91px上で足がかりのないfloating足場は弾く', () => {
    const raw = validRaw();
    raw.platforms = [
      { x: 0, y: 620, w: 4000, h: 100 },
      { x: 800, y: 529, w: 300, h: 36, type: 'floating' }, // 620-529=91
    ];
    expect(() => parseStage(raw)).toThrow(/platforms\[1\].*到達/);
  });

  it('飛び石(他のfloating足場が90px以内下・水平200px以内)ならOK', () => {
    const raw = validRaw();
    raw.platforms = [
      { x: 0, y: 620, w: 4000, h: 100 },
      { x: 800, y: 535, w: 300, h: 36, type: 'floating' }, // 地面から85px
      { x: 1250, y: 455, w: 300, h: 36, type: 'floating' }, // 上の足場から80px上、水平ギャップ150px
    ];
    expect(() => parseStage(raw)).not.toThrow();
  });

  it('足がかりが水平200pxより遠いと弾く', () => {
    const raw = validRaw();
    raw.platforms = [
      { x: 0, y: 620, w: 1000, h: 100 },
      { x: 800, y: 535, w: 200, h: 36, type: 'floating' },
      { x: 1300, y: 455, w: 300, h: 36, type: 'floating' }, // 手前の足場から水平ギャップ300px
    ];
    expect(() => parseStage(raw)).toThrow(/platforms\[2\].*到達/);
  });

  it('自分より上にある足場は足がかりにならない', () => {
    const raw = validRaw();
    raw.platforms = [
      { x: 0, y: 620, w: 1000, h: 100 },
      { x: 2000, y: 400, w: 300, h: 36, type: 'floating' }, // 地面から220px上、下に足がかりなし
      { x: 2000, y: 300, w: 300, h: 36, type: 'floating' }, // さらに上(足がかりにしてはいけない)
    ];
    expect(() => parseStage(raw)).toThrow(/platforms\[1\].*到達/);
  });

  it('実データ stage1_bamboo.json は全floating足場に到達できる', () => {
    expect(() => parseStage(stage1Json)).not.toThrow();
  });

  it('ground足場は到達チェックの対象外', () => {
    const raw = validRaw();
    raw.platforms = [
      { x: 0, y: 620, w: 4000, h: 100 },
      { x: 2000, y: 300, w: 500, h: 100 }, // 高いgroundは崖として許容
    ];
    expect(() => parseStage(raw)).not.toThrow();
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
      // 広い隙間は浮遊足場で橋渡し(地面ギャップ検証を通すため。groundYAtはfloatingを無視する)
      { x: 1100, y: 590, w: 300, h: 36, type: 'floating' },
      { x: 1600, y: 590, w: 300, h: 36, type: 'floating' },
      { x: 2000, y: 560, w: 500, h: 100 },
    ];
    const s = parseStage(raw);
    expect(groundYAt(s, 2100)).toBe(560);
    expect(groundYAt(s, 1500)).toBe(620); // 隙間はbaseGroundY(広い方=620)
  });
});

describe('parseStage(地面の隙間: 直接ジャンプは150pxまで、S3の実害 2026-07-11)', () => {
  function groundsWithGap(gap: number): Record<string, unknown> {
    const raw = validRaw();
    raw.platforms = [
      { x: 0, y: 620, w: 1000, h: 100 },
      { x: 1000 + gap, y: 620, w: 2000, h: 100 },
    ];
    return raw;
  }
  it('150pxの隙間はOK(境界値)', () => {
    expect(() => parseStage(groundsWithGap(150))).not.toThrow();
  });
  it('151px以上の素の隙間はフィールド名入りのエラーで弾く', () => {
    expect(() => parseStage(groundsWithGap(180))).toThrow(/地面の隙間/);
  });
  it('広い隙間でも浮遊足場が横に掛かっていればOK', () => {
    const raw = groundsWithGap(300);
    (raw.platforms as Record<string, unknown>[]).push({
      x: 1080,
      y: 575,
      w: 150,
      h: 36,
      type: 'floating',
    });
    expect(() => parseStage(raw)).not.toThrow();
  });
});

describe('動く足場(SPEC 6.6 v1.3.7)', () => {
  const move = { dx: 300, dy: -110, period: 4 };

  it('オフセットは 0 →(dx,dy)→ 0 の往復(周期period)', () => {
    expect(movingPlatformOffset(move, 0).x).toBeCloseTo(0);
    expect(movingPlatformOffset(move, 2).x).toBeCloseTo(300); // 半周期で端
    expect(movingPlatformOffset(move, 2).y).toBeCloseTo(-110);
    expect(movingPlatformOffset(move, 4).x).toBeCloseTo(0); // 1周期で戻る
  });

  it('platformsAtは動く足場だけ実効位置に置き換える(元データは不変)', () => {
    const raw = validRaw();
    (raw.platforms as unknown[]).push({
      x: 1200,
      y: 560,
      w: 200,
      h: 36,
      type: 'floating',
      move,
    });
    const s = parseStage(raw);
    const at = platformsAt(s.platforms, 2);
    const mover = at[at.length - 1];
    expect(mover.x).toBeCloseTo(1500);
    expect(mover.y).toBeCloseTo(450);
    expect(s.platforms[s.platforms.length - 1].x).toBe(1200); // 元は動かない
    expect(at[0]).toBe(s.platforms[0]); // 動かない足場は同一参照
  });

  it('standingPlatformIndex: 上面に接してX区間が重なる足場を返す', () => {
    const s = parseStage(validRaw());
    // validRaw: ground(0..4000, y620) / floating(800..1100, y530)
    expect(standingPlatformIndex(900, 40, 530, s.platforms)).toBe(1);
    expect(standingPlatformIndex(900, 40, 620, s.platforms)).toBe(0);
    expect(standingPlatformIndex(900, 40, 400, s.platforms)).toBe(-1); // 空中
    expect(standingPlatformIndex(4100, 40, 620, s.platforms)).toBe(-1); // 区間外
  });

  it('moveはfloating専用で、periodは正の数', () => {
    const onGround = validRaw();
    (onGround.platforms as Record<string, unknown>[])[0].move = move;
    expect(() => parseStage(onGround)).toThrow(/move/);

    const badPeriod = validRaw();
    (badPeriod.platforms as Record<string, unknown>[])[1].move = { dx: 0, dy: -50, period: 0 };
    expect(() => parseStage(badPeriod)).toThrow(/period/);
  });
});

describe('ステージ2「渓谷」(実データ)', () => {
  it('stage2_gorge.json が検証を通る(到達可能性含む)', () => {
    const s = parseStage(stage2Json);
    expect(s.id).toBe('stage2_gorge');
    expect(s.platforms.some((p) => p.move)).toBe(true); // 動く足場がある
    expect(s.spawns.some((sp) => sp.type === 'yari')).toBe(true); // 竹槍兵が出る
  });
});

describe('ステージ3「荒寺」(実データ、SPEC 6.5)', () => {
  it('stage3_temple.json が検証を通る(到達可能性含む)', () => {
    const s = parseStage(stage3Json);
    expect(s.id).toBe('stage3_temple');
    expect(s.weather).toBe('ink_rain'); // 墨の雨
    expect(s.spawns.filter((sp) => sp.type === 'oni').length).toBeGreaterThanOrEqual(2); // 濃墨鬼が正式登場
    expect(s.props.some((p) => p.type === 'lantern_checkpoint')).toBe(true);
  });
});

describe('parseStage(weather、SPEC 6.5)', () => {
  it('weather省略時はundefined', () => {
    expect(parseStage(validRaw()).weather).toBeUndefined();
  });
  it('未知のweatherはフィールド名入りのエラーで弾く', () => {
    const raw = validRaw();
    raw.weather = 'snow';
    expect(() => parseStage(raw)).toThrow(/weather/);
  });
});

describe('parseStage(spawns.y 二重ルート、SPEC 6.6 v1.5.2)', () => {
  it('静止floating足場の上のyはOKで、値が保持される', () => {
    const raw = validRaw();
    (raw.spawns as Record<string, unknown>[]).push({ x: 900, type: 'yari', y: 530 });
    const s = parseStage(raw);
    expect(s.spawns.at(-1)?.y).toBe(530);
  });
  it('足場が無い位置のyはフィールド名入りのエラーで弾く', () => {
    const raw = validRaw();
    (raw.spawns as Record<string, unknown>[]).push({ x: 200, type: 'yari', y: 530 });
    expect(() => parseStage(raw)).toThrow(/spawns\[2\]\.y/);
  });
  it('動く足場の上のyは弾く', () => {
    const raw = validRaw();
    (raw.platforms as Record<string, unknown>[])[1].move = { dx: 100, dy: 0, period: 3 };
    (raw.spawns as Record<string, unknown>[]).push({ x: 900, type: 'yari', y: 530 });
    expect(() => parseStage(raw)).toThrow(/spawns\[2\]\.y/);
  });
});

describe('parseStage(platform.skin / crumble、SPEC 6.6 v1.5.3)', () => {
  it('skinとcrumbleが保持される', () => {
    const raw = validRaw();
    (raw.platforms as Record<string, unknown>[])[1].skin = 'wall';
    (raw.platforms as Record<string, unknown>[])[1].crumble = true;
    const s = parseStage(raw);
    expect(s.platforms[1].skin).toBe('wall');
    expect(s.platforms[1].crumble).toBe(true);
  });
  it('crumble: false はフィールド名入りのエラーで弾く(trueのみ)', () => {
    const raw = validRaw();
    (raw.platforms as Record<string, unknown>[])[1].crumble = false;
    expect(() => parseStage(raw)).toThrow(/crumble/);
  });
  it('S3実データ: 崩れる塀と小鐘と橋がある', () => {
    const s = parseStage(stage3Json);
    expect(s.platforms.filter((p) => p.crumble).length).toBeGreaterThanOrEqual(2);
    expect(s.platforms.some((p) => p.skin === 'bridge')).toBe(true);
    expect(s.props.filter((p) => p.type === 'bell').length).toBeGreaterThanOrEqual(3);
  });
});
