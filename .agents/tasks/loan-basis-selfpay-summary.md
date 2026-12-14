# Loan-Basis / 自備款 — Final Summary (Part A + Part B)

**Branch**: `end-wealth-redesign` (worktree) — STOPPED on branch for user review. Nothing merged, pushed, or deleted.
**Feature commit**: `147ae0c feat(loan): 鑑價基準誠實化(Part A)+自備款/購屋雜費(Part B)`
**Design**: `loan-basis-selfpay-design.md` (APPROVED, design-review verdict = APPROVED, 2 non-blocking NITs addressed inline)
**Code review**: `code-review.md` / `review.json` verdict = APPROVED (1 non-blocking note)

---

## What was added

### Part A — 鑑價基準誠實化 (honest appraisal basis)
The old model computed the loan amount as `price × LTV`, silently assuming the bank appraises the
property at the full transaction price. In practice banks lend against **min(appraisal, price) × LTV**,
and the appraisal is usually **lower** than the transaction price, so the real 頭期款 (down payment)
is **higher** than the tool previously implied.

- **New OPTIONAL input** `鑑價比例 (%)` — default **100** (program/方案 mode only).
- When ratio < 100: `appraisalValue = price × ratio%`, then `loanBase = min(appraisalValue, price)`
  (the appraisal **floor is applied BEFORE LTV**), and `baseLoanable = loanBase × LTV`.
- The floored `loanBase` is also used for the **cap/blend/revert** segments (新青安 cap, general
  top-up), so the appraisal floor stays consistent across the whole loan-program path.
- Threaded end-to-end: `resolveLoan → loanAmount → 頭期款 (initialInvestment) → BOTH sell-now and
  hold end-wealth`. A lower loanable base raises the down payment, raises initial investment, and
  moves both end-wealth figures in the correct direction.
- **Guards** (no NaN/Infinity): `NaN/undefined → 100`, `≤ 0 → 0` (borrow 0, 頭期款 = price),
  `> 100 → clamp 100`.
- **Engine-sourced breakdown line** `line-appraisalBasis` (anti-drift) is pushed **only** when
  `appraisalBinding === true` (ratio < 100 AND appraisal < price). At default it is ABSENT.

### Part B — 自備款 + 其他購屋雜費 (self-pay + other purchase costs)
- **New OPTIONAL input** `其他購屋雜費 (萬元)` — default **0** (仲介費/代書費/契稅等).
- **Display-only sunk-cost line** `line-selfPay`: `自備款 = 頭期款 + 雜費`.
- Explicitly **excluded from the forward sell-vs-hold comparison** — it does not enter either
  end-wealth, the CAGR denominator, or any identity. Decision rationale below.
- Pushed **only** when `otherCosts > 0`; at default (0) it is ABSENT.

---

## Files / functions / tests touched

| File | Change |
|------|--------|
| `src/utils/loanProgram.ts` | `resolveLoan()` — appraisal floor `min(appraisalValue, price)` before LTV; floor applied to cap/blend/general top-up; 4 new `ResolvedLoan` telemetry fields (`appraisalRatioPct`, `appraisalValue`, `loanBase`, `appraisalBinding`) |
| `src/utils/calculator.ts` | `appendEndWealthAndMetaLines()` — takes `purchasePrice`, `initialInvestment` (= **sellNow.initialInvestment**, NIT-1), `otherCosts`; pushes `financial.appraisalBasis` (binding-only) and `financial.selfPay` (otherCosts>0 only) as engine-sourced lines |
| `src/types/index.ts` | `ResolvedLoan` telemetry fields; `otherPurchaseCostsWan` on financial input; `appraisalRatioPct` in loan overrides |
| `src/components/forms/FinancialForm.tsx` | 鑑價比例 input (program mode only) + L1 honest note + L2「使用者假設」caption; 其他購屋雜費 input + sunk-cost caption; readout uses the same overrides as analysis (readout == result) |
| `src/components/results/ResultsPanel.tsx` | Render `line-appraisalBasis` / `line-selfPay` (pure render of engine lines; anti-drift) |
| `src/utils/loanProgram.test.ts` | T-A1 strict `toBe` no-op (default + blend path), T-A2 floor, T-A3 cap/blend, T-A4 revert, guard tests (+9 engine tests) |
| `src/components/results/ResultsPanel.correctness.test.tsx` | T-A6 ratio 100→80 direction, **T-A7 default oracle-unchanged + lines ABSENT**, T-A8 typed-liquidity smoke, T-B1 自備款=頭期款+雜費, T-B2 display-only (+7 component tests) |
| `e2e/loan-basis-selfpay.spec.ts` | 7 real-chromium DOM-contract tests (E-A1..E-A5, E-B1, E-B2) |

