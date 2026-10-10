# Implementation Plan — Calculation Consistency Fixes

**Date:** 2026-10-05
**Worktree:** `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/calc-consistency-fixes` (NOT the main repo)
**Branch:** `calc-consistency-fixes` @ `6670f7b`
**Stack:** React 19 + TypeScript (~6.0) + Vite 8. Build: `npm run build` (= `tsc -b && vite build`). Lint: `npm run lint` (oxlint). E2E: Playwright in `e2e/` (`testDir: './e2e'`).
**Authoritative audit:** `.agents/tasks/calc-audit-2026-10-05.md` — its worked numeric examples are regression-test oracles.

---

## Design decisions already fixed by the user (DO NOT re-litigate)

- **D1 — Cash-flow reconciliation basis = (b):** The ResultsPanel "現金流考量 / 月均" line must subtract **ONLY interest** (`totalInterestPaid`), to match the already-corrected interest-only headline `totalReturn` (commit `6670f7b`). After the fix the breakdown sub-figures MUST reconcile to the headline total. Expose `totalInterestPaid` on `HoldAndRentResult`. If a true full-cash-flow (incl. principal) line is kept, it must be a SEPARATE, clearly-labeled line; the reconciliation line uses the headline (interest-only) basis.
- **D2 — Sell-now definition = INCLUDE reinvestment, via ONE shared helper** `sellNowTrajectory(year)` in `calculator.ts`, computed with `scenario.alternativeInvestmentReturn` (NOT `annualizedReturn`). The headline card "現在出售總報酬", the `ComparisonChart` (primary AND fallback branches), `calculateSellNow`, `generateYearlyProjections`, and `calculateBreakEvenYears` must ALL consume this one helper so that card = chart = break-even move together when `alternativeInvestmentReturn` changes.

---

## Environment / setup facts (confirmed by exploration)

- `package.json` has NO `test` script and NO unit runner. Playwright is present (`@playwright/test`) and scoped to `e2e/` only.
- **Vitest must be added** (pinned exact, per dependency policy) with a `test` script that runs ONLY unit tests under `src/`, so it never picks up `e2e/*.spec.ts` and never collides with Playwright.
- `tsconfig.app.json` has `verbatimModuleSyntax: true` and `noUnusedLocals/Parameters: true` — tests and new code must use `import type` for type-only imports and avoid unused symbols or `tsc -b` fails.
- `App.tsx` (~lines 85–93) seeds `scenario.priceGrowthRate`/`rentGrowthRate` from `marketData.priceYoYChange`/`rentYoYChange`, which in `mcpClient.ts` (~lines 251–252) are the hardcoded placeholders `estimatedPriceYoY = 2.5` / `estimatedRentYoY = 1.5`. This is the item-5 "設定值沒有重新帶入真資料" path.
- `calculateBreakEvenYears` comment says "二分搜尋" but the code is a **linear scan** year 1→30.
- `ComparisonChart` fallback uses `result.sellNow.annualizedReturn` for reinvestment (3rd basis); primary branch uses `yearlyProjections`.

---

## Ordering rationale

Tests-first where practical. Vitest setup (Item 0) must come first so every later item is verified by `npm run test`. Items 1–2 share the two core design decisions and the `HoldAndRentResult`/helper type changes, so they come before the display/consumer refactors. Edge guards (Item 6) land after the functions they harden exist in final form. Items 4/5/7/8 are mostly labeling/low-risk and can follow. Each item leaves the tree building green.

---

## Item 0 — [SETUP] Add Vitest without breaking Playwright

- **What:** Add `vitest` (pinned exact) as a devDependency and a `test` script that runs only `src/**/*.test.ts`. Vitest auto-excludes `e2e/` because its default `include` is `src`-scoped once we set it; set `test.include` explicitly to be safe. Do NOT touch `playwright.config.ts`.
- **Files:**
  - `package.json` — add `"vitest": "<exact pinned version, e.g. 3.2.4>"` to `devDependencies`; add `"test": "vitest run"` and `"test:watch": "vitest"` to `scripts`.
  - `vite.config.ts` — add a `test` block: `test: { include: ['src/**/*.test.ts'], environment: 'node', globals: false }` (reference Vitest types via a triple-slash `/// <reference types="vitest/config" />` or import `defineConfig` from `vitest/config`). Keep existing `react()` + `tailwindcss()` plugins.
  - `src/utils/__smoke__.test.ts` (temporary) — a trivial `1+1===2` test to prove the runner wires up; delete at end of this item or fold into Item 1.
