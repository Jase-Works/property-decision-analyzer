import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
// https://vitest.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: {
    // Scope Vitest to unit tests under src/ only.
    // This guarantees Vitest never picks up the Playwright e2e specs
    // (e2e/*.spec.ts) so the two runners never collide.
    // 同時納入 .test.tsx 元件測試（DOM 層對帳/連通/透明度 fallback；
    // 各檔以 `// @vitest-environment jsdom` 單檔切換環境，不改預設 node）。
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    environment: 'node',
    globals: false,
    // jsdom App 整合測試在機器忙碌時偶爾超過預設 5s（例如同時跑 build/E2E）；放寬避免假失敗。
    testTimeout: 15000,
  },
})
