# Design — 房屋狀態（成屋 / 預售屋）貸款模型修正

- **Target doc**: `.agents/tasks/design.md`
- **Worktree**: `property-decision-analyzer/.worktrees/end-wealth-redesign` (branch `end-wealth-redesign`)
- **Pass**: REVISION pass. A prior `design-review.json` exists (verdict APPROVED) but it reviewed a **different and now-superseded model** — a generic "頭期款 第三輸入模式" whose formula was `loanAmount = min(買價 − 頭期款, 買價×LTV)`. **That model is WRONG for this task** and is explicitly corrected here (see §0). The authoritative source is the user's confirmed loan model in the original request (messages 4, 11), which this design implements verbatim. Verified against current source: `loanProgram.ts`, `App.tsx`, `calculator.ts`, `types/index.ts`, `FinancialForm.tsx`, and the existing `*.downpayment.test.*` suites.

---

## 0. Why this is a model correction, not a NIT pass (READ FIRST)

The current code (`resolveDownPaymentLoan` in `loanProgram.ts`, the 3-mode selector `program | manual | downPayment`) implements:

```
bankMax    = resolveLoan(...).loanAmount   // = 買價 × LTV (via 鑑價/cap/blend)
wantLoan   = max(0, 買價 − 頭期款)
loanAmount = min(wantLoan, bankMax)        // ← LTV ceiling is on FULL PRICE
```

Feed the task's authoritative oracle (買價 1321, 頭期款 321, LTV 70%, 鑑價 100%):
- Current code: `bankMax = 1321 × 0.7 = 924.7`; `wantLoan = 1000`; `loanAmount = min(1000, 924.7) = 924.7`.
- **User's confirmed answer: `銀行貸款 = 700`.**

924.7 ≠ 700 → **the current formula contradicts the user's model.** The prior APPROVED review validated internal consistency of the *old* framing; it did not test against these oracles because they were not its model. Per the task statement ("the current code is WRONG and must be corrected") and the precedence rule (original user request text wins over any prior design/review), the core formula must change:

**The LTV ceiling multiplies the REMAINDER after 頭期款 ( 買價 − 頭期款 ), NOT the full 買價.**

```
貸款母數    = 買價 − 頭期款
bank loan   = (買價 − 頭期款) × LTV          // LTV applied to the remainder
自備款      = 貸款母數 − bank loan = (買價 − 頭期款) × (1 − LTV)
```

With 買價 1321, 頭期款 321, LTV 70%: `(1321 − 321) × 0.7 = 700` ✓. This is the whole point of the change.

Additionally, this task reframes the UI from a 3-way **輸入模式** (program | manual | downPayment) into a **房屋狀態 toggle (成屋 / 預售屋)** that is orthogonal to the existing LTV-input machinery. 成屋 is the default and must reproduce current numbers to the cent; 預售屋 is the new remainder-×-LTV path with a 頭期款 input.

---

## 1. Summary

The user buys a property for 買價 萬. Two real-world situations differ in whether there is a 頭期款 before handover:

- **成屋（resale / existing home）— DEFAULT.** No 頭期款. The bank lends `買價 × LTV` (where the LTV ceiling is the program/鑑價/額度上限/混合/適用性logic already in `resolveLoan`). 自備款 = 買價 − bank loan. This is **exactly today's `program` behavior** and must stay bit-identical.
- **預售屋（pre-sale）— NEW.** There is a 頭期款 (訂金 + 簽約金 + 各期開工款; cash paid before handover). The loan母數 is `買價 − 頭期款`; the bank lends `(買價 − 頭期款) × LTV`; 自備款 = `貸款母數 − bank loan = (買價 − 頭期款) × (1 − LTV)`. Total cash out of pocket (today, at t0) = `頭期款 + 自備款 = 買價 − bank loan`.

This design replaces the current `loanInputMode: 'program' | 'manual' | 'downPayment'` third value with a **房屋狀態 toggle `houseStatus: 'resale' | 'presale'`** that sits alongside the existing LTV-input machinery. The key semantic: **LTV multiplies `買價` in 成屋 but `買價 − 頭期款` in 預售屋.** Everything downstream (`loanAmount → initialInvestment → BOTH SELL & HOLD end-wealth; blendedRate → HOLD mortgage/interest`) is unchanged — only *how we arrive at `loanAmount`* differs.

The default (成屋) produces the same `loanAmount` as today's `program` mode to the cent, so every existing number and the strict regression suite is preserved.

