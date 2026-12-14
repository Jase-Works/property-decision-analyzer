# Implementation Plan — 股市報酬率 input + 變現投入股市 reinvestment line

Worktree: `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity`
Branch: `transparency-connectivity` (HEAD 1848b36). All git ops via
`git -C /Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/transparency-connectivity`.
Do NOT create a new worktree/branch; do NOT merge/push/delete.

## Commands (discovered)
- Install (if node_modules stale): `npm install` — already present, verified fresh.
- Unit/component tests: `npm run test` (= `vitest run`). jsdom + @testing-library/react.
- E2E: `npx playwright test` (no npm script). Config `playwright.config.ts`, dir `e2e/`,
  webServer `npm run dev` on :5173, `reuseExistingServer: true`.
- Build + typecheck: `npm run build` (= `tsc -b && vite build`).
- Lint: `npm run lint` (= `oxlint`).

## Test baseline (observed this session)
- Unit/component: **152 passed, 6 files** (`npx vitest run`).
- E2E: **13 tests in 2 files** — 10 in `e2e/correctness.spec.ts` + 3 in `e2e/street-pricing.spec.ts`
  (`npx playwright test --list`).
- After this feature, target: unit/component **152 + N new** all pass; e2e **13 + 1 new** all pass.

## Verified current state (do not re-litigate)
- `src/types/index.ts` `ScenarioData.alternativeInvestmentReturn: number` already exists.
- `src/App.tsx` `defaultScenarioData.alternativeInvestmentReturn: 5` already set; wired through
  `scenarioData` state → `handleScenarioChange` → `calculateAnalysis`. **D2 state/default already done.**
- `src/components/forms/ScenarioForm.tsx` ALREADY renders a `替代投資報酬率（%）` number input
  (lines ~240–258) bound to `data.alternativeInvestmentReturn` via `handleChange`. **D2 input exists**
  — remaining D2 work = relabel + add validation.
- `src/utils/calculator.ts` `calculateSellNow` already computes `reinvestmentReturn = totalReturn − pureProfit`
  and emits FormulaLine `id: 'sellNow.reinvestmentReturn'` with formula
  `淨收入 … × ((1 + 替代報酬 X%)^N − 1) = …`. Field is on `SellNowResult.reinvestmentReturn` and in `breakdown.lines`.
- `src/components/results/ResultsPanel.tsx` LEFT 現在出售 card VISIBLE rows go:
  預估售價 → (流動性折價) → 交易成本 → 清償貸款 → 房地合一稅 → 淨收入 → 初始投入 → **總報酬**.
  There is NO visible 純獲利 line and NO visible reinvestment line between 初始投入 and 總報酬 — the
  reinvestment number only lives inside the collapsed `howto-sellnow` expander. **This is the D3 gap.**
- The "connectivity matrix" is NOT a rendered UI table — it is a documented concept enforced by tests
  (`e2e/correctness.spec.ts` C3 cases; `src/utils/calculator.test.ts` move-together). D4 = add tests.

## Anti-drift / honest-labeling conventions to follow
- ResultsPanel renders ONLY engine-sourced values/strings (`sellNow.<field>`, `breakdown.lines`,
  `LineInfo`); the component does NO arithmetic. The new line MUST read `sellNow.reinvestmentReturn`
  (NOT re-derive `netProceeds×((1+rate)^N−1)` in the component).
- Money format via existing `formatMoney` (zh-TW, 1 dp) — matches `formatMoneyBreakdown` used by the engine.
- Internal variable name `alternativeInvestmentReturn` MAY stay in code/types; only USER-VISIBLE text changes.
- Do NOT re-fork `sellNowTrajectory`; card = chart = break-even must stay unified.

---

## Steps (ordered)

