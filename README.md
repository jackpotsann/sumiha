# 墨刃(SUMIHA)

水墨画の世界を駆ける2D和風アクション。墨で描かれた敵を斬り、紙に飛沫を残しながら進む。

**▶ 遊ぶ: https://jackpotsann.github.io/sumiha/**(PCブラウザ・キーボード推奨。スマホ対応は準備中)

## 操作

| 操作 | キー |
|---|---|
| 移動 | A / D(または ← →) |
| ジャンプ | Space |
| 斬撃(3段コンボ) | J(長押しで溜め→一閃) |
| 回避 | Shift |
| パリィ | K |
| ポーズ | Esc / P(ポーズ中 Q でタイトルへ) |

## ステージ

其の一「竹林」→ 其の二「渓谷」→ 其の三「荒寺」→ 其の四「本堂」(ボス: 狂筆)

## 開発

```bash
npm install
npm run dev   # 開発サーバー
npm test      # ユニットテスト(Vitest)
npm run build # 型チェック+本番ビルド
```

- 技術: TypeScript / PixiJS v8。SEはWeb Audioの手続き生成
- キャラ・背景はGemini生成の水墨画アセット(パイプライン: `tools/art-inkcut.ps1`、プロンプト記録: `docs/art_prompts.md`)
- 仕様書: `docs/SPEC.md`(スペック駆動開発)
