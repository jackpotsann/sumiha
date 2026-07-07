// シーン管理。Phase 0 はPlaySceneのみだが、タイトル/クリア画面(Phase 3)を
// 見据えて enter/update/exit のライフサイクルだけ先に定義しておく。
export interface Scene {
  enter(): void;
  update(dt: number): void;
  exit(): void;
}

export class SceneManager {
  private current: Scene | null = null;

  change(next: Scene): void {
    this.current?.exit();
    this.current = next;
    next.enter();
  }

  update(dt: number): void {
    this.current?.update(dt);
  }
}