- **Verify:** `npm install` succeeds; `npm run test` runs Vitest and reports the smoke test passing; `npm run build` still green (0 TS errors); `npx playwright test --list` still enumerates `e2e/street-pricing.spec.ts` (Playwright config untouched). Confirm `npm run test` does NOT attempt to execute `e2e/street-pricing.spec.ts`.

---

## Item 1 — [HIGH BUG] ResultsPanel cash-flow line reconciles to interest-only headline

Covers SCOPE #1 and design decision **D1**.

- **1a — Expose `totalInterestPaid`.**
  - **File:** `src/types/index.ts` — add `totalInterestPaid: number; // 累計利息支出（萬元）= 房貸支出 − 已還本金` to `HoldAndRentResult`.
  - **File:** `src/utils/calculator.ts` — in `calculateHoldAndRent`, `totalInterestPaid` is already computed locally (`totalMortgagePayments - principalRepaid`); add it to the returned object.
- **1b — Fix the display.**
  - **File:** `src/components/results/ResultsPanel.tsx` (the "現金流考量 / 月均" block, ~lines 198–210). Replace the full-mortgage subtraction with interest-only so it reconciles with the headline `totalReturn`:
    - Reconciliation line (matches headline basis): `holdAndRent.totalRentalIncome − holdAndRent.totalHoldingCosts − holdAndRent.totalInterestPaid`.
    - If a true cash-flow (incl. principal) figure is retained, render it as a SEPARATE line explicitly labeled e.g. "含本金月現金流" using `… − holdAndRent.totalMortgagePayments`; do NOT let it masquerade as the reconciliation figure. Lower-risk default: replace the single line with the interest-only reconciliation line and drop/relabel the principal-inclusive variant.
  - Keep `formatMoney` usage and the 月均 conversion (`/ holdingYears / 12 * 10000`) but applied to the interest-only numerator.
- **Tests** (`src/utils/calculator.test.ts`):
  - `calculateHoldAndRent` returns `totalInterestPaid ≈ 78.88` for the canonical case (purchase 1000, loan 800 @2.1%/30yr, hold 5yr, rent 30k/mo +2%/yr 5% vacancy, priceGrowth 3%/yr, holding 2.1萬/yr). Oracle from audit §3.1/§4.2.
  - **Reconciliation test:** the ResultsPanel breakdown identity holds — `totalRentalIncome − totalHoldingCosts − totalInterestPaid + (futureSellingPrice − futureTransactionCosts − remainingLoan − futureCapitalGainsTax) − initialInvestment === totalReturn` (to a small epsilon). This is the formal "sub-figures sum to headline" oracle. Expect `totalReturn ≈ 255.93`.
  - Sanity: `totalMortgagePayments − principalRepaid === totalInterestPaid`.
- **Verify:** `npm run test` passes new tests; `npm run build` green.

---

## Item 2 — [HIGH/MED] Unify sell-now via one reinvestment-inclusive helper

Covers SCOPE #2 and design decision **D2**. Removes the 3-way inconsistency (audit §3.2).

- **2a — Add the shared helper.**
  - **File:** `src/utils/calculator.ts` — add `export function sellNowTrajectory(sellNow: SellNowResult, year: number, alternativeInvestmentReturn: number): number` returning `sellNow.pureProfit + sellNow.netProceeds * (Math.pow(1 + alternativeInvestmentReturn / 100, year) - 1)`. Document that `year = 0` → `pureProfit` (no reinvestment yet). This is the SINGLE definition of the sell-now line at horizon `year`.
