# Correctness-Hardening Final Summary — `transparency-connectivity`

**Date:** 2026-10-05 (verification re-run 2026-10-11)
**Branch:** `transparency-connectivity` (worktree `.worktrees/transparency-connectivity`)
**Base:** `474d290` (FEAT-001..004 already landed) → `origin/main` is `141e635`
**HEAD:** `a2dfb8f`
**Review verdict:** APPROVED (3 non-blocking findings) — `.agents/tasks/review.json`

This branch closes the user's core demand: *"所有畫面上的參數都要能反映在分析結果；分析結果的數字要能讓人知道是怎麼算的，用戶自己驗證也要算得出來；我要你徹底把所有問題都修好，不要我測試去抓問題。"* Correctness is now enforced by automated unit + DOM/e2e tests, not by manual user QA.

---

## 1. Final verification (re-run in THIS worktree, 2026-10-11)

| Gate | Command | Result |
|------|---------|--------|
| Build | `npm run build` (`tsc -b && vite build`) | **0 TS errors**; built in 163ms |
| Unit | `npm test` (`vitest run`) | **152 passed / 152** (6 files) |
| Lint | `npm run lint` (`oxlint`) | **15 warnings, 0 errors** — baseline `141e635` had **16**; **no NEW warnings** in changed files (one fewer) |
| E2E | `npx playwright test` | **13 passed / 13** (real Chromium, 6.9s, 5 workers) |

### Unit test counts per file (152 total)
| File | Tests |
|------|-------|
| `src/utils/calculator.test.ts` | 72 |
| `src/utils/liquidity.test.ts` | 45 |
| `src/utils/predictor.test.ts` | 21 |
| `src/utils/mcpClient.test.ts` | 6 |
| `src/components/results/ResultsPanel.correctness.test.tsx` (jsdom) | 6 |
| `src/components/prediction/PredictionPanel.b4.test.tsx` (jsdom) | 2 |

### E2E test counts (13 total)
| File | Tests |
|------|-------|
| `e2e/correctness.spec.ts` | 10 (C2 ×2, C3 ×6, C4 ×1, C5 ×1) |
| `e2e/street-pricing.spec.ts` (pre-existing, untouched) | 3 |

### Which test layer actually executed here
- **Real Playwright Chromium browser** — confirmed this run (`13 passed (6.9s)` using 5 workers against the live Vite dev server on `localhost:5173` per `playwright.config.ts` `webServer`). This is NOT the jsdom/component fallback.
- **jsdom component layer** also executed: the 8 DOM tests (`ResultsPanel.correctness.test.tsx` 6 + `PredictionPanel.b4.test.tsx` 2) run under `@vitest-environment jsdom` inside the Vitest run.
- Both layers executed and passed in this worktree in this environment.

> Why two layers: `useMarketData` returns `Math.random()`-based fallback prices for uncached districts, so engine-pinned absolute numeric oracles are not reachable through the full UI. jsdom pins the absolute oracles via the same `calculateAnalysis` engine path the app uses; Playwright asserts live DOM consistency (headline movement per control, DOM reconciliation to ±0.1萬, transparency formula parse+recompute at 2dp, same-forward-horizon captions). This is a deliberate layered design (design addendum §5.3), not a workaround.

---

## 2. Fix → file:function:line map

### A1 — sell-now annualization uses a single FORWARD horizon N (not purchase-to-today)
Root cause of "數字怪怪的": sell-now was annualized over backward `holdingYears` (purchase→today) while hold-and-rent used forward N, so the two cards used different time bases and the app rationalized it with a false note.

| Edit | Location |
|------|----------|
| Annualize sell-now over forward N | `src/utils/calculator.ts` → `calculateSellNow` → **L350-353** `annualizedReturnOrSentinel(initialInvestment, totalReturn, scenario.holdingPeriodYears)` |
| Republish `annualizationYears` as forward N | `src/utils/calculator.ts` → `calculateSellNow` → **L357** `const annualizationYears = scenario.holdingPeriodYears` |
| Integer caption `以持有/未來 N 年計` | `src/utils/calculator.ts` → `calculateSellNow` → **L431** (annualized formula string) |
| `holdingYears` correctly retained for backward-only quantities | `getCapitalGainsTaxRate` (**L148-152, L322**), `remainingLoan` (**L314, L384**), CGT breakdown (**L391-392**) |

