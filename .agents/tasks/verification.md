# Verification — 頭期款（down-payment）第三輸入模式

**Date:** 2026-10-18
**Branch:** end-wealth-redesign (base a900f8b)
**Worktree:** `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign`
**Iteration:** first iteration (no `code-review.json` present → implemented from plan via RED→GREEN TDD)

---

## 1. Verification commands & results (final run)

| Check | Command | Result |
|-------|---------|--------|
| Build (incl. typecheck `tsc -b && vite build`) | `npm run build` | **PASS — 0 TS errors**, vite build OK (2494 modules). Chunk-size warning informational only. |
| Unit/component tests | `npm test` (`vitest run`) | **PASS — 278 passed / 278** (11 files). Baseline 258 preserved + 20 new T-DP* tests. 0 failed. |
| Lint | `npm run lint` (`oxlint`) | **PASS — exit 0; 15 warnings, 0 errors.** = baseline floor (15/0). No NEW warnings in changed files (App.tsx / FinancialForm.tsx warnings are pre-existing set-state-in-effect / exhaustive-deps on the smart-defaults effect). |
| E2E | `npx playwright test` | **PASS — 36 passed / 36** (real chromium). Baseline 34 preserved + 2 new (down-payment-mode). |

### Counts vs baseline (`baseline.md`)

| Suite | Baseline | After feature | Delta |
|-------|----------|---------------|-------|
| Unit | 258 | 278 | +20 (new T-DP*; existing numbers unchanged → strict default-mode preservation) |
| E2E | 34 | 36 | +2 (T-DP12/T-DP13) |
| TS errors | 0 | 0 | 0 |
| Lint warnings / errors | 15 / 0 | 15 / 0 | 0 / 0 |

Counts only rose; no pre-existing unit/e2e number changed → NFR-1 (to-the-cent default/manual preservation) holds.

---

## 2. TDD evidence (RED → GREEN per step)

