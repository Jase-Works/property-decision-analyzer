# Implementation Summary — 房屋狀態（成屋 / 預售屋）貸款模型修正

**Worktree**: `property-decision-analyzer/.worktrees/end-wealth-redesign` (branch `end-wealth-redesign`)
**Base HEAD**: `4e9815d`
**Design**: `.agents/tasks/design.md` (reviewer-APPROVED, `.agents/tasks/design-review.md`)
**Date**: 2026-10-18

---

## 1. The model (what changed and why)

The previous code implemented a **wrong** 頭期款 formula:

```
bankMax    = resolveLoan(買價,…).loanAmount   // = 買價 × LTV
loanAmount = min(買價 − 頭期款, bankMax)       // ← LTV ceiling on FULL PRICE
```

For the user's confirmed oracle (買價 1321, 頭期款 321, LTV 70%) this yields `min(1000, 924.7) = 924.7`,
but the user's confirmed answer is **銀行貸款 = 700**. The LTV must multiply the **remainder after 頭期款**
(買價 − 頭期款), not the full 買價. This was corrected and the old mode/formula removed.

The 3-way 貸款輸入模式 (`program | manual | downPayment`) was reframed into an orthogonal
**房屋狀態 toggle `houseStatus: 'resale' | 'presale'`** (plus the retained `program | manual` input mode).

## 2. The two formulas (both via the single ceiling source `resolveLoan`)

The ceiling pipeline (程式方案 / 鑑價 floor / appraisalRatioPct / 額度上限 cap / 混合 blend /
適用性回退) lives **only** in `resolveLoan`. The feature changes **only the basis price `P`** fed in:

- **成屋 (resale, DEFAULT)**: `P = 買價`
  `bankLoan = resolveLoan(買價,…).loanAmount = 買價 × LTV`; `自備款 = 買價 − bankLoan`.
  This is **bit-identical to today's `program` behavior** (strict `toBe` regression, §5).
- **預售屋 (presale, NEW)**: `P = max(0, 買價 − 頭期款)` (貸款母數)
  `bankLoan = resolveLoan(買價 − 頭期款,…).loanAmount = (買價 − 頭期款) × LTV`;
  `自備款 = 貸款母數 − bankLoan = (買價 − 頭期款) × (1 − LTV)`;
  `今日總現金 = 頭期款 + 自備款 = 買價 − bankLoan`.

Re-calling `resolveLoan` on the 母數 basis (NOT scaling its output) keeps the 鑑價 floor / cap / blend
non-linearities correct on the 母數. The pure helper `resolvePresaleFunding` does **no ceiling math** —
only guarded subtractions (no division → no NaN/Infinity), including the load-bearing
`min(bankLoan, loanBasis)` clamp (LTV>100 case).

## 3. Identity (end-wealth engine UNCHANGED)

`initialInvestment = 買價 − financial.loanAmount` is derived in `calculator.ts` at the SELL site
(~:358) and HOLD site (~:608) — untouched. Only *how `loanAmount` is derived at t0* changed.
- 成屋: `initialInvestment = 買價 − 買價×LTV = 自備款`.
- 預售屋: `initialInvestment = 買價 − bankLoan = 頭期款 + 自備款 = totalCashNow`.
So the 預售屋 loan drives **both** `sellEndWealth` and `holdEndWealth` exactly as the 成屋 loan does
today, with zero engine-arithmetic change.

## 4. Authoritative oracles (passing, exact)

- **Oracle A** — 預售屋 買價 1321, 頭期款 321, LTV 70%, 鑑價 100% →
  貸款母數 **1000**, 銀行貸款 **700**, 自備款 **300**, 總現金 **621**.
  (`loanProgram.test.ts` T-P2, LIVE `resolveLoan(1000,…) === 700`.)
- **Oracle B** — 預售屋 買價 1321, 頭期款 121, LTV 70% →
  貸款母數 **1200**, 銀行貸款 **840**, 自備款 **360**, 總現金 **481**.
  (`loanProgram.test.ts` T-P3, LIVE `resolveLoan(1200,…) === 840`.)
  (總現金 481 is the derived internally-consistent completion of the task-pinned 自備款 360:
  `1321 − 840 = 121 + 360 = 481`.)

