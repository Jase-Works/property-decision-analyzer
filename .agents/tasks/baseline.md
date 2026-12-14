# Baseline Sanity Check — end-wealth-redesign

**Captured**: 2026-10-18 (environment-setup step, workflow wf_492e3da23df2cf98)
**Repo**: /Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer
**Worktree**: .worktrees/end-wealth-redesign
**Branch**: end-wealth-redesign
**HEAD**: 4e9815d2bb94bca33b2b5439a6380bec8de92cb2

## Environment
- `node_modules` present; no `npm install` needed (build/test/lint/e2e all ran clean against existing deps).
- `.agents/tasks/` artifact dir present (ensured via `mkdir -p`).

## Git status at capture time (pre-existing, not created by this step)
```
On branch end-wealth-redesign
Changes not staged for commit:
	modified:   .agents/tasks/code-review.md
	modified:   playwright-report/index.html
Untracked files:
	.agents/tasks/code-review.json
	.agents/tasks/downpayment-mode-summary.md
```
Note: only artifact/report files are dirty; no application source changes present at baseline.

## Baseline command results (strict regression reference)

| Command | Expected | Actual | Status |
|---------|----------|--------|--------|
| `npm run build` (`tsc -b && vite build`) | 0 TS errors | 0 TS errors; built in 184ms; 2494 modules | ✅ PASS |
| `npm test` (`vitest run`) | 278 passing | 11 files, **278 passed**, 0 failed | ✅ PASS |
| `npm run lint` (`oxlint`) | clean | exit 0, warnings only (no errors) | ✅ PASS (warnings) |
| `npx playwright test` | 36 passing (real chromium) | **36 passed** (15.8s) | ✅ PASS |

### build detail
- Warning only: chunk > 500 kB (`dist/assets/index-*.js` 781 kB). Non-blocking.

### lint detail (warnings, exit 0 — no action required at baseline)
- `PredictionChart.tsx:168` react(static-components)
- `scripts/extract-streets.js:7`, `scripts/merge-and-analyze.js:5` no-unused-vars
- `usePrediction.ts` set-state-in-effect / set-state-in-render / void-use-memo (159, 303, 305, 320, 323)
- `App.tsx:144/334`, `PropertyForm.tsx:80/88`, `PredictionPanel.tsx:123`, `FinancialForm.tsx:138/140` effect/purity/deps warnings

## Unexpected failures
None. All four baseline commands matched expected counts.

## Notes for design step
- Baseline is fully green; any regression during the down-payment / loan-basis work should be measured against **278 unit + 36 e2e** exactly.
- Existing related artifacts already in tasks_dir: `loan-basis-selfpay-*`, `down-payment-mode-summary.md`, `design.md`, `plan.md`, `verification.md` — relevant to the current request (預售屋頭期款 → 貸款母數 → 鑑價×成數 → 自備款).
