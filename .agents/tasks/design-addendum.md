# Design Addendum — Comprehensive Correctness-Hardening Pass

**App:** property-decision-analyzer (React 19 + TypeScript + Vite 8)
**Worktree / branch:** `.worktrees/transparency-connectivity` / `transparency-connectivity`
**Status:** Iteration 2 — resolves all 5 findings in `.agents/tasks/design-review.json` (2 HIGH, 1 MEDIUM, 2 NIT). See §9 for point-by-point responses.
**Scope:** Correctness + horizon coherence + E2E. **Phase‑2 predictor coefficient refitting stays OUT OF SCOPE** (see §7).

This addendum extends the approved transparency+connectivity design (FEAT‑001..004 already landed). It specifies the remaining correctness work the user demanded in their own words: "畫面上的所有參數都要能反映在分析結果" (every on‑screen parameter must move the result), "你的分析結果的數字要能讓人知道你是怎麼計算出來的" (every number must be hand‑reproducible), and "我要你徹底把所有問題都修好，不要我測試去抓問題" (fix everything; do not make the user hunt bugs by testing). The baseline is green (build 0 errors; `vitest` 141/141; `oxlint` 0 errors / 15 pre‑existing warnings; 3 Playwright e2e pass; chromium runs here — `setup-baseline.md`).

> **Source‑of‑truth note.** The task brief references several investigation docs by name (`sellnow-reinvest-timebasis-investigation-2026-10-05.md`, `results-dataflow-investigation-…`, `calc-audit-2026-10-05.md`, `design.md`, `transparency-connectivity-summary-…`). Those filenames **do not exist in this worktree**; the live `.agents/tasks/` set is `plan.md`, `calc-fixes-plan-2026-10-05.md`, `market-liquidity-params-summary-2026-10-05.md`, `design-review.json/.md`, `setup-baseline.md`, et al. Rather than rely on absent docs, every claim below is grounded in the **actual source** (`src/utils/calculator.ts`, `calculator.test.ts`, `src/App.tsx`, `src/hooks/usePrediction.ts`, `src/components/**`) read in full, with **every oracle independently re‑derived this run** (pure math via `node`, and engine values via a throwaway vitest probe that was deleted after use). Where the brief's worked numbers depend on an unavailable fixture, oracles are re‑anchored to the **engine‑pinned fixtures already in `calculator.test.ts`** so they are reproducible here. All numbers in this iteration are stated to the precision the tests assert, and the rounding is shown.

---

## 0. Overview and the one architectural decision that governs everything

Two classes of defect remain, and they are the user's two complaints:

1. **Horizon incoherence (A1/A2).** `calculateSellNow` compounds reinvestment over the **forward** horizon `holdingPeriodYears` (N, e.g. 5) but annualizes `totalReturn` over the **backward** horizon `holdingYears` (purchase→today, ~3.6). Annualizing a forward‑N compound over a smaller backward exponent **inflates** the rate (worked example: buggy **13.33%** where the honest figure is **9.42%** — see §1.1). The LEFT card even carries a *note* that rationalizes the mismatch ("兩者時間基準不同，故指數不同") — which must be removed because the mismatch is a bug, not a feature.

2. **A silently‑dead control (B4).** The 總體經濟假設 CPI/salary/population sliders live in `MacroAssumptionsEditor` inside `PredictionPanel`. They write to `usePrediction`'s **internal** `assumptions` state (hook‑local, `usePrediction.ts` L89), which only feeds the prediction chart. App's own `macroAssumptions` state (App L80, the one threaded into `calculateAnalysis` in macro mode) is **never updated by those sliders**. So in macro mode, moving CPI/salary/population does **not** move the card headline — directly contradicting the user's "總體經濟假設裡面的參數也有反應在分析結果裡嗎？".

**Governing decision — single forward horizon.** The whole app adopts **one** decision horizon: the forward holding period **N = `scenario.holdingPeriodYears`**. Both cards annualize over N. "購入至今" (purchase‑to‑today) is treated as a **sunk period** that does not enter the decision annualization. This is the financially correct choice: we compare "what happens over the next N years if I sell now and reinvest" vs "…if I hold N years and sell", so both must be annualized over the same N. Alternatives considered and rejected: (a) annualize both over purchase‑to‑today — wrong, the reinvestment leg has no meaning before today; (b) keep two bases and label them — rejected, it is exactly the confusing note the user flagged. Decision: **(c) single forward horizon N for all annualization and all compounding.** Locked.

A second decision closes B4: **lift macro‑assumptions state to App** so the CPI/salary/population sliders are a *controlled* input owned by `App.macroAssumptions`, used by both `PredictionPanel` (chart) and `calculateAnalysis` (cards). `usePrediction` stops owning macro state. One authoritative data path, no drift.

---

## 1. A1 — sell‑now annualization time‑basis fix (THE headline fix)

### 1.1 The bug, exactly, and the hand‑verifiable numbers

`src/utils/calculator.ts`, `calculateSellNow`:

- **L335–343** — reinvestment & total compound over forward N:
  ```ts
  const totalReturn = sellNowTrajectory(
    { pureProfit, netProceeds },
    scenario.holdingPeriodYears,        // forward N (e.g. 5)
    scenario.alternativeInvestmentReturn
  );
  ```
- **L350–353** — annualize over backward `holdingYears` (BUG):
  ```ts
  const annualizedReturn = annualizedReturnOrSentinel(
    initialInvestment,
    totalReturn,                        // a forward‑N compound…
    holdingYears                        // …annualized over ~3.6 yr  ← WRONG
  );
  ```
- **L357** — `const annualizationYears = holdingYears;` (BUG — publishes the wrong basis).
- **L421–422 / L431 / L434** — per‑line note + formula string + note bake "購入至今 / 兩者時間基準不同，故指數不同" into the UI.

`holdingYears = calculateHoldingYears(property.purchaseDate)` (L309) is purchase→today. `annualizedReturnOrSentinel` computes `((initialInvestment+totalReturn)/initialInvestment)^(1/years) − 1`. Feeding a forward‑N compound with the smaller `holdingYears` exponent inflates the annualized rate.

**Independent re‑derivation (pure `node`, this run)** for the investigation worked example (`initialInvestment=321.0`, `totalReturn=182.6`, base `=(321.0+182.6)/321.0 = 1.56885…`):

| Exponent | Expression | Result (full) | 2 dp |
|---|---|---|---|
| correct `1/5` (forward N) | `1.56885^(0.2) − 1` | `0.094249…` | **9.42%** |
| buggy `1/3.6` (backward) | `1.56885^(1/3.6) − 1` | `0.133256…` | **13.33%** |

