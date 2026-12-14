# Sell-vs-Keep Redesign — TDD Implementation Plan

**Worktree:** `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign`
**Branch:** `end-wealth-redesign` (baseline HEAD 57b4b42)
**Spec:** `.kiro/specs/property-decision-analyzer/{requirements,design}.md` v2.1.0 (8 locked decisions)
**Baseline gates (must stay green):** Vitest 285 pass / 0 fail · `tsc -b` 0 error · oxlint 0 err / 15 warn · Playwright 36 pass. See `setup-baseline.md`.

**Commands (project-real):**
- Unit (all): `npm test` → `vitest run`
- Unit (one file): `npx vitest run src/utils/calculator.test.ts`
- Build/type-check: `npm run build` → `tsc -b && vite build`
- Lint: `npm run lint` → `oxlint`
- E2E: `npx playwright test` (real chromium; dev build)

**Rules carried into every task:**
- TDD: write the failing test FIRST (RED, capture the failing output), then implement to GREEN. Tests live next to source as `*.test.ts(x)`.
- MCP MUST be mocked in unit/component tests (`vi.spyOn(McpClient.prototype,'callTool')` or injected fetchers — see `App.concern1.test.tsx`). No live FUNRAISE.
- Assert full-precision values with `toBeCloseTo` + tolerance, not rounded display strings.
- Any existing test whose behavior legitimately changes must be UPDATED WITH written justification in the same commit message/PR body.
- Preserve correct prior work (FR-FIX-5): liquidity discount (gross-before-costs/tax), interest/principal split, engine-sourced anti-drift transparency lines, macro labeled what-if (coefficient refit stays OUT/Phase-2), honest 成交件數 labels, type-specific liquidity via FUNRAISE `main_use` + `transaction_year_range`.
- Red Zone: do not touch `.kiro/steering/governance/**`, `.env`, secrets. Commit on `end-wealth-redesign`, never push.

**Binding oracle:** `calculateRemainingPrincipal(800, 2.1, 30, 5) ≈ 699.054` (calculator.ts; test l.138). The full worked example (SELL 894.8 / KEEP 1329.4 / diff +434.6) is a **doc illustration computed with a 15% illustrative CGT rate**; the real engine uses `getCapitalGainsTaxRate(15)=10%`. Do NOT pin 1329.4 as an engine assertion — pin engine-internal reconciliation identities instead (see Task 9). Reconcile "to the cent" means the engine's own identities hold exactly, and displayed lines sum to headline.

---

## Root-cause summary (what is actually wrong today)

The engine (`calculateSellNow`/`calculateHoldAndRent`) already amortizes `financial.loanAmount` over `calculateHoldingYears(property.purchaseDate)` and sets `initialInvestment = property.purchasePrice − financial.loanAmount`. The contamination is in **App.tsx `handleCalculate`**: for presale it computes `loanBasisPrice = 買價 − 頭期款` and feeds `resolveLoan(買價−頭期款).loanAmount` into `financial.loanAmount`, so a NEW-purchase down-payment rewrites the EXISTING home's 清償貸款 + equity (initialInvestment = totalCashNow 721). Also `financial.loanAmount` for an already-owned home is derived from today's LTV×price, not the ORIGINAL bank loan. The fix introduces an explicit original-loan input set that is the ONLY driver of amortization + equityBasis, and demotes 成屋/預售屋 + 頭期款/自備款 to record-only (display, consistency-check), never into the cards.

---

## Ordered tasks

### TASK 1 — LOAN MODEL core: original purchase → today's remaining + equityBasis (engine)
Add a pure loan-model helper in `src/utils/calculator.ts` (e.g. `resolveExistingHomeLoan({ purchasePrice, originalBankLoan, ratePct, termYears, elapsedYears, N })`) returning `{ remainingToday, remainingAtN, equityBasis, monthlyPayment }` using the existing `calculateRemainingPrincipal` (本息攤還 closed form) for `elapsedYears` and `elapsedYears+N`, and `equityBasis = purchasePrice − originalBankLoan`. Boundary guards per design §2.4 (L0≤0/term≤0→remaining 0; e≥term→0; m=0 linear; equityBasis may be negative → downstream CAGR sentinel). This is a NEW pure function; it does not yet change `calculateSellNow`/`calculateHoldAndRent` signatures.
Files: `src/utils/calculator.ts`, `src/utils/calculator.test.ts`
RED→GREEN oracle: `resolveExistingHomeLoan({purchasePrice:1000, originalBankLoan:800, ratePct:2.1, termYears:30, elapsedYears:5, N:10}).remainingToday` → `toBeCloseTo(699.054, 3)`; `.equityBasis` → `toBeCloseTo(200, 6)`; `remainingAtN(e=15)` → `toBeCloseTo(462.43, 1)`; e=0→800, e≥term→0, m=0 linear, negative/0 inputs finite (no NaN/Infinity).
Verify: `npx vitest run src/utils/calculator.test.ts` — new loan-model block passes; existing `calculateRemainingPrincipal` tests still pass.

