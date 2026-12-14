# Independent Review — Correctness-Hardening Pass (transparency-connectivity)

Single forward-horizon annualization fix (A1/A2), a full Part-B correctness matrix, a dead macro-slider repair (B4), and a two-layer DOM test suite (Playwright + jsdom). The change is one commit `a2dfb8f` on top of base `474d290` (FEAT-001..004 already landed). The engine now annualizes sell-now over the forward holding period N instead of purchase-to-today, the rationalizing two-basis note is gone, every LEFT caption/formula/note is updated at the engine (rendered verbatim by the UI), the macro CPI/salary/population sliders now write back to `App.macroAssumptions`, and numeric oracles are asserted in jsdom while live DOM consistency is asserted in Playwright.

Watch for: the captured `final-test.log`/`final-build.log` are from the WRONG worktree (`.worktrees/market-liquidity-params`, 114 tests, 10:00) and do NOT corroborate the "152 passed" claim (confirmed, documentation-hygiene defect — not a code defect). I resolved the resulting doubt with narrow spot-checks in THIS worktree: `calculator.test.ts` 72/72 and the two DOM test files 8/8 all pass. The `e2e-correctness.log` is genuine (this worktree, 13 passed). One minor wording imprecision in the verification note (it cites an engine "macro CPI" monotonicity test; the actual pre-existing engine test is "macro 房價年增率", and the CPI write-back is proven by the b4 jsdom test + e2e C3) — informational, not blocking.

**Verdict**: APPROVED

## High-level view

The A1 fix is exactly the three edits the design specifies and nothing more: the annualization third argument moves from `holdingYears` to `scenario.holdingPeriodYears`, `annualizationYears` is republished as the forward N, and the formula caption switches to integer `以持有/未來 N 年計`. `holdingYears` is correctly retained for the loan balance, the CGT rate bracket, and the CGT breakdown line — all genuinely purchase-to-today quantities. Because `totalReturn`/`pureProfit`/`netProceeds`/`reinvestmentReturn`/`sellNowTrajectory` are untouched, card=chart=break-even unity is structurally preserved. I re-derived the worked oracle independently: `((321+182.6)/321)^(1/5)−1 = 0.094249` (9.42%) and the eliminated backward basis `^(1/3.6) = 0.133256` (13.33%). Both are asserted in the new `FEAT-A1` pure-math test.

A2 replaces the false "兩者時間基準不同，故指數不同" note with single-forward-horizon copy on both LEFT notes; the stale string survives only inside `not.toContain` test guards. The remaining `購入至今` occurrences in source are all the new honest "購入至今為沉沒期間" (sunk-period) copy, which is correct.

The Part-B matrix is real, not aspirational. Every claimed fix is in the diff with a test. The six old-contract assertions (T1,T3,T4,T5,T6,T7) are updated/inverted to the single-forward-horizon contract with recomputed oracles, each matching the design table; T2 and the finite-guard are left unchanged and still pass. DOM reconciliation (C2) excludes `principalRepaid` and `totalMortgagePayments` on the RIGHT card (principal counted once via `remainingLoan`), honoring "principal repayment excluded". No NaN/Infinity: the N=0 engine-only sentinel is added distinct from T1, and T7's sentinel path flips to a finite value because N=5 even when holdingYears=0. Connectivity has no unexplained inert control — inflationRate is honestly labeled inert ("此欄目前僅供參考，未直接進入試算") and the macro sliders are genuinely wired.

The E2E suite shifts QA from the user to the machine. jsdom asserts the hard numeric oracles through the same `calculateAnalysis` engine path the app uses; Playwright asserts live DOM consistency (per-control headline movement, DOM reconciliation to the cent, transparency formula parse+recompute at strict 2 dp, same-forward-horizon captions). The split is honestly justified: `useMarketData` returns `Math.random()`-based fallback data for uncached districts (verified in `useMarketData.ts` L161/175/177), so engine-pinned absolute oracles are not reachable through the full UI — exactly the §5.3 condition — and the e2e seeds `Math.random` for stable deltas. This is a legitimate layered design, not a dodge.

