// タイトル画面(SPEC 7/10、Phase 3)。題字「墨刃」+落款(朱印)を「バン」と押す演出。
// キービジュアル(title-scene.png、題字入りの一枚絵)があれば全画面背景に使い、
// なければ題字・落款はGemini製(D-13/D-14)、それも未配置の間はフォント+手続き印で動く。
import { Assets, Container, Graphics, Sprite, Text } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { COLOR_SHU, COLOR_SUMI_DARK, LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../core/constants';
import type { InputSource } from '../core/input';
import type { Scene } from '../core/scene';

// 演出の時間割(視覚定数)
const STAMP_DELAY = 0.7; // 題字が出てから落款が押されるまで
const STAMP_IN_SEC = 0.12; // 「バン」の縮み込み
const SHAKE_SEC = 0.18; // 押した瞬間の揺れ
const PROMPT_BLINK = 2.2; // 開始案内の明滅(rad/s)
const TITLE_WORD_WIDTH = 620; // 題字の表示幅
const RAKKAN_SIZE = 96; // 落款の表示サイズ(正方形)
const TITLE_GROUP_Y = 0.42; // 題字グループの縦位置(画面比)
const COLOR_WASHI = 0xf5f0e6; // 和紙色(キービジュアル上の案内文字用)

/** 画像が無ければnull(未生成でもタイトルは動く) */
async function tryLoad(url: string): Promise<Texture | null> {
  try {
    return await Assets.load<Texture>(url);
  } catch {
    return null;
  }
}

export class TitleScene implements Scene {
  private readonly container = new Container();
  private readonly titleGroup = new Container(); // 題字+落款(揺れをまとめてかける)
  private rakkan: Container | null = null;
  private prompt: Text | null = null;
  private t = 0;
  private stamped = false;
  private started = false; // シーン切替は遅延実行のため、多重発火をここで防ぐ
  private destroyed = false;

  constructor(
    private readonly stage: Container,
    private readonly input: InputSource,
    private readonly onStart: () => void,
  ) {}

  enter(): void {
    this.titleGroup.position.set(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * TITLE_GROUP_Y);
    this.container.addChild(this.titleGroup);

    const prompt = new Text({
      text: 'J で はじめる',
      style: { fontFamily: 'serif', fontSize: 30, fill: COLOR_SUMI_DARK },
    });
    prompt.anchor.set(0.5);
    prompt.position.set(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.76);
    this.prompt = prompt;
    this.container.addChild(prompt);

    this.stage.addChild(this.container);
    void this.load();
  }

  private async load(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const [scene, word, rakkan] = await Promise.all([
      tryLoad(`${base}art/ui/title-scene.png`),
      tryLoad(`${base}art/ui/title-word.png`),
      tryLoad(`${base}art/ui/rakkan.png`),
    ]);
    if (this.destroyed) return;

    // キービジュアル(題字入りの一枚絵)。画面全体を覆うようにカバーフィットし、
    // 題字グループに入れることで着印の揺れが画面全体にかかる
    if (scene) {
      const s = new Sprite(scene);
      s.anchor.set(0.5);
      s.scale.set(Math.max(LOGICAL_WIDTH / scene.width, LOGICAL_HEIGHT / scene.height));
      // titleGroupは画面中央より上にあるため、絵の中心を画面中心へ合わせるオフセット
      s.position.set(0, LOGICAL_HEIGHT / 2 - LOGICAL_HEIGHT * TITLE_GROUP_Y);
      this.titleGroup.addChildAt(s, 0);
      // 案内文字は絵の上に重なるため和紙色+墨の縁取りで浮かせる
      if (this.prompt) {
        this.prompt.style.fill = COLOR_WASHI;
        this.prompt.style.stroke = { color: COLOR_SUMI_DARK, width: 5 };
      }
    } else if (word) {
      // 題字(D-13)。キービジュアルがある場合は絵の中の題字を使うので出さない
      const s = new Sprite(word);
      s.anchor.set(0.5);
      s.scale.set(TITLE_WORD_WIDTH / word.width);
      this.titleGroup.addChild(s);
    } else {
      const label = new Text({
        text: '墨刃',
        style: { fontFamily: 'serif', fontSize: 170, fill: COLOR_SUMI_DARK },
      });
      label.anchor.set(0.5);
      this.titleGroup.addChild(label);
    }

    // 落款(D-14)。未生成は朱の角印+白抜き「墨」で代用。押される瞬間までは非表示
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
        style: { fontFamily: 'serif', fontSize: 64, fill: 0xf5f0e6 },
      });
      kanji.anchor.set(0.5);
      seal.addChild(g, kanji);
    }
    if (scene) {
      // キービジュアル時は画面右下へ署名のように押す(titleGroup基準の相対座標)
      seal.position.set(
        LOGICAL_WIDTH / 2 - 130,
        LOGICAL_HEIGHT * (1 - TITLE_GROUP_Y) - 130,
      );
    } else {
      seal.position.set(TITLE_WORD_WIDTH / 2 + 40, 110); // 題字の右下に押す
    }
    seal.rotation = -0.06;
    seal.visible = false;
    this.rakkan = seal;
    this.titleGroup.addChild(seal);
  }

  update(dt: number): void {
    this.t += dt;

    // 落款を「バン」と押す(SPEC 7): 大きい状態から一気に縮み込み、着印で全体が揺れる
    if (this.rakkan) {
      const st = this.t - STAMP_DELAY;
      if (st >= 0) {
        if (!this.stamped && st <= STAMP_IN_SEC) {
          this.rakkan.visible = true;
          const p = st / STAMP_IN_SEC;
          this.rakkan.scale.set(1.9 - 0.9 * p * p); // 勢いよく落ちてくる
          this.rakkan.alpha = 0.4 + 0.6 * p;
        } else if (!this.stamped) {
          this.stamped = true;
          this.rakkan.visible = true;
          this.rakkan.scale.set(1);
          this.rakkan.alpha = 1;
        }
        // 着印の揺れ
        const shakeT = st - STAMP_IN_SEC;
        if (shakeT >= 0 && shakeT < SHAKE_SEC) {
          const k = (1 - shakeT / SHAKE_SEC) * 5;
          this.titleGroup.pivot.set((Math.random() - 0.5) * k, (Math.random() - 0.5) * k);
        } else {
          this.titleGroup.pivot.set(0, 0);
        }
      }
    }

    // 開始案内の明滅
    if (this.prompt) this.prompt.alpha = 0.55 + 0.45 * Math.sin(this.t * PROMPT_BLINK);

    // 主要ボタンのどれかで開始
    const raw = this.input.read();
    if (
      !this.started &&
      (raw.slashPressed || raw.jumpPressed || raw.parryPressed || raw.dodgePressed)
    ) {
      this.started = true;
      this.onStart();
    }
  }

  exit(): void {
    this.destroyed = true;
    this.stage.removeChild(this.container);
    this.container.destroy({ children: true });
  }
}
