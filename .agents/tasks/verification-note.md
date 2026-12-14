# Verification Note — Correctness-Hardening Pass (transparency-connectivity)

**Branch:** `transparency-connectivity`  **Base HEAD before this work:** `474d290`
**Date:** 2026-10-11

This note records the evidence (Execution Logs) for the correctness-hardening pass per the
approved `design-addendum.md` and `plan.md`. All numbers are hand-reproducible.

---

## Context on the stale `review.json`

`.agents/tasks/review.json` has verdict APPROVED with `reviewDoc` pointing at
`../semantic-review.md` — but that review doc covers an UNRELATED, already-merged chart/card
consistency fix on `main`, NOT this worktree's transparency-connectivity scope (A1/A2 horizon
fix, B4 state-lift, E2E). A direct inspection of the worktree HEAD (474d290) confirmed the plan's
Phase 1–4 work was **NOT yet implemented** (engine still used backward-basis `annualizationYears =
holdingYears`, strings still said "購入至今" / "兩者時間基準不同"). This note therefore implements
the plan from scratch and does not rely on the stale APPROVED verdict.

---

## PART A — sell-now annualization time-basis fix (A1/A2)

### A1 — engine now annualizes over forward N (`scenario.holdingPeriodYears`)
- `src/utils/calculator.ts` `calculateSellNow`:
  - annualization 3rd arg `holdingYears` → `scenario.holdingPeriodYears`.
  - `const annualizationYears = holdingYears;` → `= scenario.holdingPeriodYears;`.
  - `sellNow.annualized` formula caption `以購入至今 ${f(annualizationYears)} 年計` →
    `以持有/未來 ${annualizationYears} 年計` (integer interpolation, mirrors RIGHT card).
- `holdingYears` STILL used for `remainingLoan`, `getCapitalGainsTaxRate`, CGT breakdown
  (genuinely purchase→today). `totalReturn`, `pureProfit`, `netProceeds`,
  `reinvestmentReturn`, `sellNowTrajectory` UNCHANGED → card = chart = break-even stays unified.

**Hand-verifiable oracle (worked example init 321 / total 182.6):**
- honest forward N=5: `((321.0+182.6)/321.0)^(1/5) − 1 = 0.094249…` → **9.42%**
- eliminated backward 1/3.6: `…^(1/3.6) − 1 = 0.133256…` → **13.33%**
Unit test `FEAT-A1 … 純公式手驗` asserts both (`toBeCloseTo(0.094249,5)` / `0.133256,5`).

### A2 — removed the false two-basis note; adopted single-forward-horizon copy
- `sellNow.reinvestmentReturn.note` → `總報酬與年化均以未來 N 年計（與右卡同視野）；購入至今為沉沒期間，不計入決策年化。`
- `sellNow.annualized.note` → `年化指數 1/N 與再投資指數 ^N 同為未來 N 年；購入至今不計入年化（沉沒期間）。`
- Grep confirms engine strings no longer contain `兩者時間基準不同`.

### Downstream UI (ResultsPanel.tsx)
- LEFT basis caption `（以購入至今 {…toFixed(1)} 年計）` → `（以持有/未來 {annualizationYears} 年計）`.
- LEFT rules `年化以「購入至今 …」計` → `年化以「持有/未來 N 年」計`.
- LEFT comment updated; LEFT per-line formula/note render engine strings verbatim (anti-drift).

---

## PART B — correctness matrix

- **B1 time-horizon consistency / C5:** new unit `同前向視野不變量` asserts
  `sellNow.annualizationYears === holdAndRent.annualizationYears === scenario.holdingPeriodYears`.
- **B2 reconciliation (DOM):** e2e + component assert LEFT `netProceeds = 售價 − 交易 − 清償 − 稅`
  and RIGHT headline = sum of visible lines with `principalRepaid` & `totalMortgagePayments`
  EXCLUDED (±0.1 萬).
- **B3 anti-drift (DOM):** e2e + component parse the rendered `annualized` formula and assert the
  formula's embedded result equals the displayed value to 2 dp (engine-sourced string); a
  looser recompute-from-1dp-rounded sanity check at 0 dp (honest about rounding, no false precision).
- **B4 connectivity (dead macro slider FIXED):** macro state lifted to App (`macroAssumptions` /
  `setMacroAssumptions`), threaded into `<PredictionPanel>`; `usePrediction` made controlled for
  macro (slider writes back via `onMacroAssumptionsChange`). Proven by `PredictionPanel.b4.test.tsx`
  (callback fires with updated cpi) + e2e C3 macro-slider (hold-total moves after 開始分析) +
  existing engine unit (`futureSellingPrice/totalReturn 隨 macro CPI 嚴格變大`).
  inflationRate remains honestly inert (label asserted visible; totals unchanged).
- **B5 edge cases:** T1/T7 (holdingYears=0 but N=5) now FINITE (−1.993214%); new N=0 engine-only
  sentinel test (`annualizationYears=0`); T2 (`initialInvestment<=0`) UNCHANGED (still NaN).
- **B6/B7 honest labels / CGT+txn consistency:** unchanged (already honest); verified no regressions.