So the honest headline for that fixture is **9.42%** (= `9.4249%`), and the current bug prints **≈13.33%**. The brief's "9.43%"/"13.38%" were 2‑dp approximations of these; the exact, hand‑verifiable values are **9.42%** and **13.33%**. This addendum uses the exact values everywhere and the §5.1 unit test asserts `toBeCloseTo(0.094249, 5)` on the decimal (equivalently `9.42%` at 2 dp) — see §5.1.

### 1.2 The fix (exact edits)

| # | File | Line(s) | From | To |
|---|------|---------|------|----|
| A1‑a | `calculator.ts` | L350–353 | `annualizedReturnOrSentinel(initialInvestment, totalReturn, holdingYears)` | `annualizedReturnOrSentinel(initialInvestment, totalReturn, scenario.holdingPeriodYears)` |
| A1‑b | `calculator.ts` | L356–357 | `// 年化基準年數（design §4）：現在出售以「購入至今」的實際持有年數為基準。` / `const annualizationYears = holdingYears;` | `// 單一前向視野（design addendum §0）：現在出售與持有出租均以未來 N 年年化。` / `const annualizationYears = scenario.holdingPeriodYears;` |
| A1‑c | `calculator.ts` | L431 (`sellNow.annualized` formula) | `…^(1/${f(annualizationYears)}) − 1 = ${fp(annualizedReturn)}（以購入至今 ${f(annualizationYears)} 年計）` | `…^(1/${annualizationYears}) − 1 = ${fp(annualizedReturn)}（以持有/未來 ${annualizationYears} 年計）` |

Because `annualizationYears` now equals the integer `holdingPeriodYears`, use integer interpolation (`${annualizationYears}`), matching the RIGHT card's style (RIGHT already does `${annualizationYears}` as an integer at calculator L? / ResultsPanel L362), eliminating the stray `.0` from `f()`.

`holdingYears` (L309) is **still needed** for `remainingLoan` (L314), `getCapitalGainsTaxRate` (L322), and the capital‑gains‑tax breakdown line (L384/L391/L392) — those are genuinely purchase‑to‑today quantities (a loan does not un‑amortize because we changed a display basis). Only the **annualization** basis moves. Do **not** touch L314/L322/L384/L391/L392.

### 1.3 Expected result after A1 (reconciliation to the cent)

- `totalReturn` is **unchanged** (reinvestment still over N) → the LEFT headline total, the chart's `sellNowCumulative` (via `sellNowTrajectory`), and `calculateBreakEvenYears` are all unchanged → **card = chart = break‑even stays unified**. A1 does not touch `sellNowTrajectory`, `pureProfit`, `netProceeds`, or `totalReturn`, so the FEAT‑002 three‑way‑equality and move‑together tests stay green.
- Only `annualizedReturn` and `annualizationYears` change. Investigation worked example: **13.33% → 9.42%**.

**Every test assertion that flips sentinel→finite OR locks the old two‑basis contract (complete enumeration, each with its own recomputed oracle).** The review's Finding 1 named one test; a full re‑audit of `calculator.test.ts` found **six** assertions across **four** describe blocks that encode the old backward‑basis behavior and will fail (or must invert) after A1/A2. All numbers below were produced this run by an engine probe (deleted after use) or pure math, and are reproducible:

| # | Test (describe → it) | Line | Fixture | OLD assertion | NEW assertion after A1/A2 | Oracle (recomputed this run) |
|---|---|---|---|---|---|---|
| T1 | `FEAT-003 #6 — calculateSellNow 邊界守衛` → `holdingYears=0 … annualizedReturn sentinel` | L493–518 | `canonicalProperty`/`canonicalFinancial`/`canonicalScenario` (future purchaseDate → holdingYears=0; mgmt **3500**; alt **3%**; marketData=null) | `expect(Number.isNaN(r.annualizedReturn)).toBe(true)` | `expect(r.annualizedReturn).toBeCloseTo(-0.019932, 5)` **and** `expect(r.annualizationYears).toBe(5)`; keep the "其餘欄位有限" `allFinite([...])` block | **−1.9932%** (`((200−19.153244)/200)^(1/5)−1`); `annualizationYears = holdingPeriodYears = 5` |
| T2 | `FEAT-003 #6 — calculateSellNow 邊界守衛` → `initialInvestment<=0 … sentinel、totalReturn 有限` | L520–528 | canonical + `loanAmount:1000` (init=0) | `expect(Number.isNaN(r.annualizedReturn)).toBe(true)` | **UNCHANGED** — stays NaN (the `init<=0` guard in `annualizedReturnOrSentinel` fires regardless of basis) | n/a (still sentinel) |
| T3 | growth‑connectivity block → `兩結果皆帶有有限 annualizationYears …` | L844–860 | `propertyA` (**8y ago**), `scen` N=5 | `expect(sell.annualizationYears).toBeGreaterThan(6)` (comment "左卡 = 購入至今 ≈ 8") | `expect(sell.annualizationYears).toBe(5)`; update the comment to "左右卡同視野 = 持有/未來 5"; `hold.annualizationYears` stays `toBeCloseTo(5,10)` | sell `annualizationYears = 5`; post‑A1 sell annualized ≈ **13.3496%** (informational) |
| T4 | `P3 — annualized basis labeled (Oracle C)` → `左卡 annualizationYears ≈ 3.6（購入至今）` | L1050–1052 | `propertyC` (**3.6y ago**), `scenarioC` N=1 | `expect(sellNow.annualizationYears).toBeCloseTo(3.6, 1)` | `expect(sellNow.annualizationYears).toBe(1)` (now = holdingPeriodYears) | sell `annualizationYears = 1`; post‑A1 sell annualized ≈ **17.2217%** (informational) |
| T5 | `P3 — annualized basis labeled (Oracle C)` → `兩卡年化基準不同（避免 UI 顯示相同視野而誤導）` | L1058–1064 | propertyC, scenarioC N=1 | `expect(sellNow.annualizationYears).not.toBeCloseTo(holdAndRent.annualizationYears, 1)` | **INVERT:** `expect(sellNow.annualizationYears).toBe(holdAndRent.annualizationYears)` (both = N = 1). Rename `it` to "兩卡年化基準相同（單一前向視野）"; rewrite the describe’s header comment (L1004–1020) to state the single‑forward‑horizon contract | both = **1** |
| T6 | `P3 — annualized basis labeled (Oracle C)` → `MED-1 companion copy：左卡 breakdown 含…子字串` | L1066–1073 | propertyC | `expect(copyBlob).toContain('兩者時間基準不同，故指數不同')` | **INVERT:** assert the A2 string instead — `expect(copyBlob).toContain('購入至今為沉沒期間')` and `expect(copyBlob).not.toContain('兩者時間基準不同')` | n/a (string contract) |
| T7 | P4 no‑NaN block → `年化 sentinel 路徑：canonical sell-now（holdingYears=0）年化非有限 → formula 以 — 呈現` | L1251–1261 | canonical (holdingYears=0, N=5) | `expect(Number.isFinite(leftAnn!.value)).toBe(false)` + `formula.toContain('—')` | **FLIP to finite:** `expect(leftAnn!.value).toBeCloseTo(-0.019932, 5)`, `formula` now contains `fp(-0.019932…)` (not '—'), still `not.toContain('NaN'/'Infinity')`; update the comment L1254 "annualizationYears=0 → sentinel" to "annualizationYears=5 → finite" | **−1.9932%** |

