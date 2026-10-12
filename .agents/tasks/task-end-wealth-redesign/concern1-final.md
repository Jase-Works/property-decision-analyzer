# CONCERN-1 Final Verification — house-type genuinely drives typed liquidity/price

Branch `end-wealth-redesign`, on top of `3e3d45b`. All commands run in
`/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign`.
MCP mocked in all tests (NO live FUNRAISE).

## Root cause fixed

`App.tsx handleCalculate` used the synchronous static-cache `resolveLiquidity(... liquidityCache ...)`
(no `mainUse`), so house type could never move liquidity. The typed path
(`fetchDistrictCountsByType` + `resolveLiquidityByType`) was implemented+unit-tested but had ZERO
references. Now wired via `useMarketData.resolveTypedLiquidity` → `App` effect (keyed on city/
district/houseType/mcpConfigId/liquiditySettings) → `effectiveLiquidity` precedence
(`typedLiquidity ?? resolveLiquidity static-cache`), consumed by BOTH the readout and the engine
thread in `handleCalculate` (card = readout).

## Files changed

- `src/hooks/useMarketData.ts` — added `typedLiquidity`, `liquidityLoading`, `resolveTypedLiquidity`
  (async, graceful, never throws); injects `fetchDistrictCountsByType` + `fetchDistrictCounts`.
- `src/App.tsx` — effect to resolve typed liquidity on house-type change; `effectiveLiquidity`
  precedence; readout + engine + MarketDataPanel now read `effectiveLiquidity`; `handleCalculate`
  stays synchronous (consumes already-resolved value).
- `src/components/forms/ScenarioForm.tsx` — `data-testid` `liquidity-percentile` / `liquidity-discount`
  / `liquidity-basis`; renders honest fallback basis label `流動性以不分類型件數估算`; `liquidityLoading`.
- `src/components/forms/PropertyForm.tsx` — house-type sublabel reworded to the TRUE behavior
  (drives typed liquidity → price/end-wealth via discount, graceful fallback); added
  `house-type-sublabel` testid. No separate typed-price claim (design §4.3 / D-E).
- Tests: `src/utils/liquidity.test.ts` (+1 CONCERN-1 characterization), `src/App.concern1.test.tsx`
  (new, 4 tests), `e2e/house-type-liquidity.spec.ts` (new, 2 tests).

No existing test encoded the old inert behavior, so none needed modification/justification.

## Invariant → evidence

| Invariant | Evidence |
|---|---|
| Liquidity genuinely moves with house type | `src/App.concern1.test.tsx` T1 — 住家用 vs 商業用 → `liquidity-discount` 0%↔5%, `sellnow-line-estimatedSellingPrice` and `sellnow-endwealth` DIFFER; `src/utils/liquidity.test.ts` CONCERN-1 characterization |
| Graceful fallback basis label surfaces, no crash, finite | `App.concern1.test.tsx` T2 — typed <2 districts → `liquidity-basis` = `流動性以不分類型件數估算`, finite discount, no NaN |
| Async wiring; no stale/NaN; loading handled | `App.concern1.test.tsx` T4 + T1; `handleCalculate` consumes resolved `effectiveLiquidity` (sync handler) |
| Typed query uses `transaction_year_range` + `main_use` only (no months/year_range/property_type/building_type) | `src/utils/mcpClient.test.ts` (unchanged, green); App threads `rocYear`+`mainUse` through same path; T1 spy reads `args.main_use` |
| liquidity-OFF reproduces baseline `estimatedSellingPrice==1321.0000` | `src/utils/calculator.test.ts` Oracle D (unchanged, green); `App.concern1.test.tsx` T3 — toggle OFF → discount 0% |
| No NaN/Infinity | T1–T4 assert `Number.isFinite`; e2e asserts no `NaN|Infinity` on endwealth |
| card = chart = break-even, end-wealth identity, recommendation, loan-program (self-use-only + applicability-revert), V1/V2, per-line anti-drift | untouched suites green — 242 unit + 27 e2e (incl. FEAT-004 cases in `e2e/correctness.spec.ts`) |
| house-type beta label + 房屋類型 row still render | `e2e/correctness.spec.ts` FEAT-004 beta test (green) |

## Final gate results (clean run)

- `npm run build` → exit 0, **0 TS errors** (`final-build.log`)
- `npm run lint` → exit 0, **15 warnings = baseline 15 (0 NEW)**, 0 in changed files beyond pre-existing shifted-line warnings (`final-lint.log`)
- `npm test` → **242 passed / 242** (9 files) (`final-test.log`); baseline was 237 → +1 liquidity char. +4 App.concern1
- `npx playwright test` → **27 passed / 27** (real chromium) (`final-e2e.log`); baseline 25 → +2 house-type-liquidity

TDD logs: `concern1-red1.log` (step1 char), `concern1-red3.log` (RED, 4 fail pre-wiring),
`concern1-green4.log` (GREEN, 4 pass post-wiring; also covers steps 5/6 fallback+label),
`concern1-regress.log`, `concern1-e2e.log`, `final-*.log`.
