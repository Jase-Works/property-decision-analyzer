# Verification Evidence — Market Liquidity & User-Price Parameters

**Feature:** FUNRAISE 成交件數 → 流動性折價 (A) + CI 寬度耦合 (B) + 預估目前售價 (D)
**Branch:** `market-liquidity-params`
**Worktree:** `.worktrees/market-liquidity-params`
**Risk level:** L3 (business logic + external data integration; personal tool; no auth/payment/secrets)
**Date:** 2026-10-11
**Mode:** Single-Agent (per 10-release-policy §2.3; L3 → Agent Self-Approval + this audit trail)

This note lets the reviewer verify without re-running the full suites. Every number below was produced by the commands shown, in this worktree, against the real engine.

---

## 1. What landed (design.md rev 2 + plan.md, steps 1–8)

| Scope | File(s) | Summary |
|-------|---------|---------|
| Types | `src/types/index.ts` | `LiquiditySettings`, `LiquidityResolved`, `ExpectedPriceSource`; optional `ScenarioData.liquidity`/`userExpectedSellingPrice`, `MarketData.liquidityScore`, `SellNow`/`HoldAndRent` telemetry. `transactionVolume` doc-comment relabeled IN PLACE to 成交件數(流動性指標) (N3). |
| A + B + D core | `src/utils/liquidity.ts` (new) | Named constants `LIQUIDITY_DISCOUNT`/`CI_WIDTH`; `computeLiquidityScore` (percentile rank, §1.5 oracle), `discountPctFromScore`, `resolveLiquidity` (cache-sourced, graceful), `ciWidthMultiplier` (§4.3 oracle), `resolveExpectedSellingPrice` (user>mcp>growth), `rocToTransactionYearRange`. Pure, never throws. |
| A + D engine | `src/utils/calculator.ts` | `calculateSellNow`/`calculateHoldAndRent` resolve current gross price via precedence and apply `scenario.liquidity.discountFactor` to GROSS price before costs/tax; telemetry recorded. Threaded via `calculateAnalysis` → break-even/projections (spread preserves `scenario.liquidity`). `sellNowTrajectory` UNTOUCHED → card = chart = break-even stay unified. |
| B | `src/utils/predictor.ts` | `calculateConfidenceInterval(centralValue, yearFromNow, widthMultiplier = 1)` — width only; center invariant; default 2-arg reproduces existing margin. |
| MCP | `src/utils/mcpClient.ts` | `aggregateSalesByDistrict`/`fetchDistrictCounts` using `transaction_year_range` (NEVER `year_range`); `.catch → null` graceful; memoized by (configId, city, rocYear). Existing exports/signatures unchanged. |
| UI | `src/App.tsx`, `ScenarioForm.tsx`, `ResultsPanel.tsx`, `MarketDataPanel.tsx`, `ComparisonChart.tsx` | Toggle + max-discount slider + readout; 預估目前售價 input w/ source caption; honest 流動性折價 line; 成交件數(流動性指標) relabel + 流動性 PRx; chart footnote. Honest labels everywhere (非移轉棟數, 非預測, 假設/示意). |

C (momentum) was NOT implemented (out of scope per design).

---

## 2. TDD evidence (RED → GREEN logs under `.agents/tasks/`)

| Topic | RED log | GREEN log |
|-------|---------|-----------|
| liquidity.ts | `red-liquidity.log` (import fail → no tests) | `green-liquidity.log` (45 pass) |
| calculator (A/D) | `red-calculator.log` (11 fail) | `green-calculator.log` (45 pass) |
| predictor (B) | `red-predictor-ci.log` (4 fail) | `green-predictor-ci.log` (18 pass) |
| mcpClient | `red-mcpclient.log` (4 fail) | `green-mcpclient.log` (6 pass) |

RED logs captured BEFORE implementation; GREEN after. Oracles come from design §1.5/§2.4/§4.3/§5.5.

---

## 3. Gate results (step 8 sweep)

Commands run in `.worktrees/market-liquidity-params`:

| Gate | Command | Result |
|------|---------|--------|
| Install | `npm install` | ok, found 0 vulnerabilities |
| Build | `npm run build` (`tsc -b && vite build`) | **0 TS errors**, `✓ built` |
| Test | `npm test` (`vitest run`) | **114 passed (4 files)** — 38 prior + 76 new |
| Lint | `npm run lint` (`oxlint`) | **16 warnings** (all pre-existing; **0 new in changed files**) |
| E2E list | `npx playwright test --list` | **3 tests in 1 file** (`street-pricing.spec.ts`) still enumerated |

