# Code Review — 貸款基準誠實化（Part A 鑑價比例）+ 自備款/購屋雜費（Part B）

Branch `end-wealth-redesign`, commit `147ae0c` on top of `4d67e9b`. Reviewed against the APPROVED design (`loan-basis-selfpay-design.md`) and plan (`loan-basis-selfpay-plan.md`), with the coder's `verification.md` and `loan-basis-selfpay-verify.log` as evidence. Review done by reading the diff + tests + evidence; I did not re-run the full suites (build + 258 unit + Playwright already logged green by the coder). One narrow spot-check (exports + testid presence) was run.

The change makes the loan basis honest (bank lends on `min(appraisal, price) × LTV`, not `price × LTV`) via a user-adjustable 鑑價比例 that defaults to 100% (exact no-op), and adds a display-only 自備款 = 頭期款 + 雜費 line. Both new breakdown lines are pushed only when the user deviates from defaults, so default state reproduces current numbers and DOM to the cent.

**Watch for:** the Playwright pass-count line (claimed 34) is not explicitly captured in the verify log tail — only the `show-report` footer is logged (confirmed-minor; build + 258 unit/component are concretely logged green, the E2E spec file exists with 7 well-formed tests, and the correctness guarantees live in the engine/component layers which ARE fully logged). No other concerns.

**Verdict**: APPROVED

## High-level view

Part A is implemented at the single source of truth (`resolveLoan`): an appraisal floor `loanBase = min(price × ratio/100, price)` is applied *before* LTV, and the general top-up in the blend path uses `loanBase` rather than `price`, so cap/blend/applicability-revert all operate on the floored base. Because the engine consumes `financial.loanAmount` unchanged, the floor automatically propagates to 頭期款 and to both SELL and HOLD end-wealth with zero arithmetic change in `calculateSellNow`/`calculateHoldAndRent` — the lowest-regression-risk path. Guards map NaN/undefined→100 (safe no-op) and ≤0→0 (borrow nothing, 頭期款 = price), deliberately asymmetric and both covered by explicit-value tests.

Part B is display-only by deliberate, documented decision: fees are a sunk cost relative to the forward sell-vs-hold comparison. The code never reads `otherPurchaseCostsWan` into any end-wealth / recommendation / CAGR / break-even path; it only builds a `financial.selfPay` breakdown line. The component test asserts strict `toBe` equality of all six forward outputs across fees 0→50 — a genuine no-double-count / no-hidden-sunk-cost guarantee, not just a label.

Both new lines are engine-sourced (formula numbers interpolated from engine locals via `f()`), gated on deviation from default (`appraisalBinding===true` / `otherCosts>0`), and rendered purely by ResultsPanel from the SELL card. Defaults keep the existing 242 unit + 27 E2E green with no test weakened, and both new testids are asserted ABSENT at default. Honest labels (L1 bank-takes-lower, L2 user-assumption, L3 sunk-cost) are verbatim and L1 renders only in program mode where the input exists (no inert control, no label pointing at a missing control).

<details>
<summary>Issues (1)</summary>

1. **Playwright count not in log (non-blocking)** — the verify log tail shows the Playwright `show-report` footer but not an explicit "34 passed" line; the E2E spec and webServer config are present and correct, and the correctness-bearing engine/component layers are fully logged green. No action required to approve; a fuller log capture would be nice-to-have.

</details>

<details>
<summary>Details</summary>

### Part A — appraisal floor in `resolveLoan` (single source of truth)

`src/utils/loanProgram.ts`: after `const price = Math.max(0, purchasePrice)`, the raw ratio is resolved with `rawRatio === undefined || !Number.isFinite(rawRatio) ? 100 : Math.min(100, Math.max(0, rawRatio))`, then `appraisalValue = price*ratio/100`, `loanBase = Math.min(appraisalValue, price)`, `appraisalBinding = ratio < 100 && appraisalValue < price`. `baseLoanable` changes from `(price*ltvPct)/100` to `(loanBase*ltvPct)/100` — floor before LTV, exactly as designed. The blend top-up line changes `(price*general.defaultLtvPct)/100 - cap` to use `loanBase`, keeping the floor consistent in the top-up segment. `initialInvestment = price - loanAmount` is untouched (confirmed at L159), so 頭期款 stays anchored to the contract price and rises as the loan falls.

