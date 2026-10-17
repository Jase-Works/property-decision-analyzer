# Implementation Plan — 頭期款（down-payment）第三輸入模式 (TDD)

**Source of truth**: `.agents/tasks/design.md` (APPROVED, verdict in `design-review.md`). This plan sequences that design into RED→GREEN steps; it does not re-decide architecture. Where the review left 3 NITs, they are folded into the relevant steps (NIT-1 → step 3 field sources; NIT-2 → step 4 `scenarioWithParams` threading; NIT-3 → step 5 breakdown note).

**Worktree (absolute)**: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign`
All paths below are relative to that worktree root. Use absolute paths when running tools.

## Project facts (from exploration — do not re-derive)

- **Build**: `npm run build` (= `tsc -b && vite build`). **Typecheck is part of build** (no standalone `tsc` script).
- **Unit/component tests**: `npm test` (= `vitest run`). Single file: `npx vitest run <path>`.
- **Lint**: `npm run lint` (= `oxlint`). Baseline floor = **15 warnings, 0 errors** (regression = any new error, or warning count rising).
- **E2E**: `npx playwright test`. Single file: `npx playwright test e2e/<file>`.
- **Baseline to preserve** (`.agents/tasks/baseline.md`): unit **258 passed**, e2e **34 passed**, build 0 TS errors. New tests add to these counts; existing counts must not drop.
- **MCP stays mocked**: unit/component tests pass `marketData = null` or a fixture (see `loanProgram.test.ts` `endWealthsFromLoan`, `App.concern1.test.tsx`); e2e determinizes `Math.random` and asserts DOM contracts, not MCP-dependent absolutes (see `e2e/loan-basis-selfpay.spec.ts` header). No credit/underwriting API anywhere.
- **`f()` formatter**: `calculator.ts` line 36, `const f = (v) => formatMoneyBreakdown(v)` — the single display authority for breakdown-line numbers (anti-drift).
- **`endWealthsFromLoan(loanAmount, rate)`**: existing helper in `loanProgram.test.ts` (line 76) running the full engine on `baseProperty`(price 1321)/`baseScenario`(N=5, alt 5%, price −2%) → `{sellNow, holdAndRent, sellEW, holdEW}`. Reused directly for the end-wealth-linkage test (step 2, T-DP8).
- **`resolveLoan` has NO `ltvPct ≤ 100` clamp** (`loanProgram.ts`: `const ltvPct = overrides?.ltvPct ?? effective.defaultLtvPct`) and 一般貸款 `cap = Infinity` → `bankMax` CAN exceed `price`. This is why `loanAmount = min(wantLoan, bankMax)` is load-bearing (design §4.4 ⚠️, AC-5b).
- **Oracle**: `resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount === 924.7` (min(1321,1321)×0.7, cap Infinity → unblended). Verified in design-review #3.

## RED→GREEN discipline (applies to every code step)

Each feature step is split into **RED** (write failing tests first, run, capture the failure output as TDD evidence) then **GREEN** (write the minimal code to pass, re-run). Per `.kiro` testing policy §2.1 the RED failure output must be observed before GREEN. **Steps are strictly ordered by dependency**: types (1) → pure helper + its tests (2) → App wiring (3) → form UI (4) → breakdown line (5) → results render (6) → component integration (7) → e2e (8) → full-suite regression gate (9). Each step leaves the tree buildable and all prior tests green.

The **strict default-mode regression** (`toBe`, to the cent) is pinned in **step 2 (T-DP1)** at the unit layer AND re-confirmed by the untouched existing suites in **step 9**; it is called out explicitly in both.

---

- [ ] 1. Widen loan-mode types and add the two new interfaces (types only; no behavior).
      Add a named union `export type LoanInputMode = 'program' | 'manual' | 'downPayment';`. Add `export interface DownPaymentResolved { loanAmount; downPayment; bankMax; wantLoan; capped; minDownPayment }` (all `number` except `capped: boolean`) exactly per design §4.1. Add optional `downPaymentResolved?: DownPaymentResolved` to `ScenarioData` (threaded for breakdown only; read by no arithmetic). Leave `ResolvedLoan` unchanged.
      Files: `src/types/index.ts`
      Verify: `npm run build` — 0 TS errors (the new fields are optional / not yet constructed, so this compiles standalone).

- [ ] 2. RED→GREEN: pure helper `resolveDownPaymentLoan` + its full unit test set.
      **RED** — extend `src/utils/loanProgram.test.ts` with a new `describe('DOWN-PAYMENT — resolveDownPaymentLoan（design §4）')` block importing `resolveDownPaymentLoan` (does not exist yet → tests fail to import/compile; capture that failure). Test list (exact oracles from design §12/§13):
        - **T-DP1 (AC-1, strict default-mode regression)**: assert `resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount` **`toBe(924.7)`** (strict, not `toBeCloseTo`) — pins that adding the helper does not perturb `resolveLoan` to the cent. (Existing T-A1/profile tests continue to guard the rest.)
        - **T-DP2 (AC-2, cap path, LIVE `resolveLoan`)**: `const bankMax = resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount` (assert `toBe(924.7)`), then `resolveDownPaymentLoan(1321, 200, bankMax)` → `loanAmount` `toBe(924.7)`, `downPayment` `toBe(396.3)`, `capped` `toBe(true)`, `wantLoan` `toBe(1121)`, `minDownPayment` `toBe(396.3)`. (bankMax MUST come from the live call — NFR-3.)
        - **T-DP3 (AC-3, at/below max)**: same live `bankMax`; `resolveDownPaymentLoan(1321, 500, bankMax)` → `loanAmount` `toBe(821)`, `downPayment` `toBe(500)`, `capped` `toBe(false)`, `minDownPayment` `toBe(396.3)`.
        - **T-DP4 (AC-4, ≥ 買價)**: `(1321, 1321, 924.7)` and `(1321, 2000, 924.7)` → `loanAmount` `toBe(0)`, `downPayment` `toBe(1321)`, `capped` `toBe(false)`.
        - **T-DP5 (AC-5, 0/neg/NaN, bankMax ≤ price)**: `(1321, 0, 924.7)`, `(1321, -5, 924.7)`, `(1321, NaN, 924.7)` → each `loanAmount` `toBe(924.7)`, `capped` `toBe(true)`, `downPayment` `toBe(396.3)`, `minDownPayment` `toBe(396.3)`; assert `Number.isFinite` on every field.
        - **T-DP5b (AC-5b, HIGH-1 guard, bankMax > price)**: `resolveDownPaymentLoan(1000, 0, 1200)` → `loanAmount` `toBe(1000)` (NOT 1200), `downPayment` `toBe(0)`, `capped` `toBe(false)`, `minDownPayment` `toBe(0)`. Fails if `min(wantLoan, max)` is simplified to `max`.
        - **T-DP6 (AC-6, bankMax 0)**: `(1321, 500, 0)` → `loanAmount` `toBe(0)`, `minDownPayment` `toBe(1321)`, all finite.
        - **T-DP7 (AC-7, 鑑價 interaction, LIVE `resolveLoan`)**: `const bmHi = resolveLoan(1321,'一般貸款',{ltvPct:70,appraisalRatioPct:100}).loanAmount`, `const bmLo = resolveLoan(1321,'一般貸款',{ltvPct:70,appraisalRatioPct:80}).loanAmount`; assert `bmLo < bmHi`; pick a fixed 頭期款 (e.g. 450) where `resolveDownPaymentLoan(1321,450,bmHi).capped === false` but `resolveDownPaymentLoan(1321,450,bmLo).capped === true`, and `minDownPayment` is larger for `bmLo`.
        - **T-DP8 (AC-8, both end-wealths move)**: derive two `loanAmount`s from different 頭期款 via `resolveDownPaymentLoan` (e.g. inputs 200 vs 600 against a live bankMax), feed each through the existing `endWealthsFromLoan(loanAmount, resolvedLoan.blendedRate)` helper, assert `sellEW.endWealth` and `holdEW.endWealth` each differ (`not.toBeCloseTo`) between the two.
      Run `npx vitest run src/utils/loanProgram.test.ts` and confirm the new tests FAIL (import/undefined). Record the failure output.
      **GREEN** — add pure `export function resolveDownPaymentLoan(purchasePrice, downPaymentInput, bankMax): DownPaymentResolved` to `src/utils/loanProgram.ts` implementing design §4.2 exactly: clamp `price=max(0, finite?price:0)`, `max=max(0, finite?bankMax:0)`, `dp=min(max(0, finite?dp:0), price)`, `wantLoan=max(0, price−dp)`, `loanAmount=min(wantLoan, max)`, `capped = wantLoan > max + 1e-9`, `downPayment = price − loanAmount`, `minDownPayment = max(0, price − max)`. No division anywhere; `resolveLoan` untouched.
      Files: `src/utils/loanProgram.test.ts`, `src/utils/loanProgram.ts`
      Verify: `npx vitest run src/utils/loanProgram.test.ts` — all new T-DP1..T-DP8 pass and the existing file's tests still pass; `npm run build` 0 errors.

- [ ] 3. RED→GREEN: `App.tsx` state + 3-way engine selection + threading (NIT-2).
      **RED** — extend `src/App.concern1.test.tsx` (or add `src/App.downpayment.test.tsx`, React render + `marketData` mocked/null) with **T-DP11 (mode-switch stale state)**: render App, drive `loan-mode-program → loan-mode-downpayment → loan-mode-manual → loan-mode-downpayment`, assert no rendered readout/end-wealth testid contains `NaN` and all money-shaped. This fails because the 頭期款 mode/selector/state do not exist yet. Run and capture failure.
      **GREEN** — in `src/App.tsx`: import `resolveDownPaymentLoan` + `DownPaymentResolved`; widen `loanInputMode` state to `LoanInputMode`; add `const [downPaymentWan, setDownPaymentWan] = useState<number>(0);`; in `handleCalculate` replace the 2-way `financialForEngine` ternary with the 3-way block from design §7.2 (compute `downPaymentResolved` only in `downPayment` mode via `resolveDownPaymentLoan(propertyData.purchasePrice, downPaymentWan, resolvedLoan.loanAmount)`; feed `loanAmount = downPaymentResolved.loanAmount`, `loanInterestRate = resolvedLoan.blendedRate` per §4.3); add `downPaymentResolved` key to the `scenarioWithParams` object literal (value = the local, `undefined` outside downPayment mode — NIT-2); pass `downPaymentWan`, `onDownPaymentChange={setDownPaymentWan}`, widened `loanInputMode`/`onLoanInputModeChange` to `FinancialForm`; add `downPaymentWan` to the `handleCalculate` `useCallback` dependency array.
      Files: `src/App.tsx`, `src/App.concern1.test.tsx` (or new `src/App.downpayment.test.tsx`)
      Verify: `npx vitest run src/App.concern1.test.tsx` (and the new file) — T-DP11 passes; `npm run build` 0 errors.

- [ ] 4. RED→GREEN: `FinancialForm.tsx` 3rd mode selector + 頭期款 block + widened gates (NIT-1).
      **RED** — add component test `src/components/forms/FinancialForm.downpayment.test.tsx` (render `FinancialForm` with props incl. `purchasePrice>0`, `loanInputMode='downPayment'`, a `downPaymentWan`, spy `onLoanInputModeChange`/`onDownPaymentChange`) implementing **T-DP9 (AC-9)**: selecting `loan-mode-downpayment` fires the callback; with mode `downPayment`, `loan-downpayment-input` is visible, `loan-downpayment-readout` shows bankMax/loan/實際頭期款 using the live `resolveDownPaymentLoan(purchasePrice, downPaymentWan, resolved.loanAmount)` (bankMax from the form's own live `resolveLoan` — NFR-3), and a small 頭期款 renders `loan-downpayment-notice` with the EXACT copy incl. X (`bankMax.toFixed(1)`) and Y (`minDownPayment.toFixed(1)`); a large 頭期款 hides the notice. Assert the unrounded invariant `minDownPayment === price − bankMax` alongside the rounded displayed strings (MEDIUM-2). Run and capture failure.
      **GREEN** — in `src/components/forms/FinancialForm.tsx`: widen the prop types (`loanInputMode: LoanInputMode`, `onLoanInputModeChange: (m: LoanInputMode)=>void`) and add props `downPaymentWan: number`, `onDownPaymentChange: (n: number)=>void`; add the 3rd selector button `data-testid="loan-mode-downpayment"` (left border like the 2nd, `aria-pressed`); add the `downPayment` block (rendered iff `loanInputMode === 'downPayment'`): `loan-downpayment-input` (`type=number, min=0, step=1, value={downPaymentWan || ''}, onChange → onDownPaymentChange(parseFloat||0)`), `loan-downpayment-readout` (iff `purchasePrice>0`), `loan-downpayment-notice` (iff `dp.capped`, amber, exact §6.2 copy + honesty caption §8) — all computed from a local `const dp = resolveDownPaymentLoan(purchasePrice, downPaymentWan, resolved.loanAmount);`. **Gate change (design §6.2, exact)**: widen ONLY the 鑑價比例 block + `loan-appraisal-note` gate from `loanInputMode === 'program'` to `(loanInputMode === 'program' || loanInputMode === 'downPayment')`; leave the LTV/利率/cap editor block and `loan-resolved-readout` on `=== 'program'` (do NOT widen). For the shared 貸款金額/利率 fields (NIT-1): in `downPayment` mode render them `disabled` showing `parseFloat(dp.loanAmount.toFixed(1))` and `parseFloat(resolved.blendedRate.toFixed(3))` with the §6.3 caption.
      Files: `src/components/forms/FinancialForm.tsx`, `src/components/forms/FinancialForm.downpayment.test.tsx`
      Verify: `npx vitest run src/components/forms/FinancialForm.downpayment.test.tsx` — T-DP9 passes; `npm run build` 0 errors.

- [ ] 5. RED→GREEN: emit the engine-sourced `financial.downPaymentCap` breakdown line (NIT-3, anti-drift).
      **RED** — add to `src/utils/calculator.test.ts` a test that builds a scenario with `downPaymentResolved` set (capped case, e.g. `{ loanAmount:924.7, downPayment:396.3, bankMax:924.7, wantLoan:1121, capped:true, minDownPayment:396.3 }`) and asserts `calculateAnalysis(...).sellNow.breakdown.lines` contains a line `id === 'financial.downPaymentCap'` whose `value === 396.3` and whose `formula` ends with `f(396.3)` (anti-drift: last number === `f(value)`); AND a `!capped`/`undefined` scenario asserts the line is ABSENT (default-mode preservation). Run and capture failure.
      **GREEN** — in `src/utils/calculator.ts` `appendEndWealthAndMetaLines`, after the 自備款 (`financial.selfPay`) block, push the `financial.downPaymentCap` meta line per design §7.3 **only when** `scenario.downPaymentResolved?.capped === true` (value = `dp.minDownPayment`, unit `'萬'`, formula interpolated via `f(...)` ending in `f(dp.minDownPayment)`, note disclosing the blended-rate simplification + 個人信用 caveat — NIT-3). No signature change (reads `scenario.downPaymentResolved`); no arithmetic change; pushed into both cards via the existing `pushUniqueLines`.
      Files: `src/utils/calculator.ts`, `src/utils/calculator.test.ts`
      Verify: `npx vitest run src/utils/calculator.test.ts` — new line present when capped, absent otherwise; `npm run build` 0 errors.

- [ ] 6. RED→GREEN: render the cap line in `ResultsPanel.tsx`.
      **RED** — add to `src/components/results/ResultsPanel.correctness.test.tsx` a render test: given a `result` whose `sellNow.breakdown` includes a `financial.downPaymentCap` line, `line-downPaymentCap` is present with the line's formula/note; given a result without it, `line-downPaymentCap` is ABSENT (**T-DP10 / AC-10** default-mode DOM preservation). Run and capture failure.
      **GREEN** — in `src/components/results/ResultsPanel.tsx`: add `const downPaymentCapLine = lineOf(sellNow.breakdown, 'financial.downPaymentCap');`; include it in the meta-block render guard (the `(houseTypeLine || … || selfPayLine)` condition → add `|| downPaymentCapLine`); render a `data-testid="line-downPaymentCap"` row following the exact `selfPay`/`appraisalBasis` row pattern (label + formula + optional `※ note`). Render only (no arithmetic).
      Files: `src/components/results/ResultsPanel.tsx`, `src/components/results/ResultsPanel.correctness.test.tsx`
      Verify: `npx vitest run src/components/results/ResultsPanel.correctness.test.tsx` — line renders when present, absent otherwise; `npm run build` 0 errors.

- [ ] 7. GREEN check: full component/App integration still coherent (no new RED).
      Re-run the component layer together to confirm the App→Form→Results wiring is consistent (T-DP9/T-DP10/T-DP11 pass together; the three new testids are ABSENT in default `program` mode; existing `sellnow-endwealth`/`hold-endwealth` numeric text unchanged vs a program-mode baseline — AC-10). If any App.concern1 assertion drifted, fix the wiring (not the assertion).
      Files: (no new source; fixes only if a test reveals a wiring gap)
      Verify: `npx vitest run src/App.concern1.test.tsx src/App.downpayment.test.tsx src/components/forms/FinancialForm.downpayment.test.tsx src/components/results/ResultsPanel.correctness.test.tsx` — all pass.

- [ ] 8. RED→GREEN: Playwright DOM test for the 頭期款 flow.
      **RED** — add `e2e/down-payment-mode.spec.ts` (reuse the `fillBaseline`/`setByLabel`/`num` + `Math.random` determinization helpers from `e2e/loan-basis-selfpay.spec.ts`). **T-DP12 (full flow)**: fill a valid property+financial baseline, click `loan-mode-downpayment`, enter a 頭期款 below the minimum → `loan-downpayment-notice` visible with X/Y text; click 開始分析 → `line-downPaymentCap` present in results and end-wealth testids finite (no `—`/`NaN`); then raise 頭期款 above min → notice disappears and the shown loan shrinks (relative movement, not an MCP-dependent absolute). **T-DP13 (regression)**: default program-mode flow still yields results with `loan-downpayment-input`/`loan-downpayment-notice`/`line-downPaymentCap` ABSENT. Run `npx playwright test e2e/down-payment-mode.spec.ts` and confirm failure (missing testids). Record it.
      **GREEN** — no new source expected (steps 3–6 already provide the testids/behavior); if the e2e surfaces a gap, fix the component/wiring minimally.
      Files: `e2e/down-payment-mode.spec.ts`
      Verify: `npx playwright test e2e/down-payment-mode.spec.ts` — T-DP12 and T-DP13 pass.

- [ ] 9. Full-suite regression gate (strict to-the-cent default preservation + baseline counts).
      Run the whole unit/component suite, the whole e2e suite, lint, and build. Confirm: **(a)** all pre-existing unit tests still pass with identical numbers — this is the strict default-mode (`program`) and `manual`-mode to-the-cent preservation (NFR-1), reinforcing step 2's `toBe` T-DP1; **(b)** unit total = 258 baseline + the new T-DP* tests (count only rises); **(c)** e2e total = 34 baseline + the new spec (count only rises); **(d)** lint still 0 errors and warnings not above the 15 floor; **(e)** build 0 TS errors. If any pre-existing number changed, STOP — it means the new path leaked into program/manual mode; fix the leak (do not edit the baseline test).
      Files: (none — verification only)
      Verify: `npm run build` (0 TS errors) && `npm test` (≥258 pass, 0 fail, existing numbers unchanged) && `npx playwright test` (≥34 pass, 0 fail) && `npm run lint` (0 errors, ≤15 warnings).

---

## Test-list summary (design §13 → steps)

| Test | AC | Layer | Step |
|------|----|-------|------|
| T-DP1 strict default regression (`toBe`) | AC-1 | unit | 2 |
| T-DP2 cap path (live `resolveLoan`) | AC-2 | unit | 2 |
| T-DP3 at/below max | AC-3 | unit | 2 |
| T-DP4 ≥ 買價 → loan 0 | AC-4 | unit | 2 |
| T-DP5 0/neg/NaN, bankMax ≤ price | AC-5 | unit | 2 |
| T-DP5b bankMax > price (load-bearing `min`) | AC-5b | unit | 2 |
| T-DP6 bankMax 0 | AC-6 | unit | 2 |
| T-DP7 鑑價 interaction (live `resolveLoan`) | AC-7 | unit | 2 |
| T-DP8 both end-wealths move | AC-8 | unit | 2 |
| T-DP9 form select/input/readout/notice | AC-9 | component | 4 |
| T-DP10 default-mode DOM absent | AC-10 | component | 6 |
| T-DP11 mode-switch no stale NaN | FR-8 | component | 3 |
| T-DP12 e2e full 頭期款 flow | AC-9/FR-5 | e2e | 8 |
| T-DP13 e2e default-mode regression | AC-10 | e2e | 8 |

## New testids added (design §9)
`loan-mode-downpayment`, `loan-downpayment-input`, `loan-downpayment-readout`, `loan-downpayment-notice`, `line-downPaymentCap`.
