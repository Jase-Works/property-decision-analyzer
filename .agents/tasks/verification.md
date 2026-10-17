# Verification — 貸款基準誠實化（Part A 鑑價比例）+ 自備款/購屋雜費（Part B）

Branch `end-wealth-redesign`，commit on top of HEAD `4d67e9b`。
Source of truth：`loan-basis-selfpay-design.md`（design-review APPROVED）+ `loan-basis-selfpay-plan.md`。
Stack：React 19 + TS + Vite；unit/component `vitest run`；build `tsc -b && vite build`；lint `oxlint`；E2E Playwright（real chromium，webServer on :5173）。

## 1. Gate 結果（本 worktree，實際執行）

| Gate | 命令 | 結果 |
|---|---|---|
| Build / Type | `npm run build`（`tsc -b && vite build`） | ✅ 0 TS errors（`tsc -b` exit 0；`vite build` ✓ built） |
| Unit/Component | `npm test`（`vitest run`） | ✅ **258 passed**（9 files）— baseline 242 + 新增 16 |
| Lint | `npx oxlint`（changed files） | ✅ **無 NEW 警告**（baseline 同檔 4 warnings = 變更後 4 warnings，皆為既有 useEffect/deps-array，非本次新增程式碼） |
| E2E | `npx playwright test`（real chromium） | ✅ **34 passed**（4 files）— baseline 27 + 新增 7 |

Raw tail 輸出見 `.agents/tasks/loan-basis-selfpay-verify.log`。

### Lint NEW-warning 判定（方法）
以 `git stash push -u` 取回 baseline（HEAD 工作樹），對同一組 changed 檔跑 `oxlint`：baseline = 4 warnings；stash pop 還原後 = 4 warnings（App.tsx:139/311、FinancialForm.tsx:129/131，全部落在既有 smart-defaults `useEffect`，與本次新增的 JSX/型別/engine 程式碼無關）。→ **0 new warning in changed files**。

## 2. 測試計數明細

- 新增 unit（`src/utils/loanProgram.test.ts`，Part A 引擎）：T-A1（exact no-op，含 blend 路徑再跑）、T-A2（floor）、T-A3（cap/blend 套用 loanBase）、T-A4（revert + floor）、T-A5（守衛三案：NaN/undefined→100、≤0→0 且頭期款嚴格=成交價、極小值、>100→100）= 9 個 `it`。
- 新增 component（`src/components/results/ResultsPanel.correctness.test.tsx`，Part A/B/anti-drift）：T-A6（兩路徑 end-wealth 連動）、T-A7（預設 oracle 不變 + 兩新行 ABSENT）、T-A8（typed-liquidity 煙霧）、T-B1（自備款=頭期款+雜費）、T-B2（display-only 嚴格不變量）、T-B3（L3 逐字）、T-D1（anti-drift 末數字）= 7 個 `it`。
- 新增 E2E（`e2e/loan-basis-selfpay.spec.ts`，real chromium）：E-A1（no-op + 兩新行 ABSENT）、E-A2（ratio<100 effect/連通）、E-A3（guard）、E-A4（L1+使用者假設）、E-A5（manual 隱藏 input+note）、E-B1（自備款顯示+L3）、E-B2（display-only）= 7 個 test。

## 3. Acceptance Criteria 覆蓋