Notes on the enumeration:
- **Two distinct fixtures exist**, and each flipped assertion uses *its own* recomputed oracle. `canonicalFinancial` (mgmt **3500**, alt **3%**, marketData=null) → canonical sell‑now `totalReturn = −19.153244`, post‑A1 annualized **−1.99%** (T1, T7). `oracleFinancial` (mgmt **1750**, alt **5%**) → sell‑now `totalReturn = −0.90` → post‑A1 annualized **−0.09%** — this −0.09% belongs **only** to the `oracleFinancial`/`oracleScenario` fixture (used by the LIQUIDITY / E2E §5.1 path), **not** to the canonical T1 test. The review's Finding 1 is correct: do **not** write −0.09% into T1.
- The P4 "no‑NaN/Infinity 守衛" assertion at L1242–1250 only checks `Number.isFinite(annualizationYears)` — that stays true (5 is finite), so it is **unchanged**. Only the dedicated sentinel test T7 flips.
- The `annualizationYears < 2` short‑leverage warning (ResultsPanel L226 LEFT, L365 RIGHT) now triggers on short *forward* N (e.g. propertyC N=1) rather than short backward holding — this is the correct new behavior and needs no code change.

Flag to implementer: **T1, T3, T4, T5, T6, T7 are intended oracle/contract updates, not regressions.** Update them deliberately against the recomputed oracles above; do **not** "adjust until green". T2 and L1242 stay as‑is — verify they still pass.

### 1.4 Downstream captions/strings touched by A1 (anti‑drift closure)

| File | Line | Change |
|------|------|--------|
| `components/results/ResultsPanel.tsx` | L223 | `（以購入至今 {sellNow.annualizationYears.toFixed(1)} 年計）` → `（以持有/未來 {sellNow.annualizationYears} 年計）` (integer; `annualizationYears` is now `holdingPeriodYears`) |
| `ResultsPanel.tsx` | L248 (rules array) | `` `年化以「購入至今 ${sellNow.annualizationYears.toFixed(1)} 年」計` `` → `` `年化以「持有/未來 ${sellNow.annualizationYears} 年」計` `` |
| `ResultsPanel.tsx` | L226, L365 | `annualizationYears < 2` short‑leverage warnings keep working (N can be 1); no change — now triggered by short *forward* N, which is correct. |

The LEFT per‑line formula string is engine‑sourced (ResultsPanel renders `line.formula` verbatim), so fixing it at the engine (A1‑c) automatically fixes the UI — **this is the anti‑drift guarantee** (B3): the string is interpolated from the same `annualizationYears`/`totalReturn`/`initialInvestment` locals the number is computed from.

---

## 2. A2 — remove the wrong rationalizing note; adopt the single‑forward‑horizon explanation

### 2.1 The bug

With A1 applied, the LEFT card's two notes are now **false**: they claim reinvestment and annualization use *different* bases "故指數不同". After A1 they use the **same** basis (N). Leaving them re‑introduces exactly the confusion the user complained about.

### 2.2 The fix (exact edits)

| # | File | Line(s) | From | To |
|---|------|---------|------|----|
| A2‑a | `calculator.ts` | L422 (`sellNow.reinvestmentReturn` `note`) | `再投資以持有情境年數 ${scenario.holdingPeriodYears} 年複利（與右卡同視野）；年化則以購入至今 ${f(annualizationYears)} 年為基準（兩者時間基準不同，故指數不同）。` | `總報酬與年化均以未來 ${scenario.holdingPeriodYears} 年計（與右卡同視野）；購入至今為沉沒期間，不計入決策年化。` |
| A2‑b | `calculator.ts` | L434 (`sellNow.annualized` `note`) | `此處指數為 1/${f(annualizationYears)}（購入至今），與上方再投資的 ^${scenario.holdingPeriodYears}（持有情境）時間基準不同，故兩者時間基準不同，故指數不同。` | `年化指數 1/${scenario.holdingPeriodYears} 與再投資指數 ^${scenario.holdingPeriodYears} 同為未來 N 年；購入至今不計入年化（沉沒期間）。` |
| A2‑c | `ResultsPanel.tsx` | L232 (comment only) | `…再投資以持有情境年數複利、年化以購入至今計）。` | `…總報酬與年化均以未來 N 年計；購入至今為沉沒期間）。` |

ResultsPanel L228–235 renders the `sellNow.reinvestmentReturn` `note` verbatim and L248 pulls a companion note into the rules list — both automatically pick up A2‑a (anti‑drift). No other LEFT copy references "購入至今" after A1‑c + A2. The new substring **`購入至今為沉沒期間`** is what test T6 now asserts (and `兩者時間基準不同` must be gone, asserted by `not.toContain`).

### 2.3 Unity proof obligation (must hold after A1+A2)

The implementer must re‑run and keep green:
- `FEAT-002 #2` three‑way equality: `calculateSellNow.totalReturn === sellNowTrajectory(base0,N,alt) === projection[N].sellNowCumulative` (6 dp).
- `FEAT-002 #2` move‑together (alt 2%→6% moves card and projection by equal delta).
- `FEAT-002 #3` break‑even integer/null + alt‑monotonicity.
These exercise `generateYearlyProjections`, `ComparisonChart` (both branches read `sellNowTrajectory`), and `calculateBreakEvenYears` — proving card = chart = break‑even after the horizon change. A1 does not alter any of their inputs, so unity is structurally preserved; the tests make it provable.

---

## 3. Part B — the FULL correctness matrix (fix‑everything)

Legend: Horizon = annualization/compound basis. Reconc = sums to the cent into the card headline. ✅ already correct / 🔧 changed by this task / ⚠️ honest‑label only.

### 3.1 LEFT card — 現在出售 (`SellNowResult`, `calculateSellNow`)

