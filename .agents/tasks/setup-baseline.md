# Setup Baseline — transparency-connectivity

Date: 2026 (local), captured during workflow setup step.

## Worktree / Branch

- Worktree: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity`
- Branch: `transparency-connectivity` (confirmed)
- HEAD: `474d290` — "feat: FEAT-004 P4 per-line formula transparency (anti-drift) + connectivity-matrix UI"
- 4 commits ahead of `main` (`main`/`market-liquidity-params` @ `ae166c9`).
- Working tree note: `playwright-report/index.html` shows as modified (stale generated artifact from a prior e2e run; not application code).

Recent log:
```
474d290 FEAT-004 P4 per-line formula transparency (anti-drift) + connectivity-matrix UI
f0c3884 FEAT-003 P3 annualized time-basis labels + required LEFT two-horizon note
62f31b4 FEAT-002 split RIGHT-card mortgage into interest/principal reconcile to totalReturn
b3fa888 FEAT-001 P1 macro→results connectivity with SSOT growth resolver
ae166c9 docs: decision→implementation summary + final verification logs (market-liquidity)
```

## npm install

- Not required. `node_modules` present; `npm ls --depth=0` reported no missing/invalid deps. Skipped reinstall.

## Playwright install

- Ran `npx playwright install chromium` — exit 0.
- Chromium present in cache: `~/Library/Caches/ms-playwright/chromium-1243` (+ headless shell).

## Baseline results

| Check | Command | Result |
|-------|---------|--------|
| Build | `npm run build` (`tsc -b && vite build`) | PASS — built in ~183ms, 2491 modules. (Benign chunk-size >500kB warning only.) |
| Unit tests | `npm test` (`vitest run`) | PASS — 4 files, **141 passed / 141** |
| Lint | `npm run lint` (`oxlint`) | PASS (exit 0) — **15 warnings** (pre-existing: unused imports in scripts/, react-hooks/set-state-in-effect/exhaustive-deps in App.tsx, usePrediction.ts, PropertyForm.tsx, FinancialForm.tsx, PredictionChart.tsx, PredictionPanel.tsx) |
| E2E | `npx playwright test` | PASS — **3 passed** (e2e/street-pricing.spec.ts), ~2.4s |

## Environment capability

- Playwright browsers CAN run in this environment: all 3 chromium-based e2e tests executed and passed.

## Notes for downstream steps

- No `playwright` npm script; use `npx playwright test` directly. `@playwright/test` ^1.63.0 is a devDependency.
- Use `git -C "<worktree>"` for all git ops; do not create a new worktree/branch.