Behavioral confirmation that the floor genuinely lowers loan / raises 頭期款 / moves both paths and is a no-op at 100%: engine test T-A2 asserts `loanBase === price*0.8`, `loanAmount === loanBase*0.7`, `appraisalBinding === true`, and `initialInvestment` strictly greater than the ratio-100 case. T-A1 asserts strict `toBe` equality of loanAmount/initialInvestment/blendedRate between `{}` and `{appraisalRatioPct:100}` on both a plain fixture and a blend-triggering 新青安 1600 fixture — the to-the-cent no-op authority. Component T-A6 constructs the analysis the same way `App.handleCalculate` does (resolveLoan → `financial.loanAmount` + `scenario.resolvedLoan`) and asserts BOTH `sellEndWealth.endWealth` and `holdEndWealth.endWealth` (and both `totalReturn`s) move at ratio 80 with 頭期款 up — the two-path end-wealth movement is proven on the real engine path.

Cap/blend/revert still respected: T-A3 (新青安 1600, ratio 90) verifies the cap binds on the floored `baseLoanable` and the general top-up is computed from `loanBase`, with an explicit `baseLoanable > 1000` sanity assert that the fixture truly hits the cap. T-A4 (selfUseOnly 新青安 + 商業用 profile + ratio 80) verifies `applicabilityReverted === true`, `appliedProgram === 一般貸款`, and the floor applied on the reverted 一般貸款 base.

Guards (no NaN/Infinity, explicit value map): T-A5 covers NaN/undefined → strict-equal to `{}` with `appraisalRatioPct===100`/`appraisalBinding===false`; {-5, 0} → `loanAmount===0`, `initialInvestment===PURCHASE_PRICE` (strict), finite rate; `0.0001` → all finite, loan ≥ 0, 頭期款 ≤ price; `150` → clamp to 100 no-op. The asymmetry (NaN→100 vs negative→0) matches FR-A7 and is intentional.

### Part B — self-pay line is display-only, no sunk-cost leakage

`src/utils/calculator.ts`: `appendEndWealthAndMetaLines` gains three explicit params `purchasePrice`, `initialInvestment`, `otherCosts`, passed from `calculateAnalysis` as `property.purchasePrice, sellNow.initialInvestment, financial.otherPurchaseCostsWan ?? 0`. The NIT-1 constraint (initialInvestment must be `sellNow.initialInvestment`, not `holdEW.initialInvestment`) is honored both in the call site and an inline comment. `selfPay = initialInvestment + otherCosts` is computed locally and pushed only when `otherCosts > 0`.

The decision soundness — no silent sunk cost, no double-count in the forward comparison — is proven by component T-B2: toggling fees 0→50 leaves `sellEndWealth.endWealth`, `holdEndWealth.endWealth`, both `totalReturn`s, both `annualizedReturn`s, `recommendation`, `breakEvenYears`, and `sellNow.initialInvestment` all strictly equal (`toBe`). Fees touch nothing but the display line. T-B1 asserts `selfPay.value === sellNow.initialInvestment + otherCosts` and the formula is `頭期款 … + 其他購屋雜費 … = …`; T-B3 asserts the note is the L3 sunk-cost label verbatim. The exclusion is both labeled and test-enforced.

### Breakdown lines are engine-sourced and gated on deviation

