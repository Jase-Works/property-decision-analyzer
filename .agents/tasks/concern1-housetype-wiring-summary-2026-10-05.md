# CONCERN-1 — House-type → typed-liquidity wiring (final summary)

**Date**: 2026-10-05
**Branch**: `end-wealth-redesign` (on top of `3e3d45b`)
**Fix commit**: `15f77f8` — `fix(CONCERN-1): wire house-type into typed-liquidity analysis path (TDD)`
**Review verdict**: APPROVED (`.agents/tasks/concern1-review.md` / `concern1-review.json`)

## Audit finding (what was broken)

House type was a dead control. It was stored in `App` state and threaded only into a
display-only `houseTypeProfile`. Shipped liquidity came from the synchronous static-cache
`resolveLiquidity(...)`, which never consumed `mainUse`. The typed path
(`resolveLiquidityByType` + `fetchDistrictCountsByType`/`fetchDistrictCounts`) was fully
implemented and unit-tested but had **zero callers**, so the PropertyForm sublabel claiming
"drives typed liquidity/price" was aspirational.

## What was wired (functions → call sites)

- **`useMarketData.resolveTypedLiquidity`** (new async action, `src/hooks/useMarketData.ts`)
  delegates to the already-tested **`resolveLiquidityByType`** (`src/utils/liquidity.ts`),
  injecting **`fetchDistrictCountsByType`** (typed) and **`fetchDistrictCounts`** (fallback)
  from `src/utils/mcpClient.ts`. It exposes `typedLiquidity` + `liquidityLoading` and wraps
  the call in try/catch/finally so MCP failure collapses to `null` and loading always clears.
- **`App`** (`src/App.tsx`) now:
  - destructures `typedLiquidity`, `liquidityLoading`, `resolveTypedLiquidity` from `useMarketData()`;
  - runs a `useEffect` keyed on `(propertyData.city, propertyData.district, houseType,
    mcpConfigId, liquiditySettings, resolveTypedLiquidity)` that calls
    `resolveTypedLiquidity(liquiditySettings, city, district, CACHE_TRANSACTION_YEAR, houseType, mcpConfigId)`
    whenever city + district are set — so **changing house type re-resolves per-district
    counts for that `main_use`**;
  - derives a single `effectiveLiquidity` memo:
    `typedLiquidity && (typedLiquidity.score !== null || typedLiquidity.cityDistrictN > 0) ? typedLiquidity : resolvedLiquidity`;
  - feeds the **same** `effectiveLiquidity` object to the readout (`ScenarioForm
    resolvedLiquidity={effectiveLiquidity}`, `MarketDataPanel`) **and** to the engine thread
    inside `handleCalculate` (`const liquidity = effectiveLiquidity;` →
    `scenarioWithParams.liquidity` → `calculateAnalysis(...)` → `setResult(...)`).
    `handleCalculate` stays synchronous and only consumes the already-resolved value, so there
    is no stale-closure risk.
- **`PropertyForm`** sublabel (`src/components/forms/PropertyForm.tsx`) reworded to accurately
  describe type-driven 型別化流動性折價 affecting 預估售價/期末財富 + loan-program applicability,
  with the honest fallback note — it no longer claims a separate typed-price engine (none
  exists; price moves via the liquidity discount).
- **`ScenarioForm`** (`src/components/forms/ScenarioForm.tsx`) renders the amber
  `data-testid="liquidity-basis"` line only when `resolvedLiquidity.basisLabel` is present,
  surfacing the honest fallback label.

Result: switching house type re-resolves the typed per-district counts for that `main_use`,
moves the liquidity discount, and that flows into `estimatedSellingPrice` and end-wealth
through the existing discount factor — reaching the real shipped analysis output.

## Graceful fallback (honest basis label)

`resolveLiquidityByType` tries typed counts (requires ≥2 districts), else falls back to
city-wide counts tagged `countsBasis='cityWide'` with
`basisLabel = LIQUIDITY_BY_TYPE_FALLBACK_LABEL = '流動性以不分類型件數估算'`; if neither is
available it returns no-signal (score null, 0% discount, applied false). `App`'s precedence
then falls back to the static-cache `resolveLiquidity` memo when typed yields no signal, so
behavior is never worse than before and the **liquidity-OFF baseline is preserved**.

## Files / functions changed

- `src/App.tsx` — typed-liquidity effect, `effectiveLiquidity` precedence, readout + engine
  consume the same object.
- `src/hooks/useMarketData.ts` — `typedLiquidity` / `liquidityLoading` / `resolveTypedLiquidity`.
- `src/utils/liquidity.ts` — `resolveLiquidityByType`, `LIQUIDITY_BY_TYPE_FALLBACK_LABEL`,
  ≥2-district threshold (core discount math unchanged).
- `src/utils/mcpClient.ts` — `searchActualSales` `main_use` / `transaction_year_range`
  contract; `fetchDistrictCountsByType`.
