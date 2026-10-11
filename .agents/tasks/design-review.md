# Design Review — Correctness-Hardening Addendum (Iteration 2)

**Target:** `.agents/tasks/design-addendum.md`
**Reviewer stance:** fresh eyes, no prior-authoring context; every oracle re-derived this run (pure `node` + a throwaway vitest probe against the real engine, deleted after use).
**Verdict:** **APPROVED** (0 HIGH, 0 MEDIUM; NITs below are non-blocking).

The addendum is iteration 2, resolving the 5 findings in the prior `design-review.json` (2 HIGH, 1 MEDIUM, 2 NIT). I verified each resolution against the actual source and against independently recomputed numbers. I also re-ran the full BLOCK checklist from the task brief.

---

## Verified Assumptions

Each item was checked against source / recomputed, not taken on the addendum's word.

1. **A1 bug + line anchors.** `calculator.ts` `calculateSellNow`: `holdingYears = calculateHoldingYears(...)` at **L309**; `totalReturn = sellNowTrajectory(..., scenario.holdingPeriodYears, ...)` at **L340**; `annualizedReturnOrSentinel(initialInvestment, totalReturn, holdingYears)` at **L350**; `const annualizationYears = holdingYears` at **L357**; the two rationalizing notes at **L422** and **L434**; the annualized formula string at **L431**. All match the addendum's §1.2/§2.2 edit table exactly. The bug is real: a forward‑N compound (`totalReturn`) is annualized over backward `holdingYears`.
2. **Headline hand-verification.** `((321.0+182.6)/321.0) = 1.568847`; `^(1/5)−1 = 9.4249%`; `^(1/3.6)−1 = 13.3256%`. The addendum's "9.42% / 13.33%" are the correct 2‑dp roundings; the §5.1 unit test `toBeCloseTo(0.094249, 5)` passes. **Finding 2 of the prior review is resolved.**
3. **T1/T7 canonical oracle = −1.9932% (real engine).** A throwaway probe (`calculateSellNow(canonicalProperty, canonicalFinancial, canonicalScenario, null)`) returned `totalReturn = −19.15324440919999`, `initialInvestment = 200`. Then `((200−19.153244)/200)^(1/5)−1 = −1.9932%`. The addendum's T1/T7 oracle is correct, and the −0.09% is correctly re‑attributed to the `oracleFinancial`/`oracleScenario` fixture. **Finding 1 resolved** — and the addendum went further, enumerating six flipping assertions (T1,T3,T4,T5,T6,T7) with per‑fixture oracles.
4. **E2E oracles against the real engine.** Probe returned: oracle sell‑now `totalReturn = −0.9000762`, hold `= 266.4319`, and (user price 2300) sell‑now `= 843.6154`, hold `= 1410.2876`. Recomputed annualized over N=5: sell −0.09%, hold 18.45% (fixture #1); sell 39.16%, hold 51.77% (fixture #2). All match §5.1 exactly. **Finding 3 resolved** (39.16% / 51.77%, not the prior 39.17/51.75).
5. **Fixtures.** `canonicalProperty.purchasePrice=1000`, `canonicalFinancial.loanAmount=800` → init 200 ✓. `canonicalFinancial.monthlyManagementFee=3500`, `canonicalScenario.alternativeInvestmentReturn=3`, `holdingPeriodYears=5`, future `purchaseDate` → holdingYears=0 ✓. `oracleFinancial` mgmt 1750, `oracleScenario` alt 5% ✓. `propertyC` ≈3.6y ago, `scenarioC` N=1 ✓.
6. **Test anchors T1–T7.** FEAT‑003 #6 `holdingYears=0` test at **L493** asserts `Number.isNaN(r.annualizedReturn)` (OLD) ✓; `initialInvestment<=0` at **L520** (T2, stays NaN) ✓; growth‑connectivity `sell.annualizationYears).toBeGreaterThan(6)` at **L858** with `hold...toBeCloseTo(5,10)` at L857 (T3) ✓; `左卡 annualizationYears ≈ 3.6` `toBeCloseTo(3.6,1)` at **L1051** (T4) ✓; `兩卡年化基準不同 ... not.toBeCloseTo` at **L1059** (T5) ✓; `copyBlob.toContain('兩者時間基準不同，故指數不同')` at **L1072** (T6) ✓; sentinel path at **L1253–1261** with comment "annualizationYears=0 → sentinel" (T7) ✓. Every OLD assertion the addendum names exists verbatim at the stated line.
7. **B4 dead-control bug (root cause).** `PredictionPanel.tsx` L373–377 renders `<MacroAssumptionsEditor onAssumptionChange={updateAssumptions}>`, where `updateAssumptions` is destructured from `usePrediction` (L74). `usePrediction` owns hook‑local `assumptions` state (L89) that only feeds the chart. App's own `macroAssumptions` (App **L80**, threaded into `calculateAnalysis` at App L189/L201, deps L211) is never updated by those sliders → in macro mode the sliders do not move the card headline. Confirmed exactly as the addendum describes.
8. **B4 wiring anchors (Finding 4/5).** App→ScenarioForm macro props at App **L309–310**; App→PredictionPanel at **L357** (receives only `growthContext` today); `growthContext.macro` at App **L371**. ScenarioForm already declares optional `macroAssumptions`/`onMacroAssumptionsChange` props (L34–35/L63). PredictionPanel's props interface today carries only `growthContext?` (L14/L25) → the two macro props are genuinely NEW on PredictionPanel, as the addendum states.
9. **Inert control honesty.** `ScenarioForm.tsx` inflationRate input at L224–225; honest label "此欄目前僅供參考，未直接進入試算" at **L236** (comment L233). The one inert control is explicitly labeled — satisfies "no unexplained inert control."
10. **Caption anchors.** ResultsPanel LEFT basis `（以購入至今 {sellNow.annualizationYears.toFixed(1)} 年計）` **L223**; short‑leverage `annualizationYears < 2` **L226**; rules string **L248**; RIGHT basis `（以持有 … 年計）` **L362** / short‑leverage **L365**; mortgage memo grey label **L308**; 報酬差額 **L403**; 年化報酬率差 **L412**. The `.toFixed(1)` at L223 is the exact reason §1.4 must switch to integer interpolation — the addendum catches this.
11. **Anti-drift (B3).** Per‑line `formula` strings are engine‑interpolated from the same locals as `value`; ResultsPanel renders verbatim. The existing P4 probe `lastNumberInFormula` (**L1094**) asserts (formatted at 1‑dp, `toBeCloseTo(...,6)`) that the last number token == `f(line.value)`. A1 does not change line `value`s, so this stays green — correct.
12. **E2E baseline + environment.** `e2e/street-pricing.spec.ts` exists; `@playwright/test ^1.63.0` present with no `playwright` npm script (→ `npx playwright test`); `@testing-library/react` is **absent** from `package.json` (so §5.3's conditional dep‑add flag is accurate); **0** `data-testid` in `src` today (so the testid additions in §5 are all new). `setup-baseline.md` records build PASS, vitest 141/141, oxlint 0 err/15 warn, 3 e2e PASS, chromium runs.
13. **Unity preservation.** A1 touches only `annualizedReturn` + `annualizationYears`; `sellNowTrajectory`, `pureProfit`, `netProceeds`, `totalReturn` are untouched → FEAT‑002 three‑way equality / move‑together / break‑even tests structurally stay green. Verified by reading the engine data path.
14. **Phase‑2 out of scope.** §7 confirms predictor coefficient refitting stays backlog; B4 only *wires* existing output. No coefficient is changed.

---

## Unverified / Wrong Assumptions

- **Playwright e2e pass count ("3 pass") not re-run this review.** I confirmed the spec file exists and that `setup-baseline.md` records 3 passing; I did not re‑execute `npx playwright test` (read‑only review, and the baseline already pinned it). Non‑blocking: the addendum's E2E design does not depend on the current count, and the implementer's gate (§6) re‑runs it.
- **No wrong assumption found.** Every numeric oracle in the addendum reproduced to the stated precision against the real engine or pure math; every cited line anchor matched source. The addendum's own "source‑of‑truth note" correctly discloses that the brief's named docs (`sellnow-reinvest-timebasis-investigation-2026-10-05.md`, `design.md`) do **not** exist in this worktree and that it re‑anchored to source — I independently confirmed those two files are absent, so the re‑anchoring is the right call, not a gap.

---

## Findings

1. **NIT — Anti-drift probe line reference is approximate.** §3.6 cites the P4 anchor as "`calculator.test.ts` L1076+"; the `lastNumberInFormula` helper is at L1094 and its assertions at L1155/L1180/L1187. The "+" makes it a range, so it is not wrong, but the exact helper line (L1094) would be cleaner. *Fix:* cite `lastNumberInFormula` at L1094. (Non-blocking; does not affect any edit.)

2. **NIT — "3 Playwright e2e pass" is a baseline citation, not re-verified in the addendum.** The addendum states the baseline is green including "3 Playwright e2e pass". That is a quote from `setup-baseline.md`, not an independent assertion this iteration. *Fix (optional):* label it "(per setup-baseline.md)" to avoid implying a fresh run. (Non-blocking.)

3. **NIT — mortgage-memo grey label cited as range L305–311; the rendered value is L308.** §3.2 / Finding‑5 resolution says "ResultsPanel L305–311". The `totalMortgagePayments` grey memo value is at L308 (the surrounding block spans ~L305–311). *Fix (optional):* pin L308 for the value cell. (Non-blocking; the C2 reconciliation explicitly *excludes* this line, so an off-by-a-few-lines range changes nothing.)

---

## BLOCK-checklist result (task brief)

| BLOCK condition | Status |
|---|---|
| A1/A2 specified to variable/line/caption level; 9.43% hand-verifiable from stated horizon | **PASS** — §1.2/§2.2/§1.4 exact edits; 9.4249% re-derived (and re-attributed to the investigation fixture; engine fixtures separately pinned) |
| Part B correctness matrix complete (every result line: formula/inputs/horizon/reconc/test) | **PASS** — §3.1 (10 LEFT lines) + §3.2 (12 RIGHT lines) each fully populated |
| Any annualized/horizon inconsistent between LEFT and RIGHT | **PASS (no inconsistency)** — both over forward N after A1; C5 asserts equality |
| Any card does not reconcile to the cent | **PASS** — §3.5 engine identity + C2 DOM reconciliation (principal & mortgage memo excluded) |
| Connectivity matrix has an unexplained inert control | **PASS (none)** — inflationRate honestly labeled (L236, verified); macro sliders fixed (§4) |
| Transparency formula strings could drift from engine intermediates | **PASS** — engine-sourced; §3.6 + C4 DOM re-compute; existing L1094 probe stays green |
| E2E plan asserts numeric correctness + DOM reconciliation + live connectivity (concrete oracles/fixtures/selectors) + real fallback | **PASS** — §5.1 engine-pinned oracles (verified), testid table, C1–C5, jsdom fallback with conditional dep flagged |
| Honesty / false-precision issues remain | **PASS (none)** — §3.9; integer basis year; 成交件數≠移轉棟數; what-if≠預測; CGT overstatement noted |
| Phase-2 refitting not confirmed out of scope | **PASS** — §7 confirms out of scope |

Zero blocking conditions triggered → **APPROVED**.
