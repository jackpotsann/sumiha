// エントリポイント。Pixi初期化・レターボックス適用・入力とループの接続。
// ここは描画層なのでPixi APIに触ってよい(ロジックはcore/entitiesに置く)。
import { Application, Container } from 'pixi.js';
import { COLOR_WASHI } from './core/constants';
import { attachDebugToggles, DebugPanel } from './core/debugPanel';
import { GameLoop } from './core/game';
import { attachKeyboard, KeyboardState } from './core/input';
import { SceneManager } from './core/scene';
import { computeViewport } from './core/viewport';
import { EndingScene } from './scenes/endingScene';
import { PlayScene } from './scenes/playScene';
import { TitleScene } from './scenes/titleScene';

async function boot(): Promise<void> {
  const app = new Application();
  await app.init({
    backgroundColor: COLOR_WASHI,
    resizeTo: window,
    antialias: true,
  });
  document.body.appendChild(app.canvas);

  // 論理座標(1280×720)のルートコンテナ。レターボックスはここのscale/positionで表現
  const root = new Container();
  app.stage.addChild(root);
  const applyViewport = (): void => {
    const vp = computeViewport(app.renderer.width, app.renderer.height);
    root.scale.set(vp.scale);
    root.position.set(vp.offsetX, vp.offsetY);
  };
  applyViewport();
  app.renderer.on('resize', applyViewport);

  const keyboard = new KeyboardState();
  attachKeyboard(window, keyboard);

  const scenes = new SceneManager();
  // シーン遷移(タイトル→プレイ→最終クリアでエンディング→タイトル)。
  // 呼び出し元はシーンのupdate中なので、その場でexit()すると残りのupdate処理が
  // 破棄済みオブジェクトに触れて落ちる。すべて次のマイクロタスクへ遅延して切り替える
  const showTitle = (): void => {
    queueMicrotask(() => {
      scenes.change(new TitleScene(root, keyboard, () => startStage(0)));
    });
  };
  const showEnding = (): void => {
    queueMicrotask(() => {
      scenes.change(new EndingScene(root, keyboard, showTitle));
    });
  };
  const startStage = (index: number): void => {
    queueMicrotask(() => {
      scenes.change(new PlayScene(root, keyboard, app.renderer, index, advance));
    });
  };
  const advance = (next: number | 'ending' | 'title'): void => {
    if (next === 'ending') showEnding();
    else if (next === 'title') showTitle();
    else startStage(next);
  };
  showTitle();

  const panel = new DebugPanel(document.body);
  attachDebugToggles(window, panel);

  const loop = new GameLoop();
  app.ticker.add((ticker) => {
    const steps = loop.advance(ticker.deltaMS, (dt) => scenes.update(dt));
    // ロジックが1回でも走ったフレームだけエッジをリセット(入力の取りこぼし防止)
    if (steps > 0) keyboard.endFrame();
    panel.setFps(ticker.FPS);
  });
}

void boot();