### Liquidity-OFF baseline preserved
`LIQUIDITY #regression` and FEAT-002 unity tests stay green (totalReturn untouched by A1) →
liquidity-OFF reproduces the pre-feature baseline exactly (−0.9000762 / 266.4319 to 6 dp).

### Updated old-contract tests (deliberate, justified in-file + commit)
T1, T3, T4, T5, T6, T7 encoded the OLD backward-basis two-horizon contract; each was updated to the
single-forward-horizon contract with an inline justification comment citing design §1.3 and the
recomputed oracle. T2 and the L1242 finite-guard left UNCHANGED. No test weakened/deleted to pass.

---

## PART C — E2E / DOM test layers (which layer actually executed)

Playwright chromium **runs** in this environment (verified). HOWEVER, the live app's
`useMarketData` returns a `Math.random()`-based fallback for uncached districts (never null), so the
design's engine-pinned numeric oracles (fixture requires `marketData=null`) are **not reproducible
through the full UI**. Resolution (within design §5.3 provisions):

1. **Component-level jsdom** `src/components/results/ResultsPanel.correctness.test.tsx` (6 tests) —
   deterministic numeric oracles via `calculateAnalysis(fixture)` (same engine path as the app):
   - C1 fixture#1: sell `-0.9`萬 / `-0.09%`; hold `266.4`萬 / `18.45%`.
   - C1 fixture#2 (user price 2300): sell `843.6`萬 / `39.16%`; hold `1,410.3`萬 / `51.77%`.
   - C2 DOM reconciliation (both cards); C4 transparency recompute; C5 same-forward-horizon.
2. **Component-level jsdom** `src/components/prediction/PredictionPanel.b4.test.tsx` (2 tests) —
   B4 wiring: CPI slider → `onMacroAssumptionsChange` with updated cpi (controlled write-back).
3. **Playwright full-UI** `e2e/correctness.spec.ts` (10 tests) — DOM-internal consistency
   (deterministic via seeded `Math.random`): C2 reconciliation, C3 connectivity per control
   (房價年增率/alt/N/user-price/liquidity-free/inflation-inert/macro-CPI-slider), C4 transparency,
   C5 same-forward-horizon + honest labels. Does not assert the random absolute oracle values.
   NOTE: React controlled range input requires the native value-setter + `input` event to trigger
   onChange in a real browser (plain `el.value=` is ignored) — used in the macro-slider test.

Together layers 1–3 cover design §5.2 C1–C5 (numeric correctness AND connectivity in the DOM).

Conditional devDependency added (pinned exact) so the jsdom layer actually runs:
`@testing-library/react@16.3.0`, `@testing-library/dom@10.4.1`, `@testing-library/jest-dom@6.9.0`,
`jsdom@28.0.0`. `vite.config.ts` `include` extended to `src/**/*.test.tsx`; tsx tests use a per-file
`// @vitest-environment jsdom` pragma (default env stays `node`).

---

## Gate evidence (Execution Logs captured this run)

| Gate | Command | Result |
|------|---------|--------|
| Build | `npm run build` | ✓ built, **0 TS errors** |
| Unit+Component | `npm test` (`vitest run`) | **152 passed** (6 files); baseline 141 + 11 new; 6 contract tests updated in place |
| Lint | `npm run lint` (`oxlint`) | **15 warnings** (= baseline; **0 new** in changed files; usePrediction stayed at its pre-existing 5) |
| E2E | `npx playwright test` (workers=1) | **13 passed** (3 street-pricing + 10 correctness) |

Vitest file breakdown:
- `src/utils/calculator.test.ts` — 72 it-blocks (incl. FEAT-A1 ×3; updated T1/T3/T4/T5/T6/T7).
- `src/components/results/ResultsPanel.correctness.test.tsx` — 6 (C1×2, C2×2, C4, C5).
- `src/components/prediction/PredictionPanel.b4.test.tsx` — 2 (B4 wiring + back-compat).
- plus the 3 pre-existing suites (hooks/liquidity/predictor + App-adjacent) making 6 files / 152 tests.

E2E breakdown:
- `e2e/street-pricing.spec.ts` — 3 (unchanged, still pass).
- `e2e/correctness.spec.ts` — 10 (C5, C2×2, C4, C3×6 incl. B4 macro slider).

Temp probes created during development were deleted; `playwright-report/` churn and `test-results/`
scratch were reverted (tracked files restored).

---

## Reproduce the key oracles (pure node)

```
node -e 'const f=(i,t,N)=>((i+t)/i)**(1/N)-1;
console.log("worked",f(321,182.6,5).toFixed(6));          // 0.094249
console.log("canon%", (f(200,-19.15324440919999,5)*100).toFixed(6)); // -1.993214
console.log("F1 hold%", (f(200,266.4319179722363,5)*100).toFixed(2)); // 18.45
console.log("F2 sell%", (f(200,843.615,5)*100).toFixed(2));          // 39.16
console.log("F2 hold%", (f(200,1410.288,5)*100).toFixed(2));'        // 51.77
```
