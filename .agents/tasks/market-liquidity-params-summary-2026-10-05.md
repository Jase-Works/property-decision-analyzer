# market-liquidity-params — Decision → Implementation Mapping Summary

**Date:** 2026-10-11 (task id: market-liquidity-params / design dated 2026-10-05)
**Branch:** `market-liquidity-params` (6 feature commits on top of `main` @ 0c907b0)
**Code review:** APPROVED, 0 findings (`.agents/tasks/code-review.json`)
**Final verification:** ALL GATES GREEN (see Evidence Logs below)

This document maps each design decision and each of the two user-requested
parameters to the files / functions / tests that implement it. It is the
decision→implementation traceability for the market-liquidity feature.

---

## 1. The two user-requested parameters

### Parameter A — 市場流動性（成交件數為指標）→ 流動性折價
User ask (message 10.1 + 11): take FUNRAISE 實價登錄「買賣成交件數」as a market
heat / liquidity indicator and **actively fold it into the analysis** (not merely
display it). Honest-labeling constraint: it is 成交件數 / 流動性指標, **NOT** official
移轉棟數, and the resulting discount is an **assumption**, not a forecast.

| Concern | File | Symbol | Test (File → Name) |
|---|---|---|---|
| Liquidity percentile score | `src/utils/liquidity.ts` | `computeLiquidityScore` | `src/utils/liquidity.test.ts` → score ties / singleton / uniform cases |
| Score → discount % mapping (named constants) | `src/utils/liquidity.ts` | `discountPctFromScore`, `LIQUIDITY_DISCOUNT` | `src/utils/liquidity.test.ts` → discount-band mapping |
| Resolve from city-wide cache (graceful) | `src/utils/liquidity.ts` | `resolveLiquidity`, `rocToTransactionYearRange` | `src/utils/mcpClient.test.ts` → "無快取資料時 … score null、折價 0%" |
| Apply discount in sale math (sell-now + hold) | `src/utils/calculator.ts` | `calculateSellNow`, `calculateHoldAndRent` (`discountFactor = scenario.liquidity?.discountFactor ?? 1`) | `src/utils/calculator.test.ts` → "LIQUIDITY #4 — 5% 折價端對端", "LIQUIDITY #5 — card = chart = break-even 統一" |
| Regression: OFF reproduces pre-feature numbers | `src/utils/calculator.ts` | same (factor=1 path) | `src/utils/calculator.test.ts` → "LIQUIDITY #regression — 折價 OFF / zeroed 完全重現整合前基準" |
| UI: toggle + max-discount slider + honest labels | `src/components/forms/ScenarioForm.tsx`, `src/components/results/ResultsPanel.tsx`, `src/components/results/MarketDataPanel.tsx`, `src/components/charts/ComparisonChart.tsx`, `src/App.tsx` | liquidity settings wiring + telemetry badges | (UI-level; e2e enumerates via `npx playwright test --list`) |

### Parameter D — 使用者自訂預估售價（空白 → 系統依 MCP 帶入預估值）
User ask (message 10.2): let the user input an expected selling price; if blank,
fall back to an MCP-derived value, else to the growth formula. Precedence proven:
**user > MCP-derived (district average) > growth-formula**, with graceful
MCP-unavailable fallback.

| Concern | File | Symbol | Test (File → Name) |
|---|---|---|---|
| Expected-price resolver + precedence | `src/utils/liquidity.ts` | `resolveExpectedSellingPrice` (returns `{price, source: 'user'\|'mcp'\|'growth'}`) | `src/utils/calculator.test.ts` → "D-USERPRICE #7 — 使用者 current-price 覆寫 + precedence" (user 2300; blank+marketData→2175; blank+no-marketData→growth; user>mcp) |
| District-median / average → price mapping | `src/utils/liquidity.ts` | `resolveExpectedSellingPrice` (`averagePrice × area`) | `src/utils/calculator.test.ts` → "precedence：blank + marketData … → 2175" |
| Single current-price basis (sell-now today, hold grows) | `src/utils/calculator.ts` | `calculateSellNow` / `calculateHoldAndRent` consume resolved price | `src/utils/calculator.test.ts` → "user 覆寫在 sell-now 照用為今天售價", "user 覆寫在 hold 成長" |
| MCP-unavailable graceful fallback | `src/utils/liquidity.ts` + `src/utils/mcpClient.ts` | `resolveExpectedSellingPrice(undefined, null, …)` → growth | `src/utils/mcpClient.test.ts` → "resolveExpectedSellingPrice → growth" |
| UI: optional price input (blank = system estimate) | `src/components/forms/ScenarioForm.tsx`, `src/App.tsx` | `userExpectedSellingPrice` wiring | (UI-level) |

---

## 2. Design decisions → implementation

### D1. Liquidity score (percentile rank, same-city/same-year)
- **Decision (design §1.1):** percentile rank of selected district's 成交件數 among
  all districts; ties share lower rank; `null` when district absent; `1.0` for
  singleton/uniform (fail-toward-no-penalty).
- **Impl:** `src/utils/liquidity.ts` → `computeLiquidityScore`, `resolveLiquidity`.
- **Tests:** `src/utils/liquidity.test.ts` (null / singleton / uniform / ties).

### D2. Discount mapping + named constants (no magic numbers)
- **Decision (design §2.2):** linear inverse map, `discountPct = min + (max−min)·(1−score)`;
  all coefficients are named `ASSUMPTION` constants, UI-overridable, zeroable.
- **Impl:** `src/utils/liquidity.ts` → `LIQUIDITY_DISCOUNT`, `discountPctFromScore`.
- **Tests:** `src/utils/liquidity.test.ts` (band mapping, enabled/zeroed → 0%).