- [ ] 1. **(D1) Relabel the ScenarioForm input and helper copy 替代投資報酬率 → 股市報酬率.**
      In `src/components/forms/ScenarioForm.tsx`: change the field `<label>` text `替代投資報酬率（%）`
      → `股市報酬率（%）`; change the comment marker `{/* 替代投資報酬率 */}` → `{/* 股市報酬率 */}`;
      update the helper `<p>` under it to read naturally (e.g. `將資金投入股市/ETF 的預期年報酬率（假設值，可自行設定）`).
      Keep binding to `data.alternativeInvestmentReturn` / `handleChange('alternativeInvestmentReturn', …)` unchanged.
      Files: `src/components/forms/ScenarioForm.tsx`
      Verify: `npm run build` succeeds (0 TS errors). (E2E label-based selectors are updated in step 7; see step 7 note.)

- [ ] 2. **(D2) Add validation to the 股市報酬率 input.** In the same input `onChange`, clamp/validate to
      non-negative and a reasonable upper bound. Keep the existing `parseFloat(e.target.value) || 0` fallback
      for empty/NaN, then clamp: reject negatives (→ 0) and cap at an upper bound (use 30 to stay generous but
      sane; name it as a small local/const, no magic number buried in JSX). Add `min="0"` `max="30"` attributes
      to the `<input>` for native UX. Do NOT change the 5% default or the preset buttons' value of 5.
      Files: `src/components/forms/ScenarioForm.tsx`
      Verify: `npm run build` succeeds; `npm run test` still 152 pass (no component test asserts negative input yet).

- [ ] 3. **(D1) Relabel the engine FormulaLine copy for the reinvestment line.** In `src/utils/calculator.ts`
      `calculateSellNow`, in the `sellNow.reinvestmentReturn` FormulaLine: change its `label` from `再投資報酬`
      → `變現投入股市` and its `formula` string `… × ((1 + 替代報酬 X%)^N − 1) …` → `… × ((1 + 股市報酬率 X%)^N − 1) …`
      (keep the interpolated `${scenario.alternativeInvestmentReturn}` and `${scenario.holdingPeriodYears}` sources —
      anti-drift). Also relabel any other user-visible 替代 wording in nearby breakdown strings/notes on the sell-now
      card to 股市報酬率. Do NOT change JSDoc/internal comments (those may keep 替代投資 for code history), only the
      strings that render to users.
      Files: `src/utils/calculator.ts`
      Verify: `npm run test` — `src/utils/calculator.test.ts` and `ResultsPanel.correctness.test.tsx` still pass
      (these assert numbers/structure, not the 替代 label), so 152 still pass. Confirm no test matched on the old
      `再投資報酬`/`替代報酬` label text (grep before running).

- [ ] 4. **(D3) Surface the reinvestment as its own VISIBLE line on the LEFT 現在出售 card.** In
      `src/components/results/ResultsPanel.tsx`, between the `初始投入（頭期款）` row and the 總報酬 block,
      add a visible row: label `變現投入股市（年報酬 {rate}%，{N} 年）`, value `+{formatMoney(sellNow.reinvestmentReturn)} 萬`
      (green, positive styling consistent with gain rows), with a `data-testid="sellnow-line-reinvestmentReturn"`
      and a `<LineInfo line={lineOf(sellNow.breakdown, 'sellNow.reinvestmentReturn')} />` info toggle. Source the
      displayed number from `sellNow.reinvestmentReturn` (NOT recomputed). Source `{rate}` from
      `holdingYears`/`sellNow` only via props available in the component — the rate is NOT currently passed to
      ResultsPanel, so either (a) read it from the engine FormulaLine value already present, or (b) thread
      `alternativeInvestmentReturn` into `ResultsPanelProps` from `App.tsx` (App already has
      `scenarioData.alternativeInvestmentReturn`). Prefer (b): add `alternativeInvestmentReturn: number` to
      `ResultsPanelProps`, pass it from `App.tsx` (`<ResultsPanel … alternativeInvestmentReturn={scenarioData.alternativeInvestmentReturn} />`),
      and use it only for the label caption (the money value still comes from `sellNow.reinvestmentReturn`).
      Also surface a visible `純獲利` row (value `sellNow.pureProfit`, testid `sellnow-line-pureProfit`) so the
      left breakdown visibly reconciles: 淨收入 − 初始投入 = 純獲利, then 純獲利 + 變現投入股市 = 總報酬.
      Files: `src/components/results/ResultsPanel.tsx`, `src/App.tsx`
      Verify: `npm run build` succeeds; `npm run test` still 152 pass (existing C2 left-card recon unaffected — it
      reconciles netProceeds = price−txn−loan−tax, which is untouched).

