# Design Review — Property Decision Analyzer Redesign (Spec v3, end-wealth-redesign)

**Reviewer**: Independent design-review subagent (fresh context, no prior-session memory)
**Date**: 2026-10-05
**Scope reviewed**:
- `.kiro/specs/property-decision-analyzer/requirements.md` (v3, D1–D6 LOCKED)
- `.kiro/specs/property-decision-analyzer/design.md` (v3)
- `.agents/tasks/spec-update-changelog.md`
- Source verification against the actual `end-wealth-redesign` worktree code

**Verdict**: **APPROVED** (0 HIGH, 0 MEDIUM findings; NITs only — see below)

---

## 1. Method

I reviewed the spec as if it were the only thing handed to an implementer. Every structural claim the design makes about existing code (function names, signatures, line numbers, the identity it relies on, the macro/annualization state it says is "already fixed") was checked against the real source, not taken on faith. The worked numbers were recomputed independently.

---

## 2. Gate criteria assessment

### Criterion 1 — Symmetric SELL vs HOLD end-wealth (V1 and V2), reconcile to the cent

**PASS.**

- Identity `期末財富 = 頭期款(initialInvestment) + totalReturn` is stated as the invariant (design §1.1) and is **verified against the engine**: `calculateSellNow` / `calculateHoldAndRent` already produce `totalReturn`, and `annualizationYears = scenario.holdingPeriodYears` (`calculator.ts` line 357) confirms the forward-N basis the design relies on is already present (not aspirational).
- Worked numbers recompute exactly:
  - SELL: `394.5 × 1.05^5 = 503.5` = `321.0 + 182.5` ✓
  - HOLD V1: `321.0 + 116.7 = 437.7`; `netRentalCF = 72.0 − 13.5 − 113.5 = −55.0`; `propertyNetAtN = 1187.1 − 51.7 − 0 − 642.6 = 492.8` ✓
  - SELL CAGR 9.4%, HOLD CAGR 6.4% ✓