## 5. 成屋 / default reproduces baseline TO THE CENT

Confirmed by strict `toBe` regression (`calculator.test.ts` → `RESALE/DEFAULT — strict to-the-cent
regression`): 成屋 `loanAmount === resolveLoan(買價,…).loanAmount === 924.7`,
`blendedRate === 2.2`, `initialInvestment === 1321 − 924.7` (all `toBe`). Plus `loanProgram.test.ts`
T-P1 `toBe(924.7)`, and the full pre-existing 成屋/program suites remain green. `presaleFunding` and
the `financial.presaleFunding` line are emitted **only** in 預售屋; `loanBasisPrice` defaults to 買價
in 成屋 (鑑價基準 line unchanged). The entire pre-existing 278-test suite that exercises 成屋/program
numbers still passes unchanged.

## 6. Files / functions / types / testids changed

| File | Change |
|------|--------|
| `src/types/index.ts` | `LoanInputMode` drop `'downPayment'`; **add** `HouseStatus`, `PresaleFunding`; **remove** `DownPaymentResolved`; `ScenarioData`: `downPaymentResolved?` → `presaleFunding?` + add `loanBasisPrice?`. |
| `src/utils/loanProgram.ts` | **Remove** `resolveDownPaymentLoan`; **add** pure `resolvePresaleFunding(purchasePrice, downPaymentInput, bankLoan)`. `resolveLoan` unchanged (reused with 母數 basis). |
| `src/App.tsx` | Drop `downPayment` from mode; add `houseStatus` state; compute `loanBasisPrice`; call `resolveLoan` on the basis; 2-way `financialForEngine` + optional `presaleFunding`; thread `presaleFunding` + `loanBasisPrice`; deps add `houseStatus`; new props to `FinancialForm`; import `resolvePresaleFunding`. |
| `src/components/forms/FinancialForm.tsx` | New props `houseStatus`/`onHouseStatusChange`; drop 3rd mode button; add 房屋狀態 2-button toggle; 預售屋 頭期款 block gated `program && presale`; 鑑價 gate simplified to `program`; disabled 貸款金額/利率 fields rewritten (`displayResolved` on 母數 basis in 預售屋); readouts single-sourced via `resolveLoan(母數,…)` + `resolvePresaleFunding`. |
| `src/utils/calculator.ts` | `appendEndWealthAndMetaLines`: replace `financial.downPaymentCap` block with `financial.presaleFunding` (push iff 預售屋); thread optional `loanBasisPrice` (default `purchasePrice`) for 鑑價基準 line's 基準 slot. No arithmetic / end-wealth change. |
| `src/components/results/ResultsPanel.tsx` | `downPaymentCapLine`/`line-downPaymentCap` → `presaleFundingLine`/`line-presaleFunding`. |

**Testids** — removed: `loan-mode-downpayment`, `loan-downpayment-readout`, `loan-downpayment-notice`,
`line-downPaymentCap`. Added: `house-status-resale`, `house-status-presale`, `loan-presale-readout`,
`loan-presale-credit-note`, `line-presaleFunding`. Kept: `loan-downpayment-input` (now the 預售屋 頭期款
field), `loan-mode-program`, `loan-mode-manual`, `loan-appraisal-input`, `loan-resolved-readout`.

## 7. Tests changed — which OLD tests were replaced and WHY

The old tests encoded the **wrong** `min(買價−頭期款, 買價×LTV)` oracle (e.g. 頭期款 200 → loan 924.7),
which contradicts the user's confirmed model (買價 1321, 頭期款 321 → 700, not 924.7). Per Debug Policy
§8.2 (test wrong / code being corrected → fix test with justification) and the authoritative-request
precedence rule, these were rewritten to assert the user's confirmed 母數-basis oracles. This is NOT
deleting a test to pass — the rewritten tests assert the user's authoritative numbers.

