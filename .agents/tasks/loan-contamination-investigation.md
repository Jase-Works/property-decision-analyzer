# Loan Contamination Investigation — 現在出售/持有 卡片貸款數字不一致

**Scope**: READ-ONLY investigation. No source edited.
**Worktree**: `property-decision-analyzer/.worktrees/end-wealth-redesign` (branch `end-wealth-redesign`, HEAD `57b4b42`)
**Date**: 2026-10-18
**Method**: Source trace (`App.tsx`, `calculator.ts`, `FinancialForm.tsx`, `types/index.ts`, `predictor.ts`) + numeric reconstruction of amortization / growth (scratch node scripts, deleted).

---

## 1. SUMMARY ANSWER (read this first)

The user is right: **the analysis result is wrong**, and there are **two distinct defects plus one display defect**, ranked:

1. **CORE MODEL BUG — conceptual conflation (genuine BUG).** This tool's framing is *"現在賣 vs 持有出租 — 哪個划算"*, i.e. a **sell-vs-hold decision on a home the user ALREADY owns**. But the newly-added **成屋/預售屋 toggle + 頭期款** inputs describe a **NEW purchase** (a pre-sale the user is *considering buying*). The app feeds **one** `financial.loanAmount` into both the "existing home" cards and the "new pre-sale purchase" form. There is **no separate original-purchase loan** for the home being sold. So editing the 預售屋 頭期款 (a future-purchase number) directly rewrites the **existing home's** 清償貸款 / 初始投入. The two financial events are collapsed into one set of loan inputs. **This is the root error.** (`App.tsx:handleCalculate` → `financialForEngine.loanAmount`; consumed identically by `calculateSellNow` and `calculateHoldAndRent` in `calculator.ts`.)

2. **STALE-RESULT MISMATCH (genuine UX/state BUG).** The on-screen `result` cards are **not recomputed** when the form changes — `handleCalculate` only runs on the 開始分析 button click (`App.tsx:289` `onClick={handleCalculate}`). The three screenshots therefore mix **two different states**: the form shows a *live* 預售屋 computation (銀行貸款 **600**, 今日總現金 **721**), while the result cards still show a *previous* 成屋 run (清償貸款 **516.6** / **385.0**, which reconcile to base ≈ **792.6 = 買價 1321 × 0.60** amortized ~12.75 y). That is why the form's 600 cannot be reconciled with the cards' 516.6/385.0 under any sane term/rate — they come from different loan bases computed at different times.

3. **MACRO-vs-MANUAL growth DISPLAY bug (display/label issue, engine math OK).** The RIGHT card future price **2034.3** is driven by **g = 7.0 % (macro, model-derived)**, verified numerically. But the 房價年增率 field still shows the stale **−2 %** manual value. `growthMode === 'macro'` was active, so the engine correctly used `predictPriceGrowthRate(macro) ≈ 7.0 %`; the UI just never reflected that the −2 % field is being overridden. The displayed −2 % contradicts the number the engine used.

Everything else on the cards (transaction cost, tax, reinvestment) reconciles internally **once you fix the loan base** — the arithmetic engine is sound; the inputs fed to it are wrong/stale and conceptually mismatched.

---

## 2. DATA-FLOW TRACE (file:function:line)

### 2.1 How `loanAmount` is produced — `src/App.tsx:handleCalculate` (~:230–300)
```
dpGuard       = max(0, downPaymentWan)
isPresale     = loanInputMode === 'program' && houseStatus === 'presale'
loanBasisPrice= isPresale ? max(0, purchasePrice − dpGuard)   // 貸款母數
                          : purchasePrice                       // 成屋/manual
resolvedLoan  = resolveLoan(loanBasisPrice, loanProgram, {…overrides, appraisalRatioPct}, houseTypeProfile)
financialForEngine.loanAmount        = resolvedLoan.loanAmount     // program mode
financialForEngine.loanInterestRate  = resolvedLoan.blendedRate
```
- **成屋**: `loanAmount = resolveLoan(買價).loanAmount = 買價 × LTV` (= 1321 × 0.60 = **792.6**).
- **預售屋**: `loanAmount = resolveLoan(買價 − 頭期款).loanAmount = (1321 − 321) × 0.60 = **600**`.