### TASK 2 — Remove contamination in App wiring; original-loan is the single driver
In `App.tsx handleCalculate`, stop feeding a presale/new-purchase down-payment into `financial.loanAmount` driving the cards. Introduce an explicit "original purchase" input set (original bank loan L0 + rate + term + elapsed years) and make `financialForEngine.loanAmount = L0`, `financialForEngine.loanInterestRate = original rate`, driving BOTH cards' 清償貸款 and equity. The 成屋/預售屋 toggle + 頭期款/自備款 become record-only (feed display/consistency lines only — Task 7/UI), never `financial.loanAmount`. Keep `resolveLoan` usable only to PREFILL the suggested L0 (成數×鑑價), editable. Delete the `loanBasisPrice = 買價 − 頭期款` contamination path for the cards.
Files: `src/App.tsx`, `src/types/index.ts` (add original-loan fields as needed), `src/App.concern1.test.tsx` or new `src/App.loanmodel.test.tsx`
RED→GREEN oracle (component, MCP mocked): with an existing home (買價1000, L0=800, 2.1%, 30y, elapsed 5, 持有N), changing the presale 頭期款 input (record-only) leaves `sellnow-line-remainingLoan`, `sellnow-line-initialInvestment`, `hold-line-initialInvestment`, and both `*-endwealth` UNCHANGED (anti-contamination). equityBasis shown = 200 regardless of entered 自備款/頭期款.
Verify: `npx vitest run` on the App test file passes; `npm run build` 0 errors.

### TASK 3 — Split 成屋/預售屋 input structures (record-only) + prefilled/editable 成數 & 鑑價
Per user message #5: 成屋 records {買價, 自備款(user), 銀行貸款(user, prefillable 成數×鑑價)}; 預售屋 records {買價, 頭期款(user), 自備款(user), 銀行貸款(user, prefillable)}. 成數(LTV) and 鑑價 prefilled by system and editable (system suggests / user-editable). Toggle records structure ONLY. `equityBasis = 買價 − 銀行貸款(當初)` is the single source; entered 自備款/頭期款 are display/reconcile only; on `|買價 −(自備款[+頭期款]+L0)| > ε (0.5萬)` show an honest mismatch note but DO NOT overwrite equityBasis.
Files: `src/components/forms/FinancialForm.tsx`, `src/App.tsx`, `src/types/index.ts`, `src/components/forms/FinancialForm.downpayment.test.tsx` (+ update) / new `FinancialForm.loanmodel.test.tsx`
RED→GREEN oracle (component): toggling 成屋↔預售屋 changes only which record fields render; both produce identical `remainingToday`/`equityBasis` for the same L0. Entering 自備款 ≠ 買價−L0 (>ε) renders the mismatch note; engine equityBasis still = 買價−L0.
Verify: `npx vitest run src/components/forms/FinancialForm.downpayment.test.tsx` and the new form test pass.

### TASK 4 — FACTORS: new monetized KEEP lines (維修 1%/yr current value editable; 出租所得稅 default-ON editable)
Extend `calculateAnnualHoldingCosts` (calculator.ts:197) to add `維修費 = 今日現值 × 維修%/100` (default 1%/yr on CURRENT value) and add 出租所得稅 `= 有效年租 × 邊際稅率 × 課稅比例` (default ON, prefilled rate/ratio, user-editable incl. OFF). Add fields to `FinancialData` (`annualMaintenanceRatePct`, `rentalIncomeTaxEnabled`, `rentalIncomeTaxRatePct`, `rentalIncomeTaxableRatio` or equivalent). Push engine-sourced per-line breakdown lines `keep.maintenance`, `keep.rentalIncomeTax` (anti-drift). Each factor: formula + default + editable + path (KEEP) + transparency line.
Files: `src/utils/calculator.ts`, `src/types/index.ts`, `src/utils/calculator.test.ts`
RED→GREEN oracle: 維修%↑ → KEEP annualHoldingCosts↑ and holdEndWealth↓; 現值1300×1% = 13.0萬/yr; 出租所得稅 enabled → KEEP totalReturn↓ (34.2×5%×1 ≈ 1.71萬/yr example), disabled → that line absent and KEEP returns to pre-tax value; formula line last number == `f(value)` (anti-drift).
Verify: `npx vitest run src/utils/calculator.test.ts` — new factor block passes; existing canonical holdAndRent oracle tests updated with justification only if 維修/稅 defaults legitimately change them (document in commit).