| Result line (id) | Formula (engine) | Inputs feeding it | Horizon | Reconc | Test(s) |
|---|---|---|---|---|---|
| `sellNow.estimatedSellingPrice` | `grossSellingPrice × (1 − liqDiscount)` | userExpectedSellingPrice / mcp averagePrice×area / purchasePrice; liquidity.discountFactor | today | → netProceeds | `D-USERPRICE #7`, `LIQUIDITY #4` telemetry |
| `sellNow.transactionCosts` | `price×(4%+0.1%)+3` | estimatedSellingPrice | n/a | − netProceeds | via totals |
| `sellNow.remainingLoan` | amortized remaining @ `holdingYears` | loanAmount, rate, term, **holdingYears (purchase→today)** | purchase→today ✅ (correct for loan balance) | − netProceeds | `calculateRemainingPrincipal` oracles |
| `sellNow.capitalGainsTax` | `max(price−purchase,0)×rate(holdingYears)` | estimatedSellingPrice, purchasePrice, holdingYears | purchase→today ✅ | − netProceeds | `LIQUIDITY #4` CGT, `D-USERPRICE #7` |
| `sellNow.netProceeds` | `price − txn − loan − tax` | the four above | n/a | base of pureProfit | C2 DOM reconciliation |
| `sellNow.initialInvestment` | `purchase − loan` | purchasePrice, loanAmount | n/a | subtracted in pureProfit | implied by totals |
| `sellNow.pureProfit` | `netProceeds − initialInvestment` | above | N=0 point | year‑0 of trajectory | `FEAT-002 #2` year‑0 |
| `sellNow.reinvestmentReturn` | `netProceeds×((1+alt/100)^N − 1)` | netProceeds, alt, **N** | forward N ✅ | `pureProfit + this = totalReturn` | three‑way equality |
| `sellNow.totalReturn` (headline) | `pureProfit + reinvestmentReturn` | above | forward N ✅ (unchanged) | **headline** | pinned −0.90 / 843.615 |
| `sellNow.annualized` 🔧 | `((init+total)/init)^(1/N) − 1` | init, totalReturn, **N (was holdingYears)** | **forward N 🔧** | derived from headline | **T1/T3/T4/T7 (updated), §5.1 unit** |

### 3.2 RIGHT card — 持有出租 (`HoldAndRentResult`, `calculateHoldAndRent`)

| Result line (id) | Formula (engine) | Inputs | Horizon | Reconc | Test(s) |
|---|---|---|---|---|---|
| `hold.totalRentalIncome` | Σ year 1..N effective rent (grow+vacancy) | expectedMonthlyRent, rentGrowthRate, vacancyRate, N | over N ✅ | + term | canonical 177.98 |
| `hold.totalHoldingCosts` | `annualHoldingCosts × N` | mgmt/tax/insurance, N | over N ✅ | − term | canonical 21.00 |
| `hold.totalInterestPaid` | `totalMortgagePayments − principalRepaid` | payment×12×N, principalRepaid | over N ✅ | **− term (only mortgage term in return)** | `FEAT-002 #1` 78.88 |
| `hold.principalRepaid` | `remainingNow − remainingFuture` | amortization | over N | **excluded from return (asset)** | `FEAT-002 #1` regression = principalRepaid |
| `hold.totalMortgagePayments` | `payment×12×N` | payment, N | over N | **memo only, excluded** (grey label, ResultsPanel L305–311) | reconstruction excludes it |
| `hold.futureSellingPrice` | `currentPrice×(1+g)^N×(1−liq)` | resolved price, priceGrowthRate, N, liquidity | over N ✅ | + term | `LIQUIDITY #4`, `D-USERPRICE #7` |
| `hold.futureTransactionCosts` | `price×(4%+0.1%)+3` | futureSellingPrice | n/a | − term | via totals |
| `hold.futureCapitalGainsTax` | `max(future−purchase,0)×rate(now+N)` | futureSellingPrice, purchasePrice, now+N | over N ✅ | − term | `LIQUIDITY #4` 20.262 |
| `hold.remainingLoan` | remaining @ `now+N` | amortization | at N ✅ | − term | via totals |
| `hold.initialInvestment` | `purchase − loan` | | n/a | − term | implied |
| `hold.totalReturn` (headline) | rent − costs − interest + (future − txn − tax − loan) − init | all above | over N ✅ | **headline** | canonical 255.93 / 266.43 / 1410.29 |
| `hold.annualized` | `((init+total)/init)^(1/N) − 1` | init, total, **N** | over N ✅ (already correct) | derived | existing sentinel tests |

### 3.3 Other result surfaces

- **ComparisonChart** (`sellNow`, `holdAndRent` series): both engine‑derived (`sellNowCumulative` via `sellNowTrajectory`; `holdAndRentCumulative` = engine `totalReturn`). Straight‑line fallback only when `yearlyProjections` empty. ✅ No change; covered by C2/C3.
- **差額說明 block** (ResultsPanel L395–415: 報酬差額 at L403, 年化報酬率差 at L412): `報酬差額 = |sellNow.totalReturn − holdAndRent.totalReturn|`; `年化報酬率差 = |sellNow.annualized − holdAndRent.annualized|` with `Number.isFinite` guard → '—'. After A1, both annualized are over N → the **年化報酬率差 is now a like‑for‑like comparison** (previously it subtracted a 3.6‑yr‑basis rate from a 5‑yr‑basis rate — meaningless). Silent correctness win from A1; add a C‑level assertion that the displayed `diff-annualized` equals `|sellnow-annualized − hold-annualized|` of the two rendered card values.
- **現金流考量 月均** (ResultsPanel): `(totalRentalIncome − totalHoldingCosts − totalInterestPaid)/holdingYears/12×10000`, where the `holdingYears` **prop** passed into ResultsPanel is `scenarioData.holdingPeriodYears` (= N) — correct. Caption "只扣利息（本金計入資產），與上方總報酬同基準" accurate. ✅ Keep.

### 3.4 B1 — time‑horizon consistency across the whole app

After A1: LEFT annualizes over N (fix), RIGHT over N (already). Reinvestment over N, rent/costs/future‑price/future‑tax over N. Loan balance & CGT **rate bracket** correctly use purchase‑to‑today where that is the real elapsed time. **Invariant to assert (C5):** `sellNow.annualizationYears === holdAndRent.annualizationYears === scenario.holdingPeriodYears`.

### 3.5 B2 — reconciliation to the cent, principal excluded