The resulting `financialForEngine` is passed to `calculateAnalysis(property, financialForEngine, scenarioWithParams, marketData)` (`App.tsx` end of `handleCalculate`). **The engine is status-agnostic** — design.md:46/93 states explicitly *"downstream is status-agnostic; the engine never learns which status produced the number."*

### 2.2 How each card uses `loanAmount` — `src/utils/calculator.ts`

**LEFT 現在出售** — `calculateSellNow` (file lines ~255–430):
```
holdingYears   = calculateHoldingYears(property.purchaseDate)          // elapsed since original purchase
remainingLoan  = calculateRemainingPrincipal(financial.loanAmount,     // 清償貸款
                     financial.loanInterestRate, financial.loanTerm, holdingYears)
initialInvestment = property.purchasePrice − financial.loanAmount       // 初始投入(頭期款)
```
`remainingLoan` is the `sellNow.remainingLoan` line (`calculator.ts`, FormulaLine `id:'sellNow.remainingLoan'`); `initialInvestment` is `id:'sellNow.initialInvestment'`.

**RIGHT 持有5年後** — `calculateHoldAndRent` (file lines ~440–700):
```
remainingFuture = calculateRemainingPrincipal(financial.loanAmount, rate, term,
                     currentHoldingYears + years)                       // 清償剩餘貸款
initialInvestment = property.purchasePrice − financial.loanAmount       // 初始投入
```
`remainingFuture` is the `hold.remainingLoan` line; both cards derive `initialInvestment` identically.

**Key consequence**: both cards' 清償貸款 **and** 初始投入 are pure functions of the single `financial.loanAmount` + `property.purchaseDate`. There is **no notion of an original mortgage distinct from the pre-sale inputs.** Change the 預售屋 頭期款 → `loanAmount` changes → **both existing-home cards move.**

### 2.3 Form 預估月供 uses a DIFFERENT number — `FinancialForm.tsx`
The 預估月供 readout (`FinancialForm.tsx`, bottom `calculateMonthlyPayment(data.loanAmount, data.loanInterestRate, data.loanTerm)`) uses the **raw `data.loanAmount` state**, NOT `displayResolved.loanAmount`. So 55,460 元 is computed from a stale typed `loanAmount` (≈ 1480 萬 @ 2.1 %/30 y), unrelated to the resolved 600. This is a secondary display inconsistency inside the form itself (the 貸款金額 field shows 600 but 月供 is computed from the old raw state). Low severity but confirms multiple un-synced loan quantities coexist.

---

## 3. THE 600 vs 516.6 vs 385.0 MISMATCH (item 1) — RESOLVED

Numeric reconstruction (`calculateRemainingPrincipal` re-implemented verbatim):

- **Base 600 cannot reproduce the pair.** With the real defaults (term 30, blendedRate ≈ 2.1–2.2 %), NO elapsed value yields both 清償貸款 516.6 (today) and 385.0 (+5 y). The only base-600 fits require an implausible term=20 + rate 2.7–3.4 %.
- **Base ≈ 792.6 reproduces the pair cleanly**: `remaining(792.6, 2.1%, 30y, e=12.75) = 515.3` and `remaining(…, e+5=17.75) = 384.6` (≈ 516.6 / 385.0). 792.6 = **買價 1321 × LTV 0.60** = the **成屋 (full-price) basis**.

**Conclusion**: the cards' 516.6 / 385.0 were produced by a **成屋 run** (`loanAmount = 792.6`) over a real `purchaseDate` (~12.75 y elapsed) — i.e. `calculateRemainingPrincipal(792.6, …)` amortized. The form's **600** is a **later, un-applied 預售屋 edit**. So "600 vs 516.6" is **not** 600-amortized-to-516.6; it is **two different loan bases from two different (stale vs live) states.** `calculateRemainingPrincipal` IS being applied correctly — it is just being applied to the 成屋 base in the stale result, while the live form shows the presale base.

(If the user re-clicks 開始分析 in 預售屋 mode, 清償貸款 would become `calculateRemainingPrincipal(600, …, holdingYears)` — but for a pre-sale the user has *not yet bought*, `holdingYears` from `purchaseDate` is conceptually meaningless; see §4.)

---

## 4. CONCEPTUAL CROSS-CONTAMINATION (item 2) — VERDICT: YES, this is the core bug

