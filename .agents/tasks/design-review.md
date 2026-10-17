# Design Review — 頭期款 (down-payment) 第三輸入模式

- **Reviewed doc**: `.agents/tasks/design.md` (REVISION pass; design self-reports addressing 1 HIGH + 2 MEDIUM + 2 NIT)
- **Worktree**: `property-decision-analyzer/.worktrees/end-wealth-redesign`
- **Reviewer stance**: fresh read, no prior context; every claim about existing source independently verified against the actual files.
- **Verdict**: APPROVED (0 HIGH, 0 MEDIUM; NITs only)

---

## Verified Assumptions (read the source, confirmed true)

1. **`resolveLoan(...).loanAmount` IS the bank ceiling, and the design reuses it rather than re-deriving.** `src/utils/loanProgram.ts` computes `loanBase = min(appraisalValue, price)`, `baseLoanable = loanBase × ltvPct/100`, then cap/blend → `loanAmount`. The design consumes `resolvedLoan.loanAmount` as `bankMax` and never re-implements that math (design §2, §4.1). The new helper `resolveDownPaymentLoan` explicitly does NOT call `resolveLoan`; it takes `bankMax` as a param. No double logic. ✔

2. **`resolveLoan` does NOT clamp `ltvPct ≤ 100`.** Source: `const ltvPct = overrides?.ltvPct ?? effective.defaultLtvPct` — no upper bound. 一般貸款 `loanCapWan: Infinity`. So with `appraisalRatioPct = 100` and `ltvPct > 100`, `bankMax = price × ltvPct/100 > price`. The design's HIGH-1 fix (the load-bearing `min(wantLoan, max)`, AC-5b/T-DP5b) is grounded in real source behavior, not a hypothetical. ✔

3. **AC-2/AC-3 oracle is arithmetically correct.** `resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 })`: price 1321, appraisalValue 1321, loanBase min(1321,1321)=1321, baseLoanable 1321×0.7 = 924.7, cap Infinity ⇒ unblended ⇒ `loanAmount === 924.7`. Design's named fixture (MEDIUM-1 fix) is exact. ✔

4. **Both end-wealths thread off `loanAmount`.** `calculateSellNow` and `calculateHoldAndRent` each compute `initialInvestment = property.purchasePrice − financial.loanAmount`. `sellEndWealth` uses `sellNow.initialInvestment`; `holdEndWealth` back-derives an `initialInvestment` that also moves with `loanAmount` (via `propertyNetAtN`/`remainingLoan`/`totalInterestPaid`). Feeding the capped `loanAmount` through the unchanged `financialForEngine` path moves BOTH SELL and HOLD end-wealth (design FR-5, AC-8). End-wealth identity preserved. ✔

5. **`appendEndWealthAndMetaLines` signature + conditional-push + idempotency exist as described.** It already receives `purchasePrice` and `initialInvestment (= sellNow.initialInvestment)` as explicit params; it reads meta off `scenario.*`; it pushes lines keyed by `id` and dedups via `pushUniqueLines`. The 鑑價基準 line (`appraisalBinding === true`) and 自備款 line (`otherCosts > 0`) are exact precedents for the proposed `financial.downPaymentCap` line (pushed only when `capped`, formula last-number = `f(value)`). No signature change needed — the design's §7.3 claim holds. ✔

6. **`App.handleCalculate` calls `resolveLoan` unconditionally and selects `financialForEngine` with a 2-way ternary (program/manual).** `loanInputMode` state is `'program' | 'manual'`; deps array present; `FinancialForm` already receives `appraisalRatioPct`/`onAppraisalRatioChange`. The design's 3-way widening + new `downPaymentWan` state + deps addition is a faithful, minimal extension. ✔

7. **`FinancialForm.tsx` gates are where the design says.** 鑑價比例 block + its note gated `loanInputMode === 'program'` (~line 273); LTV/利率/cap editor block (~line 219) and `loan-resolved-readout` (~line 306) also `=== 'program'`. Existing testids `loan-mode-program`, `loan-mode-manual`, `loan-appraisal-input`, `loan-resolved-readout` confirmed. The design's exact gate change (widen ONLY the 鑑價 block to `program || downPayment`, leave the other two) is precise and correct. ✔

8. **No-NaN proof holds.** `resolveDownPaymentLoan` (§4.2) has no division; every output is a clamp/subtraction of finite `≥ 0` operands. `price=0`, `bankMax=0`, `NaN`/blank/negative/`≥price` 頭期款 all collapse to finite values. Downstream CAGR/annualized already guard `initialInvestment ≤ 0` and negative base with a sentinel (verified in `annualizedReturnOrSentinel`), so even `loanAmount = price` (→ `initialInvestment = 0`) yields a sentinel, not Infinity/NaN. ✔

