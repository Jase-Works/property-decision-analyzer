# 頭期款 (down-payment) third input mode — down-payment-first loan derivation

The change adds a third `loanInputMode` (`'downPayment'`) so the user can express the mental model they stated verbatim: pick a cash down-payment, borrow the rest, and let the bank's ceiling cap the loan. It introduces one pure helper (`resolveDownPaymentLoan`), widens App/FinancialForm state and the mode selector to three ways, adds a conditional readout + over-max notice in the form, and emits one optional engine-sourced breakdown line (`financial.downPaymentCap`) rendered by ResultsPanel. The bank maximum is reused bit-for-bit from `resolveLoan(...).loanAmount` — no ceiling math is re-derived. The default `program` mode is untouched, so existing numbers are preserved to the cent.

Watch for: nothing blocking. The one design-noted simplification (capped and sub-max loans both feed `resolvedLoan.blendedRate`) is honestly labeled in the notice and breakdown note, is conservative (never understates cost), and avoids a second rate authority — consistent with the §2 "don't re-derive ceiling/blend" constraint. **confirmed**

**Verdict**: APPROVED

## High-level view

The loan ceiling is genuinely reused, not duplicated. `resolveDownPaymentLoan` receives `bankMax` as a parameter and consumes `resolveLoan(...).loanAmount` directly; it contains no appraisal/LTV/cap/blend/revert logic of its own. Both the unit tests (T-DP2/T-DP3/T-DP7) and the form's live readout derive `bankMax` from a real `resolveLoan` call, so a faked ceiling could not pass — this satisfies the single-source-of-truth requirement end to end.

The engine math is unchanged. `resolveLoan` and every `calculate*`/`sellEndWealth`/`holdEndWealth`/`decideRecommendation` function is byte-identical to base. The only engine-side addition is a breakdown line pushed **only** when `downPaymentResolved?.capped === true`; in `program`/`manual` mode `downPaymentResolved` is `undefined`, so no line is pushed and the DOM/numbers are preserved. The resolved `loanAmount` flows through the existing `financialForEngine` path, so both SELL and HOLD end-wealth move with it and the end-wealth identity is intact.

Edge behavior is fully guarded with no division anywhere, so no input produces NaN/Infinity. The `loanAmount = min(wantLoan, bankMax)` is correctly kept load-bearing (not simplified to `max`), guarding the `bankMax > price` case when an LTV override exceeds 100 — pinned by a dedicated test.

Labels are honest: 個人信用 is explicitly not modeled, and every surface stating a bank max carries the "方案/成數/鑑價上限為估算基準，實際核貸另受個人信用等影響" caption. No fabricated credit model.

Verification evidence is present and specific: RED→GREEN TDD per step, counts rose only (258→278 unit, 34→36 e2e), build 0 TS errors, lint held at the 15w/0e floor, Playwright green on real chromium, MCP mocked in unit/component tests.

<details>
<summary>Issues (0)</summary>

No blocking or actionable findings.

</details>

<details>
<summary>Details</summary>

### Ceiling reuse is real, not duplicated

`resolveDownPaymentLoan(purchasePrice, downPaymentInput, bankMax)` takes the ceiling as a parameter and never calls `resolveLoan`. In `App.handleCalculate` the `bankMax` passed in is `resolvedLoan.loanAmount` — the *same* `resolvedLoan` object the function already computes unconditionally for the breakdown — so there is zero extra call and zero divergence risk. The form's live readout (`FinancialForm.tsx`) computes `resolveDownPaymentLoan(purchasePrice, downPaymentWan, resolved.loanAmount)` against its own live `resolveLoan`, keeping readout == analysis result.

The reuse is exercised, not just asserted structurally: T-DP2, T-DP3, and T-DP7 obtain `bankMax` from a live `resolveLoan(1321, '一般貸款', {ltvPct:70, appraisalRatioPct:100})` call (= 924.7) and feed it through the helper; T-DP7 drops the appraisal ratio to 80, confirms `bankMax` falls, and shows the same 頭期款 flips `capped` false→true with a higher `minDownPayment`. This covers the appraisalRatioPct / 額度上限 / blend / revert interaction because all of that is already inside `resolveLoan`'s output. **confirmed**

### No engine-math change — only a new path to loanAmount

`git diff` on `calculator.ts` shows a single addition: a conditional `metaLines.push({ id: 'financial.downPaymentCap', ... })` guarded by `if (dp && dp.capped)`. No arithmetic function is touched. `loanProgram.ts` adds only the new helper; `resolveLoan` is unchanged. The resolved loan reaches the engine through the existing `financialForEngine` construction (`loanAmount: downPaymentResolved.loanAmount`), so SELL and HOLD both consume it and the end-wealth identity is preserved. T-DP8 (unit, via the shared `endWealthsFromLoan` helper) and T-DP8b (App-level, real render) both prove different down-payments produce different SELL **and** HOLD end-wealth. **confirmed**

