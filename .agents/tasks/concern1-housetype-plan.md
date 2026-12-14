# CONCERN-1 Implementation Plan — Wire house-type into the real typed-liquidity analysis path

## Problem (verified against source, not paraphrase)

`src/components/forms/PropertyForm.tsx` renders the 房屋使用類型 selector with the sublabel
"驅動型別化流動性/價格與貸款方案適用性（連動至分析結果）". But the shipped App path never uses house type to drive liquidity:

- `src/App.tsx` has `houseType` state and threads only `HOUSE_TYPE_PROFILES[houseType]` into `scenarioWithParams.houseTypeProfile`, which (per `src/types/index.ts` comment) "不參與任何算術" — it is display-only.
- Liquidity in the shipped path comes from `resolveLiquidity(liquiditySettings, city, district, liquidityCache, CACHE_TRANSACTION_YEAR)` — called TWICE in App.tsx: once in the `resolvedLiquidity` `useMemo` (feeds ScenarioForm readout + `marketDataWithLiquidity`) and once inside `handleCalculate` (threads into `scenarioWithParams.liquidity` → engine). **Neither takes `mainUse`.** `resolveLiquidity` reads the static untyped `market-data-cache.json`.
- The typed path — `resolveLiquidityByType` (`src/utils/liquidity.ts`) + `fetchDistrictCountsByType` / `fetchDistrictCounts` (`src/utils/mcpClient.ts`) — is fully implemented, graceful, and unit-tested (`src/utils/liquidity.test.ts`, `src/utils/mcpClient.test.ts`) but has **zero references** from App/hooks/components. So changing house type cannot move liquidity score / discount / `estimatedSellingPrice` / end-wealth.

**Goal:** make the label TRUE by wiring the typed async path so house type genuinely moves typed liquidity, with the already-designed graceful fallback (basisLabel `'流動性以不分類型件數估算'`) and no regressions. Do not weaken the claim. (requirements AC-004.2, AC-006.5, AC-006.6, AC-009.1; design §4.3.)

## Design decisions (made here; the audit/spec fixed the architecture, these are the wiring choices)

- **D-A. Put the async typed resolution in `useMarketData` as a new `resolveTypedLiquidity` async action, exposing `typedLiquidity: LiquidityResolved | null` + `liquidityLoading: boolean` state.** Rationale: `useMarketData` already owns async MCP/cache fetching and `mcpConfigId`; it is the natural owner of an async typed fetch, keeps `handleCalculate` from becoming async (React event handlers calling `setState` after `await` risk stale closures), and lets both the readout and the engine thread read ONE resolved object (single source of truth, matching how `resolvedLiquidity` is shared today). An alternative — making `handleCalculate` itself `async` and awaiting inline — was rejected because it would (a) duplicate the fetch already needed for the live readout, and (b) make the "card = readout" invariant depend on two independent awaits.
- **D-B. `typedLiquidity` is recomputed by an effect keyed on `(city, district, houseType, mcpConfigId, liquiditySettings)` and on manual refresh**, mirroring the existing auto-fetch effect. When city/district unset → `typedLiquidity = null`.
- **D-C. Precedence for which `LiquidityResolved` the engine + readout use:** `typedLiquidity ?? resolveLiquidity(...liquidityCache...)`. The typed result is authoritative when available (score from typed OR cityWide counts with honest basis). When typed resolution has not completed, failed, or yielded no signal (`score===null` AND `cityDistrictN===0`), fall back to the existing static-cache `resolveLiquidity` so behavior is never worse than today and the liquidity-OFF baseline (`estimatedSellingPrice==1321.0000`) is preserved. Rationale: the task requires "never block the UI; never crash; graceful fallback"; keeping the static cache as the last resort means the control is never silently inert even with no MCP configured.
- **D-D. `rocYear = CACHE_TRANSACTION_YEAR` (114)** — the same ROC year the static cache uses — so typed and fallback counts are the same year basis. The typed query uses `transaction_year_range` and `main_use` exclusively; this is already enforced inside `fetchDistrictCountsByType` → `searchActualSales({ mainUse, rocYear })` → `rocToTransactionYearRange`. The plan must not pass `months`/`year_range`/`property_type`/`building_type`.
- **D-E. Price:** design §4.3 routes ONLY liquidity through typed counts; there is no separate typed-price benchmark path in the spec. `estimatedSellingPrice` already moves with house type *through liquidity* (gross price × `discountFactor`, per calculator). So "liquidity genuinely moves" ⇒ `estimatedSellingPrice`/end-wealth move. We will NOT invent a new typed-price route (out of scope / would exceed the spec). The sublabel will be reworded to match (liquidity-driven, graceful fallback), not claim a separate typed price engine.