9. **個人信用 is documented as NOT modeled.** §8 states the tool models 3 of the 4 user-named drivers (成數/鑑價/方案) and explicitly does NOT fabricate a credit model; every bank-max surface carries the honesty caption. Matches the user's own framing in message 11. ✔

## Unverified / Wrong Assumptions

None. Every source-dependent claim in the design was checked against the actual files and found accurate. The design's §15 self-reported fixes (HIGH-1, MEDIUM-1/2, NIT-1/2) are all substantiated by the current source.

---

## Blocking-condition checklist (task-mandated)

| Blocking condition | Result |
|---|---|
| Engine-math change beyond a new way to arrive at `loanAmount` | **Not triggered** — only a pure helper + 3-way selection; `calculator.ts` arithmetic untouched (the sole edit is a conditional display-only breakdown line). |
| Broken end-wealth identity (loan must thread to BOTH SELL & HOLD) | **Not triggered** — verified both paths derive from `loanAmount` (Verified #4). |
| Stale/NaN state possible on mode switch | **Not triggered** — independent per-mode state, compute-time selection, full input guards (§4.2, §5). |
| Bank-max NOT reusing `resolveLoan` ceiling (double logic) | **Not triggered** — consumes `resolvedLoan.loanAmount`; helper takes `bankMax` as param; NFR-3 requires ≥1 unit + 1 component test to derive it from a LIVE `resolveLoan` call (Verified #1). |
| Missing/wrong over-max notice (must state max X and min down Y = 買價 − X) | **Not triggered** — §6.2 notice + §7.3 engine-sourced line both state X and Y = 買價 − X. |
| Fabricating a credit-score model | **Not triggered** — §8 documents 個人信用 as NOT modeled (Verified #9). |
| Unhandled edges (≥price, ≤0, blank, NaN) or any NaN/Infinity | **Not triggered** — §4.4 table + no-division proof (Verified #8). |
| Default mode not confirmed to preserve numbers to the cent | **Not triggered** — §14/NFR-1: helper runs only in downPayment mode; `downPaymentResolved` undefined otherwise; cap line pushed only when `capped`; strict `toBe` regression. |

No blocking condition applies.

---

## Findings

1. **NIT** — §6.3, source `FinancialForm.tsx` line 337. In `program` mode the disabled 貸款金額 field reads `parseFloat(resolved.loanAmount.toFixed(1))`. The design says downPayment mode should show "the derived `loanAmount`" disabled, but does not name the source expression for that field in downPayment mode. Concrete fix: specify it reads `parseFloat(resolveDownPaymentLoan(purchasePrice, downPaymentWan, resolved.loanAmount).loanAmount.toFixed(1))` (and the rate field reads `parseFloat(resolved.blendedRate.toFixed(3))`), i.e. the same live helper the `loan-downpayment-readout` uses, so the three surfaces stay single-sourced. Does not block implementation (an implementer following the §7.4 "same helper" rule would arrive here naturally).

2. **NIT** — §9 / §7.3: the new `ScenarioData.downPaymentResolved?` field must be populated into `scenarioWithParams` ONLY in downPayment mode (design says so in §7.2's `downPaymentResolved` local, but §7.2's `scenarioWithParams` snippet is elided with "unchanged except it also threads `downPaymentResolved`"). Concrete fix: in `handleCalculate`, add `downPaymentResolved` to the `scenarioWithParams` object literal (value = the `downPaymentResolved` local, which is `undefined` outside downPayment mode). Pinned implicitly by AC-10/T-DP10 (absent in default mode), so low risk.

3. **NIT** — §4.3 rate simplification (blended rate slightly over-states cost for a sub-cap loan below a blended `bankMax`). The design documents this as an intentional conservative simplification and justifies rejecting the alternative (would duplicate blend math, violating §2). Acceptable as designed; no change required. Flagged only so the implementer preserves the §7.3 breakdown note that discloses it.

---

## Verdict rationale

Count of HIGH + MEDIUM findings = 0 ⇒ **APPROVED**. The three findings are NITs (display-wiring precision and one disclosed, justified simplification); none blocks implementation, and none maps to a task blocking condition. The design is internally consistent, grounded in verified source behavior, and unambiguous enough to implement: the bank-max single-source reuse, the load-bearing `min(wantLoan, bankMax)` invariant (correctly NOT assuming `bankMax ≤ price`), the no-NaN guards, the both-paths end-wealth linkage, the honest no-credit-model labeling, and the to-the-cent default-mode preservation are all specified with concrete algorithms, numbered ACs, and a live-`resolveLoan` test requirement that prevents a faked ceiling from passing.