### A2 — remove the false "兩者時間基準不同" rationalization note
| Edit | Location |
|------|----------|
| LEFT note → single-forward-horizon + sunk-period copy | `src/utils/calculator.ts` → `calculateSellNow` → **L422** `總報酬與年化均以未來 N 年計…購入至今為沉沒期間，不計入決策年化` |
| LEFT annualized note → same-horizon copy | `src/utils/calculator.ts` → `calculateSellNow` → **L434** `年化指數 1/N 與再投資指數 ^N 同為未來 N 年；購入至今不計入年化（沉沒期間）` |
| Stale string survives only in `not.toContain` guards | `src/utils/calculator.test.ts` **L1075** |

### Part B fixes (correctness + connectivity)

**B/FEAT-001 — macro→results connectivity via a single SSOT growth resolver**
Root cause of "總體經濟假設有反映在分析結果裡嗎": macro assumptions were only used in the prediction panel, never fed to the decision cards.
| Edit | Location |
|------|----------|
| SSOT resolver (manual vs macro precedence) | `src/utils/predictor.ts` → `resolveGrowthRates` → **L206-218** |
| Cards driven by resolved growth + source label | `src/App.tsx` → analysis memo → **L186-201** (`resolveGrowthRates(...)`, `priceGrowthRate: growth.priceGrowthRate`, `growthSource: growth.source`) |
| Price-growth applied once to future selling price | `src/utils/calculator.ts` → `calculateHoldAndRent` → **L519-520** `currentPrice * Math.pow(1 + scenario.priceGrowthRate/100, years)` |
| Honest source caption on card | `src/utils/calculator.ts` → `calculateHoldAndRent` → **L573** `房價年增率 X% 由總體情境假設模型推得（CPI…薪資…人口…；手調 what-if，非預測）` |

**B/FEAT-002 — RIGHT-card cash flow reconciles to totalReturn (interest deducted, principal not)**
Root cause of "分析結果的數字我看不懂": visible lines didn't sum to the headline (principal double-counted).
| Edit | Location |
|------|----------|
| `totalReturn` deducts interest only, not principal | `src/utils/calculator.ts` → `calculateHoldAndRent` → **L542-547** (`- totalInterestPaid`, principal already in `remainingLoan`) |
| C2 DOM reconciliation excludes `principalRepaid` + `totalMortgagePayments` | `ResultsPanel.correctness.test.tsx` C2 + `e2e/correctness.spec.ts:135` |

**B/FEAT-003 — annualized time-basis labels + required two-horizon note (LEFT)**
| Edit | Location |
|------|----------|
| Forward-N basis caption + data-testids | `src/components/results/ResultsPanel.tsx` (LEFT basis caption/rules; testids on totals, lines, annualized, basis, diff-annualized, howto) |

**B/FEAT-004 — per-line formula transparency (anti-drift)**
Root cause of "沒有說明和計算公式；用戶自己驗證也要算得出來": each result line now renders its own formula with the actual inputs, computed from the function's own locals (no drift).
| Edit | Location |
|------|----------|
| netProceeds formula string | `src/utils/calculator.ts` → `calculateSellNow` → **L326** net-proceeds line + formula |
| reinvestment formula string | `src/utils/calculator.ts` → `calculateSellNow` → **L420** |
| annualized formula string (parse+recompute target) | `src/utils/calculator.ts` → `calculateSellNow` → **L431** |
| future selling price formula (growth × liquidity) | `src/utils/calculator.ts` → `calculateHoldAndRent` → **L615** |

**B4 — dead macro sliders now write back to the owner (`App.macroAssumptions`)**
Root cause of "流動性折價/總體經濟假設有反應在分析中嗎": the CPI/salary/population sliders mutated hook-local state only and never reached the cards.
| Edit | Location |
|------|----------|
| Macro state owned by App, passed down + change handler | `src/App.tsx` → **L80** `useState(macroAssumptions)`, **L309-310 / L373-374** `macroAssumptions` + `onMacroAssumptionsChange={setMacroAssumptions}` |
| Hook becomes controlled when props present (back-compat otherwise) | `src/hooks/usePrediction.ts` → **L100-128** (`isControlledMacro`, writes via `onMacroAssumptionsChange`) |
| Predictor consumes macro (CPI/salary/population) | `src/utils/predictor.ts` → `predictPriceGrowthRate` **L145-147**, `predictRentGrowthRate` **L170-171** |

