// エンディング画面(Phase 3、SPEC 10: タイトルからエンディングまで通しプレイ)。
// 最終ステージをクリアすると「完」+落款で締め、任意のボタンでタイトルへ戻る。
import { Assets, Container, Graphics, Sprite, Text } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { COLOR_SHU, COLOR_SUMI_DARK, LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../core/constants';
import type { InputSource } from '../core/input';
import type { Scene } from '../core/scene';

const STAMP_DELAY = 0.9;
const STAMP_IN_SEC = 0.12;
const SHAKE_SEC = 0.18;
const RAKKAN_SIZE = 110;
const PROMPT_DELAY = 1.6; // 余韻の後に案内を出す

/** 画像が無ければnull(未生成でも動く) */
async function tryLoad(url: string): Promise<Texture | null> {
  try {
    return await Assets.load<Texture>(url);
  } catch {
    return null;
  }
}

export class EndingScene implements Scene {
  private readonly container = new Container();
  private readonly group = new Container();
  private rakkan: Container | null = null;
  private kanFallback: Text | null = null; // 「完」の仮フォント(D-19画像が来たら差し替え)
  private prompt: Text | null = null;
  private t = 0;
  private stamped = false;
  private done = false;
  private destroyed = false;

  constructor(
    private readonly stage: Container,
    private readonly input: InputSource,
    private readonly onDone: () => void,
  ) {}

  enter(): void {
    this.group.position.set(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.45);
    const kan = new Text({
      text: '完',
      style: { fontFamily: 'serif', fontSize: 190, fill: COLOR_SUMI_DARK },
    });
    kan.anchor.set(0.5);
    this.kanFallback = kan;
    this.group.addChild(kan);
    this.container.addChild(this.group);

    const prompt = new Text({
      text: 'J で タイトルへ',
      style: { fontFamily: 'serif', fontSize: 26, fill: COLOR_SUMI_DARK },
    });
    prompt.anchor.set(0.5);
    prompt.position.set(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.78);
    prompt.alpha = 0;
    this.prompt = prompt;
    this.container.addChild(prompt);

    this.stage.addChild(this.container);
    void this.load();
  }

  private async load(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const [rakkan, word] = await Promise.all([
      tryLoad(`${base}art/ui/rakkan.png`),
      tryLoad(`${base}art/ui/ending-word.png`),
    ]);
    if (this.destroyed) return;

    // 「完」の書(D-19)。届いていればフォントを差し替える
    if (word && this.kanFallback) {
      const s = new Sprite(word);
      s.anchor.set(0.5);
      s.scale.set(260 / word.height);
      this.group.addChildAt(s, 0);
      this.kanFallback.destroy();
      this.kanFallback = null;
    }
    const seal = new Container();
    if (rakkan) {
      const s = new Sprite(rakkan);
      s.anchor.set(0.5);
      s.scale.set(RAKKAN_SIZE / rakkan.width);
      seal.addChild(s);
    } else {
      const g = new Graphics()
        .roundRect(-RAKKAN_SIZE / 2, -RAKKAN_SIZE / 2, RAKKAN_SIZE, RAKKAN_SIZE, 8)
        .fill({ color: COLOR_SHU, alpha: 0.92 });
      const kanji = new Text({
        text: '墨',
        style: { fontFamily: 'serif', fontSize: 72, fill: 0xf5f0e6 },
      });
      kanji.anchor.set(0.5);
      seal.addChild(g, kanji);
    }
    seal.position.set(150, 130); // 「完」の右下に押す
    seal.rotation = -0.06;
    seal.visible = false;
    this.rakkan = seal;
    this.group.addChild(seal);
  }

  update(dt: number): void {
    this.t += dt;

    // 落款を「バン」(タイトルと同じ流儀)
    if (this.rakkan) {
      const st = this.t - STAMP_DELAY;
      if (st >= 0) {
        if (!this.stamped && st <= STAMP_IN_SEC) {
          this.rakkan.visible = true;
          const p = st / STAMP_IN_SEC;
          this.rakkan.scale.set(1.9 - 0.9 * p * p);
          this.rakkan.alpha = 0.4 + 0.6 * p;
        } else if (!this.stamped) {
          this.stamped = true;
          this.rakkan.visible = true;
          this.rakkan.scale.set(1);
          this.rakkan.alpha = 1;
        }
        const shakeT = st - STAMP_IN_SEC;
        if (shakeT >= 0 && shakeT < SHAKE_SEC) {
          const k = (1 - shakeT / SHAKE_SEC) * 5;
          this.group.pivot.set((Math.random() - 0.5) * k, (Math.random() - 0.5) * k);
        } else {
          this.group.pivot.set(0, 0);
        }
      }
    }

    if (this.prompt && this.t > PROMPT_DELAY) {
      this.prompt.alpha = 0.55 + 0.45 * Math.sin(this.t * 2.2);
    }

    const raw = this.input.read();
    if (
      !this.done &&
      this.t > PROMPT_DELAY &&
      (raw.slashPressed || raw.jumpPressed || raw.parryPressed || raw.dodgePressed)
    ) {
      this.done = true;
      this.onDone();
    }
  }

  exit(): void {
    this.destroyed = true;
    this.stage.removeChild(this.container);
    this.container.destroy({ children: true });
  }
}