- [ ] 5. **(D1) Relabel the ComparisonChart legend copy.** In `src/components/charts/ComparisonChart.tsx` the
      legend text `現在出售：淨收入投入替代投資（如 ETF）的累積報酬` → `現在出售：變現後投入股市（如 ETF）的累積報酬`.
      Leave the `alternativeInvestmentReturn` prop name and chart math unchanged.
      Files: `src/components/charts/ComparisonChart.tsx`
      Verify: `npm run build` succeeds.

- [ ] 6. **(D3 + D4) Add component-level tests (vitest/jsdom) in `ResultsPanel.correctness.test.tsx`.** Using the
      existing `calculateAnalysis(baseProperty, baseFinancial, {…, userExpectedSellingPrice: 2300}, null)` fixture
      (so sell-now total is clearly positive): (a) assert the new visible line is present —
      `screen.getByTestId('sellnow-line-reinvestmentReturn')` and `sellnow-line-pureProfit` exist and render the
      engine values (`result.sellNow.reinvestmentReturn`, `result.sellNow.pureProfit`) formatted to 1 dp;
      (b) **left-card headline reconciliation to the cent**: parse 淨收入, 初始投入, 純獲利, 變現投入股市, 總報酬
      from the DOM and assert `pureProfit ≈ netProceeds + initialInvestment(signed)` and
      `totalReturn ≈ pureProfit + reinvestment` (±0.1 萬); (c) assert the LEFT card label text contains `股市報酬率`
      or `變現投入股市` (relabel visible). Follow the existing `parseMoney`/`data-testid` patterns in the file.
      Files: `src/components/results/ResultsPanel.correctness.test.tsx`
      Verify: `npm run test` — new assertions pass; total unit/component count rises to 152 + (number of new `it`
      blocks added) and all pass.

- [ ] 7. **(D1 + D4) Update + extend the E2E suite.** In `e2e/correctness.spec.ts`:
      (a) **Relabel fix (required by step 1):** `fillBaseline` and test C3 use `setByLabel(page, '替代投資報酬率', …)`
      — update those two call sites to `'股市報酬率'` so the label-based locator keeps working after step 1.
      Also rename the C3 test title `C3 替代投資報酬率 ↑ → sellnow-total ↑` → `C3 股市報酬率 ↑ → sellnow-total ↑`.
      (b) **New connectivity test (D4):** add one test `C3 股市報酬率 ↑ → 左卡變現投入股市 line ↑ AND sellnow-total ↑`:
      fillBaseline → calculate → read `sellnow-line-reinvestmentReturn` and `sellnow-total`; `setByLabel('股市報酬率','9')`
      → calculate → assert both the reinvestment line AND the total increased (uses the `money()` helper already in file).
      Files: `e2e/correctness.spec.ts`
      Verify: `npx playwright test e2e/correctness.spec.ts` — all correctness tests pass; suite total e2e = 13 + 1 = 14.

- [ ] 8. **Full green gate.** Run the whole suite and build.
      Files: (none)
      Verify: `npm run build` (0 errors) AND `npm run test` (152 + new, all pass) AND
      `npx playwright test` (14 tests, all pass, incl. untouched `street-pricing.spec.ts` 3). Record final counts.

## Notes / assumptions
- Step 4 prefers threading `alternativeInvestmentReturn` into `ResultsPanelProps` for the label caption only;
  the displayed money MUST stay `sellNow.reinvestmentReturn` (anti-drift). If the implementer finds the rate is
  cleanly recoverable from the engine line without prop-threading, that is acceptable as long as no arithmetic is
  done in the component.
- Upper bound 30% for 股市報酬率 validation is an assumption (generous but prevents absurd input); adjust if a
  project convention exists.