### Default-mode to-the-cent preservation

T-DP1 asserts `resolveLoan(1321,'一般貸款',{ltvPct:70,appraisalRatioPct:100}).loanAmount` `toBe(924.7)` — a strict equality, present and green per evidence. The cap line is pushed only when `capped`, and `downPaymentResolved` is `undefined` outside downPayment mode, so the breakdown DOM is unchanged in program/manual mode (unit `capped=false → ABSENT` and `undefined → ABSENT`; e2e T-DP13 confirms the three new testids are absent in default mode). Unit counts rose 258→278 with no existing number altered, which is the observable signature of strict preservation. **confirmed**

### Edge handling, load-bearing `min`, no NaN

The helper clamps `price`/`max`/`dp` to finite ≥0 and `dp ≤ price`; `wantLoan = max(0, price−dp)`, `loanAmount = min(wantLoan, max)`, `minDownPayment = max(0, price−max)`. No division exists, so every output is finite for ≥price, ≤0, blank, and NaN inputs (T-DP4/T-DP5/T-DP6 assert `Number.isFinite` across all fields). T-DP5b pins the load-bearing `min`: `resolveDownPaymentLoan(1000, 0, 1200)` returns loan 1000 (not 1200), guarding the `bankMax > price` case from an LTV override >100. Mode-switch stale/NaN is covered by T-DP11, which cycles program→downPayment→manual→downPayment and asserts no readout/end-wealth contains NaN/Infinity. **confirmed**

### Notice states correct X and Y

The over-max notice and the `financial.downPaymentCap` line both state X = `bankMax` (銀行最多可貸) and Y = `minDownPayment` (頭期款至少需準備 = 買價 − X). The breakdown line's `value` is `minDownPayment` and its formula ends in `f(minDownPayment)`, satisfying the existing anti-drift contract (calculator test asserts `lastNumF004(formula) ≈ f1F004(value)` and `formula` contains `= ${formatMoneyBreakdown(396.3)}`). e2e T-DP12 confirms the notice shows both phrases and that raising the down-payment past the minimum removes the notice and shrinks the shown loan. **confirmed**

### Honest labeling

The notice sub-caption and the breakdown line note both state the ceiling is a 方案/成數/鑑價 estimation basis and that actual approval depends on 個人信用/收入/銀行政策. No credit-score model is introduced. Rate handling feeds `resolvedLoan.blendedRate` in both capped and sub-max cases; the design documents this as a conservative simplification (never understates cost) chosen to avoid a second rate authority, and the breakdown note discloses "利率採方案/加權利率（簡化）". **confirmed**

### Scope hygiene

`git diff --name-only` shows no edits to governance, `.env`, secrets, or permissions files. Branch `end-wealth-redesign` has a single new local commit with no upstream tracking (nothing pushed or merged). No test assertion was removed and there is no `.only`/`.skip`; the `endWealthsFromLoan` helper used by T-DP8 is pre-existing (line 77, used by earlier tests). Evidence states lint held at the 15w/0e baseline floor with no new warnings in changed files. **confirmed**

### Verification evidence check

Per instructions I did not re-run the suites; the evidence in `verification.md` is complete (per-step RED→GREEN, AC→test traceability, counts vs baseline, design-fidelity notes). I spot-read the four most load-bearing test files (loanProgram, calculator, App.downpayment, e2e spec) against the diff and the assertions match the claims — no articulable doubt remained that would warrant a narrow re-run. **confirmed**

</details>

<details>
<summary>File map</summary>

- `src/types/index.ts` — add `LoanInputMode` union + `DownPaymentResolved` interface; optional `ScenarioData.downPaymentResolved`.
- `src/utils/loanProgram.ts` — new pure `resolveDownPaymentLoan`; `resolveLoan` unchanged.
- `src/utils/calculator.ts` — one conditional `financial.downPaymentCap` breakdown line (iff capped); no arithmetic change.
- `src/App.tsx` — `downPaymentWan` state, widened `loanInputMode`, 3-way `financialForEngine`, thread `downPaymentResolved`, dep + props.
- `src/components/forms/FinancialForm.tsx` — 3rd selector, 頭期款 block (input/readout/notice), widened 鑑價 gate to program|downPayment, derived disabled 貸款金額/利率.
- `src/components/results/ResultsPanel.tsx` — render `line-downPaymentCap` + include in meta-block guard.
- Tests: `loanProgram.test.ts` (+8), `App.downpayment.test.tsx` (new), `FinancialForm.downpayment.test.tsx` (new), `calculator.test.ts` (+3), `ResultsPanel.correctness.test.tsx` (+2), `e2e/down-payment-mode.spec.ts` (new).

Full diff: `git -C /Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign diff a900f8b`

</details>
