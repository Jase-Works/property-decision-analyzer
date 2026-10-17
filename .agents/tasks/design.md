# Design — 頭期款（down-payment）第三輸入模式

- **Target doc**: `.agents/tasks/design.md`
- **Worktree**: `property-decision-analyzer/.worktrees/end-wealth-redesign`
- **Pass**: REVISION pass. `design-review.json` / `design-review.md` review **this** 頭期款 design (verdict CHANGES_REQUESTED: 1 HIGH + 2 MEDIUM + 2 NITs). All findings are addressed below and summarized in §15 (Review responses). Verified against current source (`loanProgram.ts`, `App.tsx`, `calculator.ts`, `types/index.ts`, `FinancialForm.tsx`).

---

## 1. Summary

Today the loan section has two input modes (`loanInputMode: 'program' | 'manual'`):

- **`program`（依方案 LTV 推算）** — user picks a 貸款方案 + edits LTV/利率/額度上限/鑑價比例; `resolveLoan(purchasePrice, program, overrides, houseTypeProfile)` derives `loanAmount` and 頭期款 `initialInvestment = 買價 − loanAmount`. This assumes **borrow-the-maximum**.
- **`manual`（自訂貸款金額）** — user types `loanAmount` directly.

Neither lets the user express the natural mental model the user stated verbatim:

> 「通常是買價 XXXX 萬，我付頭期款後，剩餘的款項，再去跟銀行貸款，但銀行能帶到的金額跟成數與鑑價、個人信用和貸款方案等有關。」

The causal direction the user actually uses is **down-payment-first**: I decide how much cash to put down; the loan is whatever is left (買價 − 頭期款); but the bank caps what it will lend based on 成數/鑑價/方案(/個人信用). The app can only go the other way (LTV → 頭期款), which is the "怪怪的" mismatch. User chose **Option 1**.

This feature adds a **third input mode `downPayment`（頭期款）**:

- User enters 頭期款（萬元）. Loan = 買價 − 頭期款.
- That loan is **validated against the bank maximum** — the ceiling the program/LTV/鑑價/cap/revert logic already produces via `resolveLoan`. If (買價 − 頭期款) exceeds the bank max, the loan is **capped at the max** and a notice tells the user the minimum down-payment they must prepare.
- The resulting `loanAmount` flows through the **exact same downstream path** as the other two modes (`loanAmount → initialInvestment → BOTH SELL & HOLD end-wealth; blendedRate → HOLD mortgage/interest`). **No engine-math change** — only a new way to *arrive at* `loanAmount`.

The **default mode stays `program`**, so every existing number and every existing test is preserved to the cent.

### Scope
A new UI input mode + a thin pure helper (`resolveDownPaymentLoan`) that reuses `resolveLoan` to obtain the bank ceiling, plus wiring in `App.tsx`, a conditional UI block in `FinancialForm.tsx`, one optional notice line in `ResultsPanel.tsx`, and types. The three modes share one selector.

### Out of scope
- No credit-score / 個人信用 model (explicitly NOT fabricated — see §8). The tool uses the program/LTV/鑑價 ceiling as the proxy maximum and says so.
- No change to any engine arithmetic in `calculator.ts` (`calculateSellNow` / `calculateHoldAndRent` / `sellEndWealth` / `holdEndWealth` / `decideRecommendation` / `calculateBreakEvenYears` are untouched).
- No change to Part A (鑑價) or Part B (自備款/雜費) behavior; this feature composes on top of them.

---

## 2. The bank-maximum is `resolveLoan`'s output — reuse, do not re-derive

The task's hard constraint: the "max the bank will lend" MUST be computed by **reusing `resolveLoan`'s existing baseLoanable/cap/blend/revert logic**, not duplicated.

`resolveLoan(purchasePrice, program, overrides, houseTypeProfile)` already computes exactly that ceiling as its `loanAmount` output. Walking its body (`src/utils/loanProgram.ts`), for a given `(purchasePrice, program, overrides{ltv,rate,cap,appraisalRatioPct}, houseTypeProfile)`:

1. **applicability-revert**: `selfUseOnly` program + non-self-use house type → effective program becomes 一般貸款.
2. **鑑價 floor**: `loanBase = min(appraisalValue, price)` where `appraisalValue = price × appraisalRatioPct/100` (Part A). `baseLoanable = loanBase × LTV/100`.
3. **額度上限 cap + blend**: if `baseLoanable ≤ cap` → `loanAmount = baseLoanable`; else cap part at program rate + excess part topped up at 一般貸款 LTV/rate (clamped ≥ 0), `loanAmount = capPart + excessPart`.
4. `loanAmount` is the resulting ceiling. `blendedRate` is the principal-weighted rate for that ceiling.

So the bank maximum for the current inputs is **literally `resolveLoan(...).loanAmount`** — the identical call `program`-mode already makes. The 頭期款 mode therefore computes:

```
bankMax   = resolveLoan(purchasePrice, program, {…overrides, appraisalRatioPct}, houseTypeProfile).loanAmount
wantLoan  = max(0, purchasePrice − downPayment)
loanAmount = min(wantLoan, bankMax)     // cap at bank max
```

This guarantees 頭期款 mode's ceiling is **bit-identical** to what `program` mode would lend for the same inputs. No ceiling math is re-implemented. The `blendedRate` used when the loan is capped is the same `resolveLoan(...).blendedRate` (the rate the bank's max carries); when the loan is below the max, see §4.3 for which rate applies.

---

## 3. The three-mode model

`loanInputMode` widens from `'program' | 'manual'` to `'program' | 'manual' | 'downPayment'`.