---

## Fee-treatment decision + documented rationale

**Decision**: 其他購屋雜費 is treated as a **display-only sunk cost**. It is shown in the
`自備款 = 頭期款 + 雜費` line but is **NOT** subtracted from either end-wealth and is **NOT**
put into the CAGR/annualized-return denominator.

**Rationale** (documented in design §7 and in the line `note`):
The tool's core question is **"sell now vs keep holding"** — a **forward-looking** comparison from
today onward. Purchase fees (仲介費/代書費/契稅) were **already paid at acquisition**; they are
identical in both the sell and hold branches, so they cancel out of the *difference* that drives
the recommendation. Folding them into one side only would (a) silently double-count, (b) pollute the
CAGR denominator asymmetrically, or (c) break the V1 end-wealth identity. Showing them as an honest
sunk-cost readout gives the user the true cash outlay (自備款) without distorting the decision.
If the user later wants fees inside the return basis, that is a separate, explicit modelling choice.

---

## Honest labels added

- **L1 (input, program mode)**: 「貸款金額以成交價估算；實務上銀行多以鑑價（常低於成交價）與成交價取低者核貸，實際頭期款可能更高。可調整下方鑑價比例反映此情況。」
- **L2 (caption)**: 「鑑價比例為**使用者假設**（非抓取值）；100% = 鑑價等於成交價」
- **L1 (breakdown line note)**: 「鑑價＜成交價：銀行以兩者取低核貸，頭期款較『成交價估算』更高（鑑價比例為使用者假設，非抓取值）」
- **L3 (sunk-cost)**: 其他購屋雜費 input caption「（仲介費/代書費/契稅等；沉沒成本，僅供顯示自備款）」 + line note「購屋雜費屬已發生成本(沉沒成本)，不影響『現在賣 vs 續抱』的前瞻比較」

---

## Defaults reproduce the baseline TO THE CENT — confirmed

- **T-A1 (engine, strict `toBe`)**: `resolveLoan(p, prog, { appraisalRatioPct: 100 })` is
  **bit-identical** to `resolveLoan(p, prog, {})` for `loanAmount`, `initialInvestment`,
  `blendedRate` — proven on both the simple and the 新青安 cap/blend path. Not `toBeCloseTo`; exact.
- **T-A7 (component/DOM)**: at `appraisalRatioPct = 100` and `otherPurchaseCostsWan = 0`, the oracle
  numbers are unchanged (`sellnow-total` → `-0.9`, `hold-total` → `266.4`) AND both new breakdown
  lines (`line-appraisalBasis`, `line-selfPay`) are **ABSENT** from the DOM (no drift).
- **E-A1 / E-B2 (e2e)**: default ratio=100 readout consistent & recompute-stable, lines ABSENT;
  雜費 0→50 leaves sellnow end-wealth / total return / annualized unchanged (display-only).

Defaults (鑑價比例 = 100%, 雜費 = 0) therefore preserve the current numbers to the cent.

---

## Final verification results (this worktree, re-run fresh)

| Gate | Command | Result |
|------|---------|--------|
| Build | `npm run build` (`tsc -b && vite build`) | ✅ **0 TS errors**, vite build ok |
| Unit/Component | `npm test` (`vitest run`) | ✅ **258 passed** (9 files) — 242 baseline + 16 new (9 engine + 7 component); ≥ 242 |
| Lint | `npm run lint` (`oxlint`) | ✅ **0 NEW warnings in changed files** — changed-file warnings identical in kind to baseline (only line numbers / dep-list ordering shifted); `calculator.ts`, `loanProgram.ts`, `ResultsPanel.tsx`, `types/index.ts` → 0 warnings |
| E2E | `npx playwright test` (real chromium) | ✅ **34 passed** — 27 baseline + 7 new; ≥ 27 |

No changes to `.kiro/steering/governance/**`, `.env`, `.env.local`, or secrets.

**Status**: Part A + Part B complete, defaults preserve baseline to the cent, all gates green,
branch `end-wealth-redesign` committed and clean — READY for user review. Nothing merged or pushed.