- **2b — Route every call site through the helper.**
  - `calculateSellNow` headline: set `reinvestmentReturn = sellNowTrajectory(partial, scenario.holdingPeriodYears, scenario.alternativeInvestmentReturn) − pureProfit` and `totalReturn = pureProfit + reinvestmentReturn` so the headline card now INCLUDES reinvestment at the configured horizon using `alternativeInvestmentReturn`. (Compute `pureProfit`/`netProceeds` first, then call helper.) `_scenario` param becomes used — rename to `scenario`.
  - `generateYearlyProjections`: replace the inline `reinvestmentReturn` math with `sellNowTrajectory(sellNowBase, year, scenario.alternativeInvestmentReturn)` for `sellNowCumulative`; year 0 → `sellNowBase.pureProfit`.
  - `ComparisonChart.generateChartData` **both branches**: primary branch already reads `proj.sellNowCumulative` (now helper-derived — good). Fallback branch MUST call the helper with `scenario`'s `alternativeInvestmentReturn` instead of `result.sellNow.annualizedReturn`. Since `ComparisonChart` only receives `result` + `holdingYears`, thread the needed `alternativeInvestmentReturn` through: either (lower-risk) have the fallback read it off the sell-now trajectory already baked into `yearlyProjections`, or add an `alternativeInvestmentReturn` prop. Chosen approach: **expose the helper result through projections and make the fallback reuse the same `pureProfit + netProceeds·((1+alt)^y−1)` formula via a small exported pure function that takes `alternativeInvestmentReturn`; pass that rate as a new `ComparisonChart` prop from `App.tsx`** (App already holds `scenario.alternativeInvestmentReturn`). Update `ComparisonChartProps` and the `App.tsx` render site.
  - `calculateBreakEvenYears`: compare `holdAndRent.totalReturn` against `sellNowTrajectory(sellNow, year, scenario.alternativeInvestmentReturn)` (the reinvestment-inclusive line), NOT `sellNow.totalReturn`-without-reinvestment. (Time-value discounting handled in Item 3.)
- **Tests** (`src/utils/calculator.test.ts`):
  - **Equality-of-definition test:** for a fixed scenario and a given `year`, assert `calculateSellNow(...).totalReturn` at `holdingPeriodYears = year` === `sellNowTrajectory(sellNow0, year, alt)` === the `sellNowCumulative` produced by `generateYearlyProjections` at that `year` (card = chart = break-even basis). 
  - **Move-together test:** increasing `alternativeInvestmentReturn` (e.g. 2% → 6%) strictly increases all three (headline `totalReturn`, projection `sellNowCumulative` at year N, and shifts `calculateBreakEvenYears`) in the same direction; with `year = 0` the trajectory equals `pureProfit` regardless of `alt`.
  - Break-even uses the reinvestment-inclusive line: construct a case where the old (no-reinvestment) basis returned an earlier year than the new basis and assert the new, later/consistent year.
- **Verify:** `npm run test` passes; `npm run build` green; `npm run lint` clean (no unused `_scenario`).

---

## Item 3 — [MED] break-even: time-value + honest comment

Covers SCOPE #3. Builds on Item 2's reinvestment-inclusive comparison.

- **What:**
  - **File:** `src/utils/calculator.ts`, `calculateBreakEvenYears`:
    - Fix the misleading comment: it is a **linear scan year 1→30**, not "二分搜尋".
    - Add time-value handling. Lower-risk chosen approach: **document the deferral explicitly in code comments AND surface it in the UI**, rather than silently changing numbers. Optionally compute an NPV-discounted comparison behind a clearly-named local (`DISCOUNT_RATE` named constant, defaulting to `scenario.alternativeInvestmentReturn` as the opportunity-cost rate) and compare discounted hold vs discounted sell-now. If discounting is added, it must be a stated rate (named constant / comment), not a magic number.
  - **File:** `src/components/results/ResultsPanel.tsx` — add a short tooltip/label near "損益兩平點" clarifying the comparison basis (reinvestment-inclusive sell-now; nominal vs discounted) so the UI matches the code.
- **Tests** (`src/utils/calculator.test.ts`):
  - Break-even returns a plausible integer year or `null` for the canonical scenario and does not throw.
  - If discounting added: a discounted-vs-nominal case asserts the discounted break-even is ≥ the nominal one (hold deferral penalized), at the stated rate.
- **Verify:** `npm run test` + `npm run build` green.

---

## Item 4 — [MED] predictor.ts honest relabeling

Covers SCOPE #4. No silent numeric baseline change (audit §4.13–4.15).

- **What (naming/comments/labels only; keep coefficients):**
  - **File:** `src/utils/predictor.ts` — change header/docstrings from "加權多因子線性迴歸模型" to "透明手調線性 what-if 模型（非資料擬合迴歸）". Rename user-facing wording from "預測/forecast" to "情境假設 / scenario assumption" in comments and any exported labels. Relabel `calculateConfidenceInterval`'s `annualUncertainty = 0.02` as an **illustrative** band in the comment (not data-derived); keep the value.
  - **File:** `src/components/prediction/PredictionDisclaimer.tsx` and `PredictionPanel.tsx` — adjust user-facing copy so the output is presented as a transparent scenario assumption / what-if, not a fitted forecast. Keep the existing numeric disclaimers.
  - Do NOT change `PRICE_MODEL`/`RENT_MODEL` coefficients or the `generatePrediction` math.