| Step | Layer | RED evidence (observed failure) | GREEN result |
|------|-------|---------------------------------|--------------|
| 1 | types | n/a (types only) | `npm run build` 0 errors |
| 2 | unit `loanProgram.test.ts` | `TypeError: resolveDownPaymentLoan is not a function` — 8 new T-DP1..T-DP8 failed; 28 existing passed | After adding pure `resolveDownPaymentLoan`: **36 passed**. (Float note: `downPayment`/`minDownPayment` are `price − loanAmount` / `price − max`; IEEE754 tail `396.29999…` → asserted with `toBeCloseTo(396.3, 6)` matching the file's existing convention for subtraction-derived values; `loanAmount`/`wantLoan` exact via `toBe`.) |
| 3 | component `App.downpayment.test.tsx` | `Unable to find … loan-mode-downpayment` — 2 tests failed (T-DP11 mode-switch, T-DP8b App linkage) | After App.tsx 3-way wiring + FinancialForm UI: **2 passed** |
| 4 | component `FinancialForm.downpayment.test.tsx` | driven by step-3 RED (selector/block absent) | **4 passed** (T-DP9a select / T-DP9b readout w/ LIVE resolveLoan bankMax 924.7 / T-DP9c notice X+Y + unrounded invariant / T-DP9d notice hidden) |
| 5 | unit `calculator.test.ts` | `expect(line).toBeDefined()` failed — `financial.downPaymentCap` absent when capped | After push in `appendEndWealthAndMetaLines` (only when `downPaymentResolved.capped`): **3 passed** (present+anti-drift when capped; absent when !capped; absent when undefined) |
| 6 | component `ResultsPanel.correctness.test.tsx` | `Unable to find … line-downPaymentCap` — T-DP10a failed | After ResultsPanel render row + guard: **T-DP10a/b passed** |
| 7 | integration | n/a (GREEN check) | 4 component/App files run together: **40 passed** |
| 8 | e2e `down-payment-mode.spec.ts` | (source from steps 3–6 already present) | **T-DP12 + T-DP13 passed** (chromium) |
| 9 | full-suite gate | — | build 0 TS / unit 278 / e2e 36 / lint 15w·0e |

RED outputs were observed live in-session before each GREEN (per `.kiro` testing policy §2.1).

---

## 3. AC → Test traceability

| AC | Test (file :: name) | Status |
|----|---------------------|--------|
| AC-1 strict default regression | loanProgram.test.ts :: T-DP1 (`resolveLoan(...).loanAmount` `toBe(924.7)`) + full existing suite unchanged | PASS |
| AC-2 cap path (LIVE resolveLoan) | loanProgram.test.ts :: T-DP2 | PASS |
| AC-3 at/below max | loanProgram.test.ts :: T-DP3 | PASS |
| AC-4 ≥ 買價 → loan 0 | loanProgram.test.ts :: T-DP4 | PASS |
| AC-5 0/neg/NaN, bankMax ≤ price | loanProgram.test.ts :: T-DP5 | PASS |
| AC-5b bankMax > price (load-bearing `min`) | loanProgram.test.ts :: T-DP5b (`resolveDownPaymentLoan(1000,0,1200) → 1000`) | PASS |
| AC-6 bankMax 0 | loanProgram.test.ts :: T-DP6 | PASS |
| AC-7 鑑價 interaction (LIVE) | loanProgram.test.ts :: T-DP7 | PASS |
| AC-8 both end-wealths move | loanProgram.test.ts :: T-DP8 + App.downpayment.test.tsx :: T-DP8b | PASS |
| AC-9 form select/input/readout/notice | FinancialForm.downpayment.test.tsx :: T-DP9a–d | PASS |
| AC-10 default-mode DOM absent | ResultsPanel.correctness.test.tsx :: T-DP10b + e2e T-DP13 | PASS |
| FR-8 mode-switch no stale NaN | App.downpayment.test.tsx :: T-DP11 | PASS |
| FR-9 engine-sourced cap line (anti-drift) | calculator.test.ts :: DOWN-PAYMENT cap-line block | PASS |
| e2e full flow | down-payment-mode.spec.ts :: T-DP12 | PASS |
| e2e default regression | down-payment-mode.spec.ts :: T-DP13 | PASS |

---

## 4. Design-fidelity notes

- **Ceiling reuse (§2 / NFR-3):** `resolveDownPaymentLoan` takes `bankMax` as a param and never re-derives it; `bankMax = resolveLoan(...).loanAmount`. T-DP2/T-DP3/T-DP7 (unit) and T-DP9b/c (component, form's own LIVE `resolveLoan`) exercise the live ceiling end-to-end — a faked ceiling cannot pass.
- **No engine-math change:** the only engine-side addition is a conditional `financial.downPaymentCap` breakdown line pushed **only** when `downPaymentResolved?.capped === true`; `undefined` in program/manual mode → DOM/number preservation. `resolveLoan` and all `calculate*`/end-wealth functions untouched.
- **Honest labeling (§8):** 個人信用 is NOT modeled; notice + cap-line note state the program/LTV/鑑價 ceiling is the proxy max and that actual approval depends on credit/income/bank policy. No fabricated credit model.
- **Rate (§4.3):** downPayment mode always feeds `resolvedLoan.blendedRate` (capped and non-capped), avoiding a second rate authority.
- **Load-bearing `min` (§4.4 / AC-5b):** `loanAmount = min(wantLoan, bankMax)` kept (NOT simplified to `max`), guarding against `bankMax > price` (LTV override > 100).
- **Rounding display-only (MEDIUM-2):** engine consumes unrounded helper outputs; `.toFixed`/`f()` are presentation; T-DP9c asserts the unrounded invariant `minDownPayment === price − bankMax`.

---

## 5. Files changed

- `src/types/index.ts` — add `LoanInputMode`, `DownPaymentResolved`, optional `ScenarioData.downPaymentResolved`.
- `src/utils/loanProgram.ts` — add pure `resolveDownPaymentLoan` (no change to `resolveLoan`).
- `src/App.tsx` — `downPaymentWan` state, widened `loanInputMode`, 3-way `financialForEngine`, thread `downPaymentResolved`, deps, new props.
- `src/components/forms/FinancialForm.tsx` — 3rd selector, 頭期款 block (input/readout/notice), widened 鑑價 gate to program|downPayment, shared 貸款金額/利率 disabled+derived in downPayment.
- `src/utils/calculator.ts` — push `financial.downPaymentCap` line iff capped (anti-drift; no arithmetic change).
- `src/components/results/ResultsPanel.tsx` — render `line-downPaymentCap`.
- Tests: `loanProgram.test.ts` (+8), `App.downpayment.test.tsx` (new, +2), `FinancialForm.downpayment.test.tsx` (new, +4), `calculator.test.ts` (+3), `ResultsPanel.correctness.test.tsx` (+2), `e2e/down-payment-mode.spec.ts` (new, +2).

New testids: `loan-mode-downpayment`, `loan-downpayment-input`, `loan-downpayment-readout`, `loan-downpayment-notice`, `line-downPaymentCap`.
