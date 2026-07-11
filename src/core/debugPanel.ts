// デバッグパネルの骨組み(Phase 0)。F1キー / 3本指タップで開閉(SPEC 6.1)。
// tuning のスライダーとFPS表示のみ。当たり判定可視化・無敵・ステージ選択は
// 対象機能の実装Phaseで追加する。
import { STAGE_NAMES, stageRequest } from '../stages/stageList';
import { TUNING_SLIDERS, debugFlags, tuning } from './tuning';

const PANEL_STYLE = [
  'position:fixed',
  'top:8px',
  'right:8px',
  'z-index:1000',
  'min-width:260px',
  'padding:10px 12px',
  'background:rgba(26,26,26,0.88)',
  'color:#f5f0e6',
  'font:12px/1.6 monospace',
  'border-radius:4px',
  'user-select:none',
  // 項目が増えて画面からはみ出すため、画面内に収めて縦スクロール(達也さん指摘 2026-07-11)。
  // 下端はブラウザのツールバー等に隠れがちなので大きめに余白を取る(同 2026-07-11)
  'max-height:calc(100vh - 90px)',
  'overflow-y:auto',
  'box-sizing:border-box',
  'overscroll-behavior:contain',
  'padding-bottom:24px',
].join(';');

export class DebugPanel {
  private root: HTMLDivElement;
  private fpsLabel: HTMLDivElement;
  private visible = false;
  private readonly stageButtons: HTMLButtonElement[] = [];

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.setAttribute('style', PANEL_STYLE);
    this.root.style.display = 'none';

    const title = document.createElement('div');
    title.textContent = '墨刃 デバッグ (F1/Bで閉じる)';
    title.style.fontWeight = 'bold';
    title.style.marginBottom = '6px';
    this.root.appendChild(title);

    this.fpsLabel = document.createElement('div');
    this.fpsLabel.style.marginBottom = '8px';
    this.root.appendChild(this.fpsLabel);

    // よく使う操作(ステージ切替・チェック類)を上に置く。スライダーは数が多く
    // スクロールが要るため下へ(下端はツールバーに隠れがち、達也さん指摘 2026-07-11)
    this.root.appendChild(this.buildStageSelect());
    this.root.appendChild(this.buildCheckbox('showHitboxes', '当たり判定を表示'));
    this.root.appendChild(this.buildCheckbox('invincible', '無敵'));
    this.root.appendChild(this.buildCheckbox('spawnYari', '竹槍兵を湧かせる(入れ直すたび1体)'));
    this.root.appendChild(this.buildCheckbox('spawnOni', '濃墨鬼を湧かせる(入れ直すたび1体)'));

    const divider = document.createElement('div');
    divider.setAttribute('style', 'margin:8px 0;border-top:1px solid rgba(245,240,230,0.3)');
    this.root.appendChild(divider);
    for (const def of TUNING_SLIDERS) {
      this.root.appendChild(this.buildSlider(def.key, def.label, def.min, def.max, def.step));
    }

    parent.appendChild(this.root);
  }

  /**
   * ステージ選択(CLAUDEmdのパネル要件)。押すだけのボタン式 —
   * ドロップダウンは「表示中と同じ項目を選び直せない」うえ小さくて触りにくかった
   * (達也さん指摘 2026-07-11)。現在のステージは濃く表示する。
   */
  private buildStageSelect(): HTMLElement {
    const row = document.createElement('div');
    row.style.marginTop = '8px';
    const caption = document.createElement('div');
    caption.textContent = 'ステージ切替:';
    row.appendChild(caption);
    STAGE_NAMES.forEach((name, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = name;
      btn.setAttribute(
        'style',
        [
          'margin:4px 6px 0 0',
          'padding:6px 12px',
          'font:12px monospace',
          'border-radius:4px',
          'border:1px solid #f5f0e6',
          'background:transparent',
          'color:#f5f0e6',
          'cursor:pointer',
        ].join(';'),
      );
      btn.addEventListener('click', () => {
        stageRequest.index = i;
      });
      this.stageButtons.push(btn);
      row.appendChild(btn);
    });
    return row;
  }

  /** 現在ステージのボタンを濃く表示する(毎フレームのsetFpsから呼ばれる) */
  private refreshStageButtons(): void {
    this.stageButtons.forEach((btn, i) => {
      const current = i === stageRequest.current;
      btn.style.background = current ? '#f5f0e6' : 'transparent';
      btn.style.color = current ? '#1a1a1a' : '#f5f0e6';
      btn.style.fontWeight = current ? 'bold' : 'normal';
    });
  }

  private buildCheckbox(key: keyof typeof debugFlags, label: string): HTMLElement {
    const row = document.createElement('label');
    row.style.display = 'block';
    row.style.marginTop = '6px';

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = debugFlags[key];
    box.addEventListener('change', () => {
      debugFlags[key] = box.checked;
    });

    row.appendChild(box);
    row.appendChild(document.createTextNode(` ${label}`));
    return row;
  }

  private buildSlider(
    key: keyof typeof tuning,
    label: string,
    min: number,
    max: number,
    step: number,
  ): HTMLElement {
    const row = document.createElement('label');
    row.style.display = 'block';
    row.style.marginBottom = '4px';

    const text = document.createElement('div');
    const valueText = () => `${label}: ${tuning[key]}`;
    text.textContent = valueText();

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(step);
    slider.value = String(tuning[key]);
    slider.style.width = '100%';
    slider.addEventListener('input', () => {
      tuning[key] = Number(slider.value);
      text.textContent = valueText();
    });

    row.appendChild(text);
    row.appendChild(slider);
    return row;
  }

  toggle(): void {
    this.visible = !this.visible;
    this.root.style.display = this.visible ? 'block' : 'none';
  }

  setFps(fps: number): void {
    if (!this.visible) return;
    this.fpsLabel.textContent = `FPS: ${fps.toFixed(1)}`;
    this.refreshStageButtons();
  }
}

/** F1キー(補助: Bキー)と3本指タップをパネル開閉に接続する */
export function attachDebugToggles(target: Window, panel: DebugPanel): void {
  target.addEventListener('keydown', (e) => {
    // B は補助トグル(SPEC 6.1 v1.5.1): FnメディアキーやEdgeアプリモードで
    // F1 がページに届かない環境向け
    if (e.code === 'F1' || e.code === 'KeyB') {
      e.preventDefault(); // ブラウザのヘルプを抑止
      panel.toggle();
    }
  });
  target.addEventListener('touchstart', (e) => {
    if (e.touches.length >= 3) panel.toggle();
  });
}