- **Tests** (`src/utils/predictor.test.ts`):
  - Baseline oracle unchanged: `predictPriceGrowthRate(baseline)` ≈ `7.01` (2.5 + 0.8·2.0 + 1.2·2.5 + 0.3·(−0.3)); `predictRentGrowthRate` consistent with its formula. This locks "no silent numeric change."
  - Override short-circuit: `priceGrowthRateOverride`/`rentGrowthRateOverride` returned verbatim.
- **Verify:** `npm run test` + `npm run build` green.

---

## Item 5 — [MED] mcpClient hardcoded YoY → labeled named-constant assumptions

Covers SCOPE #5. (Edit in worktree copy `src/utils/mcpClient.ts`.)

- **What:**
  - **File:** `src/utils/mcpClient.ts` (~lines 250–253) — promote `estimatedPriceYoY = 2.5` / `estimatedRentYoY = 1.5` to module-level named constants with explicit "ASSUMPTION, not real YoY data" comments, e.g. `ASSUMED_PRICE_YOY` / `ASSUMED_RENT_YOY`. Keep values. Keep the TODO about querying prior-year data.
  - **File:** `src/components/forms/ScenarioForm.tsx` / `MarketDataPanel.tsx` — where these feed `marketData.priceYoYChange`/`rentYoYChange` and are shown as "市場歷史 YoY", surface them honestly as an assumption (e.g. label "假設值" when the datum is the placeholder) so `App.tsx`'s default-seeding (lines 85–93) is not presented as real market data. Lower-risk option: a tooltip/annotation flagging these defaults as assumptions. No behavior/number change.
- **Tests:** mcpClient is MCP-fetch heavy and side-effectful; a pure unit test is low-value. Verification is primarily type-check + a labeling assertion if a small pure accessor is extracted. If a pure helper is introduced (e.g. `getAssumedYoY()`), add a trivial test asserting it returns the named constants.
- **Verify:** `npm run build` green; `npm run lint` clean; grep confirms the constants are named + commented as assumptions.

---

## Item 6 — [MED] Edge-case guards (audit §5)

Covers SCOPE #6. Land after Items 1–2 so guarded functions are in final form.

- **What (NaN-safe sentinels; UI renders "—"):**
  - **File:** `src/utils/calculator.ts`:
    - `annualizedReturn` in BOTH `calculateSellNow` and `calculateHoldAndRent`: guard `years = 0`, `initialInvestment <= 0`, and negative base to `Math.pow` (negative^fractional → NaN). Return a sentinel (`null` or `NaN`) consistently; change the return type to allow it (`number | null`) or keep `number` and return `NaN`, then have the UI test for `Number.isFinite`.
    - `calculateHoldAndRent` with `holdingPeriodYears = 0`: ensure it returns coherent zeros / finite values rather than `Infinity`.
  - **File:** `src/utils/predictor.ts`:
    - `generateHistoricalData` / `generatePrediction`: guard `currentPricePerPing === 0` / `currentMonthlyRent === 0` divisions (priceIndex/rentIndex) → avoid Infinity/NaN.
    - `getLatestEconomicData`: guard `recentSalaries.length < 2` / `recentPop.length < 2` (divide-by-zero) → fall back to the documented defaults.
  - **Files:** `src/components/results/ResultsPanel.tsx` (and any display of `annualizedReturn`): render sentinel as `—` instead of `NaN%`/`Infinity%`.
- **Tests** (`src/utils/calculator.test.ts`, `src/utils/predictor.test.ts`):
  - `years = 0` → annualizedReturn is sentinel (not Infinity); `calculateHoldAndRent(..., holdingPeriodYears: 0)` returns finite fields.
  - `initialInvestment <= 0` (loan ≥ purchase) → annualizedReturn sentinel; no NaN leakage into `totalReturn`.
  - Negative-equity case (`remainingFuture > sale net`) → `totalReturn` negative but `annualizedReturn` sentinel, not NaN.
  - predictor: `currentPricePerPing = 0` and `recentSalaries.length < 2` produce finite output / documented defaults, not NaN.