### User-confirmed scope (do NOT re-open — messages 5–12)
- **No 換約轉手 modeling** (message 11, Q2).
- **No time-axis / staged-payment timing** (message 11, Q3): 頭期款 and 自備款 are both treated as paid "now" at t0; no per-installment discounting; the forward end-wealth horizon logic (`holdingPeriodYears`, annualization) is unchanged.
- **個人信用 / 償債能力 is acknowledged only in an honest label** as a factor the tool does NOT model. LTV / 程式方案成數上限 is the proxy. No fabricated credit model (message 11's own framing).

### Out of scope
- No change to any engine arithmetic in `calculator.ts` (`calculateSellNow` / `calculateHoldAndRent` / `sellEndWealth` / `holdEndWealth` / `decideRecommendation` / `calculateBreakEvenYears` untouched).
- No change to the `manual`（自訂貸款金額）path (decision in §6.4: it stays and keeps working, orthogonal to the toggle).
- No change to 鑑價 (Part A) or 自備款/雜費 (Part B) display semantics beyond composing the new 預售屋 math on top of them.

---

## 2. The LTV ceiling is `resolveLoan`'s output — reuse it, do not re-derive

`resolveLoan(purchasePrice, program, overrides, houseTypeProfile)` already owns the entire ceiling pipeline (verified in `src/utils/loanProgram.ts`), for a basis price `P`:

1. **applicability-revert**: `selfUseOnly` program + non-self-use house type → effective program becomes 一般貸款.
2. **鑑價 floor**: `appraisalValue = P × appraisalRatioPct/100`; `loanBase = min(appraisalValue, P)`; `baseLoanable = loanBase × ltvPct/100`.
3. **額度上限 cap + blend**: `baseLoanable ≤ cap` → `loanAmount = baseLoanable`; else cap part @ program rate + excess topped up @ 一般貸款 LTV/rate (clamped ≥ 0); `blendedRate` = principal-weighted.
4. Returns `{ loanAmount, blendedRate, loanBase, appraisalValue, appraisalBinding, … }`.

**The only change this feature makes to the ceiling is the basis price `P` fed into `resolveLoan`:**

| Mode | basis `P` passed to `resolveLoan` | resulting bank loan |
|------|-----------------------------------|---------------------|
| 成屋 (resale, DEFAULT) | `P = 買價` (`purchasePrice`) | `resolveLoan(買價, …).loanAmount` = 買價×LTV (via 鑑價/cap/blend) |
| 預售屋 (presale) | `P = 買價 − 頭期款` (the 貸款母數) | `resolveLoan(買價 − 頭期款, …).loanAmount` = (買價−頭期款)×LTV (via 鑑價/cap/blend) |

This is the cleanest possible correction: the ceiling math (LTV, 鑑價 floor, 額度上限 cap, 混合, 適用性回退) is **not duplicated** — it is reused by changing the single scalar `P`. The entire cap/blend/revert machinery then applies to `(買價 − 頭期款)` for 預售屋, exactly as the task requires ("LTV ceiling … applied to (買價 − 頭期款) instead of 買價"). No parallel ceiling implementation exists; the old `resolveDownPaymentLoan` (which took a precomputed `bankMax` and did `min(買價−頭期款, bankMax)`) is **deleted** (§9).

> **Why feed the basis into `resolveLoan` rather than scaling its output?** Because 鑑價 floor (`min(appraisalValue, P)`) and 額度上限 cap are **non-linear in `P`**. You cannot get `(買價−頭期款)×LTV` with a correct 鑑價 floor / cap by scaling `買價×LTV`. The floor and cap must see `P = 買價 − 頭期款` directly. Re-calling `resolveLoan` with the remainder basis is the correct, single-source way (confirmed §4.3 appraisal-in-both-modes).

---

## 3. The two-status model

A new piece of state `houseStatus: 'resale' | 'presale'` (default `'resale'`), orthogonal to the existing `loanInputMode: 'program' | 'manual'` (the third value `'downPayment'` is removed).

| House status | 頭期款 input? | basis `P` for `resolveLoan` | bank loan | 自備款 | identity initialInvestment = 買價 − loan |
|---|---|---|---|---|---|
| 成屋 (DEFAULT) | NO | `買價` | `resolveLoan(買價,…).loanAmount` | 買價 − loan | holds (= 自備款) |
| 預售屋 | YES (`downPaymentWan`) | `max(0, 買價 − 頭期款)` | `resolveLoan(買價−頭期款,…).loanAmount` | 貸款母數 − loan | holds (= 頭期款 + 自備款) |

The resolved `loanAmount` (and `blendedRate`) are threaded into the engine via the existing `financialForEngine` construction in `App.handleCalculate` — **downstream is status-agnostic**; the engine never learns which status produced the number.

### Interaction of 房屋狀態 with 貸款輸入模式 (decision)
- **`loanInputMode === 'program'`** (the LTV-driven path): 房屋狀態 selects the basis `P` for the `resolveLoan` call (成屋 → 買價; 預售屋 → 買價−頭期款). This is where the whole feature lives.
- **`loanInputMode === 'manual'`**: the user types `loanAmount` directly; 房屋狀態 and 頭期款 are irrelevant and the 頭期款 field is hidden. Kept working unchanged (§6.4).

So the 房屋狀態 toggle is only meaningful in `program` mode. The 預售屋 頭期款 input is shown **only when `loanInputMode === 'program' && houseStatus === 'presale'`**.

---

## 4. 預售屋 computation

### 4.1 Where the math lives

No new precomputed-`bankMax` helper. Instead, in `App.handleCalculate` (and the `FinancialForm` live readout), the basis price is chosen **before** the `resolveLoan` call:

```ts
// 貸款母數 basis: 成屋 → 買價; 預售屋 → 買價 − 頭期款 (clamp ≥ 0)
const loanBasisPrice =
  loanInputMode === 'program' && houseStatus === 'presale'
    ? Math.max(0, purchasePrice - downPaymentGuarded)   // 貸款母數
    : purchasePrice;                                     // 成屋 / 其餘

const resolvedLoan = resolveLoan(loanBasisPrice, loanProgram, effectiveOverrides, houseTypeProfile);
```

Then a **tiny pure helper `resolvePresaleFunding`** (replaces `resolveDownPaymentLoan`) turns the resolved loan + 買價 + 頭期款 into the display breakdown (自備款, 總現金, guards). It performs NO ceiling math — it consumes `resolvedLoan.loanAmount` as the bank loan and only does subtractions:

```ts
export interface PresaleFunding {
  loanBasis: number;      // 貸款母數 = max(0, 買價 − 頭期款)
  bankLoan: number;       // 銀行貸款 = resolveLoan(loanBasis,…).loanAmount (already ≥ 0, ≤ loanBasis for LTV≤100)
  downPayment: number;    // 採用的頭期款（= clamp 後；0 ≤ · ≤ 買價）
  selfPayRemainder: number;// 自備款 = loanBasis − bankLoan  (= (買價−頭期款)×(1−LTV) when 鑑價100/no cap)
  totalCashNow: number;   // 總現金 = 頭期款 + 自備款 = 買價 − bankLoan
}

/**
 * @param purchasePrice 買價（萬元；呼叫端已保證 Number.isFinite）
 * @param downPaymentInput 頭期款（萬元；可能 NaN/負/空/≥買價）
 * @param bankLoan resolveLoan(買價−頭期款,…).loanAmount（已含鑑價 floor / LTV / cap / 混合 / 回退）
 */
export function resolvePresaleFunding(
  purchasePrice: number,
  downPaymentInput: number,
  bankLoan: number,
): PresaleFunding
```

### 4.2 Algorithm (all guards — NO NaN/Infinity, NO division)

```
price = Number.isFinite(purchasePrice) ? Math.max(0, purchasePrice) : 0
// 頭期款守衛：空白/NaN/非有限 → 0；負 → 0；≥買價 → clamp 買價
dpRaw = Number.isFinite(downPaymentInput) ? downPaymentInput : 0
dp    = Math.min(Math.max(0, dpRaw), price)

loanBasis = Math.max(0, price - dp)                         // 貸款母數 ∈ [0, price]
loan      = Number.isFinite(bankLoan) ? Math.max(0, Math.min(bankLoan, loanBasis)) : 0
           // clamp ≥0 AND ≤ loanBasis. 見 §4.4 ⚠️：resolveLoan 不保證 ≤ loanBasis (LTV>100)
selfPayRemainder = loanBasis - loan                          // 自備款 ∈ [0, loanBasis]
totalCashNow     = price - loan                              // 總現金 = 頭期款 + 自備款 ∈ [0, price]
downPayment      = dp
```

Every output is finite: `price ≥ 0`; `dp ∈ [0, price]`; `loanBasis ∈ [0, price]`; `loan = min(finite≥0, loanBasis) ∈ [0, loanBasis]`; `selfPayRemainder = loanBasis − loan ∈ [0, loanBasis]`; `totalCashNow = price − loan ∈ [0, price]`. **No division anywhere** → no NaN/Infinity even when `price = 0` (all collapse to 0).

> **The `loanBasis` basis is already applied inside `resolveLoan` (§4.1).** `bankLoan` passed in is `resolveLoan(loanBasis, …).loanAmount`, so `selfPayRemainder = loanBasis − bankLoan` is the honest 自備款 for the remainder-×-LTV model. The helper does not re-apply LTV.

> **Clamp `min(bankLoan, loanBasis)` is load-bearing.** `resolveLoan` does NOT clamp `ltvPct ≤ 100` (source: `ltvPct = overrides?.ltvPct ?? effective.defaultLtvPct`, no upper bound; 一般貸款 `cap = Infinity`). So with `appraisalRatioPct = 100` and `ltvPct > 100`, `resolveLoan(loanBasis,…).loanAmount = loanBasis × ltvPct/100 > loanBasis`. The `min(bankLoan, loanBasis)` keeps `loan ≤ loanBasis` (you cannot borrow more than the 貸款母數) and keeps `selfPayRemainder ≥ 0`. The implementer **MUST NOT** drop this `min`. Pinned by AC-P7 / T-P7.

### 4.3 鑑價 (appraisalRatioPct) interacts in BOTH statuses

`appraisalRatioPct` is folded into `effectiveOverrides` (as today) and passed to `resolveLoan`, so the 鑑價 floor applies to whatever basis `P` is used:
- 成屋: floor on 買價 → `loanBase = min(買價×ratio/100, 買價)`, then ×LTV.
- 預售屋: floor on 貸款母數 → `loanBase = min((買價−頭期款)×ratio/100, 買價−頭期款)`, then ×LTV.

In both, `appraisalRatioPct < 100` lowers `loanBase` → lowers bank loan → raises 自備款. The 鑑價比例 input is therefore shown in BOTH statuses (§6.3). This satisfies the task's "appraisalRatioPct<100 lowering the ceiling in BOTH modes".

### 4.4 Interest rate fed to the engine

**Scope: this rule is for `program` mode only** (both 成屋 and 預售屋 *within* `program` mode). In `program` mode, both statuses feed `resolvedLoan.blendedRate` (unchanged from today's `program` path). For 預售屋, `resolvedLoan` is the one computed on the `買價 − 頭期款` basis, so its `blendedRate` already reflects any cap/blend on the 貸款母數. One rule, no status-conditional:

```
rate = resolvedLoan.blendedRate          // program mode (成屋 and 預售屋)
```

**`manual` mode is untouched (§6.4 / §7.2 `else` branch):** the engine keeps using `data.loanInterestRate`; `financialForEngine = financialData` with no rate override. So "both statuses" here means "the two 房屋狀態 within program mode," NOT "all input modes" — do not over-read it as overriding the manual path.

### 4.5 Edge cases (explicit)

| Input (預售屋) | Handling | Result |
|---|---|---|
| 頭期款 ≥ 買價 | `dp = price` → `loanBasis = 0` → `resolveLoan(0,…).loanAmount = 0` → `loan = 0` | 全額自備; bankLoan 0; 自備款 0; 總現金 = 買價. `initialInvestment = 買價 − 0 = 買價 > 0` → CAGR finite. |
| 頭期款 ≤ 0 / 負 | `dp = 0` → `loanBasis = 買價` → `resolveLoan(買價,…)` | **Degenerates toward 成屋**: loan = 買價×LTV, 自備款 = 買價×(1−LTV), 總現金 = 買價 − loan. (DOCUMENTED: 0-down 預售屋 ≡ 成屋 numerically.) |
| 頭期款 blank（空字串）| UI passes `0` (`parseFloat(...) || 0`) → same as 頭期款 = 0 | as above (→ 成屋-equivalent). |
| 頭期款 = NaN (unparseable) | guard → 0 | as above. No NaN propagates. |
| 買價 = 0 / 未輸入 | `price = 0` → all outputs 0; readout/notice suppressed when `price ≤ 0` (mirror existing `purchasePrice > 0` gate) | benign zero, no NaN. |
| LTV override > 100 (bankLoan > loanBasis) | `min(bankLoan, loanBasis)` clamps | loan = loanBasis; 自備款 = 0; 總現金 = 頭期款. Finite. (⚠️ §4.2 — must not drop the `min`.) |
| LTV = 0 or 鑑價 0 → bankLoan 0 | `loan = 0` | 自備款 = loanBasis; 總現金 = 買價. Finite. |

**0-down semantics decision**: blank/≤0 頭期款 in 預售屋 reduces to the 成屋 computation (`買價 × LTV`). This is the intuitive "I haven't put anything down yet" reading and makes switching 成屋↔預售屋 with 頭期款 = 0 produce identical numbers — a natural continuity, and it means a mis-left-blank 頭期款 never produces a surprising result.

---

## 5. Both oracles reproduced BY HAND

**Oracle A — 預售屋, 買價 1321, 頭期款 321, LTV 70%, 鑑價 100%:**
- `dp = 321`; `loanBasis = max(0, 1321 − 321) = 1000` → **貸款母數 1000** ✓
- `resolveLoan(1000, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 })`: `appraisalValue = 1000×100/100 = 1000`; `loanBase = min(1000, 1000) = 1000`; `baseLoanable = 1000 × 70/100 = 700`; cap = Infinity → `loanAmount = 700`. → **銀行貸款 700** ✓
- `selfPayRemainder = 1000 − 700 = 300` → **自備款 300** ✓
- `totalCashNow = 1321 − 700 = 621` (= 頭期款 321 + 自備款 300 = 621) → **總現金 621** ✓
- `initialInvestment = 買價 − loan = 1321 − 700 = 621 = totalCashNow` ✓ identity holds.

**Oracle B — 預售屋, 買價 1321, 頭期款 121, LTV 70%, 鑑價 100%:**
- `dp = 121`; `loanBasis = 1321 − 121 = 1200` → **貸款母數 1200** ✓
- `resolveLoan(1200, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 })`: `loanBase = min(1200,1200) = 1200`; `baseLoanable = 1200 × 0.7 = 840`; cap Infinity → `loanAmount = 840`. → **銀行貸款 840** ✓
- `selfPayRemainder = 1200 − 840 = 360` → **自備款 360** ✓
- `totalCashNow = 1321 − 840 = 481` (= 頭期款 121 + 自備款 360 = 481) → **總現金 481** ✓
- `initialInvestment = 買價 − loan = 1321 − 840 = 481 = totalCashNow` ✓ identity holds.

> The task statement pins Oracle B through 自備款 360; 總現金 481 is the internally-consistent completion (`1321 − 840 = 121 + 360`) and is restated here in bold for presentation parity with Oracle A (pinned in AC-P3 / T-P3).

Both oracles are exact. (Note the floating-point reality: `1321 × 0.7` in the OLD code produced `924.7`; here the basis is an integer `1000`/`1200`, so `1000 × 0.7 = 700` and `1200 × 0.7 = 840` are exact to the cent — the oracles are clean.)

---

## 6. UI design (`FinancialForm.tsx`)

### 6.1 房屋狀態 toggle (placement)
A 2-button toggle placed at the **top of the 貸款資訊 block, above the 貸款方案 select** (房屋狀態 logically precedes loan terms — it decides whether there is a 頭期款 at all). `role="group"`, `aria-label="房屋狀態"`:

```
[ 成屋（中古/新成屋） ]  [ 預售屋 ]
  house-status-resale      house-status-presale   ← NEW testids
```

- Default active = 成屋. `aria-pressed` reflects active status. Clicking calls `onHouseStatusChange('resale' | 'presale')`.
- Honest sub-caption under the toggle: 「成屋：買價 × 成數為銀行貸款；預售屋：先付頭期款，貸款母數 = 買價 − 頭期款，再乘成數。」

### 6.2 頭期款 input — shown ONLY in 預售屋 (and `program` mode)
Rendered iff `loanInputMode === 'program' && houseStatus === 'presale'`:
- **頭期款 input** (萬元): `data-testid="loan-downpayment-input"` (reuse existing testid to minimize churn), `type=number`, `min=0`, `step=1`, `value={downPaymentWan || ''}`, `onChange → onDownPaymentChange(parseFloat || 0)`, placeholder 「例如：321（訂金＋簽約金＋各期開工款）」.
  - Label: 「頭期款（萬元；交屋前已付現金：訂金＋簽約金＋各期開工款）」.
- **Funding readout** (iff `purchasePrice > 0`), `data-testid="loan-presale-readout"` (renamed from `loan-downpayment-readout`):
  - 「貸款母數 = 買價 − 頭期款 = **{loanBasis.toFixed(1)}** 萬 · 銀行貸款（母數 × 成數）= **{bankLoan.toFixed(1)}** 萬 · 自備款 = **{selfPayRemainder.toFixed(1)}** 萬 · 今日總現金（頭期款＋自備款）= **{totalCashNow.toFixed(1)}** 萬」.
  - Computed from the **same** `resolvePresaleFunding(purchasePrice, downPaymentWan, resolvedPresale.loanAmount)` the compute path uses (where `resolvedPresale = resolveLoan(買價−頭期款, …)`) → readout == analysis result.
- **Honest caption** (sub-line, gray), `data-testid="loan-presale-credit-note"`: 「銀行實際可貸金額亦受個人信用、收入與償債能力、銀行政策影響；本工具以方案／成數／鑑價上限為估算基準，未納入個人信用評分。」 (see §8).

### 6.3 鑑價比例 input shown in BOTH statuses
The 鑑價比例 block (`loan-appraisal-input` + `loan-appraisal-note`) is shown whenever `loanInputMode === 'program'` (i.e. in both 成屋 and 預售屋), because 鑑價 lowers the ceiling in both (§4.3).
- **Exact gate change**: today the 鑑價 block is gated `{(loanInputMode === 'program' || loanInputMode === 'downPayment') && (…)}` (FinancialForm.tsx ~line 300, from the old 3-mode work). Simplify it back to `{loanInputMode === 'program' && (…)}` — since 房屋狀態 is now orthogonal and both statuses live inside `program`, the appraisal input is correctly shown in both. The LTV/利率/cap editor block and `loan-resolved-readout` keep their `loanInputMode === 'program'` gate (they apply to both statuses; their numbers already reflect the chosen basis because `resolved` is computed on `loanBasisPrice`).

### 6.4 自訂貸款金額 (manual) mode — kept, orthogonal (decision)
The `manual`（自訂貸款金額）mode **stays** (task: "decide and keep it working if present"). Decision: the 房屋狀態 toggle is only active/visible-as-meaningful in `program` mode; in `manual` mode the user types `loanAmount` directly and 房屋狀態/頭期款 are ignored (頭期款 field hidden). The three selector buttons are reduced back to **two** (`loan-mode-program`, `loan-mode-manual`); the old `loan-mode-downpayment` button is **removed** (its role is subsumed by 預售屋 within program mode). This keeps `manual` working unchanged and avoids a confusing "頭期款 as an input mode" that conflated two orthogonal concepts.

### 6.5 Shared 貸款金額 / 貸款利率 display fields
These disabled readout fields currently branch on `program | downPayment`. Rewrite:
- `loanInputMode === 'program'` (both 成屋 and 預售屋): disabled; value = `parseFloat(resolved.loanAmount.toFixed(1))`, rate = `parseFloat(resolved.blendedRate.toFixed(3))` — where `resolved` is computed on `loanBasisPrice` (so in 預售屋 it already shows the remainder-×-LTV loan). Single-sourced with the readout.
- `loanInputMode === 'manual'`: editable, bound to `data.loanAmount` / `data.loanInterestRate` (unchanged).
- The disabled-field caption in 預售屋 reads 「（預售屋：貸款母數 = 買價 − 頭期款，再乘成數；此欄僅供顯示）」; in 成屋 「（成屋：買價 × 成數；此欄僅供顯示）」.

---

## 7. Wiring

### 7.1 `App.tsx` state + props
- **Replace** the `loanInputMode` union's third value: `type LoanInputMode = 'program' | 'manual'` (drop `'downPayment'`).
- **Add** `type HouseStatus = 'resale' | 'presale'` and `const [houseStatus, setHouseStatus] = useState<HouseStatus>('resale');`
- Keep `const [downPaymentWan, setDownPaymentWan] = useState<number>(0);` (now read only in 預售屋).
- Pass to `FinancialForm`: `houseStatus`, `onHouseStatusChange={setHouseStatus}`, plus the existing `downPaymentWan`/`onDownPaymentChange`, `loanInputMode`/`onLoanInputModeChange`.
- Add `houseStatus` to `handleCalculate`'s `useCallback` dependency array (keep `downPaymentWan`).

### 7.2 `App.handleCalculate` — choose basis, then resolveLoan, then fund
Replace the current 3-way `financialForEngine` block. `resolveLoan` is still called once, but on the status-selected basis:

```ts
const houseTypeProfile = HOUSE_TYPE_PROFILES[houseType];
const loanProfile = LOAN_PROGRAM_PROFILES[loanProgram];
const effectiveOverrides: LoanOverrides = { ...loanOverrides, appraisalRatioPct };

// 頭期款守衛（供 basis 計算與 funding 共用）
const dpGuard = Number.isFinite(downPaymentWan) ? Math.max(0, downPaymentWan) : 0;
const isPresale = loanInputMode === 'program' && houseStatus === 'presale';
const loanBasisPrice = isPresale
  ? Math.max(0, propertyData.purchasePrice - dpGuard)   // 貸款母數
  : propertyData.purchasePrice;                          // 成屋 / manual

const resolvedLoan = resolveLoan(loanBasisPrice, loanProgram, effectiveOverrides, houseTypeProfile);

let financialForEngine: FinancialData;
let presaleFunding: PresaleFunding | undefined;
if (loanInputMode === 'program') {
  financialForEngine = {
    ...financialData,
    loanAmount: resolvedLoan.loanAmount,
    loanInterestRate: resolvedLoan.blendedRate,
  };
  if (isPresale) {
    presaleFunding = resolvePresaleFunding(
      propertyData.purchasePrice, downPaymentWan, resolvedLoan.loanAmount,
    );
  }
} else { // 'manual'
  financialForEngine = financialData;
}
```

> **CRITICAL — `resolvedLoan` is now on the 貸款母數 basis in 預售屋.** `financialForEngine.loanAmount = resolvedLoan.loanAmount` is the remainder-×-LTV loan (e.g. 700 for Oracle A), NOT 買價×LTV. The engine then computes `initialInvestment = 買價 − 700 = 621 = totalCashNow`. This is the whole correction, and it threads to BOTH SELL and HOLD exactly as today (§4 identity).

> **`resolvedLoan` display telemetry in 預售屋**: `scenario.resolvedLoan` now carries the母數-basis resolve, so the breakdown's LTV/鑑價/混合 lines describe the 預售屋 math correctly (loanBase = min(appraisal(母數), 母數)). The 鑑價基準 line's `purchasePrice` interpolation must use the **basis** so it reads honestly — see §7.3.

### 7.3 Breakdown lines (engine-sourced, anti-drift)
- **`scenarioWithParams`** adds `presaleFunding` (replaces `downPaymentResolved`) — set only in 預售屋, `undefined` otherwise. Add `presaleFunding?: PresaleFunding` to `ScenarioData` (§9). Keep threading `resolvedLoan`, `loanOverrides`, `loanProfile` as today.
- **In `calculator.ts` `appendEndWealthAndMetaLines`**, replace the `downPaymentResolved`/`financial.downPaymentCap` block with a 預售屋 funding line pushed **only in 預售屋** (so 成屋/default never emits it → DOM unchanged):

```ts
const pf = scenario.presaleFunding;
if (pf) {
  metaLines.push({
    id: 'financial.presaleFunding',
    label: '預售屋資金結構',
    value: pf.totalCashNow,
    unit: '萬',
    formula: `貸款母數 = 買價 ${f(purchasePrice)} − 頭期款 ${f(pf.downPayment)} = ${f(pf.loanBasis)}；銀行貸款 = 母數 × 成數 = ${f(pf.bankLoan)}；自備款 = ${f(pf.loanBasis)} − ${f(pf.bankLoan)} = ${f(pf.selfPayRemainder)}；今日總現金 = 頭期款 ${f(pf.downPayment)} + 自備款 ${f(pf.selfPayRemainder)} = ${f(pf.totalCashNow)}`,
    note: '預售屋：頭期款與自備款皆視為今日投入（未做分期時間折現）；銀行可貸亦受個人信用等影響，此為方案/成數/鑑價估算',
  });
}
```

  - Last number of `formula` equals `f(value)` (= `f(totalCashNow)`), satisfying the anti-drift contract. `value` is the unrounded `totalCashNow`; all `.toFixed`/`f(...)` are display-only.
  - **Identity check embedded**: `totalCashNow = 買價 − bankLoan = initialInvestment` (= `sellNow.initialInvestment`), so the funding line and the engine's `initialInvestment` line are mutually consistent.
- **The 鑑價基準 line** (`financial.appraisalBasis`, pushed when `resolvedLoan.appraisalBinding`) already interpolates `purchasePrice`. Because `resolvedLoan` is now on the 母數 basis in 預售屋, its `loanBase`/`appraisalValue` are relative to the 母數. To avoid an honesty bug (the line would compare 鑑價 against the full 買價 while `loanBase` is on the 母數), pass the **basis price** to `appendEndWealthAndMetaLines` for that line's interpolation in 預售屋. Concretely: `appendEndWealthAndMetaLines` already receives an explicit `purchasePrice` param (verified, from the Part B work); thread a new optional `loanBasisPrice` (defaulting to `purchasePrice`) and use it in the 鑑價基準 formula string's "成交價/基準" slot. In 成屋 `loanBasisPrice === purchasePrice` so the line is unchanged (default-mode preservation). This keeps the 鑑價 line honest in 預售屋. This is the single chosen approach: thread `loanBasisPrice` into `appendEndWealthAndMetaLines` (defaulting to `purchasePrice`) and use it for the 鑑價基準 line's 成交價/基準 slot — no alternative path.

### 7.4 `ResultsPanel.tsx`
- Replace `const downPaymentCapLine = lineOf(sellNow.breakdown, 'financial.downPaymentCap');` with `const presaleFundingLine = lineOf(sellNow.breakdown, 'financial.presaleFunding');`.
- Render it in the existing meta block with `data-testid="line-presaleFunding"`; include it in the block's render guard (replacing `downPaymentCapLine`).

### 7.5 `FinancialForm` live readout uses the same helper + same basis
The form computes `resolvedPresale = resolveLoan(max(0, purchasePrice − downPaymentWan), loanProgram, { ...loanOverrides, appraisalRatioPct }, houseTypeProfile)` and `resolvePresaleFunding(purchasePrice, downPaymentWan, resolvedPresale.loanAmount)` for the readout — identical construction to `handleCalculate`, so readout == analysis result (same single-source discipline as today's `loan-resolved-readout`).

---

## 8. Honest labeling — no fabricated credit model

The user named four drivers of bank-lendable amount (message 11): 成數、鑑價、個人信用／償債能力、貸款方案. The tool models **three** (成數 via LTV, 鑑價 via appraisalRatioPct, 方案 via program/cap/revert) and does **NOT** model 個人信用／償債能力.
- Every surface stating a bank loan carries: 「銀行實際可貸金額亦受個人信用、收入與償債能力、銀行政策影響；本工具以方案／成數／鑑價上限為估算基準，未納入個人信用評分。」
- Wording uses 「估算基準」/「最多可貸」, never 「保證」/「核貸」.
- Consistent with existing honesty discipline (`verified:false → 待確認佔位值`, 鑑價 as USER ASSUMPTION).

---

## 9. Files / functions / types / testids changed

**`src/types/index.ts`**
- `LoanInputMode`: drop `'downPayment'` → `'program' | 'manual'`.
- Add `export type HouseStatus = 'resale' | 'presale';`.
- **Remove** `DownPaymentResolved`; **add** `PresaleFunding` interface (§4.1).
- `ScenarioData`: remove `downPaymentResolved?`, add `presaleFunding?: PresaleFunding`.

**`src/utils/loanProgram.ts`**
- **Remove** `resolveDownPaymentLoan`. **Add** pure `resolvePresaleFunding(purchasePrice, downPaymentInput, bankLoan): PresaleFunding` (§4.1–4.2). `resolveLoan` unchanged (it is reused with a母數 basis, no code change).

**`src/App.tsx`**
- Remove `downPayment` from `loanInputMode`; add `houseStatus` state; compute `loanBasisPrice`; call `resolveLoan` on the basis; 2-way `financialForEngine` + optional `presaleFunding`; thread `presaleFunding` + `loanBasisPrice`; update deps (`houseStatus` in, `downPaymentWan` kept); pass new props to `FinancialForm`; import `resolvePresaleFunding` instead of `resolveDownPaymentLoan`.

**`src/components/forms/FinancialForm.tsx`**
- New props `houseStatus`, `onHouseStatusChange`; drop the 3rd (`loan-mode-downpayment`) button; add 房屋狀態 2-button toggle; 預售屋 頭期款 block gated `program && presale`; rename readout testid; simplify 鑑價 gate to `program`; rewrite shared 貸款金額/利率 disabled-field branches; import `resolvePresaleFunding`; compute `resolvedPresale` on the 母數 basis for the readout.

**`src/utils/calculator.ts`**
- In `appendEndWealthAndMetaLines`: replace `financial.downPaymentCap` block with `financial.presaleFunding` (push iff `scenario.presaleFunding`); thread optional `loanBasisPrice` param (default = `purchasePrice`) for the 鑑價基準 line in 預售屋. No arithmetic change; no end-wealth change.

**`src/components/results/ResultsPanel.tsx`**
- Replace `downPaymentCapLine`/`line-downPaymentCap` with `presaleFundingLine`/`line-presaleFunding`.

**Testids**: **removed** `loan-mode-downpayment`, `loan-downpayment-readout`, `loan-downpayment-notice`, `line-downPaymentCap`. **added** `house-status-resale`, `house-status-presale`, `loan-presale-readout`, `loan-presale-credit-note`, `line-presaleFunding`. **kept** `loan-downpayment-input` (now the 預售屋 頭期款 field), `loan-mode-program`, `loan-mode-manual`, `loan-appraisal-input`, `loan-resolved-readout`.

---

## 10. Functional Requirements

- **FR-1** 房屋狀態 toggle `resale | presale`; default `resale`. 預售屋 頭期款 field visible ONLY when `program && presale`.
- **FR-2** 成屋: `loanAmount = resolveLoan(買價, …).loanAmount`; 自備款 = 買價 − loanAmount. Reproduces current `program` numbers to the cent.
- **FR-3** 預售屋: `loanBasis = max(0, 買價 − 頭期款)`; `bankLoan = resolveLoan(loanBasis, …).loanAmount`; 自備款 = `loanBasis − bankLoan`; 總現金 = `買價 − bankLoan`. (LTV multiplies the 母數, not 買價.)
- **FR-4** 預售屋 edges: 頭期款 ≥ 買價 → loanBasis 0 → loan 0 (全額自備); 頭期款 ≤ 0/blank/NaN → loanBasis = 買價 → degenerates to 成屋; LTV>100 → `min(bankLoan, loanBasis)` clamp. No NaN/Infinity for any input (incl. 買價 = 0, bankLoan 0).
- **FR-5** Resolved `loanAmount` flows through the unchanged engine so BOTH `sellEndWealth` and `holdEndWealth` move with it; HOLD mortgage/interest use `resolvedLoan.blendedRate`.
- **FR-6** `appraisalRatioPct < 100` lowers the ceiling in BOTH statuses (floor applied to 買價 in 成屋, to 母數 in 預售屋), raising 自備款.
- **FR-7** 額度上限 cap/blend and applicability-revert respected in both statuses (they are inside `resolveLoan`, called on the status-selected basis).
- **FR-8** Switching 房屋狀態 (and `loanInputMode`) never leaves stale/NaN engine input; each status's inputs are independent state selected at compute time.
- **FR-9** 預售屋 funding breakdown emitted as an engine-sourced `FormulaLine` (anti-drift), rendered in `ResultsPanel`, present only in 預售屋.
- **FR-10** identity `initialInvestment = 買價 − loanAmount` holds in BOTH statuses (成屋: = 自備款; 預售屋: = 頭期款 + 自備款 = 總現金), so the end-wealth engine is unchanged.

## 11. Non-Functional Requirements

- **NFR-1 (to-the-cent preservation)** 成屋 (default) and `manual` produce **byte-identical** results to before: in 成屋 the basis is `買價` so `resolveLoan(買價,…)` is the identical call today's `program` makes; `resolvePresaleFunding` runs ONLY in 預售屋; `ScenarioData.presaleFunding` is `undefined` otherwise; the `financial.presaleFunding` line pushes ONLY in 預售屋; `loanBasisPrice` defaults to `purchasePrice` in 成屋 so the 鑑價基準 line is unchanged. Guarded by a strict `toBe` regression.
- **NFR-2 (no NaN/Infinity)** All helper/basis outputs finite for all inputs (§4.2 proof: no division, all clamps; `resolveLoan` already guards `price = max(0, …)`).
- **NFR-3 (single source of truth for ceiling)** The LTV/鑑價/cap/blend/revert ceiling is computed ONLY by `resolveLoan` (§2); `resolvePresaleFunding` does no ceiling math (consumes `resolveLoan(母數,…).loanAmount`). At least one unit test (T-P2) and one component test (T-P9) MUST derive the bank loan from a **live `resolveLoan(買價−頭期款, …)` call**, so a faked ceiling cannot pass and the母數-basis reuse is exercised end-to-end.
- **NFR-4 (anti-drift)** New `financial.presaleFunding` line's formula last-number equals `f(value)` (= `f(totalCashNow)`); `ResultsPanel` only renders.
- **NFR-5 (typecheck)** `tsc` 0 errors. `PresaleFunding` constructed solely by `resolvePresaleFunding`; `ResolvedLoan` still solely by `resolveLoan`. Removing `DownPaymentResolved`/`resolveDownPaymentLoan` must update all imports (App, FinancialForm, tests) — `tsc` enforces no dangling references.
- **NFR-6 (MCP stays mocked)** Unit/component tests do not hit MCP; market data `null` or fixture, as existing suites.

## 12. Acceptance Criteria (numbered, testable)

- **AC-1 (strict 成屋/default regression)** With `houseStatus === 'resale'` (default) and no 頭期款 interaction, `calculateAnalysis` output equals the pre-feature output to the cent: strict `toBe` on `resolveLoan(買價,…).loanAmount` / `initialInvestment` / `blendedRate` for a fixture; existing 278 unit + 36 e2e suites green (baseline.md).
- **AC-P2 (Oracle A, LIVE resolveLoan)** `basis = max(0, 1321 − 321) = 1000`; `bankLoan = resolveLoan(1000, '一般貸款', { ltvPct:70, appraisalRatioPct:100 }).loanAmount === 700`; `resolvePresaleFunding(1321, 321, 700)` → `loanBasis === 1000`, `bankLoan === 700`, `selfPayRemainder === 300`, `totalCashNow === 621`, `downPayment === 321`.
- **AC-P3 (Oracle B, LIVE resolveLoan)** `basis = 1200`; `bankLoan = resolveLoan(1200, '一般貸款', { ltvPct:70, appraisalRatioPct:100 }).loanAmount === 840`; `resolvePresaleFunding(1321, 121, 840)` → `loanBasis === 1200`, `bankLoan === 840`, `selfPayRemainder === 360`, `totalCashNow === 481`.
- **AC-P4 (頭期款 ≥ 買價)** `basis = 0` → `resolveLoan(0,…).loanAmount === 0`; `resolvePresaleFunding(1321, 1321, 0)` and `(1321, 2000, 0)` → `loanBasis === 0`, `bankLoan === 0`, `selfPayRemainder === 0`, `totalCashNow === 1321`, `downPayment === 1321` (clamped). No NaN.
- **AC-P5 (0/blank/NaN 頭期款 → 成屋-equivalent)** `basis = 1321`; `bankLoan = resolveLoan(1321, '一般貸款', {ltvPct:70, appraisalRatioPct:100}).loanAmount === 924.7`; `resolvePresaleFunding(1321, 0, 924.7)`, `(1321, -5, 924.7)`, `(1321, NaN, 924.7)` → `loanBasis === 1321`, `bankLoan === 924.7`, `selfPayRemainder === 396.3`, `totalCashNow === 396.3`, `downPayment === 0`. Equals 成屋 numbers. All fields `Number.isFinite`.
- **AC-P6 (鑑價 < 100 lowers ceiling, 預售屋)** `basis = 1000`; `resolveLoan(1000, '一般貸款', { ltvPct:70, appraisalRatioPct:80 }).loanAmount === min(1000×0.8, 1000)×0.7 === 800×0.7 === 560` (< 700). So lowering 鑑價 raises 自備款 (`1000 − 560 = 440 > 300`). (And same effect for 成屋 basis — AC-A2 below.)
- **AC-A2 (鑑價 < 100 lowers ceiling, 成屋)** `resolveLoan(1321, '一般貸款', { ltvPct:70, appraisalRatioPct:80 }).loanAmount === min(1321×0.8,1321)×0.7 === 1056.8×0.7 === 739.76` (< 924.7); 自備款 rises. (Already covered by existing T-A2; re-asserted to confirm BOTH-mode behavior.)
- **AC-P7 (LTV>100 clamp, load-bearing `min`)** `resolvePresaleFunding(1000, 200, 1000)` modeling `resolveLoan(800, …) = 800×1.25 = 1000 > loanBasis 800` (override LTV 125%): `loanBasis === 800`, `bankLoan === min(1000, 800) === 800` (NOT 1000), `selfPayRemainder === 0`, `totalCashNow === 200`. Fails if the `min` is dropped.
- **AC-P8 (bankLoan 0)** `resolvePresaleFunding(1321, 321, 0)` → `bankLoan === 0`, `selfPayRemainder === 1000`, `totalCashNow === 1321`, finite.
- **AC-9 (both end-wealths move)** Feeding 預售屋 `loanAmount` through the engine, changing 頭期款 (→ changes 母數 → changes `resolveLoan(母數,…).loanAmount`) changes BOTH `sellEW.endWealth` and `holdEW.endWealth` (`not.toBeCloseTo`).
- **AC-10 (identity holds both statuses)** For a fixture in each status, `sellNow.initialInvestment === 買價 − financialForEngine.loanAmount`, and in 預售屋 that equals `presaleFunding.totalCashNow` (= 頭期款 + 自備款).
- **AC-11 (component)** Selecting `house-status-presale` (in program mode) shows `loan-downpayment-input`; entering 頭期款 shows `loan-presale-readout` with 貸款母數/銀行貸款/自備款/總現金 matching the computed values; the credit honesty note is present.
- **AC-12 (no regression to DOM/results in 成屋)** In default (成屋) render: `loan-downpayment-input` / `loan-presale-readout` / `line-presaleFunding` ABSENT; `sellnow-endwealth`/`hold-endwealth` equal a 成屋 baseline.
- **AC-13 (no stale state on status switch)** program→(成屋)→(預售屋)→manual→(預售屋) leaves no NaN in any rendered readout/end-wealth value; switching back to 成屋 reproduces the 成屋 numbers.

## 13. Test plan

**Unit — `src/utils/loanProgram.test.ts`** (rewrite the existing `DOWN-PAYMENT — resolveDownPaymentLoan` describe block to `PRESALE — resolvePresaleFunding`; the old oracles 200→924.7 etc. are WRONG under the new model and MUST be replaced):
- **T-P1 (AC-1 strict)** `resolveLoan(1321, '一般貸款', { ltvPct:70, appraisalRatioPct:100 }).loanAmount` strict `toBe(924.7)` — the 成屋 ceiling is unchanged by adding `resolvePresaleFunding`.
- **T-P2 (AC-P2, Oracle A, LIVE)** derive `bankLoan = resolveLoan(1000, '一般貸款', { ltvPct:70, appraisalRatioPct:100 }).loanAmount` (assert `=== 700`), then `resolvePresaleFunding(1321, 321, 700)` →母數 1000 / 貸款 700 / 自備 300 / 總現金 621. (Strict `toBe` — the basis 1000 makes `1000×0.7 = 700` exact.)
- **T-P3 (AC-P3, Oracle B, LIVE)** `bankLoan = resolveLoan(1200, …).loanAmount === 840`; `resolvePresaleFunding(1321, 121, 840)` → 母數 1200 / 貸款 840 / 自備 360 / 總現金 481. *(Note: the task pins this oracle only through 自備款 360; 總現金 481 is the derived internally-consistent completion of the task-pinned 360 — `1321 − 840 = 121 + 360 = 481` — so the implementer treats 481 as a derived expected value, not an externally-pinned one.)*
- **T-P4 (AC-P4)** 頭期款 ≥ 買價 (= and >): `resolveLoan(0,…).loanAmount === 0`; funding → loan 0, 自備 0, 總現金 1321.
- **T-P5 (AC-P5)** 0 / −5 / NaN →母數 1321, loan 924.7, 自備 396.3, 總現金 396.3 (成屋-equivalent); every field `Number.isFinite`.
- **T-P6 (AC-P6 + AC-A2, LIVE)** 鑑價 interaction in BOTH bases: `resolveLoan(1000,{…,appraisalRatioPct:80}).loanAmount === 560` vs `=== 700` at 100 (預售屋 basis); `resolveLoan(1321,{…,80}).loanAmount === 739.76` vs `924.7` at 100 (成屋 basis). Both: lower 鑑價 → lower loan → higher 自備款.
- **T-P7 (AC-P7, load-bearing `min`)** `resolvePresaleFunding(1000, 200, 1000)` → `bankLoan === 800` (NOT 1000), 自備 0, 總現金 200. Pins the `min(bankLoan, loanBasis)` clamp.
- **T-P8 (AC-P8)** `resolvePresaleFunding(1321, 321, 0)` → loan 0, 自備 1000, 總現金 1321.
- **T-P9 (AC-9 end-wealth linkage)** reuse the file's `endWealthsFromLoan` helper on two 頭期款-derived loans (母數 basis): `loanA = resolveLoan(1000,…).loanAmount`, `loanB = resolveLoan(800,…).loanAmount` → both `sellEW`/`holdEW` differ.
- **T-P10 (AC-10 identity)** for 成屋 fixture `initialInvestment === 1321 − resolveLoan(1321,…).loanAmount`; for 預售屋 `initialInvestment === 1321 − resolveLoan(1000,…).loanAmount === presaleFunding.totalCashNow`.

**Component — `src/App.downpayment.test.tsx`** (rewrite; rename concept to presale; replace `loan-mode-downpayment` clicks with `house-status-presale`; MCP mocked):
- **T-P11 (AC-13 stale/NaN)** program(成屋) → presale → manual → presale: every rendered `loan-presale-readout`/`sellnow-endwealth`/`hold-endwealth` finite, money-shaped, no `NaN|Infinity`.
- **T-P12 (AC-9 App-level)** in 預售屋, change 頭期款 200→700 → both `sellnow-endwealth` and `hold-endwealth` change (`not.toBeCloseTo`). *(Note: the end-wealths will differ from the old test's values because the loan is now母數×LTV; update expected deltas accordingly — the assertion is "both change", not specific magnitudes.)*
- **T-P13 (AC-11)** select `house-status-presale`; type 頭期款 321 on a 買價-1321 fixture → `loan-presale-readout` shows 母數 1000 / 銀行貸款 700 / 自備款 300 / 總現金 621 (the rendered values are the `f(...)`-rounded views; assert the strings). The bank loan flows from the app's **live `resolveLoan(母數,…)`** (NFR-3 end-to-end proof). `loan-presale-credit-note` present.
- **T-P14 (AC-12 default-mode DOM preservation)** default (成屋) render: `loan-downpayment-input`/`loan-presale-readout`/`line-presaleFunding` ABSENT; `sellnow-endwealth`/`hold-endwealth` equal the 成屋 program baseline (numeric-text equality).

**Component — `src/components/forms/FinancialForm.downpayment.test.tsx`** (rewrite to presale toggle): assert 房屋狀態 toggle renders 2 buttons; 預售屋 shows 頭期款 input + readout; 成屋 hides them; 鑑價 input shown in both.

**Playwright — `e2e/`** (extend / rename):
- **T-P15 full flow** fill 買價 1321, switch to 預售屋, 頭期款 321 → `loan-presale-readout` shows the 4 numbers; `line-presaleFunding` present in results; end-wealths finite.
- **T-P16 regression** default 成屋 flow yields the same recommendation/end-wealth as before; presale testids absent.

**Explicitly**: MCP stays mocked in unit/component tests; no credit/underwriting API anywhere.

**Existing tests to update (not optional)**: `src/App.downpayment.test.tsx`, `src/components/forms/FinancialForm.downpayment.test.tsx`, and the `DOWN-PAYMENT` block in `src/utils/loanProgram.test.ts` all encode the OLD `min(買價−頭期款, 買價×LTV)` oracle (e.g. 頭期款 200 → loan 924.7). These are now **wrong** and MUST be rewritten to the母數-basis oracles above. This is a legitimate test change (the test was pinning an incorrect model, per Debug Policy §8.2 decision matrix: test wrong / code being corrected → fix test with justification = "prior model contradicted user's confirmed oracle"). It is NOT deleting a test to pass; the rewritten tests assert the user's authoritative numbers.

---

## 14. DEFAULT-mode (成屋) preservation (explicit confirmation)

Default `houseStatus === 'resale'` → `loanBasisPrice = purchasePrice` → `resolveLoan(買價, …)` is the **identical call** today's `program` mode makes → identical `loanAmount`/`blendedRate`/`initialInvestment` to the cent. `resolvePresaleFunding` runs ONLY in 預售屋; `scenario.presaleFunding` is `undefined` in 成屋/manual; the `financial.presaleFunding` line pushes ONLY in 預售屋; `loanBasisPrice` defaults to `purchasePrice` so the 鑑價基準 line interpolation is unchanged in 成屋. Therefore all existing numbers, breakdown lines, and the 278 unit + 36 e2e suites are preserved, enforced by a strict `toBe` regression (T-P1 + existing T-A1/concern1/correctness suites).

## 15. initialInvestment identity confirmation (both statuses) — end-wealth engine UNCHANGED

The engine derives `initialInvestment = property.purchasePrice − financial.loanAmount` in BOTH `calculateSellNow` (calculator.ts:358) and `calculateHoldAndRent` (calculator.ts:608) — verified in source. This feature only changes which `loanAmount` is fed; the subtraction is untouched.

- **成屋**: `initialInvestment = 買價 − (買價×LTV) = 自備款`. ✔ (identical to today)
- **預售屋**: `loanAmount = bankLoan = (買價 − 頭期款)×LTV`. So `initialInvestment = 買價 − bankLoan`. And the user's own-funds-today = `頭期款 + 自備款 = 頭期款 + (貸款母數 − bankLoan) = 頭期款 + (買價 − 頭期款) − bankLoan = 買價 − bankLoan`. **Therefore `initialInvestment = 買價 − bankLoan = 頭期款 + 自備款 = totalCashNow`.** ✔

The identity holds in both statuses, so the end-wealth engine (which starts from `initialInvestment` and threads `loanAmount` into remainingLoan/interest for HOLD) needs **zero arithmetic change**; the 預售屋 loan drives BOTH SELL and HOLD exactly as the 成屋 loan does today (FR-5, AC-9, AC-10).

## 16. Review responses

### 16.A Current review round (the one that produced the on-disk `design-review.json`)

The current `design-review.json` / `design-review.md` reviewed **this corrected 成屋/預售屋 model** and returned **APPROVED — 0 HIGH, 0 MEDIUM, 2 NIT**. All 8 blocking conditions passed (old wrong formula deleted, LTV on the correct base, identity confirmed in both modes, oracles reproduced by hand, strict 成屋 regression, edge guards, no fabricated credit model, concrete files/tests). Both NITs are addressed in this pass:

- **NIT-1 (§4.4 — "rate = resolvedLoan.blendedRate / both statuses" wording could be over-read as "all modes")** — ADDRESSED. §4.4 now explicitly scopes the one-rule rate to **`program` mode only** (the two 房屋狀態 *within* program mode) and spells out that `manual` mode is untouched (keeps `data.loanInterestRate`, §6.4 / §7.2 `else`), so "both statuses" cannot be read as overriding the manual path. (Separately, the §7.3 鑑價基準 line already states a single chosen instruction — thread `loanBasisPrice` defaulting to `purchasePrice` — with no alternative path, matching the prior round's clarity concern.)
- **NIT-2 (§5 Oracle B / §16.A / T-P3 — 總現金 481 is derived, not externally task-pinned)** — ADDRESSED. §5 Oracle B already bolds **總現金 481** and the identity line matching Oracle A, and T-P3 now carries a half-line stating 481 is the derived internally-consistent completion of the task-pinned 自備款 360 (`1321 − 840 = 121 + 360 = 481`), so the implementer treats 481 as a derived expected value. No correctness change (the value was already present and correct).

No blocking (HIGH/MEDIUM) findings existed, so no model/structural change was required this pass — only the two presentation/clarity NITs above.

### 16.B Earlier review round (superseded 3-mode model)

An earlier review (verdict APPROVED, 3 NITs) reviewed the **superseded 3-mode `downPayment` model** (`loanAmount = min(買價−頭期款, 買價×LTV)`). That model is incorrect for this task (§0): it yields 924.7 where the user's confirmed oracle is 700. This design does **not** merely apply those 3 NITs — it replaced the model entirely. For the record:

- **Prior NIT-1 (downPayment disabled-field source expression)** — superseded; §6.5 now specifies the 預售屋 disabled fields read `parseFloat(resolved.loanAmount.toFixed(1))` / `parseFloat(resolved.blendedRate.toFixed(3))` where `resolved` is on the 母數 basis (same live single source as the readout).
- **Prior NIT-2 (scenarioWithParams elision)** — superseded; §7.2/§7.3 show the exact object-literal addition (`presaleFunding`, `undefined` outside 預售屋).
- **Prior NIT-3 (blended-rate over-statement)** — no longer applicable in the same form: in 預售屋 `resolvedLoan` is computed on the母數 basis and `blendedRate` is its own output, so the fed rate matches the fed loan (no sub-cap mismatch of the old kind). The §4.4 single-rate rule is preserved and documented.

The substantive corrections vs the old design: (a) LTV multiplies 買價−頭期款 not 買價 (the core fix, §0/§2); (b) ceiling reuse is via re-calling `resolveLoan` on the母數 basis (not scaling its output — required for correct 鑑價 floor/cap, §2); (c) UI becomes a 房屋狀態 toggle with 成屋 default, not a third 輸入模式 (§3/§6); (d) both oracles reproduced by hand (§5); (e) identity + both-path end-wealth confirmed (§15); (f) old tests explicitly flagged as encoding the wrong oracle and scheduled for rewrite (§13).

The retained-and-still-valid analysis from the prior design: `resolveLoan` is the single ceiling authority (now reused by basis-swap), the anti-drift engine-sourced breakdown-line pattern, the no-division no-NaN guard proof, the both-path end-wealth linkage, and the honest no-credit-model labeling.

---

**Doc path**: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign/.agents/tasks/design.md`