Both headline totals equal the sum of their visible breakdown lines, with `principalRepaid` and `totalMortgagePayments` **excluded** from the RIGHT return (principal is an asset, counted once via `remainingLoan`). The engine identity is proven at unit level (`FEAT-002 #1` reconstruction = 255.93 to 6 dp; regression diff = `principalRepaid`). **New obligation:** assert the same reconciliation **in the DOM** (C2) — sum the visible numeric lines actually rendered and compare to the rendered headline, both cards, after 1‑dp formatting.

### 3.6 B3 — anti‑drift (UI strings == engine intermediates)

Every per‑line `formula` is interpolated inside the engine from the same locals that produce `value`; ResultsPanel renders strings verbatim and does no arithmetic. A1‑c/A2 keep this (strings re‑use `annualizationYears`, `totalReturn`, `scenario.holdingPeriodYears`). The existing P4 anti‑drift probe (`calculator.test.ts` L1076+ `lastNumberInFormula`) already asserts "last number token in formula == f(line.value)"; A1 keeps it green. **New obligation (C4):** a DOM test parses a rendered `formula`, re‑computes from the plugged‑in numbers, and asserts it equals the displayed `value` — drift becomes detectable, not just asserted.

### 3.7 B4 — parameter connectivity (every control moves the right output, or is honestly inert)

| Control (component) | Writes to | Reaches cards? | Verdict | Action |
|---|---|---|---|---|
| 持有年數 N (ScenarioForm) | scenarioData.holdingPeriodYears | yes (every N‑term) | ✅ live | C3 asserts |
| 房價年增率 (ScenarioForm) | scenarioData.priceGrowthRate (manual) → resolveGrowthRates | yes (hold futurePrice) | ✅ live | C3 |
| 租金年增率 | scenarioData.rentGrowthRate | yes (rental income) | ✅ live | C3 |
| 替代投資報酬率 (alt) | scenarioData.alternativeInvestmentReturn | yes (sell reinvest + break‑even + chart) | ✅ live | C3 move‑together |
| 預估目前售價 (user price) | userExpectedSellingPrice | yes (both cards, precedence) | ✅ live | C3 + `D-USERPRICE #7` |
| 流動性開關 + 上限 + 區 select | liquiditySettings / city+district → resolveLiquidity | yes (discount on both) | ✅ live | C3 toggle, `LIQUIDITY` |
| growthMode toggle (manual/macro) | growthMode → resolveGrowthRates.source | yes (switches rate source) | ✅ live | C3 |
| **CPI / salary / population sliders (MacroAssumptionsEditor)** | `usePrediction.updateAssumptions` → **hook‑local only** | **NO in macro mode (BUG)** | 🔧 **B4 fix** | §4 + C3 macro‑slider assertion |
| 通膨率 inflationRate (ScenarioForm) | scenarioData.inflationRate | **no** | ⚠️ honestly labeled inert (ScenarioForm L233–236 "此欄目前僅供參考，未直接進入試算") | keep label; C3 asserts headline does NOT move AND label present |

**One unexplained inert control would BLOCK review.** inflationRate is explicitly labeled inert (acceptable). The macro sliders are **not** acceptable as inert — the user asked for them to connect — so they are fixed in §4.

### 3.8 B5 — edge cases (no NaN/Infinity; sentinel '—'; liquidity‑OFF == baseline)

| Case | Current | After task | Test |
|---|---|---|---|
| `holdingPeriodYears=0` | hold annualized sentinel; sell sentinel (holdingYears=0 too) | sell now annualizes over **N=0 → still sentinel** (guard `years<=0`); hold sentinel; other fields finite/0 | `FEAT-003 #6`; note the T1/T7 tests use canonical future‑date (holdingYears=0) but N=5 → finite; a *separate* N=0 case still sentinels |
| `initialInvestment<=0` (loan≥purchase) | both annualized sentinel; totals finite | **unchanged** (T2 stays NaN — init guard) | `FEAT-003 #6` both functions |
| negative equity (base<0) | annualized sentinel | unchanged | `FEAT-003 #6` crash scenario |
| `rate=0` | `calculateMonthlyPayment` linear branch | unchanged | `calculateMonthlyPayment` 0% oracle |
| missing MCP / cache | `resolveLiquidity` → discount 0, applied false; `resolveExpectedSellingPrice` → growth fallback | unchanged (graceful) | `LIQUIDITY #regression`, `D-USERPRICE` precedence |
| user price blank vs set | precedence user > mcp > growth | unchanged | `D-USERPRICE #7` |
| liquidity OFF (enabled=false / discountFactor=1) | reproduces pre‑feature baseline **to 6 dp** (−0.90 / 266.43) | unchanged | `LIQUIDITY #regression` |
| <2 economic records | `getLatestEconomicData` → BASELINE defaults | unchanged | predictor tests |
| zero current price / rent | predictor index guards → 0, no Infinity | unchanged | predictor tests |

**New obligation:** add a sell‑now `holdingPeriodYears=0` test asserting sentinel (now via the N guard) and `annualizationYears===0` — distinct from T1 (which has holdingYears=0 but N=5, now finite). The UI min is 1, so N=0 is engine‑guard territory only.

### 3.9 B6 — honest labeling / false precision

| Item | Current | Verdict |
|---|---|---|
| 成交件數 / 流動性指標 (not 移轉棟數) | ScenarioForm + ComparisonChart copy "成交件數為市場熱度／流動性指標，非官方移轉棟數，非預測"; `types transactionVolume` doc | ✅ already honest |
| macro model = 情境假設 / what‑if (not 預測/迴歸) | predictor.ts header + PredictionPanel copy "情境假設 what‑if，非預測" | ✅ already honest |
| CGT base overstatement (gain not net of acquisition/improvement costs) | comments at both tax sites "overstates 房地合一稅" | ✅ noted; keep |
| annualized basis‑year on LEFT shown as `.toFixed(1)` | 🔧 becomes integer N via A1‑c/§1.4 | fixed |

No new false precision. The §1.1 numbers are stated to the precision the tests assert (9.42% / 13.33% at 2 dp; decimals pinned to 5 dp).

### 3.10 B7 — CGT / tax base + transaction‑cost treatment consistent, no double‑count with liquidity discount

