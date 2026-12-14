# CONCERN-1 wiring review — house-type genuinely drives typed liquidity/price

House type was a dead control: it was stored in `App` state and threaded only into a display-only `houseTypeProfile`, while liquidity came from the synchronous static-cache `resolveLiquidity(...)` which never took `mainUse`. The typed path (`resolveLiquidityByType` + `fetchDistrictCountsByType`/`fetchDistrictCounts`) was fully implemented and unit-tested but had zero callers, so the PropertyForm sublabel ("drives typed liquidity/price") was aspirational. This change wires the typed path into the real shipped flow via a new `useMarketData.resolveTypedLiquidity` async action, an `App` effect keyed on house type, an `effectiveLiquidity` precedence that both the readout and the engine thread consume, an honest fallback label in the readout, a reworded (accurate) sublabel, and connectivity tests at the component and e2e layers.

Watch for: nothing blocking. The one lint warning touching `App.tsx` (line 305) is the pre-existing auto-fetch-market-data effect, not the new typed-liquidity effect; warning count is unchanged at 15 (confirmed).

**Verdict**: APPROVED

## High-level view

The wiring is real and reaches the output. `App` destructures `typedLiquidity`/`liquidityLoading`/`resolveTypedLiquidity` from `useMarketData`, runs an effect keyed on `(city, district, houseType, mcpConfigId, liquiditySettings)` that calls `resolveTypedLiquidity(..., houseType, mcpConfigId)`, derives `effectiveLiquidity = typedLiquidity (when score!=null or cityDistrictN>0) ?? resolvedLiquidity`, and feeds that single object to both the ScenarioForm readout (`resolvedLiquidity={effectiveLiquidity}`) and `handleCalculate`'s `scenarioWithParams.liquidity`. So changing house type re-resolves the typed per-district counts for that `main_use` and moves the discount, which flows into `estimatedSellingPrice` and end-wealth through the existing discount factor. `handleCalculate` stays synchronous and consumes the already-resolved value, avoiding stale-closure risk.

Fallback is honest and graceful. `resolveLiquidityByType` requires ≥2 districts for typed counts, else falls back to city-wide counts tagged `countsBasis='cityWide'` with `basisLabel='流動性以不分類型件數估算'`; if neither is available it returns no-signal (score null, 0% discount, applied false). Both `useMarketData.resolveTypedLiquidity` and the resolver wrap in try/catch so MCP failure is a non-event. `App` falls back to the static-cache `resolveLiquidity` memo when typed yields no signal, preserving the liquidity-OFF baseline. ScenarioForm renders the amber `liquidity-basis` line when a basisLabel is present.

The typed query is correct by construction. `searchActualSales` sends `main_use` (and omits `property_type`) when a `mainUse` is given, and `transaction_year_range` (and omits `months`) when a `rocYear` is given, and never sends `building_type`/`year_range`. `mcpClient.test.ts` asserts this parameter contract directly.

The sublabel is now accurate — it claims liquidity-driven movement with graceful fallback, not a separate typed-price engine (which the spec does not have; price moves through the liquidity discount).

Tests prove connectivity, not just helper behavior. The component test renders the full `<App/>` with MCP mocked via `vi.spyOn(McpClient.prototype,'callTool')`, switches 住家用↔商業用, and asserts both the discount readout and the analysis output (`sellnow-line-estimatedSellingPrice`, `sellnow-endwealth`) move; the e2e asserts the DOM readout stays finite/coherent and shows the honest fallback label when fallback is active.

<details>
<summary>Issues (0)</summary>

No blocking or non-blocking actionable findings.

</details>

<details>
<summary>Details</summary>

### Shipped-path wiring (criterion 1)

`src/App.tsx` destructures `typedLiquidity`, `liquidityLoading`, `resolveTypedLiquidity` from `useMarketData()`. An effect (keyed on `propertyData.city`, `propertyData.district`, `houseType`, `mcpConfigId`, `liquiditySettings`, `resolveTypedLiquidity`) calls `resolveTypedLiquidity(liquiditySettings, city, district, CACHE_TRANSACTION_YEAR, houseType, mcpConfigId)` when city and district are set. `effectiveLiquidity` is a memo: `typedLiquidity && (typedLiquidity.score !== null || typedLiquidity.cityDistrictN > 0) ? typedLiquidity : resolvedLiquidity`. The same `effectiveLiquidity` object is passed to `MarketDataPanel`, to `ScenarioForm` as `resolvedLiquidity`, and consumed inside `handleCalculate` as `const liquidity = effectiveLiquidity;` → `scenarioWithParams.liquidity` → `calculateAnalysis(...)` → `setResult(...)`. This is the real shipped path reaching the analysis output, not an isolated helper. `useMarketData.resolveTypedLiquidity` delegates to the already-tested `resolveLiquidityByType` with `fetchDistrictCountsByType` + `fetchDistrictCounts` injected. The selected `houseType` is what the effect threads as `mainUse`.

### Graceful fallback (criterion 2)

