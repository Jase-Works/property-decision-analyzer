# Implementation Plan — Correctness-Hardening Pass (transparency-connectivity)

Source of truth: `.agents/tasks/design-addendum.md` (APPROVED, gate `design-review.json`). This plan sequences that design; it does not re-decide architecture. Follow TDD: write/adjust the failing test (RED), make it pass (GREEN), keep everything else green.

**Worktree (all paths absolute under):** `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity`
**Branch:** `transparency-connectivity` (do NOT create a new worktree/branch; use `git -C "<worktree>"`).
**Baseline (green):** build 0 TS errors; `vitest` 141/141; `oxlint` exit 0 / 15 pre-existing warnings; 3 Playwright e2e pass; chromium verified runnable (`setup-baseline.md`).

Governing decisions (from design §0, locked):
- **Single forward horizon N = `scenario.holdingPeriodYears`** for ALL annualization and ALL compounding on BOTH cards. "購入至今" is a sunk period, not a decision-annualization basis.
- **B4:** macro CPI/salary/population sliders become a *controlled* input owned by `App.macroAssumptions`; `usePrediction` stops owning macro state.

Key file paths:
- Engine: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity/src/utils/calculator.ts`
- Engine unit tests: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity/src/utils/calculator.test.ts`
- Results UI: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity/src/components/results/ResultsPanel.tsx`
- App: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity/src/App.tsx`
- Prediction hook: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity/src/hooks/usePrediction.ts`
- Prediction panel: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity/src/components/PredictionPanel.tsx`
- Scenario form: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity/src/components/ScenarioForm.tsx`
- E2E dir: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity/e2e/`

> Line numbers below are the design's anchors (verified approximately against source this run; exact lines may drift ±a few — match on the surrounding code/string shown in the design table, not the raw line number).

---

## Phase 1 — Engine correctness (A1/A2 + Part B obligations), TDD

- [ ] 1. **RED: pure-formula hand-verification unit for the A1 fix (design §5.1).**
      Add a new `it` in `calculator.test.ts` (new or existing `describe` for the A1 time-basis contract) asserting the honest annualization of the investigation worked example: `((321.0 + 182.6) / 321.0) ** (1/5) - 1` → `toBeCloseTo(0.094249, 5)` (= 9.42% at 2 dp). Add a comment documenting the buggy backward basis `((321.0+182.6)/321.0)**(1/3.6)-1 = 0.133256… (13.33%)` as the value being eliminated. This test passes immediately (pure math) and anchors the intended behavior.
      Files: `src/utils/calculator.test.ts`
      Verify: `npm test` — new test green; 141 others still green.

- [ ] 2. **RED: update/invert the six old-contract engine test assertions (design §1.3 T1,T3,T4,T5,T6,T7) with written justification.**
      These encode the OLD backward-basis two-horizon contract and MUST be updated deliberately to the single-forward-horizon contract. Do NOT weaken/delete to pass; each change is an intended oracle/contract update, justified inline with a code comment citing design §1.3 + the recomputed oracle. Leave **T2** (L520–528, `initialInvestment<=0` sentinel) and the L1242 `Number.isFinite(annualizationYears)` guard UNCHANGED.
        - **T1** (`FEAT-003 #6 … holdingYears=0 … annualizedReturn sentinel`, L493–518, canonical fixture mgmt 3500 / alt 3% / marketData=null, future purchaseDate → holdingYears=0 but N=5): replace `expect(Number.isNaN(r.annualizedReturn)).toBe(true)` with `expect(r.annualizedReturn).toBeCloseTo(-0.019932, 5)` AND add `expect(r.annualizationYears).toBe(5)`; keep the `allFinite([...])` block. Oracle: `((200 − 19.153244)/200)**(1/5) − 1 = −0.019932`. Justification comment: canonical sell-now `totalReturn = −19.153244`, now annualized over forward N=5.
        - **T3** (growth-connectivity, L844–860, `propertyA` 8y ago, N=5): replace `expect(sell.annualizationYears).toBeGreaterThan(6)` with `expect(sell.annualizationYears).toBe(5)`; update the comment to "左右卡同視野 = 持有/未來 5"; keep `hold.annualizationYears` `toBeCloseTo(5,10)`.
        - **T4** (`P3 … Oracle C … 左卡 annualizationYears ≈ 3.6`, L1050–1052, `propertyC` 3.6y ago, N=1): replace `toBeCloseTo(3.6, 1)` with `expect(sellNow.annualizationYears).toBe(1)`.
        - **T5** (`P3 … 兩卡年化基準不同`, L1058–1064): INVERT to `expect(sellNow.annualizationYears).toBe(holdAndRent.annualizationYears)` (both = N = 1); rename the `it` to "兩卡年化基準相同（單一前向視野）"; rewrite the describe header comment (≈L1004–1020) to state the single-forward-horizon contract.
        - **T6** (`P3 … MED-1 companion copy`, L1066–1073): INVERT the substring assertions — `expect(copyBlob).toContain('購入至今為沉沒期間')` and `expect(copyBlob).not.toContain('兩者時間基準不同')`.
        - **T7** (`P4 no-NaN … canonical sell-now holdingYears=0 … formula 以 — 呈現`, L1251–1261): FLIP to finite — `expect(leftAnn!.value).toBeCloseTo(-0.019932, 5)`; formula now contains `fp(-0.019932…)` not `'—'`; keep `not.toContain('NaN')`/`not.toContain('Infinity')`; update the L1254 comment to "annualizationYears=5 → finite".
      At this point these tests FAIL (RED) because the engine still uses the backward basis.
      Files: `src/utils/calculator.test.ts`
      Verify: `npm test` — T1/T3/T4/T5/T6/T7 now RED (fail with messages matching the new oracles); T2 + all other tests still green.