Both `financial.appraisalBasis` (push iff `appraisalBinding===true`) and `financial.selfPay` (push iff `otherCosts>0`) interpolate their formula numbers from engine locals via `f()`; the last formula number equals `f(line.value)`. Anti-drift test T-D1 runs with ratio 80 AND otherCosts 50 (so both lines exist), parses the last number of each formula, and asserts it matches `formatMoneyBreakdown(line.value)`. This extends the existing per-line anti-drift contract to the two new lines.

### No regression; defaults reproduce baseline to the cent

Default push rule (lines absent unless the user deviates) keeps DOM row count stable. T-A7 asserts the existing oracle (`sellnow-total` `-0.9`, `hold-total` `266.4`) is unchanged AND `queryByTestId('line-appraisalBasis')` / `line-selfPay` are both `null` at default. E2E E-A1 asserts the same ABSENT contract with `toHaveCount(0)`. The coder reports (and the log confirms) 258 unit/component passed = 242 baseline + 16 new, with no baseline test modified — consistent with the single-push rule meaning no OLD-behavior test needed updating. T-A8 is a typed-liquidity × ratio-80 smoke test asserting both end-wealths finite and a recommendation produced, confirming the floor and typed-liquidity discount coexist without NaN/Infinity.

### UI wiring: no inert control, readout == analysis

`src/App.tsx` adds `appraisalRatioPct` state (default 100), folds it into `effectiveOverrides` used for BOTH `resolveLoan` and `scenarioWithParams.loanOverrides`, and adds it to the `useCallback` deps array (so recompute triggers on change). `FinancialForm` recomputes its readout with the same `{...loanOverrides, appraisalRatioPct}`, keeping readout == analysis. The 鑑價比例 input and the L1/L2 label block render only inside `loanInputMode === 'program'`, so manual mode shows no inert control and the L1 sentence ("可調整下方鑑價比例") never points at a missing input. E2E E-A5 confirms both input and note disappear in manual mode; E-A4 confirms L1 fragment + "使用者假設" visible in program mode. The onChange guards non-finite → 100. The 雜費 input is mode-independent (correct, since it is display-only and not loan-mode-specific) and flows through the existing `handleChange` → `financialForEngine` spread.

### Constraints

No edits to `.kiro/steering/governance/**`, `.env`, `.env.local`, or secrets (`git diff --name-only` grep = NONE TOUCHED). Nothing merged or pushed — `git branch --contains HEAD` shows only `end-wealth-redesign`. Uncommitted working-tree changes are task artifacts only (`design-review.json/md`, `playwright-report/index.html`), no source. MCP stays mocked in unit/component; E2E uses the App fallback market path with determinized `Math.random`, asserting relative movement / DOM contract rather than MCP-dependent absolutes — the honest and correct choice for this suite.

</details>

<details>
<summary>Files changed</summary>

- `src/types/index.ts` — `LoanOverrides += appraisalRatioPct?`; `ResolvedLoan += 4 telemetry fields`; `FinancialData += otherPurchaseCostsWan?` (display-only doc).
- `src/utils/loanProgram.ts` — appraisal floor before LTV; blend top-up uses `loanBase`; 4 telemetry fields returned; guards.
- `src/utils/calculator.ts` — `appendEndWealthAndMetaLines` +3 params; push appraisalBasis (gated appraisalBinding) + selfPay (gated otherCosts>0), engine-sourced.
- `src/App.tsx` — appraisalRatioPct state + effectiveOverrides + deps + props.
- `src/components/forms/FinancialForm.tsx` — 鑑價比例 input + L1/L2 (program only); 雜費 input; readout uses merged overrides.
- `src/components/results/ResultsPanel.tsx` — pure render of the two new lines from SELL card.
- `src/utils/loanProgram.test.ts` — T-A1..T-A5 (engine).
- `src/components/results/ResultsPanel.correctness.test.tsx` — T-A6..T-D1 (component).
- `e2e/loan-basis-selfpay.spec.ts` — E-A1..E-B2 (DOM contract, real chromium).

Full diff: `git -C <worktree> diff HEAD~1`.

</details>