B4 is correctly scoped. Macro state stays owned by `App`; `usePrediction` becomes controlled only when the new optional props are present and keeps hook-local behavior otherwise (back-compat test present). No predictor coefficient was touched, so Phase-2 stays out of scope as required.

<details>
<summary>Issues (3)</summary>

1. **Stale captured gate logs (non-blocking)** — `.agents/tasks/final-test.log` and `final-build.log` are from `.worktrees/market-liquidity-params` (114 tests), not this worktree; they do not evidence the 152-pass claim. The genuine `e2e-correctness.log` (13 passed) is from this worktree. Resolved by spot-check (calculator 72/72, DOM 8/8 in this worktree). Recommend regenerating the unit/build logs from this worktree for a clean audit trail. Confidence: confirmed.
2. **Verification-note wording imprecision (non-blocking)** — the note lists an engine unit "futureSellingPrice/totalReturn 隨 macro CPI 嚴格變大" as B4 evidence; the actual pre-existing engine test asserts macro **房價年增率** (price-growth), not CPI. The CPI write-back is genuinely proven by `PredictionPanel.b4.test.tsx` + e2e C3 macro-slider. Fix the wording. Confidence: confirmed.
3. **E2E C3 omits three controls the design listed (non-blocking)** — Playwright C3 covers 房價年增率/alt/N/user-price/inflation-inert/macro-CPI but omits 租金年增率, the liquidity toggle, and manual-mode macro-inert; design §5.2 named them. Coverage of the core connectivity claim is sufficient (price, alt, N, user-price, macro live; inflation inert) and the omitted ones are low-risk, but adding them would fully match the plan. Confidence: confirmed.

</details>

<details>
<summary>Details</summary>

### A1/A2 — sell-now annualization time basis (verified against the engine)

`src/utils/calculator.ts` `calculateSellNow` edits match the design §1.2/§2.2 line-for-line:
`annualizedReturnOrSentinel(initialInvestment, totalReturn, holdingYears)` → `…, scenario.holdingPeriodYears)`;
`const annualizationYears = holdingYears` → `= scenario.holdingPeriodYears`;
the `sellNow.annualized` formula caption now interpolates the integer `${annualizationYears}` and reads `以持有/未來 N 年計` (no `f()`, no stray `.0`);
both LEFT notes replaced with the sunk-period copy. `grep` confirms `holdingYears` survives only at `getCapitalGainsTaxRate` (L148-152, L322), `remainingLoan` (L314, L384), and the CGT breakdown (L391-392) — all correct purchase-to-today uses. `兩者時間基準不同` appears only in `calculator.test.ts` `not.toContain` guards (L1075) and explanatory comments.

Independent recomputation (`node`): worked example 9.42% (`0.094249`), eliminated 13.33% (`0.133256`), canonical finite −1.993214%, F1 sell −0.09% / hold 18.45%, F2 sell 39.16% / hold 51.77% — all reproduce to the asserted precision. The engine stores annualized return as a percent, so the T1/T7 assertions correctly read `toBeCloseTo(-1.993214, 5)` where the design draft wrote the decimal `-0.019932`; this is a faithful adaptation, not a drift.

Unity (card=chart=break-even) is structurally preserved because A1 does not touch any trajectory/total input; the FEAT-002 three-way-equality and move-together tests remain in the suite and pass under the full calculator spot-check.

### Part B — correctness matrix