- Keep internal `alternativeInvestmentReturn` identifier everywhere in code/types — only user-visible strings and
  the two e2e label selectors change.

---

## IMPLEMENTATION RECORD (iteration 1 — completed)

### D1 — Relabel 替代投資報酬率 → 股市報酬率 (all user-visible text)
| Change | File | Symbol / location |
|--------|------|-------------------|
| Form field label `替代投資報酬率（%）` → `股市報酬率（%）`; helper copy; comment marker | `src/components/forms/ScenarioForm.tsx` | input block in `市場預測` section |
| Engine FormulaLine `label: '再投資報酬'` → `'變現投入股市'`; formula `替代報酬` → `股市報酬率`; `totalFormula` `再投資報酬` → `變現投入股市` | `src/utils/calculator.ts` | `calculateSellNow` → `sellNow.reinvestmentReturn` line + `breakdown.totalFormula` |
| Chart legend caption `淨收入投入替代投資（如 ETF）` → `變現後投入股市（如 ETF）`; Recharts `Legend formatter` `現在出售（再投資）` → `現在出售（投入股市）` | `src/components/charts/ComparisonChart.tsx` | legend `<span>` + `<Legend formatter>` |
| LEFT headline caption `總報酬（純獲利）` → `總報酬（純獲利＋變現投入股市）` | `src/components/results/ResultsPanel.tsx` | sell-now headline block |

Internal identifier `alternativeInvestmentReturn` kept in code/types/JSDoc (allowed by D1).

### D2 — Form input + validation + default 5%
| Change | File | Symbol / location |
|--------|------|-------------------|
| Input already existed; added validation: `parseFloat || 0` then `clamp [0, STOCK_RETURN_MAX_PCT=30]`; `min=0 max=30` native attrs; named const (no magic number) | `src/components/forms/ScenarioForm.tsx` | 股市報酬率 input `onChange` + module const `STOCK_RETURN_MAX_PCT` |
| Default 5% preserved | `src/App.tsx` | `defaultScenarioData.alternativeInvestmentReturn: 5` (unchanged) + preset buttons (unchanged) |

### D3 — Reinvestment as its own LEFT-card line (engine-sourced, anti-drift)
| Change | File | Symbol / location |
|--------|------|-------------------|
| Added visible `純獲利` row (value `sellNow.pureProfit`, `data-testid="sellnow-line-pureProfit"`, `LineInfo`) | `src/components/results/ResultsPanel.tsx` | between 初始投入 and 總報酬 |
| Added visible `變現投入股市（年報酬 {rate}%，{N} 年）` row (value `sellNow.reinvestmentReturn`, `data-testid="sellnow-line-reinvestmentReturn"`, `LineInfo`); money is engine-sourced, rate only drives caption | `src/components/results/ResultsPanel.tsx` | same block |
| Threaded `alternativeInvestmentReturn` into `ResultsPanelProps` (caption only — NO arithmetic in component) | `src/components/results/ResultsPanel.tsx`, `src/App.tsx` | `ResultsPanelProps` + `<ResultsPanel … alternativeInvestmentReturn={scenarioData.alternativeInvestmentReturn} />` |
| LEFT breakdown reconciles to the cent: 淨收入 − 初始投入 = 純獲利; 純獲利 + 變現投入股市 = 總報酬 (= engine `pureProfit + reinvestmentReturn = totalReturn`) | engine | `calculateSellNow`: `totalReturn = sellNowTrajectory(...)`, `reinvestmentReturn = totalReturn − pureProfit` (unchanged math) |

### D4 — Connectivity (single `sellNowTrajectory`, not re-forked)
Rate flows form → App state → `calculateAnalysis` → `calculateSellNow` which uses the shared `sellNowTrajectory`
(same function feeding chart + `calculateBreakEvenYears`). Changing 股市報酬率 moves the LEFT reinvestment line,
總報酬, annualized return, and break-even together. No fork added; only the reinvestment component is surfaced and
`alt` is fed from the form.