- [ ] 3. **RED: add the new engine obligation tests (design §3.4 B1/C5 invariant, §3.8 N=0 sentinel).**
      Add two `it`s:
        (a) **Same-forward-horizon invariant:** on an ordinary finite fixture (e.g. `oracleProperty`/`oracleScenario` with N=5, or canonicalscenario), assert `sellNow.annualizationYears === holdAndRent.annualizationYears === scenario.holdingPeriodYears`.
        (b) **Sell-now N=0 sentinel (distinct from T1):** construct a scenario with `holdingPeriodYears = 0` (engine-only; UI min is 1) and assert `Number.isNaN(sellNow.annualizedReturn) === true` AND `sellNow.annualizationYears === 0` (guard `years<=0` fires on forward N=0). The rest of the fields stay finite.
      These FAIL (RED) until step 4.
      Files: `src/utils/calculator.test.ts`
      Verify: `npm test` — the two new tests RED.

- [ ] 4. **GREEN: apply A1 engine edits — annualize sell-now over forward N (design §1.2, §1.4-engine-side).**
      In `calculator.ts` `calculateSellNow`:
        - A1-a: change the 3rd arg of `annualizedReturnOrSentinel(initialInvestment, totalReturn, holdingYears)` from `holdingYears` → `scenario.holdingPeriodYears`.
        - A1-b: change `const annualizationYears = holdingYears;` → `const annualizationYears = scenario.holdingPeriodYears;` and update the preceding comment to "單一前向視野（design addendum §0）：現在出售與持有出租均以未來 N 年年化。"
        - A1-c: in the `sellNow.annualized` line `formula` string, change the exponent/caption from `^(1/${f(annualizationYears)}) − 1 = ${fp(annualizedReturn)}（以購入至今 ${f(annualizationYears)} 年計）` → `^(1/${annualizationYears}) − 1 = ${fp(annualizedReturn)}（以持有/未來 ${annualizationYears} 年計）` (integer interpolation `${annualizationYears}`, no `f()` → no stray `.0`).
      Do NOT touch `holdingYears` usage for `remainingLoan`, `getCapitalGainsTaxRate`, or the CGT breakdown lines (those are genuinely purchase→today). Do NOT touch `sellNowTrajectory`, `pureProfit`, `netProceeds`, `totalReturn`, or `reinvestmentReturn`.
      Files: `src/utils/calculator.ts`
      Verify: `npm test` — step 1 pure test stays green; T1/T3/T4/T7 now green; step 3(a)/(b) now green; T5/T6 may still partially fail (depend on step 5 string). FEAT-002 three-way equality + move-together + break-even stay green (totalReturn unchanged).