## Conventions discovered (follow these)

- Tests live next to source as `*.test.ts` / `*.test.tsx` (Vitest + jsdom + Testing Library). Component tests render with `@testing-library/react`. MCP is mocked via `vi.spyOn(McpClient.prototype, 'callTool')` or by injecting fake `fetchByType`/`fetchCityWide` fns — **never** hit live FUNRAISE. Always `clearDistrictCountsMemo()` + `vi.restoreAllMocks()` in `afterEach`.
- Commands (run from `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign`, absolute paths): build `npm run build`; unit `npm test` (237 passing baseline); lint `npm run lint`; e2e `npx playwright test` (25 passing baseline, incl. `e2e/correctness.spec.ts`, `e2e/street-pricing.spec.ts`).
- E2E parses DOM text with `money()`/`pct()` helpers; the liquidity readout in `ScenarioForm.tsx` currently has text "流動性百分位" / "實際折價" but **no data-testid** on those lines — add testids before asserting at the DOM layer.
- Do NOT touch `.kiro/steering/governance/**`, `.env`, `.env.local`, secrets.
- TDD: write failing test (RED, capture failure log), minimal code to pass (GREEN, capture pass log), refactor. Each step must leave the tree buildable.

---

## Plan

- [ ] 1. **RED — unit test: `resolveLiquidityByType` wiring moves liquidity for different `main_use`.**
      In `src/utils/liquidity.test.ts` add a describe block proving the EXISTING `resolveLiquidityByType` yields DIFFERENT score/discount when the injected `fetchByType` returns different per-district counts for `住家用` vs `商業用` (e.g. `住家用` makes the selected district high-rank → low discount; `商業用` makes it low-rank → high discount), asserting `discountPct` strictly differs and `countsBasis==='byType'`. This is a guard test that pins the behavior the App wiring will depend on (the function is already implemented, so this may pass immediately — if so, label it a characterization test in a comment, not a RED).
      Files: `src/utils/liquidity.test.ts`
      Verify: `npm test -- src/utils/liquidity.test.ts` — new assertions pass; capture to `.agents/tasks/task-end-wealth-redesign/concern1-red1.log`.

- [ ] 2. **GREEN — add async typed-liquidity resolution to `useMarketData`.**
      Extend `src/hooks/useMarketData.ts`: add state `typedLiquidity: LiquidityResolved | null` (default null) and `liquidityLoading: boolean`; add action `resolveTypedLiquidity(settings: LiquiditySettings, city: string, district: string, rocYear: number, mainUse: HouseUseType, configId: string)` that `await`s `resolveLiquidityByType(settings, configId, city, district, rocYear, mainUse, fetchDistrictCountsByType, fetchDistrictCounts)` (import both fetchers from `../utils/mcpClient`), sets `typedLiquidity`, toggles `liquidityLoading`, and NEVER throws (resolver is already graceful; still wrap in try/finally to clear loading). Add a guarded no-op when `city`/`district` empty (set `typedLiquidity=null`). Export the new state + action from the hook's return and `UseMarketDataReturn`.
      Files: `src/hooks/useMarketData.ts`
      Verify: `npm run build` succeeds (type-check passes) and `npm test -- src/hooks` runs (if no hook test exists yet, build + lint is the gate here).

