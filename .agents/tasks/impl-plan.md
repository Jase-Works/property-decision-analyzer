# Implementation Plan — End-Wealth Redesign (property-decision-analyzer)

**Spec**: `.kiro/specs/property-decision-analyzer/{requirements,design}.md` (v3, D1–D6 LOCKED), design-review APPROVED.
**Worktree**: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign`
**Baseline (verified now)**: `npm run build` → 0 TS errors; `npx vitest run` → 161 passed / 6 files. Branch `end-wealth-redesign` @ `ceecc8a`.

**Build command**: `npm run build` (`tsc -b && vite build`). **Unit test**: `npx vitest run` (vitest, jsdom). **Lint**: `npm run lint` (oxlint). **E2E**: `npx playwright test` (Playwright; `e2e/correctness.spec.ts`, `e2e/street-pricing.spec.ts`).

**Authoritative worked numbers** (design §2, independently re-verified in design-review): SELL end-wealth **503.5** (= initial 321.0 + sellNow.totalReturn 182.5), CAGR 9.4%; HOLD V1 end-wealth **437.7** (= initial 321.0 + holdAndRent.totalReturn 116.7), CAGR 6.4%. Identity: **期末財富 = 頭期款(initialInvestment) + totalReturn**. −2% price → diff −65.8 → **SELL**; +3% price / +1% rent → diff ≫ +10 → **HOLD** (directional, engine oracle).

**TDD discipline (every task)**: write failing test first, capture RED execution-log evidence (`npx vitest run <file>` showing the new test failing), then implement to GREEN, capture GREEN log. Mock MCP in all unit tests (`vi.spyOn(McpClient.prototype, 'callTool'|'listTools')`) — never hit live FUNRAISE. Each task leaves `npm run build` green and the full `npx vitest run` green.

**Oracle update rule**: Any OLD test that encodes the biased recommendation (`calculateAnalysis` relative-5% / `holdAndRent.totalReturn − sellNow.totalReturn`) may be updated ONLY with a written justification comment in the test referencing design §7.2 (semantic correction, not regression). The recommendation is the only intentional oracle change; all liquidity / transparency / annualization / macro oracles must stay green unchanged.

---

## Phase A — End-wealth engine + corrected recommendation (pure logic)

- [ ] 1. RED: end-wealth identity + reconciliation tests in `src/utils/calculator.test.ts`.
      Add a `describe('END-WEALTH …')` block asserting (against the design §2 fixture: purchasePrice 1321, loan 1000 → initial 321, N=5, alt 5%, price −2%, rent 0%, liquidity 0.5882%): `sellEndWealth.endWealth ≈ 503.5` and `== initial + sellNow.totalReturn` (full precision, 6 dp); `holdEndWealth('nominal').endWealth ≈ 437.7` and `== initial + holdAndRent.totalReturn`; both `.cagr` ≈ 9.4% / 6.4%; V2 degenerate `stockReturnRate=0 → V2.endWealth == V1.endWealth`; V2 yearly-reinvest `Σ netRentalCF_y×(1+r)^(N−y)` incl. a negative-CF case; no-NaN guards (N=0, initial≤0 → `cagr` NaN sentinel, `endWealth` finite).
      Files: `src/utils/calculator.test.ts`
      Verify: `npx vitest run src/utils/calculator.test.ts` — new END-WEALTH tests FAIL (symbols undefined); capture RED log.

- [ ] 2. GREEN: implement end-wealth engine in `src/utils/calculator.ts` + `src/types/index.ts`.
      Add `EndWealthResult`, `IdleCashConvention='nominal'|'reinvest'` to types. Implement `sellEndWealth(sellNow, stockReturnRate, years)` = `netProceeds×(1+r/100)^N` (design §1.3); `holdEndWealth(holdAndRent, convention, stockReturnRate, years, yearlyNetRentalCF?)` V1 = `initial+totalReturn`, V2 = `propertyNetAtN + Σ CF_y×(1+r)^(N−y)` (design §1.4/§1.5). Extend `calculateHoldAndRent` to also return `yearlyNetRentalCF: number[]` (per-year effective rent − annual holding cost − per-year interest from amortization-table principal deltas; NO equal-annuity approximation — NIT-2). Reuse `annualizedReturnOrSentinel` for CAGR. Fix the stale `SellNowResult.annualizationYears` comment (types/index.ts:197) per design §7.2.
      Files: `src/types/index.ts`, `src/utils/calculator.ts`
      Verify: `npx vitest run src/utils/calculator.test.ts` — END-WEALTH tests PASS; full `npx vitest run` still 161+ green; `npm run build` 0 errors.

- [ ] 3. RED: corrected recommendation tests (absolute named threshold, no unfair flip).
      Add tests asserting `NEUTRAL_BAND_WAN === 10` (single named constant); `decideRecommendation(sellEW, holdEW, NEUTRAL_BAND_WAN)` returns 'sell'/'neutral'/'hold' as `diff=hold−sell` crosses ±10 (boundary scan); non-finite end-wealth → 'neutral'; **no-unfair-flip scan** over price growth {−2,0,1,2,3,5}% asserting recommendation direction tracks the symmetric end-wealth diff (−2% → 'sell'; +3% with +1% rent → 'hold'). Update the OLD `calculateAnalysis` recommendation oracle with a justification comment (design §7.2).
      Files: `src/utils/calculator.test.ts`
      Verify: `npx vitest run src/utils/calculator.test.ts` — new recommendation tests FAIL; capture RED log.

- [ ] 4. GREEN: implement `decideRecommendation` + rewire `calculateAnalysis`.
      Add `export const NEUTRAL_BAND_WAN = 10` (documented). Implement `decideRecommendation(sellEW, holdEW, neutralBandWan)` on symmetric end-wealth with absolute band. Rewire `calculateAnalysis` to compute `sellEndWealth`/`holdEndWealth` (default convention 'nominal') and call `decideRecommendation`, REPLACING the `holdAndRent.totalReturn − sellNow.totalReturn` + relative-5% logic. Surface both end-wealths + CAGRs in `AnalysisResult` (extend type).
      Files: `src/utils/calculator.ts`, `src/types/index.ts`
      Verify: `npx vitest run` — all green (recommendation oracle intentionally changed, justified); `npm run build` 0 errors.

## Phase B — House-type + type-specific MCP (D3/D5)

- [ ] 5. RED: house-type profiles + type-specific MCP wiring tests (MCP mocked).
      Add `HouseUseType` 6-value tests (profiles have definition + `isBeta` true for 停車空間/工業用 + `isSelfUseOnly`). In `mcpClient.test.ts`: `searchActualSales({ mainUse, rocYear })` sends args containing `main_use` (enum string verbatim) + `transaction_year_range`, and NOT `building_type`, NOT `property_type` (when mainUse set), NOT `months` (when rocYear set), NEVER `year_range`; `fetchDistrictCountsByType(configId, city, rocYear, mainUse)` enumerates every `getDistrictsByCity(city)` district (call count = district count), builds district→count map, omits (not 0) failed districts, returns null when <2 succeed; memo key includes `main_use`; schema-probe gate (listTools mock → param name honored).
      Files: `src/utils/calculator.test.ts` (profiles), `src/utils/mcpClient.test.ts`
      Verify: `npx vitest run src/utils/mcpClient.test.ts` — new tests FAIL; capture RED log.

- [ ] 6. GREEN: implement `HOUSE_TYPE_PROFILES`, extend `searchActualSales`, add `fetchDistrictCountsByType`, type-specific liquidity path.
      Add `HouseUseType`/`HouseTypeProfile` + `HOUSE_TYPE_PROFILES` (6 types, design §4.1/AC-004.1). Extend `searchActualSales` signature with `{ mainUse?, rocYear? }` applying the arg mutual-exclusion rules (design §4.2.1): mainUse→`main_use` & omit `property_type`; rocYear→`transaction_year_range` & omit `months`; never `building_type`/`year_range`. Add `fetchDistrictCountsByType` (design §4.2.3) with bounded concurrency, per-district omit-on-fail, `<2 → null`, memo key `configId|city|rocYear|main_use`. Add type-specific liquidity resolution (fall back to non-typed `fetchDistrictCounts` + label when null, AC-006.6).
      Files: `src/types/index.ts`, `src/utils/mcpClient.ts`, `src/utils/liquidity.ts`
      Verify: `npx vitest run` — all green; `npm run build` 0 errors.

## Phase C — Loan-program model (D2)

- [ ] 7. RED: loan-program tests (profiles, LTV/rate/cap drive both end-wealths, blend, applicability).
      Add tests: `LOAN_PROGRAM_PROFILES` 4 programs with design §4.5 defaults + `verified`/`selfUseOnly`/`note` (honest flags; 新青安 verified:true cites 財政部; others verified:false carry 待確認佔位值); `resolveLoan(purchasePrice, program, overrides, houseTypeProfile)` → `{loanAmount, blendedRate, initialInvestment}`; LTV change moves `loanAmount`→`initialInvestment`→both end-wealths; rate change moves monthlyPayment/remainingPrincipal/interest→HOLD and SELL payoff; cap overflow → excess at 一般貸款 LTV/rate, principal-weighted blended rate correct; applicability: `selfUseOnly && !houseType.isSelfUseOnly` → revert to 一般貸款 params.
      Files: `src/utils/calculator.test.ts` (or a new `src/utils/loan.test.ts`)
      Verify: `npx vitest run` — new loan tests FAIL; capture RED log.

- [ ] 8. GREEN: implement loan-program model + wire into engine inputs.
      Add `LoanProgram`/`LoanProgramProfile` types + `LOAN_PROGRAM_PROFILES` + `resolveLoan` (design §4.6 blend math). `resolveLoan` output feeds `financial.loanAmount` and the effective rate used by `calculateMonthlyPayment`/`calculateRemainingPrincipal` so both end-wealths move. Keep single-source-of-truth constants.
      Files: `src/types/index.ts`, `src/utils/calculator.ts` (or new `src/utils/loan.ts`)
      Verify: `npx vitest run` — all green; `npm run build` 0 errors.

## Phase D — UI wiring + transparency + E2E (connectivity, no silent-inert control)

- [ ] 9. RED+GREEN: App state + forms wire house-type / loan-program / V1-V2 toggle; ResultsPanel shows end-wealth headline + new FormulaLines.
      Component tests (`ResultsPanel.correctness.test.tsx` jsdom) assert: end-wealth is the headline for both cards; CAGR labeled secondary with explicit basis ("以未來 N 年計"); new engine-sourced FormulaLines (sellNow.endWealth/endWealthCagr, hold.endWealth/endWealthCagr, property.houseType, financial.loanProgram/loanBlend, type-specific liquidity note, D6 tax-base note) render verbatim (anti-drift); visible lines sum to end-wealth headline (V1 and V2, ≤0.1 display tolerance). Add forms: PropertyForm house-type selector (+definitions + beta labels), FinancialForm loan-program selector (+editable LTV/rate/cap + applicability notice + honest labels), ScenarioForm V1/V2 toggle. Wire App `handleCalculate` to pass house-type/loan/convention into engine + MCP.
      Files: `src/App.tsx`, `src/components/forms/PropertyForm.tsx`, `src/components/forms/FinancialForm.tsx`, `src/components/forms/ScenarioForm.tsx`, `src/components/results/ResultsPanel.tsx`, `src/utils/calculator.ts` (FormulaLines), `src/components/results/ResultsPanel.correctness.test.tsx`
      Verify: `npx vitest run` — all green; `npm run build` 0 errors.

- [ ] 10. E2E + connectivity sweep + final gates.
      Extend `e2e/correctness.spec.ts`: msg-8 inputs → headline SELL 503.5 / HOLD 437.7 (V1), recommendation 賣; V1↔V2 toggle moves HOLD (equal at alt=0); house-type change moves liquidity/price readout + beta labels; loan-program change (LTV/rate/cap) moves initialInvestment + both cards; 新青安 + 商業用 → applicability notice + revert; liquidity OFF → regression values. Re-run AC-009.1 silent-inert sweep: every on-screen control drives a result or is labeled 「僅供顯示，不影響計算」.
      Files: `e2e/correctness.spec.ts`
      Verify: `npx playwright test` — correctness + street-pricing specs green; `npx vitest run` 161+new green; `npm run build` 0 errors; `npm run lint` no new errors.

---

**Note**: If this plan is executed via the FEAT decomposition (`task-end-wealth-redesign/`), Phases A–D map to FEAT-001..004 respectively. The gate contract (reviewer writes `.agents/tasks/impl-review.json` `verdict: APPROVED` as the loop's last child) is preserved either way.
