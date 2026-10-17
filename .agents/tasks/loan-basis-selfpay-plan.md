# Implementation Plan — 貸款基準誠實化（鑑價比例）+ 自備款/購屋雜費

Source of truth: `loan-basis-selfpay-design.md` (design review `design-review.json` = **APPROVED**, 2 non-blocking NITs). Worktree: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign` (branch `end-wealth-redesign`, commit on top of HEAD `4d67e9b`). Stack: React 19 + TS + Vite; unit/component `npm test` (Vitest, jsdom); build `npm run build` (`tsc -b && vite build`); lint `npm run lint` (oxlint); E2E `npx playwright test` (real chromium; webServer auto-runs `npm run dev` on :5173).

## Grounding (verified in source)
- `src/utils/loanProgram.ts` — `resolveLoan(purchasePrice, program, overrides?, houseTypeProfile?)`. `price = Math.max(0, purchasePrice)`; `baseLoanable = (price * ltvPct)/100`; general top-up uses `(price * general.defaultLtvPct)/100 - cap`; returns `{loanAmount, blendedRate, initialInvestment, appliedProgram, applicabilityReverted}`. **Only constructor of `ResolvedLoan` in src/** (NIT-2 — safe to add required fields).
- `src/types/index.ts` — `LoanOverrides` (ltvPct/ratePct/cap), `ResolvedLoan` (5 fields), `FinancialData` (loanAmount etc.). `ScenarioData` already carries `resolvedLoan`, `loanOverrides`, `loanProfile`.
- `src/utils/calculator.ts` — `calculateAnalysis(property, financial, scenario, marketData)` at ~L1000; call `appendEndWealthAndMetaLines(sellNow, holdAndRent, sellEW, holdEW, scenario, N)` at L1033 (no `property`/`purchasePrice`/`financial` in that function's scope — HIGH-1). Helpers `f` (money, L36 → `formatMoneyBreakdown`) and `fp` (percent, L50). `calculateSellNow` sets `initialInvestment = property.purchasePrice - financial.loanAmount` (L358); `financial.loanAmount` is the thread. `pushUniqueLines` dedupes by id into BOTH card breakdowns; ResultsPanel reads SELL card only.
- `src/App.tsx` — `handleCalculate` useCallback; `resolveLoan(propertyData.purchasePrice, loanProgram, loanOverrides, houseTypeProfile)` at L245; `financialForEngine` spreads `...financialData` and overrides `loanAmount`/`loanInterestRate` when `loanInputMode==='program'`; `scenarioWithParams` includes `resolvedLoan, loanOverrides`; FinancialForm rendered ~L373 with existing loan props; deps array at L289.
- `src/components/forms/FinancialForm.tsx` — `FinancialFormProps` (L20), destructure (L75), `resolveLoan(...)` readout at L96, program-mode block gated by `loanInputMode === 'program'` (L208), readout `data-testid="loan-resolved-readout"` (L262), `handleChange` writes into `FinancialData`.
- `src/components/results/ResultsPanel.tsx` — `lineOf(sellNow.breakdown, id)` (L112); meta card block L167-200 renders `line-houseType`/`line-loanProgram`/`line-loanBlend` conditionally.
- Existing testids reusable: `loan-resolved-readout`, `sellnow-line-initialInvestment`, `hold-line-initialInvestment`, `sellnow-endwealth`, `sellnow-total`, `sellnow-annualized`, `hold-endwealth`, `loan-mode-program`, `loan-mode-manual`. New testids to add (design §10): `loan-appraisal-input`, `loan-appraisal-note`, `other-purchase-costs-input`, `line-appraisalBasis`, `line-selfPay`.
- Baseline is green and `node_modules`/`@playwright/test` present. Playwright run command is `npx playwright test` (no npm script).

## Conventions for every step
- TDD: write/extend the test(s) FIRST so they fail for the right reason (RED — capture the failing output), then implement to GREEN. Tests live next to source as `*.test.ts`/`*.test.tsx`; E2E in `e2e/*.spec.ts`.
- Do NOT touch `.kiro/steering/governance/**`, `.env`, `.env.local`, secrets. Do NOT merge/push/delete the worktree. MCP stays mocked in unit/component tests (do not call live FUNRAISE).
- All new breakdown lines are engine-sourced: formula-string numbers interpolated from engine locals via `f()`/`fp()`; ResultsPanel only renders (anti-drift / NFR-3).
- Precision model (design §1): "to-the-cent" = engine-layer strict equality (`toBe`); display-layer keeps existing `toBeCloseTo` tolerances.

## Per-iteration gate (MANDATORY — run after each implementation step, capture logs)
1. `npm install` only if `node_modules` is stale/missing (present now — normally skip).
2. `npm run build` → 0 TS errors.
3. `npm test` → all green (existing 242 + new).
4. `npm run lint` → no NEW warnings in changed files.
5. `npx playwright test` → green (27 existing + new; real chromium).
Capture each command's output to the task logs. A step is not "done" until the gate passes.

---

- [ ] 1. **Type changes** (`src/types/index.ts`). Add `appraisalRatioPct?: number` to `LoanOverrides`; add 4 REQUIRED telemetry fields to `ResolvedLoan` — `appraisalRatioPct: number`, `appraisalValue: number`, `loanBase: number`, `appraisalBinding: boolean` (safe per NIT-2: `resolveLoan` is the sole constructor in src/; any future need must go through `resolveLoan`, with `tsc` 0-error as guard — add this note in a comment); add `otherPurchaseCostsWan?: number` to `FinancialData` with the display-only sunk-cost doc comment from design §7.2. No behavior change yet.
      Files: `src/types/index.ts`
      Verify: `npm run build` → 0 TS errors (new required fields will make `loanProgram.ts` fail to compile until step 3 — acceptable transient; confirm the ONLY errors are the missing-field errors in `resolveLoan`'s return, nothing else).

- [ ] 2. **RED: engine tests for Part A `resolveLoan`** (`src/utils/loanProgram.test.ts`, extend). Write T-A1..T-A5 per design §12.1, failing against current `resolveLoan`:
      - T-A1 (exact no-op, AC-0/AC-A1): `resolveLoan(price, program, {})` vs `{ appraisalRatioPct: 100 }` → `loanAmount`/`initialInvestment`/`blendedRate` **strictly equal (`toBe`)**. Run once with a plain fixture AND once with a high-price fixture that triggers blend (e.g. 新青安 cap path) to prove exact no-op on the blend path too.
      - T-A2 (floor, AC-A2): `appraisalRatioPct=80`, 一般貸款 LTV70 → `loanBase === price*0.8`, `loanAmount === loanBase*0.7`, `initialInvestment` rises vs ratio=100.
      - T-A3 (cap/blend still applied, AC-A2): 新青安 (cap 1000) + high price + ratio<100 → cap binds on floored `baseLoanable`; general top-up computed from `loanBase` (not `price`). Assert `appraisalBinding===true`.
      - T-A4 (revert unaffected): selfUseOnly program + non-self-use `houseTypeProfile` + ratio<100 → `applicabilityReverted===true`, floor applied on reverted 一般貸款 base.
      - T-A5 (guards, AC-A4, explicit value map): `appraisalRatioPct ∈ {NaN, undefined}` → result **strictly equals** `resolveLoan(price, program, {})` (treated as 100); `∈ {-5, 0}` → `loanAmount === 0`, `initialInvestment === price` (strict), `blendedRate` finite; `=0.0001` → no NaN/Infinity, `loanAmount >= 0`, `initialInvestment <= price`.
      Files: `src/utils/loanProgram.test.ts`
      Verify: `npm test -- loanProgram` → the new tests FAIL (capture RED output); existing loanProgram tests still pass.

- [ ] 3. **GREEN: implement appraisal floor in `resolveLoan`** (`src/utils/loanProgram.ts`). After `const price = Math.max(0, purchasePrice)` and before `baseLoanable`: resolve `rawRatio = overrides?.appraisalRatioPct`; `appraisalRatioPct = (rawRatio === undefined || !Number.isFinite(rawRatio)) ? 100 : Math.min(100, Math.max(0, rawRatio))` (NaN/undefined→100; ≤0→0; >100→100 — intentional asymmetry per FR-A7); `appraisalValue = (price * appraisalRatioPct)/100`; `loanBase = Math.min(appraisalValue, price)`; `appraisalBinding = appraisalRatioPct < 100 && appraisalValue < price`. Change `baseLoanable = (loanBase * ltvPct)/100`. Change the general top-up line to `generalLoanable = (loanBase * general.defaultLtvPct)/100 - cap` (design §5.3 — keeps floor consistent in blend top-up). Add the 4 telemetry fields to the returned object. `initialInvestment = price - loanAmount` unchanged.
      Files: `src/utils/loanProgram.ts`
      Verify: `npm test -- loanProgram` → T-A1..T-A5 GREEN. Then full gate (build/test/lint; playwright not required mid-engine but run full `npm test`).

- [ ] 4. **Thread appraisalRatioPct through App + FinancialForm readout** (`src/App.tsx`, `src/components/forms/FinancialForm.tsx`). App: add `const [appraisalRatioPct, setAppraisalRatioPct] = useState<number>(100)`; build `const effectiveOverrides: LoanOverrides = { ...loanOverrides, appraisalRatioPct }`; pass it to `resolveLoan(propertyData.purchasePrice, loanProgram, effectiveOverrides, houseTypeProfile)` and set `scenarioWithParams.loanOverrides = effectiveOverrides`; add `appraisalRatioPct` to the `useCallback` deps array; pass new props `appraisalRatioPct` / `onAppraisalRatioChange={setAppraisalRatioPct}` to `<FinancialForm>`. FinancialForm: extend `FinancialFormProps` + destructure with the two new props; change the readout `resolveLoan(...)` call to use `{ ...loanOverrides, appraisalRatioPct }` so form readout == analysis result. (UI input added in step 5.)
      Files: `src/App.tsx`, `src/components/forms/FinancialForm.tsx`
      Verify: `npm run build` → 0 TS errors; `npm test` → still green (no behavior change at default 100). Full gate.

- [ ] 5. **Part A UI: 鑑價比例 input + L1/L2 honest labels (program mode only)** (`src/components/forms/FinancialForm.tsx`). Inside the `loanInputMode === 'program'` block (near the LTV/rate/cap grid, L208 region), add a number input `data-testid="loan-appraisal-input"` (`min=1 max=100 step=1`, value `appraisalRatioPct`, onChange → `onAppraisalRatioChange(parseFloat||100)` guarding non-finite→100) bound so editing it re-resolves the readout. Add a label container `data-testid="loan-appraisal-note"` rendering L1 verbatim (design §8 L1) + L2 caption ("鑑價比例為使用者假設（非抓取值）；100% = 鑑價等於成交價"). L1 + the input render ONLY in `program` mode (NIT-3 recommended approach 1); `manual` mode shows neither.
      Files: `src/components/forms/FinancialForm.tsx`
      Verify: `npm run build` → 0 errors; `npm test` → green. (DOM behavior asserted by E2E in step 11.) Full gate including `npx playwright test`.

- [ ] 6. **RED: component tests — Part A two-path end-wealth + no-op oracle + typed-liquidity smoke** (`src/components/results/ResultsPanel.correctness.test.tsx`, extend). Per design §12.2 — these drive `calculateAnalysis` on the same path as the app:
      - T-A6 (AC-A3, two-path): fixed fixture, `appraisalRatioPct=100` vs `80` (threaded via `scenario.loanOverrides` + `financialForEngine.loanAmount`) → BOTH `sellEndWealth.endWealth` and `holdEndWealth.endWealth` (and `totalReturn`) change, direction correct (頭期款↑ → initialInvestment↑).
      - T-A7 (AC-1/AC-2): default (ratio=100, otherCosts=0) → existing oracle numbers within existing `toBeCloseTo` tolerance unchanged; AND `queryByTestId('line-appraisalBasis')` and `queryByTestId('line-selfPay')` are both `null` (ABSENT — §9 single push rule).
      - T-A8 (NIT-2 smoke): typed-liquidity fixture (concrete `houseTypeProfile`, liquidity applied) + `appraisalRatioPct=80` → both end-wealths `Number.isFinite`, recommendation produced.
      Files: `src/components/results/ResultsPanel.correctness.test.tsx`
      Verify: `npm test -- ResultsPanel.correctness` → T-A6/T-A8 FAIL (appraisal not yet threaded into calculateAnalysis telemetry + no `line-appraisalBasis` logic), T-A7 absent-assertions already pass. Capture RED.

- [ ] 7. **GREEN: thread params into `appendEndWealthAndMetaLines` + push `financial.appraisalBasis`** (`src/utils/calculator.ts`). Extend the signature with 3 explicit params (HIGH-1 + Part B): `purchasePrice: number`, `initialInvestment: number` (**MUST be `sellNow.initialInvestment` = purchasePrice − loanAmount, NOT `holdEW.initialInvestment`** — NIT-1 annotate in comment), `otherCosts: number`. Update the call site in `calculateAnalysis` (L1033) to pass `property.purchasePrice, sellNow.initialInvestment, financial.otherPurchaseCostsWan ?? 0`. Inside the function, read `const resolved = scenario.resolvedLoan` (already present) and push `financial.appraisalBasis` ONLY when `resolved?.appraisalBinding === true` (design §5.5/§9) with label `鑑價基準`, value `resolved.loanBase`, formula interpolating `resolved.appraisalRatioPct`, `f(resolved.appraisalValue)`, `f(purchasePrice)`, `f(resolved.loanBase)` (last number = `f(line.value)` for anti-drift), note per design §5.5. Keep existing lines unchanged.
      Files: `src/utils/calculator.ts`
      Verify: `npm test -- ResultsPanel.correctness` → T-A6/T-A8 GREEN, T-A7 still green. Full gate.

- [ ] 8. **ResultsPanel render for `line-appraisalBasis`** (`src/components/results/ResultsPanel.tsx`). Add `const appraisalBasisLine = lineOf(sellNow.breakdown, 'financial.appraisalBasis')`; render it in the meta card (L167-200 block) with `data-testid="line-appraisalBasis"` following the existing `line-loanProgram` pattern (label + formula + optional note), gated on the line existing. No recompute.
      Files: `src/components/results/ResultsPanel.tsx`
      Verify: `npm run build` → 0 errors; `npm test` → green. Full gate.

- [ ] 9. **RED → GREEN: Part B engine (self-pay display-only line) + Part B UI input** (test first, then source). Tests (`src/components/results/ResultsPanel.correctness.test.tsx`, extend) per design §12.2:
      - T-B1 (AC-B1): `otherPurchaseCostsWan=50`, 頭期款 (sellNow.initialInvestment)=200 → `financial.selfPay` line `value===250`, formula `頭期款 200.0 + 其他購屋雜費 50.0 = 250.0`; assert `selfPay.value === sellNow.initialInvestment + otherCosts` (NIT-1).
      - T-B2 (AC-B2, display-only invariant): toggle `otherPurchaseCostsWan` 0→50 → `sellEndWealth`/`holdEndWealth`/`recommendation`/`breakEvenYears`/`sellNow.initialInvestment` **strictly unchanged**.
      - T-B3 (AC-B3): `financial.selfPay` note === L3 verbatim (design §8 L3).
      Then implement (GREEN): in `appendEndWealthAndMetaLines`, `const selfPay = initialInvestment + otherCosts`; push `financial.selfPay` ONLY when `otherCosts > 0` (label `自備款（購屋當時總現金投入）`, value `selfPay`, formula engine-sourced per §7.3, note = L3). Add FinancialForm input `data-testid="other-purchase-costs-input"` (`min=0 step=1`, default 0) in the 貸款資訊 block wired via `handleChange('otherPurchaseCostsWan', parseFloat||0)` so it flows through `financialForEngine` (already `...financialData`). Add ResultsPanel render for `line-selfPay` (`lineOf(sellNow.breakdown,'financial.selfPay')`, `data-testid="line-selfPay"`, show note).
      Files: `src/components/results/ResultsPanel.correctness.test.tsx`, `src/utils/calculator.ts`, `src/components/forms/FinancialForm.tsx`, `src/components/results/ResultsPanel.tsx`
      Verify: `npm test -- ResultsPanel.correctness` → RED first (capture), then GREEN. Full gate.

- [ ] 10. **RED → GREEN: anti-drift test for new lines** (`src/components/results/ResultsPanel.correctness.test.tsx`, extend). T-D1 (AC-D1): in a state that pushes BOTH new lines (ratio<100 AND otherCosts>0), for `financial.appraisalBasis` and `financial.selfPay` parse the formula's last number and assert it `=== formatMoneyBreakdown(line.value)`. Should already pass given steps 7+9; if it fails, fix the formula interpolation (not the test).
      Files: `src/components/results/ResultsPanel.correctness.test.tsx`
      Verify: `npm test -- ResultsPanel.correctness` → GREEN. Full gate.

- [ ] 11. **E2E: DOM contract + connectivity (real chromium)** (`e2e/loan-basis-selfpay.spec.ts`, new). Per design §12.3 — fill a baseline fixture, then:
      - E-A1 (no-op + absent): default `loan-appraisal-input` is 100; record `loan-resolved-readout` 頭期款 + `sellnow-total`; recompute → unchanged; `line-appraisalBasis` and `line-selfPay` `count === 0`.
      - E-A2 (ratio<100 effect / connectivity): set `loan-appraisal-input` 80 → `loan-resolved-readout` 頭期款 rises, `sellnow-endwealth` changes, no NaN/Infinity text.
      - E-A3 (ratio=0 guard): set 0 (or 1) → no NaN/Infinity, 頭期款 ≤ 成交價, analysis completes.
      - E-A4 (labels, program mode): `loan-appraisal-note` visible, contains L1 verbatim fragment + "使用者假設".
      - E-A5 (manual hides input): click `loan-mode-manual` → `loan-appraisal-input` absent.
      - E-B1 (self-pay display): set `other-purchase-costs-input` 50 → `line-selfPay` shows 頭期款+50 and L3 sunk-cost label.
      - E-B2 (display-only): record `sellnow-endwealth`/`sellnow-total`/`sellnow-annualized`; fees 0→50 → all three unchanged.
      Add any missing `data-testid` to source as needed (steps 5/8/9 should already cover them). MCP stays mocked in unit tests; E2E uses the app's existing default/fallback market path (do not assert absolute MCP-dependent values — assert relative movement/DOM contract per existing e2e style).
      Files: `e2e/loan-basis-selfpay.spec.ts` (+ source testids if any missing)
      Verify: `npx playwright test loan-basis-selfpay` → green; then `npx playwright test` → all green.

- [ ] 12. **Full regression + final gate.** Run the complete per-iteration gate end to end and capture logs: `npm run build` (0 TS errors), `npm test` (242 existing + all new green), `npm run lint` (no NEW warnings in changed files), `npx playwright test` (27 existing + new green). Confirm AC-0/AC-1/AC-2 (defaults reproduce current numbers to the cent at engine layer + oracle within tolerance + two new lines ABSENT by default) and all Part A / Part B / anti-drift ACs are covered. Commit on `end-wealth-redesign` (no push/merge).
      Files: none (verification + commit only)
      Verify: all four gate commands green with logs captured; `git status` clean after commit; worktree not merged/pushed/deleted.

## Notes / assumptions
- Single cohesive plan (not FEAT-decomposed): Parts A and B share the same files (`types`, `calculator.appendEndWealthAndMetaLines`, `FinancialForm`, `ResultsPanel`) and the same regression safety net; the to-the-cent no-regression guarantee must be verified across both together, so separating them would fragment the shared signature change and the default-state ABSENT assertions. The existing implement-and-review loop (stop contract: `review.json` `verdict === APPROVED`, semantic_reviewer writes it) will execute this plan.
- Step 1 intentionally leaves a transient compile error (new required `ResolvedLoan` fields) resolved in step 3; the implementer should proceed through steps 1→3 before expecting a clean build.
- MCP mocked in unit/component tests; E2E uses real chromium via Playwright webServer on :5173.
