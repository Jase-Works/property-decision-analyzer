# Design Review — 貸款基準誠實化（鑑價比例）＋ 自備款/購屋雜費完整化

- **Design under review**: `.agents/tasks/loan-basis-selfpay-design.md`
- **Reviewer**: fresh design-review subagent (no prior-authoring context)
- **Method**: read design in full, then verified every load-bearing claim against actual source in the `end-wealth-redesign` worktree (`src/utils/loanProgram.ts`, `src/utils/calculator.ts`, `src/App.tsx`, `src/components/forms/FinancialForm.tsx`, `src/components/results/ResultsPanel.tsx`, `src/types/index.ts`, `src/components/results/ResultsPanel.correctness.test.tsx`).
- **Context**: This is a second-round design. It embeds a §15 loop-back claiming a prior review's 1 HIGH / 3 MEDIUM / 3 NIT are all RESOLVED. I re-verified those resolutions independently against source rather than trusting the §15 table.

## Verdict

**APPROVED** — 0 HIGH, 0 MEDIUM. Two NITs below do not block. The Part B fee-treatment decision (display-only sunk cost) is EXPLICIT and SOUND, and its rationale is documented and source-grounded. The no-regression surface and a to-the-cent (engine-layer exact) regression test are accounted for in the test plan.

---

## Verified Assumptions (checked against source, found correct)

1. **`resolveLoan` is the single `loanAmount` producer**, signature `(purchasePrice, program, overrides?, houseTypeProfile?)`, with `const price = Math.max(0, purchasePrice)` then `baseLoanable = (price * ltvPct)/100`. The design's §5.3 insertion point (floor between `price` clamp and `baseLoanable`) is accurate. (`loanProgram.ts` L96-L109.)
2. **Blend top-up uses `(price * general.defaultLtvPct)/100 - cap`** today; the design's §5.3 change to `loanBase` is the correct, necessary edit (otherwise the top-up segment silently reverts to purchase price and breaks the floor). (`loanProgram.ts` L124.)
3. **`initialInvestment = price - loanAmount`** inside `resolveLoan` and **`property.purchasePrice - financial.loanAmount`** inside both `calculateSellNow` (L358) and `calculateHoldAndRent` (L608). The "change `loanBase` once → 頭期款 → both end-wealth paths connect automatically" claim is correct: the engine arithmetic consumes `financial.loanAmount` and needs no edit.
4. **`appendEndWealthAndMetaLines` current signature** is exactly `(sellNow, holdAndRent, sellEW, holdEW, scenario, years)` — no `property`/`purchasePrice`/standalone `price` in scope; `scenario.resolvedLoan` (local `resolved`) carries no purchase price. HIGH-1 is a real defect in the prior draft, and the fix (add explicit `purchasePrice, initialInvestment, otherCosts` params) is feasible: the call site in `calculateAnalysis` (L1034) has `property`, `financial`, and `sellNow` all in scope. (Call site confirmed at L1034, not literally L1033, but within the same local scope — immaterial.)
5. **`pushUniqueLines` adds meta lines to BOTH cards** (`sellNow.breakdown.lines` and `holdAndRent.breakdown.lines`), and **ResultsPanel reads meta lines from the single SELL card** via `lineOf(sellNow.breakdown, 'financial.loanProgram')` etc., with an explicit in-code comment "任一卡都附相同 meta 行，取 sellNow 卡即可". NIT-1's single-card-read plan matches the established pattern; no double display.
6. **Part B sunk-cost rationale is source-true** (the crux of the task):
   - `sellEndWealth.endWealth = netProceeds × (1+alt%)^N` — does NOT read `initialInvestment` (L783).
   - `holdEndWealth` V1 `endWealth = initialInvestment + totalReturn`, with `initialInvestment` reverse-derived from the identity (L826-L835) — also does not add fees.
   - `decideRecommendation` uses `diff = holdEW.endWealth − sellEW.endWealth` (L1026), so a constant added to both sides cancels → recommendation unchanged.
   - CAGR = `(endWealth/initialInvestment)^(1/N) − 1` (L753-L761), so folding fees into `initialInvestment` would inflate the denominator and depress both CAGRs without aiding the decision — a genuine misleading signal.
   - Therefore display-only is "don't manufacture a false signal," not "ignore information." The identity-break and CAGR-pollution arguments in §7.1 are correct.