**B (liquidity / CI-width) — supporting correctness used by the above (landed on base, retained)**
| Edit | Location |
|------|----------|
| Liquidity score + discount mapping | `src/utils/liquidity.ts` (`computeLiquidityScore`, `discountPctFromScore`) |
| Liquidity discount applied before costs/tax, once | `src/utils/calculator.ts` → `calculateHoldAndRent` → **L569-573** (`discountFactor`, `appliedLiquidityDiscountPct`, `futureSellingPrice`) |
| CI width-only coupling (件數 → band width, not central value) | `src/utils/predictor.ts` → `calculateConfidenceInterval` → **L224-243** |

---

## 3. New tests — what each asserts

### Unit (new in this hardening pass)
| Test | File:name | Asserts |
|------|-----------|---------|
| FEAT-A1 pure math | `calculator.test.ts` → `FEAT-A1` | Worked oracle `((321+182.6)/321)^(1/5)−1 = 9.42%`; eliminated backward basis `^(1/3.6) = 13.33%` is NOT produced |
| T1 (updated) | `calculator.test.ts` T1 | Former sentinel path now finite `-1.993214%` and `annualizationYears === 5` |
| T3 (updated) | `calculator.test.ts` T3 | `annualizationYears === 5` (was `>6` backward) |
| T4 (updated) | `calculator.test.ts` T4 | `annualizationYears === 1` (was `≈3.6` backward) |
| T5 (inverted) | `calculator.test.ts` T5 | Sell-now and hold annualize over the SAME N=1 (were unequal) |
| T6 (inverted) | `calculator.test.ts` T6 | Note contains same-forward-horizon copy; NOT the old `兩者時間基準不同` |
| T7 (updated) | `calculator.test.ts` T7 | Sentinel '—' flips to finite because N=5 even when `holdingYears=0` |
| B1/C5 invariant | `calculator.test.ts` | `sellNow.annualizationYears === hold.annualizationYears === holdingPeriodYears` |
| Engine-only N=0 sentinel | `calculator.test.ts` | Distinct N=0 → sentinel path remains, separate from T1 |
| T2 (unchanged) | `calculator.test.ts` T2 | `initialInvestment <= 0` → NaN (guard preserved) |
| Finite guard (unchanged) | `calculator.test.ts` L1252-1253 | No NaN/Infinity leakage |

### jsdom DOM-oracle tests (new)
| Test | File:name | Asserts |
|------|-----------|---------|
| C1 fixture #1 | `ResultsPanel.correctness.test.tsx` | Headline total `−0.9`/`266.4`, annualized sell `−0.09%` / hold `18.45%` via `calculateAnalysis` |
| C1 fixture #2 | `ResultsPanel.correctness.test.tsx` | Headline `843.6`/`1410.3`, annualized sell `39.16%` / hold `51.77%` |
| C2 both-card reconciliation | `ResultsPanel.correctness.test.tsx` | Visible lines sum to headline, excluding `principalRepaid`/`totalMortgagePayments` (±0.1萬) |
| C4 transparency | `ResultsPanel.correctness.test.tsx` | Parse rendered annualized formula, recompute `((init+total)/init)^(1/N)−1`, equals displayed (2dp); netProceeds `$`-line recomputes |
| C5 same forward horizon | `ResultsPanel.correctness.test.tsx` | Both basis captions contain `5 年`; LEFT excludes `購入至今` |
| B4 write-back ×2 | `PredictionPanel.b4.test.tsx` | Moving the slider calls `onMacroAssumptionsChange` with updated `cpiGrowthRate`; back-compat path when uncontrolled |