- [ ] 5. **GREEN: apply A2 engine edits — replace the false two-basis notes with the single-forward-horizon explanation (design §2.2 A2-a, A2-b).**
      In `calculator.ts` `calculateSellNow`:
        - A2-a: `sellNow.reinvestmentReturn.note` → `` `總報酬與年化均以未來 ${scenario.holdingPeriodYears} 年計（與右卡同視野）；購入至今為沉沒期間，不計入決策年化。` ``
        - A2-b: `sellNow.annualized.note` → `` `年化指數 1/${scenario.holdingPeriodYears} 與再投資指數 ^${scenario.holdingPeriodYears} 同為未來 N 年；購入至今不計入年化（沉沒期間）。` ``
      The new substring `購入至今為沉沒期間` is what T6 asserts; `兩者時間基準不同` must no longer appear anywhere in the LEFT engine strings.
      Files: `src/utils/calculator.ts`
      Verify: `npm test` — T5 and T6 now green; grep the engine output has no `兩者時間基準不同`. All of `calculator.test.ts` green.

- [ ] 6. **GREEN: add the new reconciliation + anti-drift UNIT obligations if not already covered (design §3.5 B2, §3.6 B3) — unit level.**
      Confirm existing `FEAT-002 #1` reconstruction (RIGHT total = sum of visible lines, principal/mortgage-memo excluded, to 6 dp) and the P4 `lastNumberInFormula` anti-drift probe still pass post-A1/A2; if any assertion referenced the old caption/exponent, update it to the new string with justification. (No new engine math; these are guard confirmations. The DOM-level versions of B2/B3 come in Phase 3 C2/C4.)
      Files: `src/utils/calculator.test.ts` (only if a string assertion drifted)
      Verify: `npm test` — all green (full file). This closes Phase 1 engine correctness.

---

## Phase 2 — B4 state-lift (macro sliders → cards) + display/caption/testid changes

- [ ] 7. **B4 wiring: lift macro-assumptions ownership to App; make `usePrediction` controlled for macro (design §4).**
      - `PredictionPanel.tsx`: add two NEW props `macroAssumptions: MacroAssumptions` and `onMacroAssumptionsChange: (m: MacroAssumptions) => void` to its props type (currently only `growthContext` et al. at ≈L20–75). Thread them to `usePrediction` and to `MacroAssumptionsEditor`'s `onAssumptionChange`.
      - `usePrediction.ts`: stop owning macro `assumptions` state (hook-local at ≈L89). Make `assumptions`/`updateAssumptions`/`resetAssumptions` operate on the controlled `macroAssumptions` prop + `onMacroAssumptionsChange` callback. Keep `scenario`/`horizon` local (chart-only). Keep the manual-mode override-injection `useEffect`, deriving from the controlled value.
      - `App.tsx`: reuse the existing `macroAssumptions`/`setMacroAssumptions` (≈L80) already passed to `ScenarioForm` (≈L309–310); pass the same pair into `<PredictionPanel …>` (≈L357) alongside `growthContext`. `growthContext.macro` (≈L371) stays read-only; introduce NO second source of truth.
      - Honesty constraint: manual mode must still ignore macro (sliders do not move the headline in manual mode); macro mode's cards recompute on 開始分析 (not live), consistent with existing manual-rate behavior.
      - Scope guard: if the controlled refactor would break `usePrediction`'s own prediction-chart tests in a way that forces reshaping its public API beyond this wiring, STOP and send_message (severity warning) rather than drift into Phase-2 predictor refactor (design §3.11 scope flag). Do NOT change any predictor coefficient.
      Files: `src/components/PredictionPanel.tsx`, `src/hooks/usePrediction.ts`, `src/App.tsx`
      Verify: `npm run build` (0 TS errors) + `npm test` (all green, including any existing usePrediction/PredictionPanel tests). Manual: moving a CPI slider in macro mode then 開始分析 changes the RIGHT headline (DOM-asserted in Phase 3 C3).

- [ ] 8. **Display/caption changes in ResultsPanel driven by A1/A2 (design §1.4, §2.2 A2-c).**
      In `ResultsPanel.tsx`:
        - LEFT basis caption (≈L223): `（以購入至今 {sellNow.annualizationYears.toFixed(1)} 年計）` → `（以持有/未來 {sellNow.annualizationYears} 年計）` (integer; value is now `holdingPeriodYears`).
        - LEFT rules array (≈L248): `` `年化以「購入至今 ${sellNow.annualizationYears.toFixed(1)} 年」計` `` → `` `年化以「持有/未來 ${sellNow.annualizationYears} 年」計` ``.
        - LEFT comment (≈L232): update to "…總報酬與年化均以未來 N 年計；購入至今為沉沒期間）。"
        - Leave the `annualizationYears < 2` short-leverage warnings (≈L226 LEFT, ≈L365 RIGHT) unchanged — now correctly triggered by short forward N.
      The LEFT per-line `formula`/`note` strings are rendered verbatim from the engine (fixed in Phase 1) — no arithmetic in the component (anti-drift).
      Files: `src/components/results/ResultsPanel.tsx`
      Verify: `npm run build` 0 TS errors; `npm test` all green (component/jsdom tests if any). Manual spot-check: LEFT caption shows integer N and "持有/未來", no "購入至今".

