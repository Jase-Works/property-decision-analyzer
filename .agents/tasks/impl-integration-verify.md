# Cross-FEAT Integration Verification — end-wealth-redesign

**Iteration**: first (no `impl-review.json` present → ran full cross-FEAT integration gate)
**Branch**: `end-wealth-redesign` (local only, not pushed)
**Date**: 2026-10-11

## Gate Results (all green)

| Gate | Command | Result |
|------|---------|--------|
| Build (0 TS errors) | `npm run build` | PASS — `tsc -b && vite build` 0 errors; built in 171ms. >500kB chunk warning is pre-existing/benign (context). |
| Unit (full) | `npx vitest run` | PASS — **8 files, 237 tests** (161 baseline oracles + 76 new). |
| Lint (no NEW errors) | `npm run lint` (oxlint) | PASS — 0 errors, 15 warnings (all pre-existing React hooks/purity patterns; exit 0). |
| E2E | `npx playwright test` | PASS — **25 tests** (correctness.spec.ts + street-pricing.spec.ts). |

## Integration seams audited BETWEEN features (no fix needed)

- **Recommendation flip**: `calculator.test.ts:1623` (−2% → **SELL**, SELL endWealth ≫ HOLD) and `:1631` (+3% price / +1% rent → **HOLD**, HOLD ≫ SELL) — both pass. E2E `correctness.spec.ts` "FEAT-004 無不公平翻轉" asserts symmetric end-wealth linkage.
- **Engine identity**: SELL `endWealth === initialInvestment + sellNow.totalReturn`; HOLD V1 `=== initialInvestment + holdAndRent.totalReturn` (6 dp) — pass. SELL ≈ 503.5, HOLD V1 ≈ 437.7; CAGR 9.4% / 6.4% (design §2) — pass.
- **NaN/Infinity sentinel**: `annualizedReturnOrSentinel()` returns NaN for years≤0 / negative base; UI shows '—' via `Number.isFinite`. `calculator.test.ts:1539` (N=0 → cagr sentinel, endWealth finite, both cards) — pass. No NaN/Infinity leak.
- **FormulaLine anti-drift reconciliation**: `ResultsPanel.correctness.test.tsx` C2 (DOM 對帳 to the cent, excludes principal/mortgage-memo) + C4 (parse formula string, recompute `((init+total)/init)^(1/N)−1` == displayed, 2 dp) — pass. ResultsPanel is pure render.
- **Liquidity SSOT / OFF regression**: `liquidity.test.ts` discountFactor=1 at liquidity-off (lines 154/160/203/355) → collapses to pre-integration values; discount applied on GROSS price before costs & tax — pass.
- **Forward-horizon annualization**: single forward N (`scenario.holdingPeriodYears`), not backward `holdingYears` — E2E C5 asserts both cards' basis = "5 年", LEFT shows "持有/未來" and excludes "購入至今" — pass.
- **MCP isolation**: unit tests mock via `vi.spyOn(McpClient.prototype,'callTool')`; no live FUNRAISE/http in `mcpClient.test.ts` / `calculator.test.ts` — governance test isolation satisfied. Type-specific connectivity (`fetchDistrictCountsByType`, D5) mocked.
- **House-type / loan-program wiring (D2/D3/D5)**: E2E covers LTV 70→85 lowering initialInvestment, rate 2.2→4.0 moving HOLD, cap-driven blended rate (新青安 1000→200), applicability fallback (新青安 + 商業用 → 一般貸款), beta label (停車空間) — pass.

## Conclusion

No type mismatches, no App wiring gaps, no FormulaLine drift, recommendation flips correctly on both scenarios, no NaN/Infinity leak, MCP fully mocked, liquidity-OFF values unchanged. **No source-level fixes required.**