| File | Old block (removed) | New block (added) |
|------|---------------------|-------------------|
| `src/utils/loanProgram.test.ts` | `DOWN-PAYMENT — resolveDownPaymentLoan` (T-DP1..T-DP8, 8 tests, old oracle) | `PRESALE — resolvePresaleFunding` (T-P1..T-P10, 10 tests, LIVE `resolveLoan` on 母數) |
| `src/utils/calculator.test.ts` | `DOWN-PAYMENT — financial.downPaymentCap` (2 tests) | `PRESALE — financial.presaleFunding` (2 tests) + **new** `RESALE/DEFAULT — strict to-the-cent regression` (4 tests) |
| `src/components/results/ResultsPanel.correctness.test.tsx` | T-DP10a/b (2 tests) | T-P10a/b presale (2 tests) |
| `src/components/forms/FinancialForm.downpayment.test.tsx` | 頭期款 mode toggle/readout/notice (4 tests) | 房屋狀態 toggle / 預售屋 readout / 成屋 absence / credit note (5 tests) |
| `src/App.downpayment.test.tsx` | T-DP11/T-DP8b (2 tests) | T-P11..T-P14 (4 tests: stale/NaN, both-end-wealth movement, App-level readout oracle, 成屋 absence) |
| `e2e/down-payment-mode.spec.ts` | T-DP12/T-DP13 (2 tests, old testids) | T-P15/T-P16 (2 tests: presale flow + 成屋 absence, real chromium) |

Coverage of the mandated gates: two oracles (T-P2/T-P3, strict `toBe`); 成屋 = 買價×LTV with 自備款 =
買價−loan (RESALE/DEFAULT block + T-P1/T-P10); strict to-the-cent 成屋 regression (RESALE/DEFAULT,
`toBe`); 預售屋 loan drives BOTH SELL & HOLD (T-P9 helper, T-P12 App); appraisalRatioPct<100 lowers
ceiling in BOTH bases (T-P6, LIVE); edge guards 頭期款≥買價 / ≤0 / blank / NaN / LTV>100 / bankLoan 0
(T-P4/T-P5/T-P7/T-P8); no stale state on mode/status switch (T-P11); Playwright DOM toggle (T-P15/T-P16).

## 8. Honesty labels

- 預售屋 readout formula per mode; `loan-presale-credit-note` + the `financial.presaleFunding` note state
  個人信用 / 償債能力 is **NOT modeled** (LTV ceiling is the proxy).
- No 換約轉手, no time-axis (both out of scope per design).

## 9. Final gate results

| Gate | Command | Baseline | Result |
|------|---------|----------|--------|
| Build (TS) | `npm run build` (`tsc -b && vite build`) | 0 TS errors | **0 TS errors** ✅ (built ~181ms, 2494 modules; pre-existing chunk-size warning only) |
| Unit/component | `npm test` (`vitest run`) | 278 passing | **285 passed / 285** ✅ (11 files; 278 baseline − 18 replaced wrong-mode + 23 new = 283 − 2 consolidated → 285 net; all green) |
| Lint | `npm run lint` (`oxlint`) | clean (warnings only) | **0 errors** ✅ — no NEW warning *category* in changed files (App.tsx/FinancialForm.tsx warnings are the same pre-existing effect/deps ones, line numbers shifted by inserted code) |
| E2E | `npx playwright test` | 36 passing | **36 passed / 36** ✅ (real chromium, 15.4s) |

## 10. Anything not fully verified / caveats

- The 4th RESALE/DEFAULT regression test compares two *independent full-pipeline* `calculateAnalysis`
  runs (default vs explicit `loanBasisPrice=買價`) on `endWealth` with `toBeCloseTo(…, 6)` rather than
  `toBe`: the engine exhibits ~1e-8 relative floating-point noise between two identical-input full-pipeline
  runs (pre-existing, unrelated to this change; this feature touches **no** arithmetic). The to-the-cent
  guarantees that matter (成屋 `loanAmount`/`initialInvestment`/`blendedRate`) are asserted with strict
  `toBe`. 6-dp closeness is far tighter than cent precision.
- e2e asserts DOM contracts + relative movement (not MCP-dependent absolute values), because the e2e
  environment has no live FUNRAISE (market price uses the App fallback, deterministically seeded) — the
  exact numeric oracles are proven at the unit/component layer with LIVE `resolveLoan`.