### D3. sellNowTrajectory flow — card = chart = break-even unified
- **Decision (design §2.3 / calc-fixes FEAT-002):** one definition of the sell-now
  line; discount applied on gross price before costs/tax; all three consumers share it.
- **Impl:** `src/utils/calculator.ts` → `sellNowTrajectory` consumed by
  `calculateSellNow`, `generateYearlyProjections`, `calculateBreakEvenYears`;
  `discountFactor` applied in both `calculateSellNow` and `calculateHoldAndRent`.
- **Tests:** `src/utils/calculator.test.ts` → "LIQUIDITY #5 — card = chart = break-even 統一"
  (一數四處相等), "FEAT-002 #2 — sellNowTrajectory 一致性".

### D4. CI-width coupling — width only, never center
- **Decision (design §4.1–§4.3):** 成交件數 → width multiplier
  `clamp(√(referenceCount/count), 0.5, 2.0)`; multiplies margin only; default 1
  reproduces existing CI exactly.
- **Impl:** `src/utils/liquidity.ts` → `ciWidthMultiplier`, `CI_WIDTH`;
  `src/utils/predictor.ts` → `calculateConfidenceInterval(central, year, widthMultiplier = 1)`
  (margin × multiplier; `(lower+upper)/2` stays = central).
- **Tests:** `src/utils/predictor.test.ts` → "CI-width #6" (center-invariance across
  mult ∈ {0.5,1,2}; half-width scales linearly; default 2-arg reproduces baseline margin).

### D5. D-USERPRICE precedence + district-median mapping
- **Decision (design §5.1/§5.2/§5.5):** user > MCP-derived (`averagePrice × area`) >
  growth; one current-price basis — sell-now uses it today, hold grows it once.
- **Impl:** `src/utils/liquidity.ts` → `resolveExpectedSellingPrice`;
  consumed by `calculateSellNow` / `calculateHoldAndRent`.
- **Tests:** `src/utils/calculator.test.ts` → "D-USERPRICE #7" (full-precision oracles
  843.615 / 1410.288; CGT bracket bite; user+discount compose = 2300×0.95=2185).

### D6. MCP integration (honest query, graceful, memoized)
- **Decision (design §6.1–§6.3):** query `transaction_year_range` (sale year),
  **NEVER** `year_range` (build-completion year) — avoids the audited 2.7× mix-up bug;
  fail → `null` (no throw); memoize per (config, city, year).
- **Impl:** `src/utils/mcpClient.ts` → `aggregateSalesByDistrict`, `fetchDistrictCounts`,
  `clearDistrictCountsMemo`, named YoY assumption constants `ASSUMED_PRICE_YOY`/`ASSUMED_RENT_YOY`.
- **Tests:** `src/utils/mcpClient.test.ts` (sends `transaction_year_range`, never
  `year_range`; network-down → null; empty aggregations → {}; memo hit on 2nd call) —
  all MCP calls MOCKED (governance test isolation; no live FUNRAISE).

### D7. Edge-case safety (no NaN/Infinity leaks)
- **Decision:** NaN sentinel for undefined annualized return; other fields stay finite.
- **Impl:** `src/utils/calculator.ts` → `annualizedReturnOrSentinel`.
- **Tests:** `src/utils/calculator.test.ts` → "FEAT-003 #6" + "LIQUIDITY — 無 NaN/Infinity 洩漏".

---

## 3. Captured evidence logs

Final verification logs (repo-root `.agents/tasks/`):
- `final-build.log` — `npm run build` → 0 TS errors, vite build OK.
- `final-test.log` — `npm test` → **114 passed / 4 files** (original 38 + new).
- `final-lint.log` — `npm run lint` → 16 warnings total (all pre-existing baseline;
  App.tsx warnings are the same pre-existing types shifted by added lines — confirmed
  against `main`; no NEW warnings in changed files).
- `final-e2e-list.log` — `npx playwright test --list` → 3 tests enumerate OK.

TDD RED/GREEN evidence (committed on branch under worktree `.agents/tasks/`):
- `red-liquidity.log` / `green-liquidity.log`
- `red-calculator.log` / `green-calculator.log`
- `red-predictor-ci.log` / `green-predictor-ci.log`
- `red-mcpclient.log` / `green-mcpclient.log`
- `verification-market-liquidity.md` (phase verification record)

---

## 4. Independent final-verification checklist (STEP 1 result)

| # | Check | Result | Evidence |
|---|---|---|---|
| a | Discount OFF reproduces pre-feature numbers EXACTLY | PASS | calculator.test.ts "LIQUIDITY #regression" (−0.9000762…, 266.4319…) |
| b | card = chart = break-even unified under discount | PASS | calculator.test.ts "LIQUIDITY #5" |
| c | D-USERPRICE precedence (user > MCP > growth) + MCP-unavailable fallback | PASS | calculator.test.ts "D-USERPRICE #7" + mcpClient.test.ts |
| d | CI coupling changes width not center | PASS | predictor.test.ts "CI-width #6" (center-invariant) |
| e | Honest labeling (成交件數/流動性指標, NOT 移轉棟數; liquidity = assumption) | PASS | UI diff: "非官方移轉棟數，非預測", "此折價為假設，可調整、可關閉" |
| f | No NaN/Infinity leaks | PASS | calculator.test.ts "FEAT-003 #6" + "無 NaN/Infinity 洩漏" |
| g | No governance/.env/secret/test-weakening | PASS | diff touches no governance/.env/secret/key; test files = 741 insertions / 0 deletions; no .skip/.only |

**Verdict:** READY TO MERGE.