### TESTS ADDED
Component (`src/components/results/ResultsPanel.correctness.test.tsx`, +9 `it` → 152→161):
- D3 變現投入股市 + 純獲利 lines exist, displayed values == engine `reinvestmentReturn`/`pureProfit` (1 dp).
- D3 變現投入股市 == `netProceeds × ((1+5%)^5 − 1)` worked fixture (to the cent).
- D3 LEFT DOM reconciliation WITH reinvestment line: 淨收入−初始投入=純獲利; 純獲利+變現投入股市=總報酬 (±0.1 萬).
- D1 LEFT visible text contains `變現投入股市（年報酬 7%，5 年）` + headline `總報酬（純獲利＋變現投入股市）`.
- D2 default-5% equivalence: untouched scenario == existing oracle (843.6 / 1410.3).
- D4 connectivity 5→9: engine reinvestment/total/annualized all ↑; DOM reinvestment line + total ↑.
- D4 connectivity: break-even monotonic in rate (higher rate → break-even ≥).
- D2 edge rate=0: reinvestment==0, total==pureProfit, no NaN/Infinity in DOM.
- D2 edge rate=30 (cap): engine finite, no NaN/Infinity in DOM.

E2E (`e2e/correctness.spec.ts`, +2 → 13→15, kept existing green):
- Renamed `C3 替代投資報酬率 ↑ → sellnow-total ↑` → `C3 股市報酬率 ↑ → sellnow-total ↑`.
- `D4 股市報酬率 ↑ → 左卡「變現投入股市」line ↑ AND sellnow-total ↑` (DOM connectivity).
- `D3 透明度：左卡「變現投入股市」formula 解析後重算 == 顯示值` (UI-layer anti-drift).

### RENAMED-LABEL TEST UPDATES (justification)
- `e2e/correctness.spec.ts` `fillBaseline` + C3: `setByLabel(page, '替代投資報酬率', …)` → `'股市報酬率'` (×2) and
  C3 title renamed. **Justification:** D1 renamed the form label; the label-based locator MUST target the new
  user-visible text to keep selecting the same input. No assertion semantics changed — only the label string the
  test looks up (which is exactly what D1 renamed).
- `src/components/results/ResultsPanel.correctness.test.tsx`: all 6 existing `render(<ResultsPanel … />)` calls
  gained `alternativeInvestmentReturn={5}`. **Justification:** D3 added a required prop; `5` matches each
  fixture's `alternativeInvestmentReturn: 5`, so rendered numbers are unchanged (default-5% equivalence holds).

### DECISION / ASSUMPTION NOTES
- Validation upper bound = `STOCK_RETURN_MAX_PCT = 30` (named const; generous vs long-run ~7–10% equity, blocks
  Infinity/absurd leak). Blank/0 → 0 via existing `parseFloat || 0` fallback (no NaN leak).
- E2E added 2 tests (plan said 1): split DOM-connectivity and UI-layer anti-drift for clearer coverage. Final
  e2e = 15 (not 14). All 13 originals remain green.

### VERIFICATION LOGS (iteration 1, this worktree — commands + results)
```
$ npm install
→ 0 vulnerabilities (node_modules fresh)

$ npm run build        # tsc -b && vite build
→ ✓ built; 0 TS errors (only pre-existing >500kB chunk-size advisory)

$ npm test             # vitest run
→ Test Files 6 passed (6); Tests 161 passed (161)   [baseline 152 + 9 new]

$ npm run lint         # oxlint
→ 15 warnings total, ALL pre-existing; 0 in changed files
  (grep ScenarioForm|ResultsPanel|calculator|ComparisonChart|correctness.* → NONE)

$ npx playwright test  # real chromium, webServer npm run dev :5173
→ 15 passed (7.0s)   [baseline 13 + 2 new; street-pricing.spec.ts 3 untouched & green]
```

---

## FINALIZATION (post-review, on-branch — NOT merged/pushed)

Review verdict: **APPROVED** (`.agents/tasks/stock-return-review.json`).