- [ ] 3. **RED — component test: App wiring makes typed liquidity change the analysis result when house type changes.**
      Add `src/App.concern1.test.tsx` (jsdom + Testing Library). `vi.spyOn(McpClient.prototype, 'callTool')` to return per-district `search_actual_sales` results whose `transactionCount` depends on the `main_use` arg (住家用 → selected district high; 商業用 → selected district low), and set a non-empty `mcpConfigId` (seed `localStorage.setItem('funraise_mcp_config_id','test')` before render, or stub `import.meta.env`). Fill a valid property (city/district/area/purchasePrice), click 開始分析 with 住家用, read the rendered `流動性折價`/`estimatedSellingPrice` (via a results testid), then change `house-type-select` to 商業用, re-run, and assert the displayed liquidity discount / `estimatedSellingPrice` MOVED. `clearDistrictCountsMemo()` in `afterEach`. This fails until step 4 wires the hook into App.
      Files: `src/App.concern1.test.tsx`
      Verify: `npm test -- src/App.concern1.test.tsx` — assertion fails on current App (liquidity does not move); capture to `.agents/tasks/task-end-wealth-redesign/concern1-red3.log`.

- [ ] 4. **GREEN — wire `useMarketData` typed liquidity into `App.tsx` (readout + engine), with static-cache fallback.**
      In `src/App.tsx`: (a) destructure `typedLiquidity`, `liquidityLoading`, `resolveTypedLiquidity` from `useMarketData`. (b) Add an effect keyed on `[propertyData.city, propertyData.district, houseType, mcpConfigId, liquiditySettings]` that calls `resolveTypedLiquidity(liquiditySettings, city, district, CACHE_TRANSACTION_YEAR, houseType, mcpConfigId)` when city && district are set. (c) Define `effectiveLiquidity = (typedLiquidity && (typedLiquidity.score !== null || typedLiquidity.cityDistrictN > 0)) ? typedLiquidity : resolvedLiquidity` (static-cache memo stays as the fallback — D-C). (d) Use `effectiveLiquidity` for `marketDataWithLiquidity`, the ScenarioForm `resolvedLiquidity` prop, AND inside `handleCalculate` for `scenarioWithParams.liquidity` (replace the second `resolveLiquidity(...)` call so the engine reads the same object the readout shows — preserves card = readout). Keep `handleCalculate` synchronous: it consumes the already-resolved `effectiveLiquidity`. Add `houseType` to any relevant dependency arrays.
      Files: `src/App.tsx`
      Verify: `npm test -- src/App.concern1.test.tsx` now passes (liquidity moves with house type); `npm run build` succeeds. Capture pass to `.agents/tasks/task-end-wealth-redesign/concern1-green4.log`.

- [ ] 5. **RED — unit/component test: graceful fallback basis label surfaces honestly.**
      In `src/App.concern1.test.tsx` (or a focused hook test), mock the typed fetch to yield `<2` districts for a `main_use` (so `fetchDistrictCountsByType` returns null) while cityWide `aggregate_sales_by_district` returns `≥2` districts; assert resolution yields `countsBasis==='cityWide'`, `basisLabel==='流動性以不分類型件數估算'`, finite numbers, and no throw/crash. Also assert that when BOTH typed and cityWide are unavailable (configId empty / all fetches throw) the App falls back to the static-cache `resolveLiquidity` result and the liquidity-OFF baseline is unaffected.
      Files: `src/App.concern1.test.tsx`
      Verify: `npm test -- src/App.concern1.test.tsx` — fallback assertions fail until step 6 surfaces the label; capture to `.agents/tasks/task-end-wealth-redesign/concern1-red5.log`.

- [ ] 6. **GREEN — surface fallback basis label in `ScenarioForm` readout + add testids.**
      In `src/components/forms/ScenarioForm.tsx`: when `resolvedLiquidity.basisLabel` is set, render it (e.g. a small amber line) so the user sees "流動性以不分類型件數估算" (AC-006.6). Add `data-testid="liquidity-discount"` to the 實際折價 value `<span>`, `data-testid="liquidity-percentile"` to the 流動性百分位 line, and `data-testid="liquidity-basis"` to the new basis-label line. These testids back the e2e DOM assertions (step 9).
      Files: `src/components/forms/ScenarioForm.tsx`
      Verify: `npm test -- src/App.concern1.test.tsx` passes (fallback + label); `npm run build` succeeds. Capture to `.agents/tasks/task-end-wealth-redesign/concern1-green6.log`.