7. **Precision model (MEDIUM-1)**: the cited oracles (`-0.09`, `18.45`, `843.6`, `1410.3`) exist and are asserted with `toBeCloseTo(_, 1)` for money / `toBeCloseTo(_, 2)` for percent in `ResultsPanel.correctness.test.tsx` (L89-L107). The distinction "engine-layer exact (`toBe`) vs display-layer existing tolerance" is accurate, and T-A1 correctly uses `toBe` on `resolveLoan` output for the authoritative to-the-cent claim.
8. **`loanInputMode` exists** (`'program' | 'manual'`) in App and FinancialForm; the `program`-only conditional render of LTV/rate/cap and the resolved readout is real (`FinancialForm.tsx` L208, L261). FR-A8/§6's "manual hides appraisal input" mirrors the existing "manual hides LTV/rate/cap" exactly.
9. **`financialForEngine` spreads `...financialData` in both modes** (`App.tsx` L258-L263), so `otherPurchaseCostsWan` reaches the engine in program AND manual mode — §7.4's "flows automatically" claim holds. In manual mode `loanAmount` is the user's manual value (not resolvedLoan), so the appraisal floor correctly has no effect there (consistent with FR-A8).
10. **No `ResolvedLoan` object literals anywhere** — every `ResolvedLoan` is produced by `resolveLoan(...)` (tests and App alike). Adding 4 new *required* fields to `ResolvedLoan` is therefore typecheck-safe, since only `resolveLoan` (which the design updates) constructs it.
11. **No `toHaveLength` / snapshot assertion on breakdown line arrays** exists, so appending lines when binding/costs>0 cannot break a hard line-count. Combined with the §9 "push only when deviating from default" rule, default DOM is provably unchanged. AC-2's explicit "two new testids ABSENT at default" is a sound, cheap guard.
12. **Cap/blend/revert interaction with the floor is sound.** At ratio=100, `loanBase=price` → identical to current (algebraic no-op). At ratio<100, a lower `loanBase` shrinks both `baseLoanable` and the blend `generalLoanable`; if `generalLoanable` goes negative, `excessPart = max(0, min(excessWanted, negative)) = 0` → loan caps at `cap` (correct). It is also possible that a floor drops `baseLoanable` below `cap` so blend no longer fires — this is correct behavior, not a bug, and §5.3/FR-A3 describe it accurately.

## Unverified / Wrong Assumptions

- None found. Every load-bearing claim (file, symbol, line, formula, and the prior-review resolutions) was checked and holds. The one minor line-number slip (call site "L1033" vs actual L1034) does not affect correctness — the required locals are in scope at the real call site.

---

## Findings

### NIT-1 — `initialInvestment` param passed to `appendEndWealthAndMetaLines` must be the SELL card's value, and the design should name that invariant to prevent a HOLD/SELL mismatch.
**Where**: §7.3 / §9 updated signature — `initialInvestment` param = "頭期款（= sellNow.initialInvestment）".
**Why it's only a NIT**: both cards' `initialInvestment` equal `purchasePrice − loanAmount` in the default/engine path, so they coincide today. But `holdEndWealth` *reverse-derives* its `initialInvestment` from the V1 identity (L826-L835), which can differ from `sellNow.initialInvestment` under some conventions/edge inputs. The `selfPay` line is then pushed (via `pushUniqueLines`) into *both* card breakdowns while being computed from the SELL value only. Since ResultsPanel reads it from the SELL card (NIT-1 of the design), this is consistent — but the design should state the invariant so an implementer doesn't later source `initialInvestment` from `holdEW.initialInvestment`.
**Concrete fix**: In §9, annotate the param as `initialInvestment: number // MUST be sellNow.initialInvestment (= purchasePrice − loanAmount); do NOT use holdEW.initialInvestment` and add one assertion to T-B1 that `selfPay.value === sellNow.initialInvestment + otherCosts` (not `holdEndWealth.initialInvestment + otherCosts`).