### Playwright live-DOM tests (new, real browser)
| Test | File:line | Asserts |
|------|-----------|---------|
| C5 same-horizon | `e2e/correctness.spec.ts:102` | Both cards' annualized basis read `5 年`; LEFT has `持有/未來`, not `購入至今` |
| C2 LEFT reconcile | `e2e/correctness.spec.ts:122` | `netProceeds = 售價 − 交易 − 清償 − 稅` (±0.1萬) from live DOM |
| C2 RIGHT reconcile | `e2e/correctness.spec.ts:135` | Visible return/cost lines sum to hold-total, excluding principal/mortgage memo (±0.1萬) |
| C4 transparency | `e2e/correctness.spec.ts:161` | Parse LEFT annualized formula, recompute == displayed (2dp); netProceeds `$`-line recomputes |
| C3 price growth ↑ | `e2e/correctness.spec.ts:199` | 房價年增率 ↑ → hold-total ↑, sell-total unchanged |
| C3 alt return ↑ | `e2e/correctness.spec.ts:214` | 替代投資報酬率 ↑ → sellnow-total ↑ |
| C3 N 5→7 | `e2e/correctness.spec.ts:225` | Both cards move; basis caption reads `7 年` |
| C3 user price | `e2e/correctness.spec.ts:241` | 使用者預估售價 set → both cards move |
| C3 inflation inert | `e2e/correctness.spec.ts:255` | inflationRate change → neither card moves; honest inert label visible |
| C3 macro CPI (B4) | `e2e/correctness.spec.ts:274` | macro mode CPI slider ↑ + re-run → hold-total moves (dead-slider repair proven live) |

---

## 4. Part B correctness matrix (result line → formula → inputs → horizon → reconciliation → covering test)

| # | Result line (UI) | Formula | Inputs | Horizon | Reconciliation | Covering test |
|---|------------------|---------|--------|---------|----------------|---------------|
| B-1 | LEFT 淨賣房所得 `netProceeds` | `售價 − 交易成本 − 剩餘貸款清償 − 房地合一稅` | `estimatedSellingPrice, transactionCosts, remainingLoan, capitalGainsTax` | now (sell event) | C2 LEFT: equals the four line items ±0.1萬 | `ResultsPanel.correctness.test.tsx` C2; `e2e:122` |
| B-2 | LEFT 再投資報酬 `reinvestmentReturn` | `netProceeds × ((1+替代報酬%)^N − 1)` | `netProceeds, alternativeInvestmentReturn, holdingPeriodYears` | forward N | Part of sell-now total | `e2e:214` (alt ↑ → sell ↑) |
| B-3 | LEFT 現在賣出總報酬 (sell-total) | `netProceeds + reinvestmentReturn − initialInvestment`-based trajectory | engine `totalReturn` for sell path | forward N | Headline = visible lines | C1 fixtures; `e2e:214` |
| B-4 | LEFT 現在賣出年化 | `((初始 + 總報酬)/初始)^(1/N) − 1` | `initialInvestment, totalReturn, annualizationYears=N` | **forward N (A1 fix)** | C4 parse+recompute = displayed (2dp) | FEAT-A1, T1/T3/T4/T5/T7; `ResultsPanel` C4; `e2e:161` |
| B-5 | RIGHT 未來售價 `futureSellingPrice` | `今日售價 × (1+房價年增率%)^N × (1−流動性折價%)` | `currentPrice(user>mcp>growth), priceGrowthRate, N, liquidity.discountPct` | forward N | growth applied once; liquidity before costs | `liquidity.test.ts`; `e2e:199` (price ↑ → hold ↑) |
| B-6 | RIGHT 房價年增率來源 | `priceGrowthRate = manual` OR `predictPriceGrowthRate(macro)` | mode, manual price, `macroAssumptions` | n/a | SSOT: card === chart growth | `predictor.test.ts` resolveGrowthRates; `e2e:274` (macro CPI → hold moves) |
| B-7 | RIGHT 總報酬 `totalReturn` | `租金收入 − 持有成本 − 利息(只扣利息) + (未來售價 − 交易 − 剩餘貸款 − 稅) − 初始投入` | rental, holding costs, `totalInterestPaid`, future sale terms, `initialInvestment` | forward N | C2 RIGHT: visible lines sum to total, **principal excluded** | FEAT-002 reconcile; `ResultsPanel` C2; `e2e:135` |
| B-8 | RIGHT 持有出租年化 | `((初始 + 總報酬)/初始)^(1/N) − 1` | `initialInvestment, totalReturn, annualizationYears=N` | forward N | C4 parse+recompute | C1 fixtures; `e2e:161` |
| B-9 | Both cards same horizon | `sellNow.annualizationYears === hold.annualizationYears === N` | `holdingPeriodYears` | forward N | B1/C5 invariant | `calculator.test.ts` invariant; `ResultsPanel`/`e2e:102` C5 |
| B-10 | N slider | both totals + basis caption | `holdingPeriodYears` | forward N | caption rewrites `N 年` | `e2e:225` |
| B-11 | 替代投資報酬率 | sell-now reinvestment | `alternativeInvestmentReturn` | forward N | sell-total moves | `e2e:214` |
| B-12 | 使用者預估售價 | overrides `currentPrice` basis | `userExpectedSellingPrice` | forward N | both totals move | `e2e:241` |
| B-13 | 流動性折價 | `× (1 − discountPct%)` on future gross price | `liquidity.discountFactor/discountPct` (from 件數 ranking) | forward N | OFF → discountFactor=1 = pre-integration | `liquidity.test.ts` (45 tests) |
| B-14 | 成交件數 → CI width | `margin × widthMultiplier` (件數↑→窄, 件數↓→寬) | `referenceCount=500`, selected district count | per-year | central value unchanged; width-only | `predictor.test.ts` CI-width |
| B-15 | macro CPI/薪資/人口 (B4) | `predictPriceGrowthRate/RentGrowthRate(macro)` | `macroAssumptions` (now written back to App) | n/a | slider → card headline moves | `PredictionPanel.b4.test.tsx`; `e2e:274` |
| B-16 | inflationRate (honest inert) | not consumed by engine | `inflationRate` | n/a | changing it moves nothing; labeled `此欄目前僅供參考，未直接進入試算` | `e2e:255` |

