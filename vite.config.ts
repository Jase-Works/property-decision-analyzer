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
    include: ['src/**/*.test.ts'],
    environment: 'node',
    globals: false,
  },
})