| Mode | User enters | `loanAmount` fed to engine | Rate fed to engine |
|------|-------------|----------------------------|--------------------|
| `program`（依方案 LTV 推算，DEFAULT） | LTV/利率/cap/鑑價比例 | `resolveLoan(...).loanAmount` | `resolveLoan(...).blendedRate` |
| `manual`（自訂貸款金額） | `loanAmount` 直接 | `financialData.loanAmount` | `financialData.loanInterestRate` |
| `downPayment`（頭期款，NEW） | 頭期款（萬元） | `min(max(0, 買價 − 頭期款), bankMax)` | see §4.3 (program rate; blendedRate iff capped at max) |

All three converge on a single `loanAmount` (and rate) that is handed to `calculateAnalysis` via the existing `financialForEngine` construction in `App.handleCalculate`. **Downstream is mode-agnostic.** The engine never learns which mode produced the number.

### Why reuse `program` mode's `resolveLoan` call rather than a parallel path
`App.handleCalculate` already calls `resolveLoan` unconditionally (it needs `resolvedLoan` for the breakdown/readout regardless of mode). We reuse *that same* `resolvedLoan` result as the bank-max source for `downPayment` mode — zero extra call, zero divergence risk.

---

## 4. `downPayment` mode computation (new pure helper)

### 4.1 New helper `resolveDownPaymentLoan` (in `src/utils/loanProgram.ts`)

A tiny, pure, independently-testable function that takes the **already-resolved** bank ceiling and the user's down-payment, and returns the capped loan + notice telemetry. It does NOT call `resolveLoan` itself (the caller already has the `ResolvedLoan`); it only consumes `resolvedLoan.loanAmount` as the ceiling. This keeps the ceiling as the single source of truth and makes the helper trivially testable.

```ts
export interface DownPaymentResolved {
  loanAmount: number;      // 餵引擎的實際貸款額（已 cap 於 bankMax、clamp ≥ 0）
  downPayment: number;     // 實際採用的頭期款（= purchasePrice − loanAmount；cap 後可能 > 使用者輸入）
  bankMax: number;         // 銀行最多可貸（= resolvedLoan.loanAmount，鑑價/成數/cap/回退後）
  wantLoan: number;        // 使用者想貸（= max(0, purchasePrice − 使用者輸入頭期款)）
  capped: boolean;         // wantLoan 是否超過 bankMax 而被 cap（→ 觸發提示）
  minDownPayment: number;  // 若 capped：至少需準備的頭期款 Y = purchasePrice − bankMax（clamp ≥ 0）
}

/**
 * @param purchasePrice 買價（萬元；呼叫端已保證 Number.isFinite）
 * @param downPaymentInput 使用者輸入頭期款（萬元；可能 NaN/負/空/≥買價）
 * @param bankMax resolveLoan(...).loanAmount（已含鑑價 floor / LTV / 額度上限 / 混合 / 適用性回退）
 */
export function resolveDownPaymentLoan(
  purchasePrice: number,
  downPaymentInput: number,
  bankMax: number,
): DownPaymentResolved
```

### 4.2 Algorithm (with all guards — NO NaN/Infinity)

```
price   = Number.isFinite(purchasePrice) ? Math.max(0, purchasePrice) : 0
max     = Number.isFinite(bankMax)       ? Math.max(0, bankMax)       : 0   // resolveLoan 已 ≥ 0，雙重保險
// 頭期款守衛：空白/NaN/非有限 → 視為 0（= 0 down，想貸滿；見 §4.4 決策）；負 → clamp 0
dpRaw   = Number.isFinite(downPaymentInput) ? downPaymentInput : 0
dp      = Math.max(0, dpRaw)                                         // 負 → 0
dp      = Math.min(dp, price)                                        // ≥ 買價 → clamp 買價（全額自備，wantLoan→0）

wantLoan   = Math.max(0, price - dp)      // ≥ 0 by construction
loanAmount = Math.min(wantLoan, max)      // cap at bank max; ≥ 0
capped     = wantLoan > max + EPS         // EPS = 1e-9 浮點容差（與 calculator 既有 1e-9 一致）
downPayment= price - loanAmount           // 實際頭期款（cap 後可能 > 使用者輸入）；0 ≤ · ≤ price
minDownPayment = Math.max(0, price - max) // Y；capped 時顯示「至少準備 Y」
```

Every output is finite: `price, max ≥ 0` finite; `dp ∈ [0, price]`; `wantLoan ∈ [0, price]`; `loanAmount = min(two finite ≥0) ∈ [0, price]`; `downPayment = price − loanAmount ∈ [0, price]`; `minDownPayment ≥ 0`. **No division anywhere**, so no NaN/Infinity is reachable even when `price = 0` (then everything collapses to 0).

> Note on `loanAmount = min(wantLoan, max)`: `max` (= `bankMax` = `resolveLoan(...).loanAmount`) is **not** guaranteed `≤ price` (LTV override > 100 — see §4.4 ⚠️). The `min` therefore clamps to the true loan and keeps `loanAmount ≤ price`; it must not be reduced to `max`.

**Boundary behavior (`capped` EPS) and display rounding — explicit contract:**