- Vitest stayed pinned `5.0.3`, `include: ['src/**/*.test.ts']` unchanged; never executed Playwright specs.
- Lint: the two App.tsx warnings (set-state-in-effect @110, exhaustive-deps @203) are the SAME pre-existing warnings previously at @96/@138 (shifted by inserted code), not new. `liquidity.ts`, `mcpClient.ts`, `ScenarioForm`, `ResultsPanel`, `MarketDataPanel`, `ComparisonChart` → 0 warnings.

---

## 4. Regression proof — OFF/zeroed liquidity reproduces prior results EXACTLY

- All **38 original tests** (26 calculator + 12 predictor) remain green, unmodified.
- `scenario.liquidity` absent OR `discountFactor=1` OR `enabled=false` → `calculateSellNow`/`calculateHoldAndRent` reproduce the pre-feature full-precision baselines:
  - sell-now `-0.9000762499999411`, hold `266.4319179722363` (asserted to ±1e-6 in `calculator.test.ts`).
- predictor baseline `predictPriceGrowthRate ≈ 7.01` and override short-circuits intact; default 2-arg CI margin unchanged.

---

## 5. Oracle values asserted (design-authoritative, verified against real engine)

Inputs for §2.4/§5.5 oracles (distinct from canonical fixture): alt(reinvest) **5%**, 年持有成本 **2.1萬** (monthlyManagementFee 1750), priceGrowth 3%, hold 5, purchase 1000 / loan 800 @2.1%/30, rent 30k (+2%/5% vac).

| Case | sell-now total(5y) | hold total |
|------|--------------------|------------|
| baseline (no discount) | −0.9000762499999411 | 266.4319179722363 |
| 5% liquidity discount (gross×0.95) | −62.09777717187502 | 222.4374668525512 |
| delta | −61.19770092187508 | −43.994451119685095 |
| user current-price override 2300 (no discount) | 843.615 | 1410.288 |

- Liquidity score (台北市, ROC 114, N=12): 大同 0.0 … 內湖 1.0 — 12 pairs asserted exactly (§1.5).
- CI width multiplier (§4.3): 50→2.0, 100→2.0, 500→1.0, 890→0.7495, 2387→0.5, 5000→0.5; center invariance for mult∈{0.5,1,2}.
- Price resolver precedence: user(2300)→user; blank+內湖(72.5×30)→2175/mcp; blank+no-data→null/growth.
- No double-count: discount applied to GROSS price input only; `calculateTransactionCosts`/CGT recompute from discounted gross (lower sale → lower fee/tax automatically). No term subtracted twice.
- No NaN/Infinity leaks across discount on/off and user-price on/off (`Number.isFinite` assertions).

---

## 6. Honest-label (D-SEMANTICS) compliance

- transaction_count surfaced only as 成交件數 / 流動性指標 / 變現風險 — never 移轉棟數, never 預測/forecast.
- Every coefficient is a NAMED constant in `liquidity.ts` (`LIQUIDITY_DISCOUNT`, `CI_WIDTH`), documented, user-adjustable, zeroable (maxDiscountPct=0 or enabled=false → 0%), UI-labeled as a liquidity ASSUMPTION. None folded into price growth.
- MCP counts use `transaction_year_range` via `rocToTransactionYearRange` (named helper + comment) — `year_range` cannot be used for counts (prevents the 2.7× completion-year mixing bug).

---

## 7. Graceful degradation / safety

- Primary data source = existing static cache (`market-data-cache.json`); MCP is optional refresh. Total MCP failure → `fetchDistrictCounts` returns null, resolver → score null / price growth-formula → **exactly today's behavior**. Never crashes/blocks UI.
- Did NOT touch `.kiro/steering/governance/**`, `.env`, `.env.local`, or secrets.
- Unit tests MOCK the MCP call (`vi.spyOn(McpClient.prototype, 'callTool')`); no live MCP hit; mock asserts `transaction_year_range` sent and `year_range` absent.

---

## 8. Self-Approval (10-release §2.3, L3 Single-Agent)

- Mode: Single-Agent. Risk: L3 (acknowledged).
- Gate evidence: build/test/lint/e2e-list all pass (§3); RED→GREEN logs (§2); regression proof (§4).
- Agent Self-Approved per 10-release-policy §2.3. Timestamp: 2026-10-11.
- Independent review of this change is handled by the workflow's review step (per 14-audit-protocol; L3 optional but this workflow runs it).