### TASK 5 — FACTORS: inflation truly wired via macro CPI (single source); remove inert field (decision #8)
Remove `ScenarioForm.inflationRate` field (ScenarioForm.tsx:282-283) and the "僅供參考" label, and remove `ScenarioData.inflationRate` from `types/index.ts`; clean every `inflationRate:n` fixture/preset (App.tsx:68, ScenarioForm presets l.450/463/476, calculator.test.ts l.100/1421, loanProgram.test.ts l.57, ResultsPanel.correctness.test.tsx l.59/438). CPI/通膨 single source = `MacroAssumptionsEditor.cpiGrowthRate` driving `resolveGrowthRates(macro)` (β1·CPI price l.145, γ1·CPI rent l.170). Manual mode: label CPI "僅於 macro 成長模式生效" and it must NOT overwrite manual price/rent rates. Change inflation label to what-if (per FR-F16b/FR-T2).
Files: `src/components/forms/ScenarioForm.tsx`, `src/types/index.ts`, `src/App.tsx`, the 6 fixture files above, `src/utils/predictor.test.ts` (wiring assertions)
RED→GREEN oracle: (a) no `inflationRate` field/type remains (grep returns 0 in src non-test wiring; type removed → `tsc` passes); (b) macro mode: changing `cpiGrowthRate` strictly moves resolved price rate, rent rate, and SELL/KEEP endWealth; (c) manual mode: changing `cpiGrowthRate` leaves manual price/rent rates unchanged.
Verify: `npx vitest run` green; `npm run build` 0 errors (proves type removal is consistent).

### TASK 6 — FACTORS: liquidity no-signal explicit flag (decision #4 / F-1)
Add `noSignal: boolean` to `LiquidityResolved` (types/index.ts). Set it where counts are in scope: `resolveLiquidity` (early city-miss branch → true; main return `noSignal = score===null || cityDistrictN<=1 || (max===min over counts)`), and `resolveLiquidityByType.fromCounts` + its `noSignal()` base (same formula over `values`). Do NOT change discount arithmetic (uniform still `score=1.0` → discount 0, fail-toward-no-penalty).
Files: `src/utils/liquidity.ts`, `src/types/index.ts`, `src/utils/liquidity.test.ts`
RED→GREEN oracle: uniform counts `[7,7,7]` → `resolved.noSignal===true` AND `discountPct===0` AND `score===1.0`; `score=null` (district missing) → noSignal true; `cityDistrictN<=1` → noSignal true; a normal non-uniform multi-district case → noSignal false.
Verify: `npx vitest run src/utils/liquidity.test.ts` passes; existing liquidity oracle tests unchanged.

