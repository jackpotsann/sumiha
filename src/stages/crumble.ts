// 崩れる足場(SPEC 6.6 v1.5.3、達也さん採用 2026-07-12)。純ロジック(Pixi非依存)。
// 乗ると揺れ始め、一定時間で崩落(その間に離れても崩れる)、数秒後に復活する。

export type CrumblePhase = 'intact' | 'shaking' | 'gone';

export const CRUMBLE_SHAKE_SEC = 1.0; // 乗ってから崩落までの揺れ時間
export const CRUMBLE_RESPAWN_SEC = 4.0; // 崩落から復活までの時間

interface CrumbleState {
  phase: CrumblePhase;
  t: number;
}

export class CrumbleController {
  private readonly states = new Map<number, CrumbleState>();

  /** indices: 崩れる足場のstage.platforms内インデックス */
  constructor(indices: readonly number[]) {
    for (const i of indices) this.states.set(i, { phase: 'intact', t: 0 });
  }

  get isEmpty(): boolean {
    return this.states.size === 0;
  }

  /** standingIndex=プレイヤーが立っている足場のインデックス(なしは-1)。
   * このフレームで崩落した足場のインデックス配列を返す(飛沫演出のトリガー用) */
  update(dt: number, standingIndex: number): number[] {
    const collapsed: number[] = [];
    for (const [i, s] of this.states) {
      if (s.phase === 'intact') {
        if (i === standingIndex) {
          s.phase = 'shaking';
          s.t = 0;
        }
      } else if (s.phase === 'shaking') {
        s.t += dt;
        if (s.t >= CRUMBLE_SHAKE_SEC) {
          s.phase = 'gone';
          s.t = 0;
          collapsed.push(i);
        }
      } else {
        s.t += dt;
        if (s.t >= CRUMBLE_RESPAWN_SEC) {
          s.phase = 'intact';
          s.t = 0;
        }
      }
    }
    return collapsed;
  }

  phaseOf(index: number): CrumblePhase {
    return this.states.get(index)?.phase ?? 'intact';
  }

  /** 揺れの強さ0〜1(shaking中のみ。崩落が近いほど強い) */
  shakeOf(index: number): number {
    const s = this.states.get(index);
    if (!s || s.phase !== 'shaking') return 0;
    return Math.min(1, 0.3 + (s.t / CRUMBLE_SHAKE_SEC) * 0.7);
  }

  /** 全対象のインデックス(ビュー同期用) */
  indices(): number[] {
    return [...this.states.keys()];
  }
}