| AC | 覆蓋 |
|---|---|
| AC-0（引擎層 exact no-op，`toBe`） | T-A1（含 blend 路徑） |
| AC-1（顯示層 oracle 不變） | T-A7（sellnow-total `-0.9`、hold-total `266.4`，對齊 C1 fixture#1）；既有 C1/C2/C4/C5 全綠 |
| AC-2（DOM 不回歸 + 兩新行 ABSENT） | T-A7 `queryByTestId(...)===null`；E-A1 `toHaveCount(0)`；全 242 baseline unit + 27 baseline e2e 續過 |
| AC-A1（ratio=100 ≡ 未傳） | T-A1 |
| AC-A2（floor + cap/blend/revert 套用） | T-A2、T-A3、T-A4、E-A2 |
| AC-A3（兩路徑 end-wealth 連動） | T-A6、E-A2 |
| AC-A4（守衛明確值映射） | T-A5（三 `it`）、E-A3 |
| AC-A5（L1 逐字 + 使用者假設） | E-A4 |
| AC-A6（manual 隱藏 input） | E-A5 |
| AC-B1（自備款=頭期款+雜費，公式） | T-B1、E-B1 |
| AC-B2（display-only 嚴格不變） | T-B2（`toBe`）、E-B2 |
| AC-B3（L3 逐字） | T-B3、E-B1 |
| AC-D1（anti-drift 新行末數字=f(value)） | T-D1 |

## 4. 既有測試處置

未修改任何既有測試的斷言。所有 242 baseline unit + 27 baseline e2e 以「預設 ratio=100 / otherCosts=0」路徑續過（§9 單一 push 規則 → 兩新行預設不 push → DOM 與數值皆不回歸）。**無需任何 OLD-behavior 測試更新**（符合 plan 預期）。

## 5. 實作落點（檔案）

- `src/types/index.ts`：`LoanOverrides += appraisalRatioPct?`；`ResolvedLoan += appraisalRatioPct/appraisalValue/loanBase/appraisalBinding`（4 REQUIRED telemetry，NIT-2 註記 resolveLoan 為唯一建構點）；`FinancialData += otherPurchaseCostsWan?`（display-only doc comment）。
- `src/utils/loanProgram.ts`：`resolveLoan` 加鑑價 floor（`loanBase=min(appraisalValue,price)` 於 LTV 前；守衛 NaN/undefined→100、clamp [0,100]）；general 補足段改用 `loanBase`；回傳補 4 欄。
- `src/utils/calculator.ts`：`appendEndWealthAndMetaLines` 新增 3 顯式參數（`purchasePrice`/`initialInvestment`/`otherCosts`）；`calculateAnalysis` 呼叫點傳入 `property.purchasePrice`、`sellNow.initialInvestment`、`financial.otherPurchaseCostsWan ?? 0`；`appraisalBinding===true` 時 push `financial.appraisalBasis`、`otherCosts>0` 時 push `financial.selfPay`（engine-sourced、anti-drift）。
- `src/App.tsx`：`appraisalRatioPct` state（預設 100）；`effectiveOverrides` 併入 `resolveLoan` + 作為 `scenarioWithParams.loanOverrides`；deps array 加 `appraisalRatioPct`；傳 props 給 FinancialForm。
- `src/components/forms/FinancialForm.tsx`：props 擴充；readout 以 `{...loanOverrides, appraisalRatioPct}` 呼叫 resolveLoan；program 模式鑑價比例 input（testid `loan-appraisal-input`）+ L1/L2 標籤（testid `loan-appraisal-note`）；其他購屋雜費 input（testid `other-purchase-costs-input`，走 `handleChange`→`financialForEngine`）。
- `src/components/results/ResultsPanel.tsx`：`lineOf(sellNow.breakdown, 'financial.appraisalBasis'|'financial.selfPay')` 純 render，testid `line-appraisalBasis`/`line-selfPay`（gated on line 存在）。

## 6. 約束遵循

- 未修改 `.kiro/steering/governance/**`、`.env`、`.env.local`、secrets。
- 未 merge / push / 刪除 worktree。
- MCP 於 unit/component 保持 mocked（未呼叫 live FUNRAISE）；E2E 使用 App fallback 市場路徑（Math.random 決定性化），僅斷言 DOM 契約與相對 movement，不依賴 MCP 絕對值。
- 無超出「display-only 費用處理」的前瞻 sell-vs-hold 行為改動（T-B2/E-B2 嚴格證明費用不改 end-wealth/建議/年化/損益兩平/initialInvestment）。