### TASK 7 — OUTPUT layer 2: minimal risk scorecard — liquidity green/yellow/red by same-city thirds
Add a pure scorecard resolver (e.g. in a new `src/utils/scorecard.ts` or in calculator.ts) computing the liquidity light: `pctl = rank/max(cityDistrictN−1,1)`; light = red if `resolved.noSignal` OR `pctl<1/3`, yellow if `1/3≤pctl<2/3`, green if `pctl≥2/3`. Named thresholds (single source). Light reads ONLY `resolved.noSignal` + `pctl` — never re-derives uniform from `score`. No monetary figures in scorecard (FR-O6). Optional volatility read-only note only if trivial (otherwise omit). No 資金彈性/房東心力 (decision #5).
Files: `src/utils/scorecard.ts` (new) or `src/utils/calculator.ts`, matching `*.test.ts`
RED→GREEN oracle: noSignal=true → red + "資料不足" regardless of score; pctl 0.9 → green; 0.5 → yellow; 0.1 → red; thresholds exported as named constants.
Verify: `npx vitest run` on the scorecard test passes.

### TASK 8 — OUTPUT layer 3: 綜合建議 = financial winner + non-flipping red-light WARNING (decision #7)
Keep `decideRecommendation(sellEW, holdEW, NEUTRAL_BAND_WAN)` as the main conclusion (financial end-wealth winner; neutral band preserved; non-finite→neutral). Add a recommendation-with-caveat builder that, when conclusion is "傾向賣" AND liquidity light is red, appends an explicit WARNING ("脫手不易…變現時間/折價風險高") WITHOUT flipping the main recommendation; yellow → optional light caveat; neutral → may cite light softly. Reason text cites both financial diff and the light.
Files: `src/utils/calculator.ts` (or scorecard.ts), matching `*.test.ts`
RED→GREEN oracle: diff beyond +band → "hold"; beyond −band → "sell"; within band → neutral; non-finite endWealth → neutral; recommendation="sell" + red light → main stays "sell" and a WARNING flag/string is present (not override); red light never changes the winner.
Verify: `npx vitest run src/utils/calculator.test.ts` recommendation block passes (existing `decideRecommendation` tests stay green).

### TASK 9 — OUTPUT layer 1: N-year end-wealth SELL vs KEEP reconciles to the cent + 差額 + winner
Wire N default 5 / range 1–30 editable (ScenarioForm already clamps 1–30; confirm default). Ensure `calculateAnalysis` produces `sellEndWealth`/`holdEndWealth` from the single loan scenario and headline reconciles via the engine identities. Assert reconciliation identities exactly, not the doc's 1329.4.
Files: `src/utils/calculator.ts`, `src/utils/calculator.test.ts`
RED→GREEN oracle: `sellEW.endWealth` ≈ `sellEW.initialInvestment + sellNow.totalReturn` (toBeCloseTo, 6); `holdEW.endWealth(V1)` ≈ `holdEW.initialInvestment + holdAndRent.totalReturn` (6); both initialInvestments === equityBasis (買價−L0); visible breakdown lines sum to headline; 差額 = holdEW−sellEW and winner matches `decideRecommendation`. Sample-shape check: SELL `netProceeds×(1+6%)^10` identity holds; for the worked inputs SELL endWealth is in the ~894.8 neighborhood (loose sanity, not pinned) while the exact engine value uses 10% CGT at 15y.
Verify: `npx vitest run src/utils/calculator.test.ts` reconciliation block passes to 6 dp.

### TASK 10 — FIXES + UI wiring: stale state, growth-source display, single-source 月供
(a) FR-FIX-2: recompute-on-change (debounced `useEffect` recompute) OR explicit stale flag showing "輸入已變更，請重新分析" + visual stale on the result cards until re-run; form loan basis and result cards must never show inconsistent bases. (b) FR-FIX-3: in `growthMode==='macro'`, the 房價年增率 display reflects the resolved model value (or disabled field + "由模型推導" badge) — fix the −2%-shown-while-7%-used defect. (c) FR-FIX-4: FinancialForm 預估月供 reads `displayResolved.loanAmount/blendedRate` (program) — single source, consistent with 貸款金額 field. Push new breakdown lines (`loan.remainingToday`, `loan.equityBasis`, `property.originalFunding`) engine-sourced.
Files: `src/App.tsx`, `src/components/forms/FinancialForm.tsx`, `src/components/forms/ScenarioForm.tsx`, `src/components/results/ResultsPanel.tsx`, matching component tests, and `e2e/*.spec.ts` updates where DOM contracts shift (down-payment-mode, loan-basis-selfpay) — update WITH justification.
RED→GREEN oracle (component/e2e, MCP mocked): changing an input after a result renders either recomputes the cards or flags them stale (assert the flag/updated value); macro mode shows the model rate not the stale manual rate; 月供 equals the value computed from `displayResolved.loanAmount`.
Verify: `npx vitest run` green; `npx playwright test` — all specs pass (updated contracts included).

### TASK 11 — Cross-cutting: full regression + FR-FIX-5 preservation sweep
Run the whole suite and confirm no regression vs baseline (285+new unit, 0 TS errors, ≤15 lint warnings in the baselined files, 36+ e2e). Confirm preserved: liquidity discount gross-before-costs/tax, interest/principal split, anti-drift transparency, macro labeled what-if (no coefficient refit), honest 成交件數 labels, type-specific liquidity (`main_use`+`transaction_year_range`). Clean up any temp files.
Files: (verification only; fixes as needed in the above files)
Verify: `npm test` && `npm run build` && `npm run lint` && `npx playwright test` — all green; counts ≥ baseline.

---

## Notes / assumptions
- The engine already computes amortization and equity from `financial.loanAmount` + `purchaseDate`/`purchasePrice`; the redesign's loan fix is primarily (a) a named pure helper (Task 1) and (b) removing the App-level presale-down-payment contamination and feeding the ORIGINAL loan (Task 2). Elapsed years may come from `已持有年數` input or `purchaseDate`; prefer an explicit `已持有年數` field to avoid clock-dependent tests (document in Task 2).
- "Reconcile to the cent" is enforced as engine self-identities + visible-lines-sum-to-headline, because the doc's 1329.4 uses an illustrative 15% CGT while the engine uses 10% at 15y (design NIT-1/§4.1). Only `699.054` is a binding numeric oracle.
- Coefficient refitting of the macro what-if model stays OUT (Phase-2); macro stays a labeled hand-tuned what-if.
