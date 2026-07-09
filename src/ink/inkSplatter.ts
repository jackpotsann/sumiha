// 墨飛沫システム(SPEC 5.4)。純ロジック — Pixiに依存しない。
// パーティクルは事前確保のプール管理(SPEC 9: 同時2,000個上限を呼び出し側が指定)。
// 粒サイズは大1:中3:小10の混合。地面に着弾した粒は LandedDrop として返し、
// 焼き込み(inkStain.ts)は描画層が行う。
import { mulberry32 } from './rng';

export type DropSize = 'large' | 'mid' | 'small';

export interface SplatterParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  size: DropSize;
  age: number;
  life: number; // 秒。着弾しないまま超えたら消える(焼き込みなし)
}

/** 着弾情報。染みの形(速度方向への伸び)を描画層が決めるため速度も渡す */
export interface LandedDrop {
  x: number;
  y: number;
  radius: number;
  vx: number;
  vy: number;
}

export interface EmitOptions {
  x: number;
  y: number;
  dirX: number; // 放出方向(正規化不要)
  dirY: number;
  speed: number; // 基準速度 px/s
  count: number;
  spread: number; // 方向のばらつき(ラジアン、全幅)
}

// サイズ混合比 大1:中3:小10(SPEC 5.4)
const SIZE_TOTAL = 14;
const SIZE_LARGE = 1;
const SIZE_MID = 4; // 累積(1+3)

export class InkSplatterSystem {
  private readonly pool: SplatterParticle[];
  private readonly rng: () => number;
  private readonly landed: LandedDrop[] = [];

  constructor(capacity: number, seed: number) {
    this.rng = mulberry32(seed);
    this.pool = Array.from({ length: capacity }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      radius: 0,
      size: 'small' as DropSize,
      age: 0,
      life: 0,
    }));
  }

  /** 描画層が走査する用。書き換えないこと */
  get particles(): readonly SplatterParticle[] {
    return this.pool;
  }

  activeCount(): number {
    let n = 0;
    for (const p of this.pool) if (p.active) n++;
    return n;
  }

  /** 放出。プール容量まで。実際に放出できた数を返す */
  emit(o: EmitOptions): number {
    const baseAngle = Math.atan2(o.dirY, o.dirX);
    let emitted = 0;
    for (const p of this.pool) {
      if (emitted >= o.count) break;
      if (p.active) continue;

      const roll = this.rng() * SIZE_TOTAL;
      let size: DropSize;
      let radius: number;
      let speedScale: number;
      if (roll < SIZE_LARGE) {
        size = 'large';
        radius = 3.5 + this.rng() * 2.5; // 実機調整(2026-07-09): 粒は小さめに
        speedScale = 0.7 + this.rng() * 0.3; // 大粒は重く、ゆっくり飛ぶ
      } else if (roll < SIZE_MID) {
        size = 'mid';
        radius = 1.8 + this.rng() * 1.4;
        speedScale = 0.85 + this.rng() * 0.45;
      } else {
        size = 'small';
        radius = 0.8 + this.rng() * 1;
        speedScale = 0.9 + this.rng() * 0.7; // 小粒は軽く、遠くまで散る
      }

      const angle = baseAngle + (this.rng() - 0.5) * o.spread;
      const speed = o.speed * speedScale;
      p.active = true;
      p.x = o.x;
      p.y = o.y;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.radius = radius;
      p.size = size;
      p.age = 0;
      p.life = 1.5 + this.rng();
      emitted++;
    }
    return emitted;
  }

  /**
   * 1ロジックフレーム分の更新。
   * 戻り値はこのフレームで地面(groundY)に着弾した粒。次のupdateまで有効。
   */
  update(dt: number, gravity: number, groundY: number): readonly LandedDrop[] {
    this.landed.length = 0;
    for (const p of this.pool) {
      if (!p.active) continue;
      p.vy += gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.age += dt;

      if (p.vy > 0 && p.y + p.radius >= groundY) {
        this.landed.push({ x: p.x, y: groundY, radius: p.radius, vx: p.vx, vy: p.vy });
        p.active = false;
        continue;
      }
      if (p.age > p.life) p.active = false; // 空中で力尽きた粒は焼き込まない
    }
    return this.landed;
  }
}