- `src/components/forms/PropertyForm.tsx` — accurate house-type sublabel + testids.
- `src/components/forms/ScenarioForm.tsx` — liquidity readout testids + amber fallback basis
  label + loading state.
- `src/App.concern1.test.tsx` — component connectivity tests (MCP mocked).
- `e2e/house-type-liquidity.spec.ts` — DOM contract / honest fallback e2e.
- `src/utils/mcpClient.test.ts` — typed query parameter contract.

## Tests that PROVE house-type connectivity

**Component (full `<App/>`, MCP mocked via `vi.spyOn(McpClient.prototype,'callTool')`, no live FUNRAISE)** — `src/App.concern1.test.tsx`:
- **T1** `住家用 vs 商業用 → 流動性折價不同 → 預估售價/期末財富不同` — makes 信義區 the
  highest-count district for 住家用 (score 1 → 0% discount) and lowest for 商業用
  (score 0 → 5% discount); reads the spy's `args.main_use`, asserts `liquidity-discount`
  moves 0%↔5%, and asserts `sellnow-line-estimatedSellingPrice` + `sellnow-endwealth` differ
  (commercial strictly lower), all finite. **This is the direct proof the control drives output.**
- **T2** `型別化 <2 區（null）→ 回退不分類型件數 + 誠實 basis 標籤、數值有限、無 crash` —
  proves the honest fallback label with finite numbers.
- **T3** `無 MCP 信號（type+cityWide 皆失敗）→ 回退靜態快取；關閉折價 → liquidity-OFF 行為` —
  proves static-cache / liquidity-OFF fallback.
- **T4** `handleCalculate 讀已解析 effectiveLiquidity：先算一次（折價 state 已就緒）無 stale/NaN` —
  proves no stale/NaN.

**Playwright e2e (real chromium, DOM contract)** — `e2e/house-type-liquidity.spec.ts`:
- `流動性 readout 渲染（百分位 + 折價），數值有限、無 NaN`
- `切換房屋類型 → readout 保持一致（不崩、折價仍有限、無 NaN）` — and shows
  `流動性以不分類型件數估算` when fallback is active.
- Split rationale (documented in-file): component layer proves live movement (needs mockable
  MCP); e2e proves DOM honesty (no live MCP in e2e).

**Typed query parameter contract** — `src/utils/mcpClient.test.ts`:
- `searchActualSales` with `{ mainUse, rocYear }` asserts `args.main_use` verbatim +
  `transaction_year_range === { min: 114, max: 114 }`, and `not.toHaveProperty` for
  `property_type` / `months` / `building_type` / `year_range`.
- `aggregateSalesByDistrict` asserts `transaction_year_range` and never `year_range`.

## Preservation of `transaction_year_range` + `main_use`

Confirmed: the typed query sends `main_use` (verbatim enum) and
`transaction_year_range = rocToTransactionYearRange(rocYear)` and never sends the
build-completion-year `year_range` or the misleading `building_type` — directly asserted in
`src/utils/mcpClient.test.ts`. This avoids the audit's year-mixing bug.

## No regression

- **Unit**: 242/242 (baseline 237 + 1 liquidity characterization + 4 `App.concern1`), 9 files.
- **e2e**: 27/27 (baseline 25 + 2), real chromium.
- Coverage spans: end-wealth / identity, recommendation, loan-program incl.
  **applicability-revert** (新青安 + 商業用 → 回退一般貸款) and **self-use-only**, **V1/V2**
  toggle + degeneration, per-line **transparency** (UI anti-drift), **liquidity-OFF baseline**,
  and **no-NaN** / finite-number assertions in both test layers.
- No existing test encoded the old inert behavior, so none required modification — consistent
  with the typed path previously having zero callers.

## Final verification gate (re-run 2026-10-05)

| Gate | Command | Result | Baseline |
|------|---------|--------|----------|
| Build | `npm run build` | ✓ built, **0 TS errors** | 0 |
| Unit | `npm test` | **242 passed** (9 files) | 237 |
| Lint | `npm run lint` | **15 warnings, 0 errors** (no new) | 15 |
| e2e | `npx playwright test` | **27 passed** (real chromium) | 25 |

The one lint warning touching `App.tsx:305` is the pre-existing auto-fetch-market-data effect,
not the new typed-liquidity effect; the warning count is unchanged.

## Integrity

`git diff main --name-only` shows no edits under `.kiro/steering/governance/**`, `.env`,
`.env.local`, or secrets. Nothing merged, pushed, or deleted; the worktree is intact on branch
`end-wealth-redesign`.

## Conclusion

**The audit's CONCERN-1 is RESOLVED.** House type now genuinely drives typed liquidity/price in
the shipped path, with a graceful, honest fallback to the basis label
`流動性以不分類型件數估算`. The connectivity is proven at the component layer (output moves
with the control) and the e2e layer (DOM honesty), with the MCP parameter contract locked by
unit tests.