### NIT-2 — Add an explicit "no new required-field breakage" note / typecheck expectation for `ResolvedLoan`.
**Where**: §5.2 (ResolvedLoan telemetry) / §12 test plan / NFR-5.
**Why it's only a NIT**: I verified there are no `ResolvedLoan` object literals, so the 4 new required fields are safe. But the design presents them as plain additions without stating *why* making them required (not optional) is safe. A future contributor adding a hand-built `ResolvedLoan` literal in a test would hit a non-obvious typecheck error.
**Concrete fix**: Add one line to §5.2: "These 4 fields are safe as *required* because `resolveLoan` is the sole constructor of `ResolvedLoan` (verified: no object literals in `src/`); if any test later needs a literal, extend via `resolveLoan(...)` not a hand-built object." Optionally keep `tsc` 0-error (NFR-5) as the guard already covers this.

---

## Coverage of the task's required verification points

**Part A**
- 鑑價比例 default 100% reproduces current numbers to the cent: YES — AC-0/T-A1 use `toBe` on `resolveLoan` output (engine-layer exact), which is the correct authoritative test given `min(price,price)=price` is an algebraic no-op. ✓
- `min(appraisal, price)×LTV` applied BEFORE LTV: YES — `loanBase = min(appraisalValue, price)` then `baseLoanable = loanBase×LTV` (§5.3), floor precedes LTV. ✓
- Correct interaction with cap / 額度上限 / blend / applicability-revert: YES — floor only changes the LTV multiplicand; cap/blend/revert run on the floored `baseLoanable`; blend top-up also switched to `loanBase` (necessary, verified). Guarded edges sound. ✓ (T-A3/T-A4 cover.)
- Threads to loanAmount → 頭期款 → initialInvestment → BOTH SELL and HOLD end-wealth: YES — engine consumes `financial.loanAmount`; both paths use `purchasePrice − loanAmount`; AC-A3/T-A6 assert both paths move. ✓
- ratio=0 / very-low guarded: YES — `[0,100]` closed domain; `0`→loan 0, `initialInvestment===price` (strict); `NaN/undefined/non-finite`→100 (no-op); negative→0; `0.0001`→finite. AC-A4/T-A5/E-A3 pin exact mappings. ✓
- Appraisal label honest + labeled as user assumption: YES — L1 (honest, program-mode only per NIT-3), L2 (USER ASSUMPTION caption). ✓

**Part B**
- Fee-treatment decision EXPLICIT and SOUND: YES — display-only; 自備款=頭期款+雜費 defined; fees excluded from forward sell-vs-hold with a source-grounded sunk-cost rationale (identity-break + CAGR-denominator pollution). No silent double-count, no hidden sunk cost. The "doesn't answer historical payback" limitation is honestly disclosed (§7.1 代價段, L3, §13). ✓

**No-regression surface**
- end-wealth identity (V1 `endWealth===initialInvestment+totalReturn`): preserved (fees not folded in). ✓
- recommendation + NEUTRAL_BAND_WAN: unchanged (constant cancels in diff). ✓ (AC-B2.)
- house-type typed-liquidity: T-A8 smoke test (typed-liquidity × ratio=80 → finite). ✓
- loan-program / V1/V2: existing blend/convention lines unaffected; new lines gated. ✓
- transparency anti-drift extended to new lines: AC-D1/T-D1 assert formula-last-number == `f(line.value)`. ✓
- liquidity-OFF baseline / no-NaN: NFR-2 + guards + E-A3. ✓
- to-the-cent regression test: AC-0 / T-A1 (`toBe`). ✓