### 4.1 Evidence of conflation
- `initialInvestment = property.purchasePrice − financial.loanAmount` on **both** cards (`calculateSellNow`, `calculateHoldAndRent`). In 預售屋 this equals `買價 − bankLoan = 頭期款 + 自備款 = 今日總現金 = 721` — i.e. the **pre-sale purchase cash** is being used as the **existing home's equity basis.** The screenshots' 初始投入 = −721 on both cards is exactly the pre-sale `totalCashNow`, confirming the pre-sale funding leaked into the existing-home equity line.
- The 清償貸款 lines amortize `financial.loanAmount` over `calculateHoldingYears(purchaseDate)`. For a home **already owned**, the correct loan is the balance of the **original** mortgage taken at that home's purchase. For a **pre-sale being considered**, there is no "already owned / already amortized" loan at all. The code has only ONE loan slot, so the two meanings collide.

### 4.2 What the model SHOULD be
For a **sell-vs-hold decision on an EXISTING home**, the correct loan figure is:
- **原始購屋貸款的今日剩餘本金** = `calculateRemainingPrincipal(原始貸款額, 原始利率, 原始年限, 已持有年數)`, where 原始貸款額 is what the bank lent **when the user bought this home** (買價 × 當時成數, or the user's actual recorded loan), and 已持有年數 comes from `purchaseDate`. 初始投入 should be the **equity already in the home** (買價 − 原始貸款額, i.e. the down payment actually paid years ago), NOT a freshly-entered pre-sale 頭期款.

### 4.3 Does the 成屋/預售屋 toggle even belong here?
**It does not belong in the sell-vs-hold framing as currently wired.** The toggle and 頭期款 answer *"if I BUY this (pre-sale or resale) property now, what's my bank loan / 自備款?"* — a **purchase-affordability** question. That is a **different tool / different mode** from *"should I sell or keep the home I already own?"*. The design (design.md:43/46) only ever modeled the toggle as *"how to arrive at loanAmount at t0 for a purchase"* and then (design.md:93) deliberately made the engine status-agnostic — which is exactly why it silently overwrites the existing-home figures. The design **never reconciled the toggle's purchase semantics with the app's sell-vs-hold existing-home semantics.** That gap is the root cause.

**Recommendation (model):** separate the two concepts.
- Keep the sell-vs-hold engine reading an **existing-home loan** (original loan + original rate/term + purchaseDate elapsed), surfaced as its own inputs (貸款餘額 or 原始貸款額+已繳年數).
- Move 成屋/預售屋 + 頭期款 into a **distinct "購屋試算 / 新購貸款" mode** (or a clearly separated panel) that does NOT write into the existing-home `financial.loanAmount`. If a unified tool is desired, it needs **two independent loan contexts** (the home I own vs the property I'm buying), not one shared `financial.loanAmount`.

---

## 5. INITIAL INVESTMENT = 721 ON BOTH CARDS (item 3) — RESOLVED

`initialInvestment = 買價 − financial.loanAmount`. In the **live 預售屋** state `financial.loanAmount = 600` → `1321 − 600 = 721` = `頭期款 321 + 自備款 400` = `presaleFunding.totalCashNow`. So yes, 初始投入 is now the **pre-sale 今日總現金 721**.

- For a **new pre-sale purchase**, 721 as the equity/cash basis is internally consistent (you really do put in 721 of cash).
- For the **existing-home sell-vs-hold identity**, 721 is **wrong/mis-based**: the existing home's equity is `買價 − 原始貸款餘額`, not the cash you'd spend buying a *different* pre-sale unit. Because the cards are supposed to be about the home you already own, 初始投入 = 721 **mis-bases the end-wealth identity** (`endWealth = initialInvestment + totalReturn`) — it anchors CAGR/年化 to a number that belongs to a hypothetical new purchase.
- Note the screenshots are internally contradictory: 初始投入 = 721 (presale/live) coexists with 清償貸款 516.6/385.0 (成屋/stale, base 792.6 whose implied 初始投入 would be 1321−792.6 = 528.4). A single consistent run cannot show both — further proof of the stale-result mixing (§1.2).

---

## 6. MACRO vs MANUAL GROWTH (item 4) — RESOLVED (display/label issue)

- SELL `estimatedSellingPrice` shown 1449.7 with 0.3 % liquidity discount → gross current ≈ 1454.06.
- HOLD future = gross × (1+g)^5 × 0.997. Solving for the shown **2034.3** gives **g = 7.01 %**.
- `resolveGrowthRates` (`predictor.ts:206`): `mode==='macro'` → `priceGrowthRate = predictPriceGrowthRate(macro)` (ignores the manual field); `mode==='manual'` → uses the field verbatim.
- Therefore **`growthMode === 'macro'` was active and the engine used ≈ 7.0 %**, consistent with the "模型推導 房價 7.0 %/年" banner. The 房價年增率 field showing **−2 %** is **stale/overridden** and contradicts the number actually used.

**Verdict**: engine math is correct for macro mode; the **UI is misleading** — it leaves the manual −2 % visible/editable while macro silently overrides it. Display/label issue, not a calc bug. (At g = −2 % the future price would be ≈ 1310.4, not 2034.3.)

---

## 7. PER-LINE RECONCILIATION

Because the screenshots mix a **stale 成屋 result** (loan base 792.6, macro 7 %) with a **live 預售屋 form** (600/721), the result cards must be read as the **成屋/macro run**, and 初始投入 −721 is the one line that does **not** belong to that run (it is the live presale value bleeding into the displayed equity basis). With that caveat:

### LEFT 現在出售 (成屋 run, base 792.6, macro 7 %, N=5, alt 5 %)
| Line | Shown | Reconciles? |
|------|-------|-------------|
| 預估售價 | 1449.7 | ✓ gross 1454.06 × (1−0.3 %) |
| 流動性折價 | −0.3 % | ✓ |
| 交易成本 | −62.4 | ✓ 1449.7 × (4 %+0.1 %) + 3 ≈ 62.4 |
| 清償貸款 | −516.6 | ✓ remaining(792.6, ~2.1 %, 30, ~12.75 y) |
| 房地合一稅 | −25.7 | ✓ max(1449.7−1321,0) × 20 % ≈ 25.7 (holdingYears 2–5 band) |
| 淨收入 | 845.0 | ✓ 1449.7 − 62.4 − 516.6 − 25.7 = 845.0 |
| 初始投入(頭期款) | −721.0 | ✗ **WRONG** — this is the live 預售屋 totalCashNow, not the 成屋 run's 528.4 (1321−792.6). Cross-contaminated / stale-mixed line. |
| 純獲利 | 124.0 | = 845.0 − 721.0 (follows from the wrong 721) |
| 變現投入股市 | 233.4 | ✓ 845.0 × ((1.05)^5 − 1) ≈ 233.5 |
| 總報酬 | 357.4 | = 124.0 + 233.4 (inherits the 721 error) |
| 年化 | 8.38 % | inherits the 721 basis error |
| 期末總財富 | 1078.4 | = netProceeds 845 × 1.05^5 ≈ 1078.5 ✓ (endWealth uses netProceeds, NOT the 721, so headline is ~right; but CAGR/年化 that divide by 721 are mis-based) |

**Wrong line: 初始投入 −721** (and the 純獲利/總報酬/年化 that depend on it). `期末總財富` happens to be right because `sellEndWealth = netProceeds × (1+r)^N` does not use `initialInvestment`.

### RIGHT 持有5年後 (same base 792.6, macro 7 %)
| Line | Shown | Reconciles? |
|------|-------|-------------|
| 累計租金 | 76.3 | plausible (rent fixture) |
| 持有成本 | −1.5 | ✓ |
| 累計利息 | −68.0 | consistent with base-792.6 amortization over 5 y |
| 累計本金償還 | −131.6 | ✓ remaining(…,e) − remaining(…,e+5) ≈ 516.6 − 385.0 = 131.6 |
| 累計房貸支出 | 199.7 | ✓ 68.0 + 131.6 ≈ 199.6 |
| 預估未來售價 | 2034.3 | ✓ driven by **macro 7 %** (not the −2 % field) |
| 流動性折價 | −0.3 % | ✓ |
| 未來交易成本 | −86.4 | ✓ 2034.3 × 4.1 % + 3 ≈ 86.4 |
| 房地合一稅 | −107.0 | ✓ max(2034.3−1321,0) × 15 % ≈ 107.0 (holding 5–10 y band) |
| 清償剩餘貸款 | −385.0 | ✓ remaining(792.6, …, e+5) |
| 初始投入 | −721.0 | ✗ **WRONG** — same contamination as LEFT (should be 528.4 for the 792.6 run). |
| 總報酬 | 741.6 | inherits the 721 error |
| 年化 | 15.20 % | inherits the 721 basis error |
| 期末總財富 | 1462.6 | = propertyNetAtN + netRentalCF ≈ (2034.3−86.4−107.0−385.0) + (76.3−1.5−68.0) ≈ 1455.9 + 6.8 ≈ 1462.7 ✓ (headline uses propertyNet + CF, so ~right despite the 721 mislabel) |

**Wrong line on both cards: 初始投入 −721** (cross-contaminated pre-sale cash) and the 純獲利/總報酬/年化 that divide by it. The 清償貸款 lines are internally correct **for the 成屋 run** but belong to a *stale* state the user is no longer looking at — which is why, side-by-side with the live form's 600, they look wrong.

---

## 8. FINDINGS RANKED

| # | Finding | Type | Severity |
|---|---------|------|----------|
| 1 | 成屋/預售屋 + 頭期款 (a NEW-purchase input) overwrites the EXISTING-home `financial.loanAmount` → 清償貸款 & 初始投入 of the sell-vs-hold cards are contaminated by purchase-affordability inputs. One loan slot serves two incompatible meanings. | **MODEL BUG (root)** | High |
| 2 | `result` cards are not recomputed on form change (only on 開始分析 click); screenshots mix a stale 成屋 run (loan 792.6 → 516.6/385.0) with a live 預售屋 form (600/721). | **STATE/UX BUG** | High |
| 3 | 初始投入 = 721 (pre-sale totalCashNow) mis-bases CAGR/年化 for the existing-home identity. | **MODEL BUG (consequence of #1)** | High |
| 4 | 房價年增率 field shows −2 % (manual) while macro 7 % actually drove 2034.3; UI never reflects macro override. | **DISPLAY/LABEL** | Medium |
| 5 | Form 預估月供 (55,460 元) uses raw `data.loanAmount`, not the resolved 貸款金額 (600) shown one field above. | **DISPLAY** | Low |

**INCONCLUSIVE / caveats**
- Exact original `purchaseDate`, `loanTerm`, and raw `data.loanAmount` are not in the screenshots; elapsed ≈ 12.75 y and base 792.6 are *inferred* from the 516.6/385.0 pair under default term 30 / rate ~2.1–2.2 %. The qualitative conclusions (contamination, stale mixing, macro-driven future price) do not depend on the exact elapsed value; only the precise elapsed year is inferred. Missing inputs: the actual `purchaseDate`, `loanTerm`, and the pre-edit `data.loanAmount`.

---

## 9. RECOMMENDATIONS (implement nothing — for the fix step)

1. **Decouple the two loan contexts (addresses #1/#3).** Either (a) scope 成屋/預售屋 + 頭期款 into a separate 購屋試算 mode that never writes `financial.loanAmount` used by the sell-vs-hold engine, or (b) give the engine an explicit **existing-home loan** input set (原始貸款餘額 or 原始貸款額+利率+年限+已持有年數) that is the ONLY thing driving 清償貸款 / 初始投入, and treat the pre-sale 頭期款 purely as a purchase-side readout. The sell-vs-hold 初始投入 must be the existing home's equity (買價 − 原始貸款餘額), not the pre-sale totalCashNow.
2. **Recompute-on-change or stale indicator (addresses #2).** Re-run `handleCalculate` (debounced) when inputs change, or disable/grey the result cards and show "輸入已變更，請重新分析" until re-clicked, so form and cards can never display inconsistent loan bases.
3. **Reflect the active growth source in the field (addresses #4).** When `growthMode==='macro'`, show the model-derived rate (7.0 %) in/next to the 房價年增率 field (or disable the manual field with a "由模型推導" badge) so −2 % can't masquerade as the driver.
4. **Single-source the 預估月供 (addresses #5).** Compute 月供 from `displayResolved.loanAmount`/`blendedRate` in program mode, matching the 貸款金額 field.
5. **Re-express the toggle's scope in the design.** The approved design.md modeled the toggle as a t0 purchase-loan basis and made the engine status-agnostic; it must be amended to state whether this tool is sell-vs-hold (existing home) or purchase-affordability (new buy), because the current wiring silently conflates them.

---

**END OF INVESTIGATION**