- The 0.1 display gap (`492.8 − 55.0 = 437.8` vs headline `437.7`) is **not** an unreconciled error: design §2.2 explicitly explains the headline is the engine full-precision value, the table rows are 1-dp display values, and the test oracle is engine full precision with ≤0.1 display tolerance (§1.6 #1). This is the correct way to handle it and defuses the user's original "加不起來" complaint honestly.
- V2 is a genuine formula (`Σ netRentalCF_y × (1+r)^(N−y)`, design §1.5), not a hand-wave: it specifies amortization-table-derived yearly interest, negative-cashflow symmetry, and a degenerate guard test (`r=0 → V2==V1`, §1.6 #2 / §8.1). The §2.2b annuity approximation is clearly fenced as手算示意-only and explicitly forbidden as shipped state (NIT-2 cross-ref in §1.5).

### Criterion 2 — Corrected recommendation, absolute named threshold, two worked scenarios

**PASS.**

- The old bug is real and I confirmed it in code: `calculateAnalysis` line 817 `difference = holdAndRent.totalReturn - sellNow.totalReturn`, line 818 `threshold = Math.abs(sellNow.totalReturn) * 0.05`. This is exactly the asymmetric (房子+股票 vs 只有房子) comparison + relative 5% threshold that D4 replaces.
- Replacement is symmetric end-wealth vs end-wealth with `NEUTRAL_BAND_WAN = 10` as a single named constant (design §1.7 / §4.4; AC-003.1, AC-003.5). No unfair flip: §2.4 shows all three framings and names *why* the old one is a bug (basis asymmetry), not merely that the answer differs.
- Both worked scenarios are present and internally consistent:
  - −2% price → `diff = 437.7 − 503.5 = −65.8 < −10` → **SELL** (fully reconciled to the cent) ✓
  - +3% price / +1% rent → `futureSellingPrice = 1321.0 × 1.03^5 × (1−0.5882%) = 1522.4` (recomputed, matches §2.4) → directionally **HOLD** (engine-oracle for exact value, with an honest refusal to pin false precision) ✓
- A scan test over {−2,0,1,2,3,5}% price growth is specified to prove no unfair flip (§8.1).

### Criterion 3 — House-type MCP connectivity (6 types, definitions, beta, fallback)

**PASS.**

- 6 `main_use` types with UI definitions and beta labels on 停車空間/工業用 (AC-004.1, AC-004.6; design §4.1 `HouseTypeProfile`).
- Type-specific counts & prices via `searchActualSales({ mainUse })` and type-specific price basis (§4.2.1–§4.2.2). The HouseUseType→`main_use` string map is verbatim (6 rows).
- **Honest about parameter-name uncertainty**: design §4.2.1 mandates `tools/list` schema probing as the implementation's first step and forbids hard-coding an unprobed name — with a mock-asserted gate (§8.2). This is the right posture given the real `building_type`→0-rows trap.
- Graceful fallback at every layer (AC-004.4, §4.2.3 #6–#8).

### Criterion 4 — Loan-program genuine connectivity + honest sourcing

**PASS (reviewed with extra scrutiny per gate instruction).**

- LTV/利率/額度上限 are editable and genuinely drive the model: the §4.6 chain is explicit — LTV+cap → `loanAmount` (with blended-loan overflow) → `initialInvestment` → **both** end-wealths; 利率 → monthly payment/remaining principal/total interest → HOLD, and SELL's remaining-loan payoff. This is wired to concrete existing functions (`calculateMonthlyPayment`, `calculateRemainingPrincipal`) and reflected in the §6 connectivity matrix with four dedicated rows.
- Applicability limits + fallback: `selfUseOnly` program + non-self-use house type → UI notice + auto-revert to 一般貸款 (AC-005.7, §4.6).
- **Sourcing is honest, no fabricated precise figures**: each `LOAN_PROGRAM_PROFILES` default is either (a) cited to a real 財政部/台灣銀行/內政部 source with `verified:true`, or (b) `verified:false` and tagged 「待確認佔位值，以實際銀行/官方公告為準」. I specifically probed the one figure most at risk of looking fabricated — 軍公教築巢 `defaultRatePct: 2.185` — and it is `verified:false` with an inline note stating it is the upper「起」bound of the cited台灣銀行 range「2.06%~2.185% 起」, not a confirmed current rate. That is disclosed, not invented. §5.1 explicitly states no real-time underwriting API/MCP exists and forbids fabricating one.

### Criterion 5 — Per-line transparency anti-drift extended to new lines

**PASS.**

- New `FormulaLine`s for end-wealth (SELL/HOLD, V1 and V2 variants), house type, loan program, loan blend, type-specific liquidity note, and the D6 tax-base note are tabulated in §5, all engine-sourced (local-variable interpolation, `ResultsPanel` pure-render). AC-008.1–008.5 restate the anti-drift invariant and extend it (AC-008.3). The sum-to-headline invariant (AC-008.4) is carried for both V1 and V2 with the oracle defined.

### Criterion 6 — Connectivity matrix, no silently-inert control

**PASS.**

- §6 matrix enumerates every driver including the new ones (loan program, LTV, rate, cap, house type, V1/V2 convention) with the exact function each flows through. AC-009.1 requires every control to either drive an output or be labeled 「僅供顯示，不影響計算」, and §6 names the currently-known display-only items (MarketDataPanel liquidity percentile, market YoY).

---

## 3. Verified Assumptions (checked against source, found TRUE)

1. `getDistrictsByCity(city): string[]` exists at `src/data/taiwan-cities.ts:102`, returns `city.districts` or `[]`. ✓ (design §4.2.3 #1)
2. `CityData.districts: string[]` at `src/types/index.ts:256/258`. ✓
3. `searchActualSales` at `mcpClient.ts:215` sends `property_type` default `'住宅'` and `months: options?.months || 12` at line 231 — exactly as design §4.2.1 describes for the back-compat path. ✓
4. The fairness bug is real: `calculateAnalysis` line 817 (`holdAndRent.totalReturn - sellNow.totalReturn`) + line 818 (`* 0.05` relative threshold). ✓ (design §6.1/§7.2)
5. Forward-N annualization already in engine: `calculator.ts:357 const annualizationYears = scenario.holdingPeriodYears`. The design's claim that §6.2 is already fixed (and must not regress) is TRUE. ✓
6. The stale/contradictory type comment the design orders fixed is real: `src/types/index.ts:197` `SellNowResult.annualizationYears` still reads「現在出售＝購入至今的實際持有年數」, contradicting the forward-N basis. design §7.2 mandates correcting it. ✓
7. `fetchDistrictCounts` uses city-level `aggregateSalesByDistrict`, memo key `configId|city|rocYear` (no `main_use`) — so D5's claim that a *new* per-district, `main_use`-keyed function is genuinely required is TRUE, not redundant. ✓
8. Helpers `rocToTransactionYearRange` (`liquidity.ts:71`), `computeLiquidityScore` (`:94`), `discountPctFromScore` (`:126`) all exist; counts path already uses `transaction_year_range`, never `year_range`. ✓
9. Worked numbers recomputed independently: SELL 503.5 / CAGR 9.4%, HOLD V1 437.7 / CAGR 6.4%, −2% diff −65.8 → SELL, +3% futureSellingPrice 1522.4 → HOLD. ✓
10. Dangling reference handled: the planning doc `spec-redesign-plan-2026-10-05.md` named in the step prompt does **not** exist in this worktree, but the spec itself (requirements §6, final bullet) already caught this, removed the dangling citation, and relocated the authoritative worked numbers to `design.md §2`. ✓

## 4. Unverified / Wrong Assumptions

None found. The one path I could not verify at runtime — the live FUNRAISE `search_actual_sales` input-schema parameter name (`main_use` vs alternatives) — the design does not assert as fact; it explicitly flags it as 待探測 and gates it behind a `tools/list` probe (§4.2.1, §8.2). That is the correct treatment of an unverifiable external contract, so it is not a wrong assumption.

---

## 5. Findings

All findings are NIT (non-blocking). None affect the verdict.

### NIT-1 — 軍公教築巢 default rate carries a defensible-but-fragile precise value
`LOAN_PROGRAM_PROFILES['軍公教築巢'].defaultRatePct = 2.185` is the upper「起」bound of a cited range and is correctly `verified:false` with an explanatory note. This is honest and passes criterion 4. **Suggested (optional) fix**: at implementation, consider surfacing the full range「2.06%~2.185%」in the editable field's helper text rather than a single pinned default, so users do not anchor on the upper bound. Not required for approval.

### NIT-2 — V2 annuity approximation must not survive into shipped code
Design §1.5 and §2.2b already forbid the equal-annuity approximation (`netRentalCF_y ≈ total/N`) as a shipped state and require amortization-table-derived `yearlyNetRentalCF[]`. This is correctly specified; flagging only so the implementer/QA keep the §8.1 "D1 — V2 逐年複利" test as the gate that enforces it (assert against a per-year array, not an annuity shortcut).

### NIT-3 — Known display-only controls should be re-audited at build time
§6 lists MarketDataPanel liquidity percentile and market YoY as the current display-only items. Since D3/D5 add type-specific readouts, the implementer should re-run the AC-009.1 silent-failure sweep after wiring house type, to confirm no *new* control (e.g., a beta-type readout) ends up inert without a label. Spec already requires this; noted for execution discipline.

---

## 6. Conclusion

The spec is internally consistent, every structural claim about the existing codebase that I checked is true, the worked numbers reconcile independently (to the cent for the −2% scenario, directionally with an honest engine-oracle for the +3%/+1% scenario), the fairness bug and its fix are precisely located and symmetric, and the data-source honesty bar (cite-or-mark-placeholder) is met with no fabricated-looking figures. All six gate criteria pass with zero HIGH/MEDIUM findings.

**Verdict: APPROVED.**
