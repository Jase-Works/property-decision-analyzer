# Design Review — end-wealth-redesign spec (requirements.md 2.1.0 + design.md 2.1.0)

**Reviewer**: fresh design-review subagent (no authoring context)
**Date**: 2026-10-18
**Branch/HEAD**: `end-wealth-redesign` @ 57b4b424 (confirmed via `git rev-parse HEAD`)
**Scope reviewed**: `requirements.md`, `design.md`, `spec-delta.md`; cross-checked against live `src/` to verify every structural claim and oracle.
**Verdict**: **APPROVED** (0 HIGH, 0 MEDIUM; 1 NIT)

---

## Method

I read the spec fresh, then independently verified each falsifiable claim against source (not the delta's word):
- Re-derived the amortization oracle with a standalone node script (not the project's code).
- Re-derived the full SELL/KEEP worked example by hand.
- Grepped `src/` to confirm every symbol the design says it will reuse/extend actually exists, and that every claimed removal target (inflationRate) actually exists.
- Inspected `computeLiquidityScore` / `LiquidityResolved` to confirm the F-1 no-signal ambiguity is real and the remediation is feasible.
- Checked whether the worked-example numbers are binding test oracles or doc-only.

---

## Oracle verification (independent)

| Oracle | Design claim | My independent result | Status |
|--------|--------------|------------------------|--------|
| remaining @ e=5 (800/2.1%/30y) | 699.05 | 699.05 | ✅ |
| remaining @ e=10 | 586.94 | 586.94 | ✅ |
| remainingAtN @ e=15 | 462.4 | 462.43 | ✅ |
| equityBasis = 買價−L0 | 200 | 1000−800 = 200 | ✅ |
| SELL end-wealth | 894.8 | tx 56.30 / tax 45.00 / netCash 499.65 / ×1.06^10 = 894.8 | ✅ |
| KEEP propertyNetAtN (15% illustrative) | 1098.0 | futPrice 1747.1 − futTx 74.6 − futTax 112.1 − remainAtN 462.43 = 1098.0 | ✅ |
| KEEP end-wealth | 1329.4 | 1098.0 + 231.5(netRent) = 1329.5 (doc pins 1329.4 via full-precision netRent 231.4; display-rounding note present) | ✅ (see NIT-1) |
| diff KEEP−SELL | +434.6 | +434.7 (same rounding origin) | ✅ |

Binding test assertions in `src/`: only `calculator.test.ts:137-138` pins `699.054`. The SELL/KEEP full-example numbers are **doc-only illustrations**, not test oracles (grep for `1329`/`894.8`/`434.6` in `src/` returns nothing). This matters for severity of NIT-1.

---

## Decision-by-decision

### Decision #1 — imputed rent: not supported, KEEP = RENT-OUT only — **PASS**
`自住設算租金` / `imputed` appears in req+design **only** as "not supported / not modeled" (req §0, §1.2, FR-F1, §10 #1, §10.1; design §3.1, §9 #1). No self-use/rent toggle, no imputed branch. FR-F1 formula is rent-only. Clean.

### Decision #2 — maintenance 1%/yr on CURRENT value, editable — **PASS**
FR-F4 = `房屋現值 × 維修%/年`, default **1%/年 基數=今日現值**, editable; design §3.1 shows 1300×1% = 13萬/yr and adds the "example-fixed 2萬 ≠ 1% default" note protecting the §4.1 oracle. Extension point `calculateAnnualHoldingCosts` (calculator.ts:197) exists and is correctly named as the place to add maintenance.

### Decision #3 — rental income tax default-ON, editable — **PASS**
FR-F8 default **on**, system-prefilled rate/ratio, user can disable/edit; design §3.1 row + §5 matrix row both say "預設開啟". Consistent across req and design.

### Decision #4 — liquidity thirds, no-signal → red, feasibility — **PASS**
FR-O6b + design §4.2 define same-city thirds (pctl ≥2/3 green / 1/3–2/3 yellow / <1/3 red) with no-signal forced red.
I verified the **real** ambiguity the design flags: `computeLiquidityScore` (liquidity.ts) returns `1.0` for BOTH `N<=1` (line 102) AND `uniform max===min` (line 106), and `LiquidityResolved` (types/index.ts:271-286) carries `score/discountPct/cityDistrictN/...` but **no counts array and no flag** — so uniform is genuinely indistinguishable from "true-highest-percentile" at the scorecard. The remediation (add `LiquidityResolved.noSignal`, computed where counts are in scope in `resolveLiquidity` / `resolveLiquidityByType.fromCounts`; scorecard reads only the flag) is correct, feasible, and wired into §3.3/§4.2/§5/§8. ties "lower rank" consistent between discount and light. Strong, implementable spec.

### Decision #5 — hard-to-monetize factors omitted; scorecard minimized — **PASS**
§3.4 = IGNORE (no note/toggle/score); FR-O5 + design §4.2 keep only liquidity light (core) + optional volatility read-only note (trivial-only). 資金彈性/房東心力 explicitly removed with "已移除" marker. FR-F19~F22 deactivated with an explicit numbering note (no renumber). No hard-to-monetize factor sneaks back.

### Decision #6 — N default 5, range 1–30, editable — **PASS**
§10 #6, §1.1 data-flow ("N 預設5/範圍1-30"), §5 matrix row. High-level AC already used N. Consistent.

### Decision #7 — recommendation = financial winner; red light adds WARNING, not override; NEUTRAL_BAND_WAN kept — **PASS**
FR-O7/O8 + design §4.3 decision block: main conclusion from end-wealth diff vs `NEUTRAL_BAND_WAN`; liquidity red is annotate-only (explicit no-override), WARNING text specified; non-finite → neutral. `NEUTRAL_BAND_WAN = 10` confirmed at calculator.ts:853, and `decideRecommendation` (line 868) already takes the band. No scorecard/recommendation inconsistency.

### Decision #8 — inflation truly wired via macro CPI, single source, labels fixed — **PASS**
FR-F16b (req) + design §3.3 wire inflation through macro CPI only. Verified in `predictor.ts`: `resolveGrowthRates(mode,...,macro)` (line 206) reads `macro.cpiGrowthRate`; `beta1*cpiGrowthRate` (line 145, price) and `gamma1*cpiGrowthRate` (line 170, rent) are the real connection points. The design's "single CPI source = MacroAssumptionsEditor.cpiGrowthRate, remove ScenarioForm.inflationRate" is backed by ground truth: `inflationRate` exists as `ScenarioData.inflationRate` (types/index.ts:190), the inert ScenarioForm field (ScenarioForm.tsx:282-283), App default (App.tsx:68), 3 presets (ScenarioForm.tsx:450/463/476), and 4 fixtures (calculator.test.ts x2, loanProgram.test.ts:57, ResultsPanel.correctness.test.tsx x2). The §3.3 cleanup list captures exactly these. §7 FR-T2 inflation exception + label change ("what-if, not informational-only") present; old "僅供參考" label removal specified. Wiring assertions added to §8 (macro changes move end-wealth; manual mode CPI does not touch manual rates). Honest/anti-drift labels retained throughout (FR-T1/T2/T3, FR-FIX-5, design §6).

---

## Anti-pattern sweep (brief's explicit must-not list)

| Risk | Finding |
|------|---------|
| Loan contamination | PASS — `totalCashNow` appears only as the bug being removed (req §5 FR-FIX-1, §6 #3; design §2.3). FR-LOAN-4 + design §2.1/§2.3 lock single loan scenario; equityBasis = 買價−L0 single source. |
| Non-reconciling end-wealths | PASS — SELL identity `=== equityBasis + sellNow.totalReturn` and KEEP V1 identity defined; both derive from one amortization scenario; symbols exist (sellEndWealth l.777, holdEndWealth l.805). |
| Incomplete connectivity (esp. inflation) | PASS — §5 matrix maps every screen input to outputs; inflation row now "= macro CPI, drives growth", not inert. |
| Scorecard/recommendation vs #4/#7 | PASS — scorecard minimized to liquidity thirds; recommendation = financial winner, red = annotate-only. |
| Leftover imputed rent (#1) | PASS — none. |
| Missing editability 維修/出租所得稅 (#2/#3) | PASS — both editable; 出租所得稅 default-on. |
| Wrong N default/range (#6) | PASS — 5 / 1–30. |
| Hard-to-monetize factors returning (#5) | PASS — IGNORE; removed with markers. |
| Lost honest/anti-drift labels | PASS — retained and strengthened. |

---

## Findings

### NIT-1 — Worked-example tax-bracket note is internally self-contradictory (does NOT block)

**Where**: design.md §4.1 "房地合一稅率備註 (NIT-2)".

**Problem**: The note says the pinned KEEP headline (1098.0 → **1329.4**) is derived with an **illustrative 15%** rate, then also asserts "headline oracle 由引擎全精度計算" and "此備註不改變任何 pinned oracle." These cannot both hold: the **real engine** at 15 holding-years uses the `overTenYears = 0.10` bracket (calculator.ts:96, confirmed). With 10% the engine produces propertyNetAtN **1135.3** → KEEP **1366.8** → diff **+472.0**, not 1098.0 / 1329.4 / +434.6. So the pinned KEEP number is the 15%-illustrative result, **not** what a full-precision engine run yields. An implementer who writes a test pinning `KEEP === 1329.4` "from the engine" per this sentence would get a failing/contradictory expectation.

**Why only NIT**: (a) These full-example numbers are **doc-only** — the sole binding oracle in `src/` is `699.054`; (b) the note already tells implementers to use the engine's actual bracket (10% @ 15y); (c) no locked decision, reconciliation, or contamination guard depends on the 15% value — the engine still reconciles with itself under either bracket. The defect is a confusing sentence, fixable in one line.

**Concrete fix**: Replace the contradictory clause with an unambiguous one, e.g.:
> "此 worked example 固定採 15% 示意稅率以教學導出 1329.4；**這組 SELL/KEEP/diff 為說明值，非引擎 headline 斷言**。實作與測試一律以引擎 `getCapitalGainsTaxRate(15)=10%` 的全精度輸出為準（此情境下 KEEP 會 ≈1366.8），**不要**以 1329.4 作為引擎斷言 oracle。唯一 binding 攤還 oracle 為 699.054。"

This removes the "headline oracle 由引擎全精度計算 == 1329.4" implication while preserving the illustrative walkthrough and the brief's named reference value.

---

## Verified assumptions (checked against source, confirmed TRUE)
- `calculateRemainingPrincipal(800,2.1,30,5) ≈ 699.05` and e=0→800, e≥term→0, m=0 linear (calculator.ts; test l.137).
- `getCapitalGainsTaxRate` brackets: 5-10y=15%, >10y=10% (calculator.ts:95-96).
- `NEUTRAL_BAND_WAN = 10` and `decideRecommendation` take the band (calculator.ts:853/868).
- Maintenance extension point `calculateAnnualHoldingCosts` exists (l.197); `yearlyNetRentalCF` exists (l.522/541).
- `resolveGrowthRates` reads `macro.cpiGrowthRate`; β1·CPI (l.145) price, γ1·CPI (l.170) rent — inflation wiring is real.
- `ScenarioData.inflationRate` and the inert ScenarioForm field + presets + 4 fixtures exist exactly as the removal list states.
- `computeLiquidityScore` returns 1.0 for both N<=1 and uniform; `LiquidityResolved` has no counts/no flag — F-1 ambiguity is real; `noSignal` remediation is feasible.
- `sellEndWealth`/`holdEndWealth`/`resolveLiquidity`/`resolveLiquidityByType` all exist (reuse claims valid).

## Unverified / wrong assumptions
- **Wrong (minor, documented)**: design §4.1's implication that the engine full-precision KEEP headline equals the pinned 1329.4 — the engine's 10% bracket yields 1366.8. Captured as NIT-1. Not a wrong binding oracle (binding oracle 699.054 is correct).
- Nothing else unverified: all reuse/removal/wiring claims were checked against `src/`.

---

**Mechanical verdict**: HIGH = 0, MEDIUM = 0 → **APPROVED**. NIT-1 is a recommended one-line clarification for the implementer, not a blocker.