- Branch: `transparency-connectivity`
- Final commit: **5cffe1e096da273a66b1053cdc651b17f2674881**
  (`feat: 股市報酬率 — rename label + surface 變現投入股市 LEFT line (D1–D4)`)
- Parent: `1848b36` (feature commit sits directly on top; working tree has no uncommitted
  feature source — only incidental artifacts: a regenerated `playwright-report/index.html`
  test-run blob and the review step's `.agents/tasks/stock-return-review.*`).
- NOT merged to `main`; NOT pushed (no upstream configured); no new worktree/branch created.

### D1–D4 → files/functions/tests (final committed state, commit 5cffe1e)
| Design item | Files · symbols | Tests |
|-------------|-----------------|-------|
| D1 relabel 替代投資報酬率 → 股市報酬率 / 再投資報酬 → 變現投入股市 (user-visible only) | `src/components/forms/ScenarioForm.tsx` (股市報酬率 input label/helper), `src/utils/calculator.ts` `calculateSellNow` (`sellNow.reinvestmentReturn` FormulaLine label+formula, `breakdown.totalFormula`), `src/components/charts/ComparisonChart.tsx` (legend + `<Legend formatter>`), `src/components/results/ResultsPanel.tsx` (headline caption) | component: label-text assertion in `ResultsPanel.correctness.test.tsx`; e2e: renamed C3 label selector |
| D2 input + validation + 5% default | `src/components/forms/ScenarioForm.tsx` (`STOCK_RETURN_MAX_PCT=30`, clamp [0,30], `min/max`), `src/App.tsx` (`defaultScenarioData.alternativeInvestmentReturn: 5`) | component: default-5% equivalence (843.6/1410.3 oracle), edge rate=0 and rate=30 no NaN/Infinity |
| D3 reinvestment as its own VISIBLE LEFT line + 純獲利 (engine-sourced, no component arithmetic) | `src/components/results/ResultsPanel.tsx` (`sellnow-line-reinvestmentReturn`, `sellnow-line-pureProfit`, `LineInfo`; `alternativeInvestmentReturn` threaded into `ResultsPanelProps` for caption only), `src/App.tsx` (prop pass-through) | component: lines exist + values == engine `reinvestmentReturn`/`pureProfit` (1 dp), worked-fixture to the cent, LEFT DOM reconciliation 淨收入−初始投入=純獲利 / 純獲利+變現投入股市=總報酬; e2e: `D3 透明度 … formula 解析後重算 == 顯示值` |
| D4 connectivity (single `sellNowTrajectory`, not re-forked) | `src/utils/calculator.ts` `calculateSellNow`/`sellNowTrajectory`/`calculateBreakEvenYears` (unchanged math; rate flows form→App→engine) | component: 5→9 reinvestment/total/annualized all ↑, break-even monotonic; e2e: `D4 股市報酬率 ↑ → 左卡「變現投入股市」line ↑ AND sellnow-total ↑` |

### Renamed-label test updates (justification)
- `e2e/correctness.spec.ts`: `setByLabel(…, '替代投資報酬率', …)` → `'股市報酬率'` (×2 in `fillBaseline` + C3) and C3 title renamed — D1 renamed the visible label; the label-based locator must target the new text to select the same input; no assertion semantics changed.
- `src/components/results/ResultsPanel.correctness.test.tsx`: 6 existing `render(<ResultsPanel …/>)` calls gained `alternativeInvestmentReturn={5}` — D3 added a required prop; `5` matches each fixture, so rendered numbers are unchanged.

### Final gate results — re-verified on committed tree (commit 5cffe1e)
```
$ npm run build        → ✓ built; 0 TS errors (only pre-existing >500kB chunk advisory)
$ npm test (vitest run)→ Test Files 6 passed (6); Tests 161 passed (161)   [152 baseline + 9 new]
$ npm run lint (oxlint)→ 15 warnings total, ALL pre-existing; 0 in feature-changed files
$ npx playwright test  → 15 passed  [13 original (10 correctness + 3 street-pricing) + 2 new]
```