- [ ] 9. **Add stable `data-testid` attributes to ResultsPanel (design §5, "Allowed source change").**
      Add these testids (none exist today), used by Phase 3 E2E/jsdom:
      `sellnow-total`, `sellnow-annualized`, `sellnow-annualized-basis` (LEFT basis caption ≈L223), `sellnow-line-<id>` per LEFT breakdown numeric cell (e.g. `sellnow-line-netProceeds`), `hold-total`, `hold-annualized`, `hold-annualized-basis` (RIGHT basis caption ≈L362), `hold-line-<id>` per RIGHT breakdown numeric cell, `diff-annualized` (年化報酬率差 cell ≈L412), `howto-sellnow` / `howto-hold` (如何計算 expander panels carrying the `formula` strings).
      Derive the `<id>` suffix from each `FormulaLine.id` (strip the `sellNow.`/`hold.` prefix or map consistently) so tests can target lines deterministically.
      Files: `src/components/results/ResultsPanel.tsx`
      Verify: `npm run build` 0 TS errors; `npm test` all green; `npm run lint` no new warnings. Confirm testids present via a quick jsdom render or by grep of the rendered component in a scratch check (then remove any scratch file).

---

## Phase 3 — E2E build-out (Playwright primary; jsdom/component fallback)

- [ ] 10. **Create `e2e/correctness.spec.ts` with fixtures + oracles (design §5.1, §5.2 C1–C5).** Keep the existing `e2e/street-pricing.spec.ts` (3 tests) passing — do not edit it. Use `getByTestId` (no brittle text/CSS selectors). Fill the form via the app UI, press 開始分析, assert.
      Fixtures (deterministic): use a **future purchaseDate (two days ahead)** so `holdingYears=0` and oracles are stable; annualization uses N=5.
        - **Fixture #1 (baseline, liquidity OFF, user price blank, district not in cache → marketData=null):** purchase 1000萬 / loan 800@2.1%/30y, N=5, alt 5%, mgmt 1750/mo, rent 30000/mo (+2%/yr, 5% vacancy), priceGrowth 3%, rentGrowth 2%. Oracles: `sellnow-total` = `-0.9`萬; `hold-total` = `266.4`萬; `sellnow-annualized` = `-0.09%` (`((200−0.9000762)/200)**(1/5)−1`); `hold-annualized` = `18.45%` (`((200+266.4319)/200)**(1/5)−1`); basis captions both contain "5 年"; LEFT contains "持有/未來", NOT "購入至今"; RIGHT contains "持有".
        - **Fixture #2 (user price set):** same + `userExpectedSellingPrice = 2300`, liquidity OFF. Oracles: `sellnow-total` = `843.6`; `hold-total` = `1410.3`; `sellnow-annualized` = `39.16%` (`((200+843.615)/200)**(1/5)−1`); `hold-annualized` = `51.77%` (`((200+1410.288)/200)**(1/5)−1`).
      Scenarios to implement:
        - **C1** headline totals + annualized oracles for #1 and #2 (string match on formatted values at stated dp).
        - **C2** DOM reconciliation to the cent, both cards: read every `sellnow-line-*`/`hold-line-*`, apply sign convention (costs/tax/loan/init negative; rent/future positive; `principalRepaid` & `totalMortgagePayments` EXCLUDED on RIGHT), sum, assert equals headline `*-total` within ±0.1萬.
        - **C3** live connectivity per control (capture both totals, change control, press 開始分析, assert the right headline moved / inert ones don't): 房價年增率↑→hold↑; 租金年增率↑→hold↑; alt↑→sellnow↑; N 5→7→both change + captions read "7 年"; user price set→both change; liquidity ON + maxDiscount>0 (district IN cache)→both↓; growthMode manual→macro→totals change; **macro CPI slider (B4):** macro mode + raise CPI + 開始分析 → hold moves; then manual mode + change CPI + 開始分析 → hold UNCHANGED and the manual-mode "macro inert" copy visible; **inflationRate (inert):** change + 開始分析 → both totals unchanged AND the "此欄目前僅供參考，未直接進入試算" label (ScenarioForm ≈L233–236) visible.
        - **C4** transparency re-compute: expand `howto-sellnow`/`howto-hold`, read the `annualized` formula string, parse plugged-in `init`/`total`/`N`, compute `((init+total)/init)**(1/N)−1`, assert equals displayed `*-annualized` to 2 dp; repeat for one $-line (`netProceeds = price − txn − loan − tax`).
        - **C5** same-forward-horizon: extract the integer from each basis caption, assert equal (both 5); LEFT caption not containing "購入至今".
      Files: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity/e2e/correctness.spec.ts`
      Verify: `npx playwright test` — `street-pricing.spec.ts` (3) + `correctness.spec.ts` (C1–C5) all pass; capture log to `.agents/tasks/`.

- [ ] 11. **Document the jsdom/component fallback (design §5.3) and provide it if chromium cannot launch.**
      Baseline confirms chromium runs here, so Playwright is primary. Encode the fallback so a later environment can run the SAME DOM-level assertions with vitest + `@testing-library/react`:
        - `@testing-library/react` is NOT in `package.json` — adding it is a **conditional, pinned-exact devDependency** (flag in the implementation summary; only add if the fallback must actually run).
        - Fallback tests render `<ResultsPanel result={calculateAnalysis(fixture)} holdingYears={5}/>` and assert C1/C5 (testids + equal basis N), C2 (sum rendered lines == headline), C4 (parse formula, recompute, equals rendered value); for C3 connectivity render twice with two `calculateAnalysis` inputs and assert the headline testid differs (or equal for inert); for B4 macro render `<App/>` and drive the slider via `fireEvent` + click 開始分析.
      If chromium runs, leave the fallback documented (a `*.test.tsx` scaffold may be committed but skipped/guarded) and do NOT add the dependency. If it cannot run, add the pinned dep, implement the fallback, and run `npm test`.
      Files: `.agents/tasks/` note + (conditional) `src/components/results/ResultsPanel.fallback.test.tsx`, `package.json`
      Verify: primary `npx playwright test` green; OR (fallback path) `npm test` green with the component tests, dependency pinned-exact and flagged.

---

## Phase 4 — Per-iteration gate checklist (run in order every iteration; design §6)

- [ ] 12. **Full gate run + log capture.** From the worktree root, in order:
      1. `npm install` — ok (node_modules present; reinstall only if a dep was added in step 11).
      2. `npm run build` — 0 TS errors.
      3. `npm test` (`vitest run`) — all green: includes the §5.1 9.42% pure test, updated/inverted T1/T3/T4/T5/T6/T7, the new invariant + N=0 sentinel tests, and any reconciliation/anti-drift unit guards; the 141 baseline stay green EXCEPT the deliberately-updated T1/T3/T4/T5/T6/T7 (T2 and the L1242 finite-guard stay green unchanged).
      4. `npm run lint` (`oxlint`) — exit 0, NO new warnings beyond the 15 pre-existing in changed files.
      5. `npx playwright test` (or the jsdom fallback from step 11) — existing 3 e2e + new C1–C5 green; capture logs into `.agents/tasks/` (e.g. `e2e-correctness.log`).
      6. Clean up temp artifacts (no throwaway test/scratch files; do not commit `playwright-report/` churn).
      Commit locally on `transparency-connectivity` (never push). Use `git -C "<worktree>"`.
      Files: n/a (verification); logs under `.agents/tasks/`
      Verify: all five gates pass with captured evidence; working tree clean except intended changes.

---

## Assumptions / notes for the implementer
- Line numbers are design anchors verified approximately against source; if a number is off, match on the surrounding code/string in the design tables (§1.2, §1.3, §1.4, §2.2, §4, §5) — those strings are the real target.
- NEVER weaken or delete a test to make it pass. T1/T3/T4/T5/T6/T7 are intended contract updates — each must carry an inline justification comment citing design §1.3 and the recomputed oracle. T2 and L1242 must remain unchanged and still pass.
- Phase-2 predictor coefficient refitting is OUT OF SCOPE (design §7). B4 only wires existing macro output to the cards; change no coefficient. If tempted to change a coefficient to "make a number look right", STOP and send_message (warning).
- If the B4 lift forces reshaping `usePrediction`'s public API beyond the controlled-macro wiring (breaking the prediction chart's own tests), STOP and send_message (warning) rather than expand scope.