- **`capped` threshold**: `capped = wantLoan > max + EPS` with `EPS = 1e-9` (matching `calculator.ts`'s existing `1e-9` tolerance). When `wantLoan` is within `EPS` of `max` (user puts down almost exactly the minimum), `capped === false` and **no notice fires**. In that boundary band the actual `downPayment = price − loanAmount` can differ from the user's typed 頭期款 by at most `EPS` (≈ 1e-9 萬, numerically irrelevant). This is **acceptable and intended**: `capped` is a "materially over the ceiling" flag, not a floating-point-exact equality.
- **「實際頭期款」 semantics**: the readout's 實際頭期款 is always the **capped actual** `downPayment` (= `price − loanAmount`), not the raw user input. When `!capped` it equals the user input up to `EPS`; when `capped` it is strictly larger than the user input (the user under-funded and the tool lent the max). So 實際頭期款 is self-consistent with the loan shown and with `sellNow.initialInvestment` (§7.3).
- **Rounding is display-only**: every `.toFixed(1)` / `.toFixed(3)` in the readout and notice (§6.2) and every `f(...)` in the breakdown formula string (§7.3) is **presentation only**. The engine consumes the **unrounded** `loanAmount` / `downPayment` / `minDownPayment` / `bankMax`. The anti-drift contract (§7.3, NFR-4) binds on the **unrounded** `line.value`, and the `f(...)`-formatted number in the formula string is the single display authority — identical to the existing 鑑價基準 / 自備款 lines. Consequently, displayed `Y` (= `f(minDownPayment)`) and displayed `X` (= `f(bankMax)`) are each independently rounded for display; displayed `Y` need **not** equal `買價 − displayed X` to the shown decimal (both are rounded views of the exact `minDownPayment = price − bankMax`). The binding equality is on the unrounded values: `minDownPayment === price − bankMax` (clamped ≥ 0).

### 4.3 Which interest rate does `downPayment` mode feed the engine?

**Rule (one unambiguous decision)**: `downPayment` mode **always feeds `resolvedLoan.blendedRate`** to the engine, in BOTH the capped and the not-capped sub-cases.

```
rate = resolvedLoan.blendedRate   // same value in both branches — no conditional
```

**Two-case justification** (why one rate is correct/safe for both):

- **Loan capped at bank max (`capped === true`)**: `loanAmount === bankMax === resolvedLoan.loanAmount`, so the applicable rate is *exactly* `resolvedLoan.blendedRate` (which already encodes any cap/blend top-up). Correct, not an approximation.
- **Loan at/below bank max (`capped === false`)**: `wantLoan ≤ bankMax`. If `bankMax` was **non-blended** (base ≤ cap), then `blendedRate` equals the plain program/override rate, so feeding it is **identical** to feeding the program rate — no divergence. If `bankMax` *was* blended (base exceeded cap) but the user put enough down that the sub-max loan sits below the cap segment, the blended rate **slightly over-states** the rate on that sub-cap loan. We accept this as a conservative, honest simplification: it never *understates* cost, and it is documented in the breakdown note. Modeling a partial-blend rate for an arbitrary sub-max loan would duplicate cap/blend math, which §2 forbids, and would add a second rate authority besides `resolveLoan`.

(Alternative considered — recompute a bespoke rate for the exact `loanAmount` — **rejected**: it re-implements blend math and creates a second rate authority. Keeping `resolveLoan` the sole owner of rate derivation is the §2 constraint.)

### 4.4 Edge cases (explicit, documented)

| Input | Handling | Result |
|-------|----------|--------|
| 頭期款 ≥ 買價 | clamp `dp = price` → `wantLoan = 0` → `loanAmount = 0` | 全額自備，loan 0, 頭期款 = 買價. `capped = false` (0 ≤ max). CAGR/annualized use `initialInvestment = price > 0` → finite. |
| 頭期款 ≤ 0（含負） | clamp `dp = 0` → `wantLoan = price` → `loanAmount = min(price, max)` | **0-down → borrow the bank max** (DOCUMENTED choice; = "想貸滿"). Usually `max < price` (for LTV ≤ 100, max = LTV × 鑑價base < price) so `loanAmount = max`, `capped = true`, notice fires showing minimum down Y. **The `min` is load-bearing — see the ⚠️ note below: `max` CAN exceed `price` when LTV override > 100, giving `loanAmount = price`, `capped = false`.** |
| 頭期款 blank（空字串） | UI passes `0` (via `parseFloat(...) || 0`, matching existing inputs) → same as 頭期款 = 0 above | borrow bank max; notice fires. Consistent with other blank-numeric inputs in the form. |
| 頭期款 > 買價 | clamp to 買價 (same as "≥ 買價") | loan 0. |
| 頭期款 = NaN (unparseable) | guard → treated as 0 | borrow bank max. No NaN propagates. |
| 買價 = 0 / not yet entered | `price = 0` → all outputs 0; readout/notice suppressed when `price ≤ 0` (UI guard mirrors existing `purchasePrice > 0` readout gate) | no NaN; benign zero state. |
| bank max = 0 (e.g. 鑑價比例 0 → loanBase 0 → baseLoanable 0) | `loanAmount = min(wantLoan, 0) = 0`; `minDownPayment = price − 0 = price` | loan 0, notice says 銀行最多可貸 0 → 頭期款至少 = 買價. Finite. |

**0-down semantics decision (treat blank/≤0 as 0-down → borrow bank max, NOT clamp-to-something-else)**: This is the intuitive reading of "I'm putting (almost) nothing down" and it is symmetric with `program` mode's borrow-the-maximum default, so switching program→downPayment with 頭期款=0 reproduces program-mode's loan. It also makes the notice do useful work (it tells the under-funded user the real minimum). No NaN, no surprise.

**⚠️ The `min(wantLoan, max)` is load-bearing — `bankMax` is NOT guaranteed `≤ purchasePrice`.** `resolveLoan` does **not** clamp `ltvPct` to `≤ 100` in its pure path (`ltvPct = overrides?.ltvPct ?? effective.defaultLtvPct`, no upper bound — the UI's `max="100"` attribute is not enforced inside the pure function, and an override can carry any finite value). So with `appraisalRatioPct = 100` (→ `loanBase = price`) and `ltvPct > 100` and 一般貸款's `cap = Infinity`, `resolveLoan(...).loanAmount = price × ltvPct/100 > price`. In that case `bankMax > price`, and for 0-down `wantLoan = price` so `loanAmount = min(price, bankMax) = price`, `downPayment = 0`, `capped = false`, `minDownPayment = max(0, price − bankMax) = 0`. The algorithm stays finite and correct (`loanAmount ≤ price` always, because `wantLoan ≤ price`), but the implementer **must NOT "simplify" `min(wantLoan, max)` to `max`** — doing so would lend `bankMax > price` and over-state the loan. The `min` is the guard that keeps `loanAmount ≤ price`. This relation (`loanAmount = min(wantLoan, bankMax)`, `bankMax` possibly `> price`) is the true invariant; there is **no** `max ≤ price` invariant. It is pinned by AC-5b (§12).

---

## 5. Mode switching: no stale / NaN state

State lives in `App.tsx`. Add `downPaymentWan: number` state (萬元), default `0`. Rules:

1. **`loanInputMode` selector** switches among the three. The engine input (`financialForEngine`) is chosen by `loanInputMode` in `handleCalculate` (see §7.2) — switching modes changes *which* already-valid number is read, never leaves a half-computed value.
2. **`downPayment` mode reads only `downPaymentWan` + the live `resolvedLoan`** (bank max). Both always exist (state default 0; `resolveLoan` is called unconditionally). There is no intermediate NaN: the helper guards every input (§4.2).
3. **Switching away from `downPayment`** does not require clearing `downPaymentWan` — it is simply ignored by the other modes. Switching *to* it uses the current `downPaymentWan` (default 0 → borrow max, a sensible first view). Likewise `manual`'s `loanAmount` and `program`'s overrides are each read only by their own mode.
4. **Per-mode UI blocks are mutually exclusive** (like the existing `loanInputMode === 'program'` gates): `downPayment` mode shows the 頭期款 input + notice, hides LTV/利率/cap editing *inputs* but still shows the bank-max readout (which depends on 鑑價/LTV/cap defaults). To keep the bank max meaningful without exposing inert LTV/cap editors, 鑑價比例 and the program's LTV/cap **defaults** still apply (they define the ceiling); the design shows them read-only in the readout rather than as editable fields (see §6). This mirrors how `manual` mode hides the LTV/rate/cap editors today.

No `useEffect` is needed to "sync" modes — each mode's inputs are independent React state, and `handleCalculate` selects among them at compute time. This is the same stale-free pattern the existing two modes use.

---

## 6. UI design (`FinancialForm.tsx`)

### 6.1 Three-mode selector
Extend the existing 2-button `role="group"` toggle to 3 buttons, preserving the current two testids and adding one:

```
[ 依方案 LTV 推算 ]  [ 自訂貸款金額 ]  [ 頭期款 ]
  loan-mode-program    loan-mode-manual   loan-mode-downpayment   ← NEW testid
```

`aria-pressed` reflects the active mode; clicking calls `onLoanInputModeChange('downPayment')`. Clean, same styling as existing buttons (add a left border to the 3rd like the 2nd).

### 6.2 `downPayment` mode block (rendered iff `loanInputMode === 'downPayment'`)

- **頭期款 input** (萬元):
  - `data-testid="loan-downpayment-input"`, `type=number`, `min=0`, `step=1`, `value={downPaymentWan || ''}`, `onChange → onDownPaymentChange(parseFloat || 0)`.
  - Label: 「頭期款（萬元；您打算先付的現金）」.
- **Bank-max readout** (rendered iff `purchasePrice > 0`), `data-testid="loan-downpayment-readout"`:
  - 「依此方案與成數上限，銀行最多可貸 **{bankMax.toFixed(1)}** 萬 · 您的貸款額 **{loanAmount.toFixed(1)}** 萬 · 實際頭期款 **{downPayment.toFixed(1)}** 萬」.
  - Uses the same live `resolveDownPaymentLoan(purchasePrice, downPaymentWan, resolved.loanAmount)` the compute path uses → readout == analysis result (same single-source pattern as the existing `loan-resolved-readout`).
- **Over-max notice** (rendered iff `capped === true`), `data-testid="loan-downpayment-notice"`, amber style like `loan-appraisal-note`:
  - Copy (exact): 「依您選擇的方案與成數上限，銀行最多可貸 **{bankMax.toFixed(1)}** 萬，您的頭期款至少需準備 **{minDownPayment.toFixed(1)}** 萬（= 買價 − 銀行最多可貸）。已自動以銀行可貸上限計算。」
  - Honest caption (sub-line, gray): 「銀行實際可貸金額亦受個人信用、收入與銀行政策影響，本工具以方案/成數/鑑價上限為估算基準。」 (see §8).
- **鑑價比例 input** is also shown in `downPayment` mode (same control/testid `loan-appraisal-input` as program mode), because 鑑價 lowers the bank max and must be adjustable here too (task: "appraisalRatioPct (Part A) must still interact"). The LTV/利率/cap editors stay hidden (program defaults define the ceiling; exposing them here would duplicate program mode). If a future need arises to edit LTV in 頭期款 mode, it can be lifted later — out of scope now.
  - **Exact gate change (required, easy to miss)**: today the 鑑價比例 block (`loan-appraisal-input` + its `loan-appraisal-note`) is rendered under `{loanInputMode === 'program' && (…)}` (`FinancialForm.tsx` ~line 273). Change this gate to `{(loanInputMode === 'program' || loanInputMode === 'downPayment') && (…)}` so the block renders in BOTH modes. The LTV/利率/cap editor block (~line 219) and the `loan-resolved-readout` block (~line 306) keep their `loanInputMode === 'program'` gate — **do NOT widen them**. `downPayment` mode uses its OWN `loan-downpayment-readout` (§6.2 bank-max readout), not `loan-resolved-readout`.

### 6.3 「貸款金額」 / 「貸款利率」 shared fields
Today these are `disabled` + show `resolved.loanAmount` in `program` mode, editable in `manual`. Extend: in `downPayment` mode they are **disabled and show the derived `loanAmount` / `rate`** (the capped values), with caption 「（頭期款模式：由買價−頭期款推得、受銀行上限 cap，此欄僅供顯示）」. This keeps the familiar readout and signals the value is derived.

---

## 7. Wiring

### 7.1 `App.tsx` state + props
- `const [downPaymentWan, setDownPaymentWan] = useState<number>(0);`
- Widen `loanInputMode` state type to `'program' | 'manual' | 'downPayment'`.
- Pass `downPaymentWan`, `onDownPaymentChange={setDownPaymentWan}` to `FinancialForm` (plus the widened `loanInputMode`/`onLoanInputModeChange`).
- Add `downPaymentWan` to `handleCalculate`'s `useCallback` dependency array.

### 7.2 `App.handleCalculate` — select engine loan by mode
`resolvedLoan = resolveLoan(purchasePrice, loanProgram, {…loanOverrides, appraisalRatioPct}, houseTypeProfile)` is already computed unconditionally. Extend the `financialForEngine` selection from a 2-way to a 3-way:

```ts
let financialForEngine: FinancialData;
let downPaymentResolved: DownPaymentResolved | undefined;
if (loanInputMode === 'program') {
  financialForEngine = { ...financialData, loanAmount: resolvedLoan.loanAmount, loanInterestRate: resolvedLoan.blendedRate };
} else if (loanInputMode === 'downPayment') {
  downPaymentResolved = resolveDownPaymentLoan(propertyData.purchasePrice, downPaymentWan, resolvedLoan.loanAmount);
  financialForEngine = {
    ...financialData,
    loanAmount: downPaymentResolved.loanAmount,
    loanInterestRate: resolvedLoan.blendedRate, // §4.3
  };
} else { // 'manual'
  financialForEngine = financialData;
}
```

Then `scenarioWithParams` is unchanged except it also threads `downPaymentResolved` (see §7.3) so the breakdown/notice can render engine-sourced. **No engine function signature changes.**

### 7.3 Threading the notice to results (engine-sourced, anti-drift)
To keep the "每行 formula 由引擎 local 內插" discipline, the over-max notice shown in `ResultsPanel` is emitted as a `FormulaLine` by `appendEndWealthAndMetaLines`, exactly like the Part A 鑑價基準 line and Part B 自備款 line. Add to `ScenarioData` an optional field `downPaymentResolved?: DownPaymentResolved` (set in `scenarioWithParams` only in `downPayment` mode). In `appendEndWealthAndMetaLines`, after the 自備款 block, add:

```ts
const dp = scenario.downPaymentResolved;
if (dp && dp.capped) {
  metaLines.push({
    id: 'financial.downPaymentCap',
    label: '頭期款不足提示',
    value: dp.minDownPayment,
    unit: '萬',
    formula: `銀行最多可貸 ${f(dp.bankMax)}；頭期款至少需 = 買價 ${f(purchasePrice)} − 銀行最多可貸 ${f(dp.bankMax)} = ${f(dp.minDownPayment)}`,
    note: '您的頭期款低於方案/成數上限所需的下限，已自動以銀行可貸上限計算；實際核貸另受個人信用等影響',
  });
}
```

This line (a) is pushed only when `capped` (so DEFAULT/program mode never emits it → DOM unchanged → §11 to-the-cent preservation), and (b) its last number equals `f(line.value)` (= `f(minDownPayment)`), satisfying the existing anti-drift contract (AC-D1/T-D1 in the Part A design). `ResultsPanel` reads it via `lineOf(sellNow.breakdown, 'financial.downPaymentCap')` and renders it in the existing meta block, following the NIT-1 single-card-read pattern already established.

`appendEndWealthAndMetaLines` already receives `purchasePrice` and `initialInvestment` (= `sellNow.initialInvestment`) as explicit params (from the Part B work), so **no new param is strictly required** beyond reading `scenario.downPaymentResolved`. The `selfPay`/自備款 line continues to use `initialInvestment = sellNow.initialInvestment` (the invariant named in the prior review's NIT-1) — and in `downPayment` mode `sellNow.initialInvestment = purchasePrice − loanAmount = downPayment`, i.e. the capped actual down-payment, so 自備款 and the cap notice are mutually consistent.

### 7.4 `FinancialForm` live readout uses the same helper
The form computes `resolveDownPaymentLoan(purchasePrice, downPaymentWan, resolved.loanAmount)` locally for the readout/notice (same object shape as the engine path), so readout == analysis result, the same way `loan-resolved-readout` mirrors `handleCalculate` today.

---

## 8. Honest labeling — no fabricated credit model

The user named four drivers of bank-lendable amount: 成數、鑑價、個人信用、貸款方案. The tool models **three** (成數 via LTV, 鑑價 via appraisalRatioPct, 方案 via program/cap/revert) and does **NOT** model 個人信用. The design must not invent a credit-score model.

- The bank-max is explicitly the **program/LTV/鑑價/cap ceiling as a proxy maximum**, not a promise.
- Every surface that states a bank max carries the caption: 「銀行實際可貸金額亦受個人信用、收入與銀行政策影響，本工具以方案/成數/鑑價上限為估算基準。」
- The notice copy uses 「最多可貸」/「估算基準」 wording, never 「保證」/「核貸」.
- This is consistent with the existing honesty discipline (`verified:false → 待確認佔位值`, 鑑價 as USER ASSUMPTION).

---

## 9. Files / functions / types / testids changed

**`src/types/index.ts`**
- Widen `loanInputMode` usages to a 3-value union (the union is inline today in `App`/`FinancialForm` props; introduce a named type `LoanInputMode = 'program' | 'manual' | 'downPayment'` and use it in both prop interfaces for consistency).
- Add `DownPaymentResolved` interface (§4.1).
- Add optional `downPaymentResolved?: DownPaymentResolved` to `ScenarioData` (threaded for breakdown only; not read by any arithmetic).

**`src/utils/loanProgram.ts`**
- Add pure `resolveDownPaymentLoan(purchasePrice, downPaymentInput, bankMax): DownPaymentResolved` (§4). No change to `resolveLoan`.

**`src/App.tsx`**
- New state `downPaymentWan`; widen `loanInputMode` type; pass new props; 3-way `financialForEngine`; thread `downPaymentResolved` into `scenarioWithParams`; add `downPaymentWan` to deps.

**`src/components/forms/FinancialForm.tsx`**
- New props `downPaymentWan`, `onDownPaymentChange`, widened `loanInputMode`.
- 3rd selector button `data-testid="loan-mode-downpayment"`.
- `downPayment` block: `loan-downpayment-input`, `loan-downpayment-readout`, `loan-downpayment-notice`; reuse `loan-appraisal-input`.
- Shared 貸款金額/利率 fields: disabled + derived display in `downPayment` mode.

**`src/utils/calculator.ts`**
- In `appendEndWealthAndMetaLines`, push optional `financial.downPaymentCap` line iff `scenario.downPaymentResolved?.capped` (§7.3). No signature change (reads from `scenario`). No arithmetic change.

**`src/components/results/ResultsPanel.tsx`**
- `const downPaymentCapLine = lineOf(sellNow.breakdown, 'financial.downPaymentCap');` and render it in the existing meta block with `data-testid="line-downPaymentCap"`; include it in the block's render guard.

**New testids**: `loan-mode-downpayment`, `loan-downpayment-input`, `loan-downpayment-readout`, `loan-downpayment-notice`, `line-downPaymentCap`.

---

## 10. Functional Requirements

- **FR-1** A third mode `downPayment` is selectable; default mode remains `program`.
- **FR-2** In `downPayment` mode, `wantLoan = max(0, 買價 − 頭期款)` and `loanAmount = min(wantLoan, bankMax)` where `bankMax = resolveLoan(...).loanAmount` (reused, not re-derived).
- **FR-3** If `wantLoan > bankMax`, loan is capped at `bankMax` and a notice shows bankMax X and minimum down `Y = max(0, 買價 − X)`.
- **FR-4** 頭期款 ≥ 買價 → loan 0; 頭期款 ≤ 0 / blank / NaN → 0-down → loan = `min(買價, bankMax)` (**not** simplified to `bankMax` — `bankMax` may exceed 買價 when LTV override > 100, so the `min` is load-bearing; see §4.4 ⚠️ note); 頭期款 > 買價 → loan 0. No NaN/Infinity for any input incl. 買價 = 0 and bankMax = 0.
- **FR-5** The resolved `loanAmount` flows through the unchanged engine so BOTH `sellEndWealth` and `holdEndWealth` move with it, and HOLD mortgage/interest use the fed rate (§4.3).
- **FR-6** 鑑價比例 (Part A) still interacts in `downPayment` mode: lowering it lowers `bankMax`, so the notice triggers sooner and `minDownPayment` rises.
- **FR-7** 額度上限 cap/blend and applicability-revert are respected because `bankMax` is `resolveLoan`'s output (which already applies them).
- **FR-8** Switching modes never leaves stale/NaN engine input; each mode's inputs are independent state selected at compute time.
- **FR-9** The over-max notice is emitted as an engine-sourced `FormulaLine` (anti-drift) and rendered in `ResultsPanel`; it appears only when `capped`.

## 11. Non-Functional Requirements

- **NFR-1 (to-the-cent preservation)** DEFAULT mode (`program`) and `manual` mode produce **byte-identical** results to before: `resolveDownPaymentLoan` is only invoked in `downPayment` mode; the new `ScenarioData.downPaymentResolved` is `undefined` otherwise; the `financial.downPaymentCap` line is pushed only when `capped`. No existing `loanAmount`/`initialInvestment`/end-wealth path is edited. Guarded by a `toBe` (strict) regression test on `resolveLoan` output and by the existing App.concern1 / correctness suites.
- **NFR-2 (no NaN/Infinity)** All helper outputs finite for all inputs (§4.2 proof: no division, all clamps).
- **NFR-3 (single source of truth for ceiling)** Bank max is `resolveLoan(...).loanAmount`; the ceiling math is not duplicated (§2). The pure helper `resolveDownPaymentLoan` takes `bankMax` as a param (so unit tests MAY pass a literal), but at least one unit test (T-DP2/T-DP7) and at least one component/integration test (T-DP9) MUST derive `bankMax` from a **live `resolveLoan` call** so the reuse is exercised end-to-end and a faked ceiling cannot pass.
- **NFR-4 (anti-drift)** New breakdown line's formula last-number equals `f(value)`; `ResultsPanel` only renders.
- **NFR-5 (typecheck)** `tsc` 0 errors. `DownPaymentResolved` is constructed solely by `resolveDownPaymentLoan`; `ResolvedLoan` is still constructed solely by `resolveLoan` (verified: no `ResolvedLoan`/`DownPaymentResolved` object literals in `src/` — same reasoning as the prior review's NIT-2), so the new required fields are typecheck-safe; any future literal must go through the helper.
- **NFR-6 (MCP stays mocked)** Unit/component tests do not hit MCP; market data is `null` or a fixture, exactly like existing `loanProgram.test.ts` / `App.concern1.test.tsx`. No live underwriting/credit API exists or is added.

## 12. Acceptance Criteria (numbered, testable)

- **AC-1** Default `loanInputMode === 'program'`; with no 頭期款 interaction, `calculateAnalysis` output equals the pre-feature output to the cent (strict `toBe` on `resolveLoan.loanAmount` / `initialInvestment` / `blendedRate` for a fixture; existing suites green).
- **AC-2** (cap path) The oracle `bankMax = 924.7` is produced by the explicit fixture `bankMax = resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount` (= `min(1321,1321) × 70/100 = 924.7`, `cap = Infinity` so unblended). Then `resolveDownPaymentLoan(1321, 200, 924.7)`: `wantLoan = 1121`, `1121 > 924.7` → `capped === true`, `loanAmount === 924.7`, `downPayment === 396.3`, `minDownPayment === 1321 − 924.7 === 396.3`.
- **AC-3** (at/below max) Same fixture `bankMax = resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount` (= 924.7). `resolveDownPaymentLoan(1321, 500, 924.7)`: `wantLoan = 821 ≤ 924.7` → `loanAmount === 821`, `downPayment === 500`, `capped === false`, `minDownPayment === 396.3` (computed but notice not shown).
- **AC-4** 頭期款 ≥ 買價: `resolveDownPaymentLoan(1321, 1321, 924.7)` and `(1321, 2000, 924.7)` → `loanAmount === 0`, `downPayment === 1321`, `capped === false`.
- **AC-5** (0-down / blank / NaN, `bankMax ≤ price`) With a fixture where `bankMax = 924.7 ≤ price = 1321`: `resolveDownPaymentLoan(1321, 0, 924.7)`, `(1321, -5, 924.7)`, `(1321, NaN, 924.7)` → `wantLoan = 1321`, `loanAmount === min(1321, 924.7) === 924.7` (bank max), `capped === true`, `downPayment === 396.3`, `minDownPayment === 396.3`. No NaN (`Number.isFinite` on every field).
- **AC-5b** (0-down, **`bankMax > price`** — pins the load-bearing `min`, HIGH-1) `resolveDownPaymentLoan(1000, 0, 1200)` (models an LTV-override-> 120% ceiling that `resolveLoan` does NOT clamp): `wantLoan = 1000`, `loanAmount === min(1000, 1200) === 1000` (**NOT** 1200 — the `min` clamps to price), `downPayment === 0`, `capped === false` (`1000 > 1200 + EPS` is false), `minDownPayment === max(0, 1000 − 1200) === 0`. This test fails if an implementer simplifies `min(wantLoan, max)` to `max`.
- **AC-6** bankMax = 0 (鑑價比例 0): with `bankMax = 0`, any 頭期款 → `loanAmount === 0`, `minDownPayment === 1321`, finite.
- **AC-7** 鑑價 interaction: lowering `appraisalRatioPct` lowers `resolveLoan(...).loanAmount` (= bankMax), so for a fixed 頭期款 the same `resolveDownPaymentLoan` call flips `capped` false→true sooner and `minDownPayment` rises.
- **AC-8** Both end-wealths move: feeding `downPayment`-mode `loanAmount` through `calculateSellNow`/`calculateHoldAndRent`/`sellEndWealth`/`holdEndWealth`, a change in 頭期款 (→ change in `loanAmount`) changes BOTH `sellEW.endWealth` and `holdEW.endWealth` (`not.toBeCloseTo`).
- **AC-9** Component: selecting `loan-mode-downpayment` shows `loan-downpayment-input`; entering a too-small 頭期款 shows `loan-downpayment-notice` with the exact copy incl. X and Y; readout mirrors the computed loan.
- **AC-10** Component/Playwright: in DEFAULT mode, `loan-downpayment-input` / `loan-downpayment-notice` / `line-downPaymentCap` are ABSENT (no regression to existing DOM/results).

---

## 13. Test plan

**Unit — `src/utils/loanProgram.test.ts` (extend; MCP not involved)**
- T-DP1 (AC-1 strict): `resolveLoan` to-the-cent no-op unaffected (already covered by T-A1; add an explicit assert that importing/adding `resolveDownPaymentLoan` doesn't change `resolveLoan` output — trivially true, but assert fixture values).
- T-DP2 (AC-2) cap path with exact oracles. **`bankMax` MUST be derived from a live call** `resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount` (asserted `=== 924.7`), then passed to `resolveDownPaymentLoan` — this is the end-to-end proof that §2's single-source reuse holds, not a hand-fed literal.
- T-DP3 (AC-3) at/below max, `capped === false`; same live-`resolveLoan`-derived `bankMax` as T-DP2.
- T-DP4 (AC-4) ≥ 買價 → loan 0 (two inputs: = and >).
- T-DP5 (AC-5) ≤0 / NaN / (blank modeled as 0), `bankMax ≤ price` → bank max, `capped === true`, finite (`Number.isFinite` asserts on every field).
- **T-DP5b (AC-5b, HIGH-1 guard)** `bankMax > price`: `resolveDownPaymentLoan(1000, 0, 1200)` → `loanAmount === 1000`, `downPayment === 0`, `capped === false`, `minDownPayment === 0`. Pins that `min(wantLoan, max)` clamps to price and is NOT simplified to `max`.
- T-DP6 (AC-6) bankMax 0 → loan 0, minDown = price.
- T-DP7 (AC-7) 鑑價 interaction: derive `bankMax` via a live `resolveLoan(price,'一般貸款',{appraisalRatioPct:80})` vs `{appraisalRatioPct:100}`, show `capped` flips for the same 頭期款; `minDownPayment` rises. (Also a live-`resolveLoan` integration assertion.)
- T-DP8 (AC-8) end-wealth linkage: reuse the file's `endWealthsFromLoan` helper on two different 頭期款-derived `loanAmount`s → both end-wealths differ.

**Component — `src/App.concern1.test.tsx` or a new `FinancialForm.downpayment.test.tsx` (render React, MCP mocked/market null)**
- T-DP9 (AC-9) select 頭期款 mode → input visible; type small 頭期款 → notice appears with exact X/Y text; readout matches; type large 頭期款 → notice gone, loan shrinks. **The rendered bank-max X here flows from the app's live `resolveLoan` call (not a mocked ceiling)**, so this test is the end-to-end single-source-of-truth proof required by NFR-3. The displayed X/Y are the `f(...)`-rounded views of the unrounded `bankMax`/`minDownPayment` (MEDIUM-2): assert the rounded strings, and that unrounded `minDownPayment === price − bankMax`.
- T-DP10 (AC-10) default render: the three new testids ABSENT; existing `sellnow-endwealth` / `hold-endwealth` values unchanged vs a program-mode baseline (snapshot-free equality on the numeric text).
- T-DP11 mode-switch stale-state: program → downPayment → manual → downPayment leaves no NaN in any rendered value (query the readout + end-wealth testids, assert all `formatMoney`-shaped, none `NaN`).

**Playwright — `e2e/loan-basis-selfpay.spec.ts` (extend) or new `e2e/down-payment-mode.spec.ts`**
- T-DP12 full flow: fill property+financial, switch to 頭期款 mode, enter 頭期款 below min → `loan-downpayment-notice` visible with X/Y; `line-downPaymentCap` present in results; end-wealth values present and finite (no `—`/`NaN`).
- T-DP13 regression: default program-mode flow still yields the same recommendation/end-wealth as before; `loan-downpayment-*` absent.

**Explicitly**: MCP stays mocked in unit/component tests (market data `null` or fixture); no credit/underwriting API is called anywhere.

---

## 14. DEFAULT-mode preservation (explicit confirmation)

The DEFAULT mode is unchanged (`program`). `resolveDownPaymentLoan` runs **only** when `loanInputMode === 'downPayment'`; `ScenarioData.downPaymentResolved` is `undefined` in the other two modes; the `financial.downPaymentCap` breakdown line is pushed **only** when `capped === true`. No existing arithmetic, `loanAmount`, `initialInvestment`, end-wealth, recommendation, break-even, or breakdown line is modified for program/manual modes. Therefore **all existing numbers and tests are preserved to the cent**, enforced by a strict `toBe` regression (T-DP1 / existing T-A1) plus the untouched App.concern1 and correctness suites.

---

## 15. Review responses (revision pass)

Verdict addressed: **CHANGES_REQUESTED** (1 HIGH, 2 MEDIUM, 2 NIT). All findings verified against source and resolved.

- **HIGH-1 (false `max ≤ price` invariant; AC-5 rationale)** — **Fixed.** Confirmed in source that `resolveLoan` does not clamp `ltvPct ≤ 100` (`ltvPct = overrides?.ltvPct ?? effective.defaultLtvPct`, no upper bound) and 一般貸款 `cap = Infinity`, so `bankMax` can exceed `price`. §4.4 edge row rewritten to `loanAmount = min(price, max)` (no `= max`); added the ⚠️ load-bearing-`min` note stating the true relation and forbidding simplification to `max`; FR-4 corrected; AC-5 made explicit as the `bankMax ≤ price` case and **new AC-5b + T-DP5b** added to pin the `bankMax > price` case (`resolveDownPaymentLoan(1000, 0, 1200) → loanAmount === 1000, capped === false, minDownPayment === 0`).

- **MEDIUM-1 (AC-2/AC-3 don't name the fixture behind 924.7)** — **Fixed.** Confirmed `resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount === 924.7`. AC-2/AC-3 now state this exact fixture; test plan (T-DP2/T-DP3/T-DP7) and NFR-3 now REQUIRE `bankMax` to be derived from a **live `resolveLoan` call** in at least one unit test and the T-DP9 component test, so a faked ceiling cannot pass.

- **MEDIUM-2 (EPS boundary + rounding not declared display-only)** — **Fixed.** §4.2 now states: `capped` is a "materially over the ceiling" flag with `EPS = 1e-9`; within the EPS band no notice fires and the sub-EPS 實際頭期款 drift is acceptable; 實際頭期款 is always the capped actual `downPayment` (= `sellNow.initialInvestment`); and ALL `.toFixed`/`f(...)` are **display-only** — the anti-drift contract binds on the unrounded `line.value`, the binding equality is `minDownPayment === price − bankMax` unrounded, and displayed `Y` need not equal `買價 − displayed X` to the decimal.

- **NIT-1 (§4.3 self-contradictory rate prose)** — **Fixed.** §4.3 now leads with the single rule ("always feed `resolvedLoan.blendedRate`") then gives the two-case justification; the earlier "Feed the program rate" sentence is deleted.

- **NIT-2 (鑑價比例 must be un-gated for downPayment)** — **Fixed.** §6.2 now gives the exact gate change: render the 鑑價比例 block + `loan-appraisal-note` under `loanInputMode === 'program' || loanInputMode === 'downPayment'`; explicitly confirms the LTV/cap editor block and `loan-resolved-readout` keep their `=== 'program'` gate (NOT widened) and that `downPayment` uses its own `loan-downpayment-readout`.

---

The design is ready for review. Doc path: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign/.agents/tasks/design.md`.