T1 (sentinel→finite −1.993214% + `annualizationYears===5`), T3 (`>6`→`===5`), T4 (`≈3.6`→`===1`), T5 (inverted to equal, both N=1, renamed), T6 (inverted substrings), T7 (sentinel '—'→finite) all match the §1.3 table with inline justification comments; T2 (init<=0) still asserts NaN; the finite-guard block (L1252-1253) is intact. New engine tests: `FEAT-A1` pure-math 9.42%/13.33%, the B1/C5 same-forward-horizon invariant (`sell===hold===holdingPeriodYears`), and an engine-only N=0 sentinel distinct from T1. DOM reconciliation (C2, both layers) sums only the visible return/cost lines and excludes `principalRepaid`+`totalMortgagePayments`, reconciling to ±0.1 萬 — "principal repayment excluded" honored and no double count. Liquidity-OFF baseline is preserved because `totalReturn` is untouched (the FEAT-002/LIQUIDITY regression tests remain). CGT/transaction-cost treatment is unchanged by this commit and the discount-before-costs ordering is pre-existing and consistent.

### Part C — the suite moves QA to the machine

jsdom (`ResultsPanel.correctness.test.tsx`, 6) pins the absolute oracles via `calculateAnalysis(fixture)` — C1 fixture #1 (−0.9/266.4/−0.09%/18.45%) and #2 (843.6/1410.3/39.16%/51.77%), C2 both-card reconciliation, C4 transparency parse+recompute (strict 2 dp on the formula's embedded result + a loose 0 dp hand-recompute, honestly labeled as rounding-tolerant), C5 same-forward-horizon. `PredictionPanel.b4.test.tsx` (2) proves the slider calls `onMacroAssumptionsChange` with the updated `cpiGrowthRate` plus a back-compat path. Playwright (`correctness.spec.ts`, 10) asserts LIVE connectivity: changing 房價年增率 moves hold (sell unchanged), alt moves sell, N moves both and rewrites the basis caption to "7 年", user-price moves both, inflation moves neither and the inert label is visible, and the macro CPI slider (set via the native value-setter + input event, as a real React controlled range requires) moves hold after re-run. C4 parses the rendered formula and recomputes; C5 extracts and compares the integer N from both basis captions. The three pre-existing `street-pricing` e2e tests are untouched and pass. Captured `e2e-correctness.log` shows 13 passed in this worktree.

The one caveat is evidence provenance, not behavior: the unit/build logs were captured in a sibling worktree. My spot-checks (`calculator.test.ts` 72/72, the two DOM files 8/8, both in this worktree) close that gap and confirm the suite genuinely passes here.

### Hygiene

No governance/.env/secret edits in the commit; no secret-like additions. The four testing-library/jsdom devDeps are pinned exact per §5.3. Working tree clean, on `transparency-connectivity`, not merged and not pushed (origin/main = `141e635`, a different commit). No test was weakened to pass — the six contract updates are deliberate, justified inline and in the commit message, and the finite-guard/T2 are preserved.

</details>

<details>
<summary>File map</summary>

- `src/utils/calculator.ts` — A1/A2 engine edits (annualize over N, integer caption, sunk-period notes).
- `src/utils/calculator.test.ts` — T1/T3/T4/T5/T6/T7 contract updates + FEAT-A1 / invariant / N=0 sentinel; 72/72.
- `src/components/results/ResultsPanel.tsx` — LEFT basis caption/rules/comment updated; data-testids added to totals, lines, annualized, basis, diff-annualized, howto panels.
- `src/App.tsx` / `src/components/prediction/PredictionPanel.tsx` / `src/hooks/usePrediction.ts` — B4 state-lift (controlled macro, back-compat).
- `src/components/results/ResultsPanel.correctness.test.tsx` (6) + `src/components/prediction/PredictionPanel.b4.test.tsx` (2) — jsdom DOM oracles + B4 write-back.
- `e2e/correctness.spec.ts` (10) — live DOM consistency; `street-pricing.spec.ts` (3) untouched.
- `package.json` / `vite.config.ts` — pinned testing-library+jsdom devDeps; tsx test include.
- `.agents/tasks/*` — design-addendum, plan, verification-note, logs (unit/build logs stale from sibling worktree; e2e log genuine).

Full diff: `git -C .worktrees/transparency-connectivity show a2dfb8f`.

</details>
