import { defineConfig } from 'vitest/config';

// GitHub Pages (https://pomuautoaize.github.io/sumiha/) で配信するため、
// ビルド時のみ base を '/sumiha/' にする。dev サーバーはルート配信のまま。
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/sumiha/' : '/',
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
}));