- **Verify:** `npm run test` + `npm run build` green.

---

## Item 7 — [LOW] capitalGain tax-base note

Covers SCOPE #7. No behavior change.

- **What:**
  - **File:** `src/utils/calculator.ts` — add a code comment at both `capitalGain` sites (`calculateSellNow` and the `futureCapitalGain` in `calculateHoldAndRent`) that `capitalGain = sellingPrice − purchasePrice` ignores deductible acquisition/improvement costs and therefore **overstates** 房地合一 tax (conservative). Optionally a one-line UI note near the tax figure in `ResultsPanel.tsx`. Do NOT add a deduction input unless trivial and explicitly in scope (default: comment only).
- **Tests:** none (comment-only). Covered by `npm run build`.
- **Verify:** `npm run build` green; grep confirms the comment exists at both sites.

---

## Item 8 — [LOW] generateYearlyProjections per-year field semantics + chart fallback curve

Covers SCOPE #8. Pick the lower-risk option and document it.

- **What:**
  - **File:** `src/utils/calculator.ts`, `generateYearlyProjections`: the `rentalIncome`/`holdingCosts` fields are currently cumulative averages (`total/year`) but named as if per-year actuals (audit §3.5). **Lower-risk chosen option: rename/clarify** — either rename the `YearlyProjection` fields to `avgRentalIncome`/`avgHoldingCosts` (update `types/index.ts` + consumers) OR keep names and add a comment + compute the actual that-year value if trivial. Default: rename + comment to avoid semantic lies; update any consumer references.
  - **File:** `src/components/charts/ComparisonChart.tsx` fallback branch: currently draws hold-and-rent as a straight line (`totalReturn/years · year`), hiding the J-curve. Make the fallback draw the real curve by recomputing `calculateHoldAndRent` per year (same pattern as the primary projections) rather than linear interpolation. If recompute-per-year in the component is undesirable, document that the fallback is a rough approximation in a comment and keep it only as a last resort when `yearlyProjections` is empty.
- **Tests** (`src/utils/calculator.test.ts`):
  - If fields renamed: a test asserting the projection object shape has the new field names and that at year N the values equal `total / N`.
  - A monotonicity/shape test on `generateYearlyProjections` hold-and-rent curve (non-linear, not a straight ramp) for the canonical scenario.
- **Verify:** `npm run test` + `npm run build` green; chart renders without type errors.

---

## TDD oracle reference (from audit — bake into `src/utils/calculator.test.ts` / `predictor.test.ts`)

- `calculateMonthlyPayment(800, 2.1, 30) ≈ 2.99712` 萬; `calculateMonthlyPayment(800, 0, 30) = 800/360 ≈ 2.22222` 萬.
- `calculateRemainingPrincipal(800, 2.1, 30, 0) = 800.0000`; `calculateRemainingPrincipal(800, 2.1, 30, 5) ≈ 699.0540`; principal repaid over 5yr ≈ `100.9460`; interest over 5yr ≈ `78.8813`.
- Canonical hold-and-rent (1000/800@2.1%/30yr/hold 5yr/rent 30k/mo +2%/yr 5% vacancy/priceGrowth 3%/yr/holding 2.1萬/yr): interest-only `totalReturn ≈ 255.93`; `totalInterestPaid ≈ 78.88`; old-full-mortgage `totalReturn ≈ 154.99`; **diff === principalRepaid ≈ 100.95** (regression guard that principal is counted once).
- Sell-now helper: `card === chart === break-even` basis for a given year; all move the same direction when `alternativeInvestmentReturn` changes; `year = 0` → `pureProfit`.
- ResultsPanel reconciliation: breakdown sub-figures sum to headline `totalReturn` within epsilon.
- Edge cases produce finite/sentinel values, never `NaN`/`Infinity`.

Use a small tolerance (e.g. `expect(x).toBeCloseTo(oracle, 2)`) because oracles are rounded to 2 dp.

---

## Global verification (every item + at the end)

1. `npm run build` → `tsc -b && vite build` with **0 TypeScript errors** (treat `verbatimModuleSyntax`/`noUnusedLocals` strictly).
2. `npm run test` → Vitest, all unit tests green; confirm it does NOT run `e2e/`.
3. `npm run lint` → oxlint clean.
4. `npx playwright test --list` still lists the existing e2e spec (Playwright config untouched).
5. Commit per item on `calc-consistency-fixes`; never push.