- [ ] 7. **GREEN — reword the PropertyForm house-type sublabel to match actual behavior (accurate, not aspirational).**
      In `src/components/forms/PropertyForm.tsx`, change the JSDoc + the UI sublabel so it states what now actually happens: house type drives TYPED liquidity (and thus 預估售價 / 期末財富 via the liquidity discount), with graceful fallback to 不分類型件數估算 when typed data is thin/unavailable. Do NOT claim a separate typed-price engine (D-E). Keep the `house-type-definition` / `house-type-beta` testids intact. If a component test asserted the OLD sublabel text, update it WITH a one-line written justification in the test file.
      Files: `src/components/forms/PropertyForm.tsx` (and any PropertyForm test asserting the old copy)
      Verify: `npm test -- src/components/forms` passes; `npm run build` succeeds.

- [ ] 8. **Regression — full unit suite green; justify any test that encoded OLD inert behavior.**
      Run the whole Vitest suite. The baseline is 237 passing. If any existing test (e.g. one asserting liquidity does NOT change with house type, or asserting App only reads the static cache) now fails, determine per `12-debug-policy` whether test or code is wrong: the NEW correct behavior is that typed liquidity moves. Update ONLY such tests, each with a written justification comment (test name, old assertion, new assertion, why the new behavior is correct). The liquidity-OFF baseline test (`calculator.test.ts` → `estimatedSellingPrice==1321.0000`) must stay unchanged and green (fallback preserves it). Do not delete or weaken tests.
      Files: whichever existing `*.test.ts(x)` encoded the old inert behavior (expected: few or none, since the typed path was previously unreferenced)
      Verify: `npm test` → all pass (≥237, +new); capture full log to `.agents/tasks/task-end-wealth-redesign/concern1-regress.log`. Then `npm run lint` → 0 errors.

- [ ] 9. **RED→GREEN — Playwright e2e: changing 房屋類型 moves the liquidity readout (or shows honest fallback basis) at the DOM layer.**
      Add `e2e/house-type-liquidity.spec.ts` (real chromium). Because the shipped `useMarketData` has no live MCP in e2e (no configId → typed fetch yields null → static-cache fallback), assert the honest, deterministic DOM contract rather than live-typed movement: fill a valid property, open the 流動性 section, and assert the readout renders (`liquidity-percentile`, `liquidity-discount`) and that selecting a `house-type-select` option keeps the readout coherent and, when fallback is active, shows `liquidity-basis` = "流動性以不分類型件數估算". If a deterministic cache fixture lets typed-vs-untyped differ at DOM, assert the discount text changes; otherwise assert the honest fallback basis label is shown (per the e2e layer's documented "DOM internal consistency" approach in `e2e/correctness.spec.ts`). Reuse `money()`/`pct()` style parsing. Keep existing `e2e/correctness.spec.ts` + `e2e/street-pricing.spec.ts` (25 total) green.
      Files: `e2e/house-type-liquidity.spec.ts`
      Verify: `npx playwright test` → new test passes AND prior 25 stay green; capture to `.agents/tasks/task-end-wealth-redesign/concern1-e2e.log`.

- [ ] 10. **Final gate — build, lint, unit, e2e all green; confirm no-regression invariants.**
       Run all four commands from scratch. Confirm, from the logs: (a) liquidity genuinely moves with house type (step 4/9 evidence); (b) graceful fallback basisLabel surfaces, no crash, finite numbers (step 5/6); (c) typed query still uses `transaction_year_range` + `main_use` only — spot-check the spy args in the new tests (no `months`/`year_range`/`property_type`/`building_type`); (d) liquidity-OFF still reproduces `estimatedSellingPrice==1321.0000`; (e) no NaN/Infinity; (f) card = chart = break-even, end-wealth identity, recommendation, loan-program, V1/V2, per-line transparency all still green via the untouched suites.
       Files: none (verification only)
       Verify: `npm run build` && `npm run lint` && `npm test` && `npx playwright test` — all succeed. Record a short summary to `.agents/tasks/task-end-wealth-redesign/concern1-final.md` listing each invariant and the log line that evidences it.

## Out of scope / guardrails

- No new typed-PRICE engine (design §4.3 routes only liquidity through typed counts; price moves via the liquidity discount — D-E).
- Do not make `handleCalculate` async (stale-closure / double-await risk — D-A).
- Do not touch governance, `.env*`, or secrets. Do not delete/weaken tests; update only those encoding the old inert behavior, with written justification.
- Everything runs in the worktree with absolute paths; MCP always mocked in tests.