`resolveLiquidityByType` tries typed counts (≥2 districts), then city-wide counts (≥2 districts, tagged `basisLabel='流動性以不分類型件數估算'`), then no-signal (score null / 0% / applied false), wrapped in try/catch. `useMarketData.resolveTypedLiquidity` additionally uses try/catch/finally so `liquidityLoading` always clears and exceptions collapse to `null`. `App`'s precedence then falls back to the static-cache `resolveLiquidity` memo when typed is null/no-signal, so behavior is never worse than before and the liquidity-OFF baseline is preserved. `ScenarioForm` renders `data-testid="liquidity-basis"` (amber) only when `resolvedLiquidity.basisLabel` is set, surfacing the honest label. No crash/throw/block; numbers stay finite (asserted in both test layers).

### PropertyForm sublabel accuracy (criterion 3)

The `house-type-sublabel` now reads that the type drives 型別化流動性折價 (ranked by that type's city-wide per-district counts), affecting 預估售價/期末財富 and loan-program applicability, with honest fallback to 不分類型件數估算. This matches the shipped behavior and deliberately avoids claiming a separate typed-price engine (none exists; price moves via the discount).

### Typed query parameters (criterion 4)

`McpClient.searchActualSales` sets `main_use` and omits `property_type` when `mainUse` is provided, and sets `transaction_year_range = rocToTransactionYearRange(rocYear)` and omits `months` when `rocYear` is provided; it never sends `building_type`/`year_range`. `aggregateSalesByDistrict` likewise uses `transaction_year_range`. `src/utils/mcpClient.test.ts` asserts `main_use` verbatim + `transaction_year_range === {min:114,max:114}` and `not.toHaveProperty` for `property_type`/`months`/`building_type`/`year_range`.

### Connectivity tests (criterion 6)

`src/App.concern1.test.tsx` T1 mocks MCP (`vi.spyOn(McpClient.prototype,'callTool')`, no live FUNRAISE), renders `<App/>`, and makes 信義區 the highest-count district for 住家用 (score 1 → 0% discount) and lowest for 商業用 (score 0 → 5% discount). It reads the spy's `args.main_use`, asserts `liquidity-discount` moves 0%↔5%, and asserts `sellnow-line-estimatedSellingPrice` and `sellnow-endwealth` differ (commercial strictly lower price), all finite. T2 proves the honest fallback label with finite numbers; T3 proves static-cache/liquidity-OFF fallback; T4 proves no stale/NaN. `e2e/house-type-liquidity.spec.ts` (real chromium) asserts the readout renders finite, stays coherent across a house-type switch, and shows `流動性以不分類型件數估算` when fallback is active — the documented "honest DOM contract" alternative, since e2e has no live MCP. The split (component = live movement, e2e = DOM honesty) is justified in-file.

### Recorded verification evidence (criterion 7)

Read from `.agents/tasks/task-end-wealth-redesign/`: `final-build.log` → `✓ built`, 0 TS errors; `final-test.log` → 9 files, 242/242 passed; `final-lint.log` → 15 warnings, 0 errors (= baseline 15, 0 new; the two `App.tsx`/`PropertyForm.tsx` warnings are pre-existing exhaustive-deps style on effects unrelated to the typed-liquidity effect); `final-e2e.log` → 27 passed (real chromium). TDD RED/GREEN logs present (`concern1-red1/red3/green4`, `concern1-regress`, `concern1-e2e`). Baseline oracle (`estimatedSellingPrice==1321` path) present and unchanged in `calculator.test.ts`. Evidence is complete and internally consistent; no re-run or spot-check was warranted.

### Regression & integrity (criteria 5, 8)

242 unit (baseline 237 + 1 liquidity characterization + 4 App.concern1) and 27 e2e (baseline 25 + 2) pass, covering end-wealth/identity, recommendation, loan-program (self-use-only + applicability-revert), V1/V2, per-line transparency, and the liquidity-OFF baseline. The final note records that no existing test encoded the old inert behavior, so none required modification/justification — consistent with the typed path previously having zero callers. `git diff main --name-only` shows no edits under `.kiro/steering/governance/**`, `.env`, `.env.local`, or secrets. Working tree is clean except `playwright-report/index.html` (a generated report artifact). Nothing merged or pushed; the worktree is intact on branch `end-wealth-redesign`.

</details>

<details>
<summary>File map</summary>

- `src/App.tsx` — typed-liquidity effect, `effectiveLiquidity` precedence, readout+engine consume same object.
- `src/hooks/useMarketData.ts` — `typedLiquidity`/`liquidityLoading`/`resolveTypedLiquidity` (async, graceful).
- `src/utils/liquidity.ts` — `resolveLiquidityByType`, fallback label, ≥2-district threshold (unchanged core discount math).
- `src/utils/mcpClient.ts` — `searchActualSales` main_use/transaction_year_range contract; `fetchDistrictCountsByType`.
- `src/components/forms/PropertyForm.tsx` — accurate house-type sublabel + testids.
- `src/components/forms/ScenarioForm.tsx` — liquidity readout testids + amber fallback basis label + loading.
- `src/App.concern1.test.tsx` — component connectivity tests (MCP mocked).
- `e2e/house-type-liquidity.spec.ts` — DOM contract / honest fallback e2e.
- `src/utils/mcpClient.test.ts` — typed query parameter contract.
- Full diff: `git diff main` in the worktree.

</details>