**Worked oracles (independently reproduced):** sell annualized `9.42%` (`0.094249`), eliminated backward basis `13.33%` (`0.133256`), canonical finite `−1.993214%`, fixture#1 sell `−0.09%` / hold `18.45%`, fixture#2 sell `39.16%` / hold `51.77%`.

---

## 5. Scope warnings raised during the pass
1. **Phase-2 predictor coefficients left untouched** — B4 only lifts macro state and wires the existing sliders; no regression coefficient was changed (kept out of scope deliberately, back-compat test present).
2. **inflationRate kept inert, not newly wired** — rather than invent an engine path, it is honestly labeled as not entering the calculation (user demand "all params reflected" satisfied by honest disclosure for the one param with no defined engine effect, plus full wiring for every param that does have one).
3. **jsdom used for absolute numeric oracles** — because `useMarketData` fallback is `Math.random()`-based, engine-pinned oracles cannot be asserted through the full live UI; split across jsdom (numbers) + Playwright (live DOM consistency). Legitimate per design §5.3.

## 6. Review findings (all NON-BLOCKING) and disposition
1. **Stale captured gate logs** — `.agents/tasks/final-test.log` / `final-build.log` were captured in the sibling `.worktrees/market-liquidity-params` (114 tests), not this worktree. **Resolved in this finalize step:** build/unit/lint/e2e all re-run in THIS worktree above (152 unit, 13 e2e, 0 TS errors, no new lint). The numbers in §1 are the authoritative, this-worktree values.
2. **verification-note.md wording** — it cites an engine unit "futureSellingPrice/totalReturn 隨 macro CPI 嚴格變大"; the actual pre-existing engine test asserts macro **房價年增率** (price-growth). The CPI write-back is genuinely proven by `PredictionPanel.b4.test.tsx` + e2e `C3:274`. Documented here for accuracy; the old note is left as a historical artifact (summary is the authoritative record).
3. **E2E C3 omits 租金年增率 / liquidity toggle / manual-mode macro-inert** — the core connectivity claim (price, alt, N, user-price, macro-CPI live; inflation inert) is fully covered; the omitted controls are low-risk and covered at the unit layer (`liquidity.test.ts`, `predictor.test.ts`). Noted as a possible future addition, not required for correctness.

## 7. Hygiene
- Branch diff (`141e635..HEAD`) touches **no** governance / `.env` / secret / `.pem` / `.key` / credential files.
- Secret-pattern scan of added lines: **0 hits**.
- Working tree: only `.agents/tasks/review.*` (review artifacts) + this summary were modified in the finalize step; all code committed on top of `474d290` (HEAD `a2dfb8f`).
- Not merged, not pushed, worktree retained (`origin/main` = `141e635`).

---

**Bottom line:** every on-screen parameter either drives the analysis (price growth, rent growth, N, alt return, user price, liquidity, macro CPI/salary/population) or is honestly labeled inert (inflation). Every result line renders its own formula with the actual inputs so a user can recompute it, and automated tests (unit + jsdom DOM + real-browser Playwright) now assert that recomputation and the parameter→result connectivity — the user no longer has to test to find problems.