- **Discount applies to gross price BEFORE costs+tax** on **both** cards: sell‑now `estimatedSellingPrice = grossSellingPrice × discountFactor` (then txn/tax on discounted); hold `futureSellingPrice = grossFuture × discountFactor` (then future txn/tax on discounted). ✅ matches approved design; `LIQUIDITY #4` pins CGT on the discounted price.
- **Transaction costs:** identical `calculateTransactionCosts` (4% + 0.1% + 3) on both sell‑now (today's price) and hold (future price). ✅ consistent.
- **No double‑count:** discount applied once per card (to the price), flowing once into txn and once into tax. `grossSellingPriceBeforeDiscount` telemetry records the pre‑discount price for display without re‑applying. ✅ `LIQUIDITY #4` telemetry proves gross vs net.

### 3.11 Additional bugs found beyond A1/A2

1. **B4 macro‑slider dead control** — §4 (fix: lift state). Scope‑relevant (touches `App.tsx`, `PredictionPanel.tsx`, `usePrediction.ts`) but **within the stated "fix‑everything connectivity" scope** and explicitly requested by the user (messages 6/7). **No NOTIFICATION‑pause needed**, but the implementer must note it in the summary.
2. **Stale/old‑contract test suite (T1, T3, T4, T5, T6, T7)** — six assertions across four describe blocks encode the old backward‑basis two‑horizon contract and must be updated/inverted to the single‑forward‑horizon contract (full table + oracles in §1.3). This is an **intended oracle/contract update**, not a code bug — update deliberately against the recomputed oracles, never "adjust until green".
3. **No other engine arithmetic bug found.** The engine surface (loan amortization, effective rent, holding costs, CGT brackets, trajectory, break‑even scan, projections) reconciles and is oracle‑pinned. Remaining issues were horizon (A1/A2) and connectivity (B4) only.

**Scope flag:** Nothing here changes agreed architecture beyond the B4 state‑lift. If, during implementation, the B4 lift requires reshaping `usePrediction`'s public API in a way that breaks the prediction chart's own tests, **pause and NOTIFICATION** rather than expand into a predictor refactor (which borders on out‑of‑scope Phase‑2 work).

---

## 4. B4 fix — connect the macro sliders to the cards (lift state to App)

**Decision:** `macroAssumptions` is the single source of truth owned by `App` (it already is — `const [macroAssumptions, setMacroAssumptions] = useState<MacroAssumptions>(…)` at **App L80**; threaded into `calculateAnalysis` at App L189/L201 and in deps at L211). The CPI/salary/population sliders must call **App's** `setMacroAssumptions`, not `usePrediction`'s internal setter.

**Exact wiring:**

1. **Add two NEW props to `PredictionPanel`** — `macroAssumptions: MacroAssumptions` and `onMacroAssumptionsChange: (m: MacroAssumptions) => void`. These do **not** exist on PredictionPanel today (its props at `PredictionPanel.tsx` L20–75 receive only `growthContext`). App already owns the state and already passes identically‑named props to **ScenarioForm** at **App L309–310** (`<ScenarioForm … macroAssumptions={macroAssumptions} onMacroAssumptionsChange={…} />`); **reuse the same `macroAssumptions`/`setMacroAssumptions`**. Pass them into `<PredictionPanel … />` at **App L357** alongside the existing `growthContext`. Do **not** create a second source of truth. `growthContext.macro` (App L371, read by PredictionPanel) stays **read‑only** display context and must not double‑drive state.
2. **`usePrediction` stops owning macro state.** Change its `assumptions`/`updateAssumptions`/`resetAssumptions` to operate on the **controlled** `macroAssumptions` prop + `onMacroAssumptionsChange` callback (hook becomes controlled for macro). The override‑injection `useEffect` (manual mode sets `priceGrowthRateOverride`) stays but derives from the controlled value. Keep `scenario`/`horizon` local to the hook (they only affect the chart).
3. **`MacroAssumptionsEditor`'s `onAssumptionChange`** now ultimately calls App's `setMacroAssumptions`. Because `handleCalculate` reads `macroAssumptions` and (in macro mode) feeds `resolveGrowthRates(macro)` into the card scenario, moving a slider now re‑drives the cards **after the user re‑runs 開始分析** (cards recompute on calculate, not live — consistent with existing manual‑rate behavior).

**Honesty constraint:** manual‑mode macro sliders must **not** move the headline (manual mode ignores macro by design). C3 asserts: **macro** mode + CPI slider change → re‑calculate → headline moves; **manual** mode same change → headline unchanged AND the UI shows the macro model only applies in macro mode (keep that readout copy and assert it).

**Alternative rejected:** auto‑recalculate cards live on every slider drag — rejected (perf + surprise; the UX is "edit then press 開始分析"). The chosen design keeps the explicit calculate button and guarantees the slider is *wired* so the next calculate reflects it.

**Guardrail:** no new growth number is hard‑coded; macro → rate goes only through `resolveGrowthRates` → `predictPriceGrowthRate`/`predictRentGrowthRate` (unchanged coefficients). This stays clear of Phase‑2.

---

## 5. Part C — E2E suite plan

**Runner:** Playwright (`@playwright/test` ^1.63.0; chromium installed and verified working — `setup-baseline.md`). No `playwright` npm script; run `npx playwright test`. New spec: `e2e/correctness.spec.ts`.

**Allowed source change — add stable `data-testid`s** (none exist today). Add to `ResultsPanel.tsx`:

| testid | element |
|---|---|
| `sellnow-total` | LEFT headline total 萬 |
| `sellnow-annualized` | LEFT 年化報酬率 value |
| `sellnow-annualized-basis` | LEFT "（以持有/未來 N 年計）" caption (L223) |
| `sellnow-line-<id>` | each LEFT breakdown numeric cell (e.g. `sellnow-line-netProceeds`) |
| `hold-total` | RIGHT headline total |
| `hold-annualized` | RIGHT 年化報酬率 value |
| `hold-annualized-basis` | RIGHT "（以持有 N 年計）" caption (L362) |
| `hold-line-<id>` | each RIGHT breakdown numeric cell |
| `diff-annualized` | 年化報酬率差 cell (L412) |
| `howto-sellnow` / `howto-hold` | 如何計算 expander panels (carry `formula` strings) |

Stable selectors use `getByTestId`, never text/CSS‑class brittleness. Existing `street-pricing.spec.ts` text selectors stay (unaffected).

### 5.1 Fixed input fixtures + oracles (deterministic, engine‑pinned)

**Pure‑formula unit test (hand‑verification of the A1 fix, not a DOM oracle):**
```
((321.0 + 182.6) / 321.0) ^ (1/5) − 1  → assert toBeCloseTo(0.094249, 5)   // = 9.42% at 2 dp
```
This pins the investigation worked example (init 321, total 182.6) to the honest **9.42%** and documents the buggy **13.33%** (`^(1/3.6)`). The investigation fixture is **not** reproducible as a DOM oracle here, so this stays a pure unit test; DOM oracles below use engine‑pinned fixtures.

**E2E fixture #1 — baseline (liquidity OFF, user price blank, marketData=null).** Use `oracleScenario`/`oracleFinancial`: purchase **1000**萬 / loan **800**@**2.1%**/30y, hold **N=5**, alt **5%**, mgmt **1750**元/mo, rent **30000**元/mo (+2%/yr, 5% vacancy), priceGrowth **3%**, rentGrowth **2%**, liquidity **OFF**, user price **blank**, a city/district **not** in cache (→ `marketData=null` growth fallback).

**Date caveat (design decision):** `calculateHoldingYears` reads wall‑clock `now`; a *past* purchaseDate drifts `holdingYears` → non‑reproducible. The E2E fixture uses a **future purchaseDate (two days ahead)** → `holdingYears=0`, matching the unit fixture. Post‑A1 annualization uses `holdingPeriodYears=5`, so oracles are stable:

| Oracle (testid) | Value | Source / recomputation |
|---|---|---|
| `sellnow-total` | `-0.9` 萬 | pinned engine (`LIQUIDITY #regression` −0.9000762…) |
| `hold-total` | `266.4` 萬 | pinned engine (266.4319…) |
| `sellnow-annualized` (**after A1**) | `-0.09%` | `((200−0.9000762)/200)^(1/5)−1 = −0.0902%` → **−0.09%** |
| `hold-annualized` | `18.45%` | `((200+266.4319)/200)^(1/5)−1 = 18.4545%` → **18.45%** |
| `sellnow-annualized-basis` / `hold-annualized-basis` | both contain "5 年"; LEFT reads "持有/未來", RIGHT reads "持有"; LEFT must **not** contain "購入至今" | A1‑c / L223 / L362 |

**E2E fixture #2 — user price set (makes the A1 win visible).** Same inputs but **userExpectedSellingPrice = 2300** (liquidity OFF): `sellnow-total = 843.6`, `hold-total = 1410.3` (`D-USERPRICE #7` pins 843.615 / 1410.288). Annualized (both over N=5, recomputed this run):

| Oracle | Expression | Full | 2 dp |
|---|---|---|---|
| `sellnow-annualized` | `((200+843.615)/200)^(1/5)−1` | `0.391560…` | **39.16%** |
| `hold-annualized` | `((200+1410.288)/200)^(1/5)−1` | `0.517661…` | **51.77%** |

(The C1 scenario table pins these exact 2‑dp strings: **39.16%** and **51.77%**.)

> **Why engine‑pinned oracles, not the brief's 9.43%/13.38%/25.63%.** Those belong to the investigation doc's fixture (init 321, total 182.6, and a RIGHT 25.63%), which is absent from this worktree and whose exact 2‑dp values are **9.42% / 13.33%** on recomputation. The 9.42% is kept as the pure‑formula unit oracle (hand‑verification of A1); the DOM oracles use the reproducible engine fixtures above. Honesty over copying an unverifiable constant.

### 5.2 Scenarios

- **C1 — card headline totals + annualized oracles.** Fill fixture #1 (and #2), press 開始分析, assert `sellnow-total`/`hold-total`/`sellnow-annualized`/`hold-annualized` equal the oracles above (string match on formatted values at the stated dp).
- **C2 — DOM reconciliation to the cent, both cards.** Read every `sellnow-line-*` / `hold-line-*`, parse numbers, apply the sign convention shown (costs/tax/loan/init negative; rent/future positive; `principalRepaid` & `totalMortgagePayments` **excluded** on RIGHT), sum, assert equals the headline `*-total` to ±0.1 萬 (1‑dp rounding). Operationalizes B2 in the DOM.
- **C3 — live connectivity per control.** For each: capture `sellnow-total`+`hold-total`, change the control, press 開始分析, assert the **right** headline moved (unrelated ones behave):
  - 房價年增率 ↑ → `hold-total` ↑ (sell unchanged).
  - 租金年增率 ↑ → `hold-total` ↑.
  - alt ↑ → `sellnow-total` ↑ (move‑together with chart; break‑even reference shifts).
  - holdingPeriodYears 5→7 → both totals change; basis captions now read "7 年".
  - user price set → both totals change per precedence.
  - liquidity toggle ON + maxDiscount>0 (district **in cache** so score resolves) → both totals ↓.
  - growthMode manual→macro → totals change to macro‑derived rates.
  - **macro CPI slider (B4):** switch to **macro** mode, open 總體經濟假設, move CPI slider up, press 開始分析 → `hold-total` moves (proves §4 wiring). Then switch to **manual**, move CPI slider → press 開始分析 → `hold-total` **unchanged**, and assert the manual‑mode copy that macro is inert is visible.
  - **inflationRate (inert):** change it, press 開始分析 → **both totals unchanged**, AND assert the "此欄目前僅供參考，未直接進入試算" label (ScenarioForm L233–236) is visible.
- **C4 — transparency re‑compute.** Expand `howto-sellnow` and `howto-hold`, read the `sellNow.annualized` / `hold.annualized` `formula` string, parse the plugged‑in `init`, `total`, `N`, independently compute `((init+total)/init)^(1/N)−1`, assert equals the displayed `sellnow-annualized` / `hold-annualized` to 2 dp. Repeat for one $‑line (e.g. `netProceeds` = `price − txn − loan − tax`). This is the anti‑drift (B3) proof in the DOM.
- **C5 — same‑forward‑horizon assertion.** Assert `sellnow-annualized-basis` and `hold-annualized-basis` both reference the **same** N (5): both captions contain "5 年"; the LEFT caption does **not** contain "購入至今". Programmatically extract the integer from each basis caption and assert equal.

### 5.3 Fallback plan (if browsers cannot run)

Baseline confirms Playwright runs here, so E2E is primary. **If** a later environment cannot launch chromium, fall back to **jsdom component‑level tests** (vitest + `@testing-library/react`). `@testing-library/react` is **not** in `package.json` today, so this is a **conditional devDependency add, pinned exact, flagged** to the implementer. These render `<ResultsPanel result={calculateAnalysis(fixture)} holdingYears={5}/>` and assert the **same** DOM‑level facts:
- C1/C5: query the testids, assert oracle values and equal basis N.
- C2: sum rendered line testids == headline.
- C4: parse rendered `formula`, recompute, assert equals rendered value.
- C3 connectivity: render twice with two `calculateAnalysis` inputs (control changed) and assert the headline testid differs (or equal for inert controls); for B4 macro, render `<App/>` and drive the slider via `fireEvent` + click 開始分析.

Primary = Playwright; fallback = jsdom/component — both assert **numeric correctness + connectivity in the DOM**.

---

## 6. Verification gates (implementer must run, in order)

1. `npm run build` — 0 TS errors.
2. `npm test` (`vitest run`) — all green; includes the §5.1 pure `9.42%` formula test, the updated/inverted T1/T3/T4/T5/T6/T7 oracles, and new reconciliation/anti‑drift unit tests. The 141 existing stay green **except** the deliberately‑updated T1/T3/T4/T5/T6/T7 (T2 and the L1242 finite‑guard stay green unchanged).
3. `npm run lint` (`oxlint`) — exit 0, no **new** warnings beyond the 15 pre‑existing.
4. `npx playwright test` — `street-pricing.spec.ts` (3) stay green + new `correctness.spec.ts` (C1–C5) green.
5. Clean up any temp artifacts (no throwaway test files; this iteration's oracle probe was already removed); do not commit `playwright-report/` churn.

Use `git -C "<worktree>"`; stay on `transparency-connectivity`; do not create a new worktree/branch.

---

## 7. Out of scope (backlog, confirmed)

**Phase‑2 predictor coefficient refitting** (re‑estimating the ~7%/yr `PRICE_MODEL`/`RENT_MODEL` constants from `cpi.json`/`salary.json`/`fertility.json`) **remains OUT OF SCOPE** and goes to backlog. This task is **correctness + horizon coherence + E2E only**. The macro model stays a transparent hand‑tuned what‑if (already honestly labeled); B4 only *wires* its existing output to the cards, it does **not** change any coefficient. If implementation pressure tempts a coefficient change to "make a number look right", **stop and NOTIFICATION‑pause** — that is a separate FCR‑style scope.

---

## 8. Reviewer BLOCK checklist (self‑audit — all must be YES)

- [x] Every annualized value and every horizon is consistent (LEFT & RIGHT both over forward N) — §1, §3.4, C5; **all six old‑basis test assertions enumerated and flipped** (§1.3 T1–T7).
- [x] Both cards reconcile to the cent with principal/mortgage‑memo excluded — §3.5, C2.
- [x] Connectivity matrix has **no unexplained inert control** (inflationRate labeled inert; macro sliders fixed to connect) — §3.7, §4, C3.
- [x] Transparency strings cannot drift from the engine (engine‑sourced; A2 string change propagates to T6; re‑computed in C4) — §3.6, C4.
- [x] E2E plan asserts numeric correctness **and** connectivity **in the DOM**, with a jsdom fallback that does the same — §5.
- [x] No honesty/false‑precision issue remains (成交件數 not 移轉棟數; what‑if not 預測; CGT overstatement noted; integer basis year; §1.1 numbers stated to asserted precision) — §3.9.
- [x] A1 math hand‑verifiable (**9.42%** = `((321.0+182.6)/321.0)^(1/5)−1`, decimal pinned to 5 dp) and all DOM oracle numbers reproduced from the engine‑pinned fixtures this run — §1.1, §1.3, §5.1.
- [x] Scope flags raised where a fix touches more than A1/A2 (B4 state‑lift; the six old‑contract test updates; conditional `@testing-library/react` dep) — §3.11, §4, §5.3.

---

## 9. Responses to `design-review.json` findings (iteration‑2 resolution)

**Finding 1 (HIGH) — §1.3 stale‑oracle used the wrong number (−0.09% vs true −1.99%).** RESOLVED. §1.3 now specifies the FEAT‑003 #6 `calculateSellNow holdingYears=0` test (T1) oracle as **−1.9932%** (`toBeCloseTo(-0.019932, 5)`) with `annualizationYears === 5`, recomputed this run from `canonicalFinancial` (mgmt 3500, alt 3%, marketData=null) → canonical sell‑now `totalReturn = −19.153244`. The −0.09% is explicitly re‑attributed to the **`oracleFinancial`/`oracleScenario`** fixture (mgmt 1750, alt 5%, `totalReturn = −0.90`), which is used only by the LIQUIDITY/E2E §5.1 path. §1.3 states that two fixtures exist and each flipped assertion uses its own recomputed oracle. **Beyond the review:** a full re‑audit found the flip‑surface is larger than the one named test — six assertions across four describe blocks (T1, T3, T4, T5, T6, T7) encode the old backward‑basis contract. §1.3 now enumerates every one with its own recomputed oracle and the exact OLD→NEW assertion, and §3.11 item 2 flags them collectively.

**Finding 2 (HIGH) — "9.43%" is not hand‑verifiable; it is 9.42%.** RESOLVED. Every "9.43%" is now **9.42%** (= `9.4249%`), and every "13.38%" is now **13.33%** (= `13.3256%`), with the full‑precision values shown in the §1.1 table. §1.3 before/after reads "**13.33% → 9.42%**". The §5.1 unit test now asserts `toBeCloseTo(0.094249, 5)` (equivalently 9.42% at 2 dp), which passes. §8 checklist updated to 9.42%.

**Finding 3 (MEDIUM) — second E2E fixture oracles off (39.17/51.75 vs true 39.16/51.77).** RESOLVED. §5.1 fixture #2 now states **39.16%** (`0.391560…`) and **51.77%** (`0.517661…`), recomputed this run, with the full‑precision decimals shown and re‑pinned for the C1 scenario table.

**Finding 4 (NIT) — §4 B4 wiring conflated ScenarioForm props with PredictionPanel props.** RESOLVED. §4 step 1 now states the two props are **NEW on PredictionPanel** (they do not exist there today; props at `PredictionPanel.tsx` L20–75 receive only `growthContext`), that App already owns the state and already passes identically‑named props to **ScenarioForm at App L309–310** (reuse the same `macroAssumptions`/`setMacroAssumptions`), that they are passed into `<PredictionPanel>` at **App L357**, that `growthContext.macro` (App L371) stays **read‑only**, and that no second source of truth is introduced.

**Finding 5 (NIT) — unresolved "L?" placeholders.** RESOLVED. All `L?` placeholders that an edit or assertion depends on are now concrete, using the review‑verified anchors (re‑confirmed against source this run): App macro state **L80**; App→ScenarioForm macro props **L309–310**; App→PredictionPanel **L357**; `growthContext.macro` **L371**; ResultsPanel LEFT basis **L223**/rules **L248**/comment **L232**, RIGHT basis **L362**, 差額 block **L395–415** (報酬差額 L403, 年化報酬率差 L412), totalMortgagePayments memo grey label **L305–311**, LEFT short‑leverage **L226** / RIGHT **L365**; ScenarioForm inert label **L233–236**; calculator A1 edits L350–353/L356–357/L431, A2 edits L422/L434; and the full set of flipping test lines (T1 L493–518, T2 L520–528, T3 L844–860, T4 L1050–1052, T5 L1058–1064, T6 L1066–1073, T7 L1251–1261).
