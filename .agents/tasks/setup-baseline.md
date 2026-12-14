# Setup — Test Baseline (sell-vs-keep redesign)

**Date:** 2026 setup run
**Worktree:** `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign`
**Branch:** `end-wealth-redesign`
**HEAD:** `57b4b424b28f4f63e185a45e968d145d517763f9` (57b4b42)
**Toolchain:** Node v24.14.1, npm 11.11.0, Vitest 5.0.3, Vite 8.3.2, Playwright (chromium)

> Purpose: capture the REAL baseline at this HEAD so later gates can distinguish NEW regressions/warnings from pre-existing state. No implementation done in this step.

---

## 1. Git state

- `git status`: on branch `end-wealth-redesign`. Clean of source/test changes; only **pre-existing uncommitted doc edits** present (see §4).
- `git rev-parse HEAD` → `57b4b424b28f4f63e185a45e968d145d517763f9`
- `rev-parse --abbrev-ref HEAD` → `end-wealth-redesign`

## 2. Dependencies

- `node_modules` present. `npm install` → **"up to date, audited 173 packages"**, 0 vulnerabilities. Not stale; no reinstall needed.

## 3. Baseline results at HEAD 57b4b42

### Vitest — `npm test` (vitest run)
- **Test Files: 11 passed (11)**
- **Tests: 285 passed / 0 failed / 0 skipped — total 285** (exit 0)
- Duration ~4.4s.
- Note: brief estimated ~278; the real count at this HEAD is **285**. Use 285 as the regression baseline.
- 11 `*.test.*` files under `src/`.

### Build — `npm run build` (`tsc -b && vite build`)
- **TypeScript errors: 0** (exit 0). Build succeeds.
- Only non-error note: Vite chunk-size warning (`index-*.js` 781.65 kB > 500 kB). This is a **bundler advisory, not a TS error** — pre-existing, ignore for regression purposes.

### Lint — `npm run lint` (oxlint)
- **0 errors, 15 warnings** (exit 0). All pre-existing. Per-file baseline (any NEW warning in these files above these counts = introduced by later work):

  | File | Pre-existing warnings |
  |------|-----------------------|
  | `src/hooks/usePrediction.ts` | 5 |
  | `src/App.tsx` | 2 |
  | `src/components/forms/FinancialForm.tsx` | 2 |
  | `src/components/forms/PropertyForm.tsx` | 2 |
  | `src/components/prediction/PredictionChart.tsx` | 1 |
  | `src/components/prediction/PredictionPanel.tsx` | 1 |
  | `scripts/merge-and-analyze.js` | 1 |
  | `scripts/extract-streets.js` | 1 |
  | **Total** | **15** |

  Warning kinds (for reference): `react(set-state-in-effect)`, `react(set-state-in-render)`, `react(void-use-memo)`, `react(static-components)`, `react(purity)`, `react-hooks(exhaustive-deps)`, `eslint(no-unused-vars)`.

### Playwright E2E — `npx playwright test` (real chromium, 5 workers)
- **36 passed / 0 failed — total 36** (exit 0). Duration ~15.7s.
- Spec files: `e2e/correctness.spec.ts`, `e2e/down-payment-mode.spec.ts`, `e2e/house-type-liquidity.spec.ts`, `e2e/loan-basis-selfpay.spec.ts`, `e2e/street-pricing.spec.ts`.

## 4. Pre-existing / flaky notes (do NOT mistake for regressions later)

- **Uncommitted working-tree edits at setup time** are docs/reports only — no source or test code touched:
  - `.agents/tasks/baseline.md`, `code-review.md`, `design-review.json`, `design-review.md`, `design.md`
  - `.kiro/specs/property-decision-analyzer/design.md`, `requirements.md`
  - `playwright-report/index.html`
  - Untracked: `.agents/tasks/code-review.json`, `downpayment-mode-summary.md`, `loan-contamination-investigation.md`, `sellhold-full-factors-spec-report.md`, `sellhold-full-factors-spec-summary.md`
  - diffstat: 8 files, +890 / −1131 (all doc/report content).
- **No flaky failures observed** — all three suites (Vitest, build, Playwright) passed cleanly on a single run with exit 0.
- Vite chunk-size warning is a standing advisory, not a failure.

## 5. Regression baseline summary (quick reference)

| Gate | Baseline @ 57b4b42 |
|------|--------------------|
| Vitest | 285 pass / 0 fail / 285 total |
| TS build | 0 errors |
| Lint (oxlint) | 0 errors, 15 warnings (per-file table above) |
| Playwright | 36 pass / 0 fail / 36 total |

Any count worse than the above after later work = regression to investigate.
