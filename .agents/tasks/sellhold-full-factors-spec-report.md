# Findings Report — Sell-vs-Keep 多因子完整 Spec（requirements + design）

**模式**: READ-ONLY 規劃/文件任務。未修改任何 `src/`。僅建立/覆寫 spec 文件 + 本報告 + 摘要。
**分支/HEAD**: `end-wealth-redesign` / 57b4b42（worktree：`property-decision-analyzer/.worktrees/end-wealth-redesign`）
**日期**: 2026-10-18

---

## 摘要（先讀這段）

已完成並寫入兩份完整繁中 spec（`requirements.md` v2.0.0、`design.md` v2.0.0）＋摘要，將 property-decision-analyzer 重新設計為「我現在持有的這間房該賣還是留？」的多因子決策工具。核心修復是**貸款模型**：改用「記錄原始購屋結構 → 攤還出今日剩餘貸款」（甲案），讓 SELL 與 KEEP 共用同一個已持有房屋貸款情境，從結構上消除 `loan-contamination-investigation.md` 指出的污染 bug。因子涵蓋租金/設算租金、空置、管理費、維修、三稅、出租所得稅、利息、增值（金錢化）＋少子化/通膨/移轉棟數（經房價年增率與流動性折價入帳，誠實標示為透明假設）＋房東心力/彈性/波動（評分卡）。輸出採三層（財務層期末財富對帳、風險評分卡、綜合建議）。所有試算已以 read-only node 對照真實引擎公式驗證。

---

## 證據（file/symbol 引用）

### 1. 既有引擎已具備的正確基礎（重用）
- `src/utils/calculator.ts`：`calculateRemainingPrincipal`（本息攤還封閉式）、`sellEndWealth`/`holdEndWealth`/`decideRecommendation`/`NEUTRAL_BAND_WAN`（期末財富對稱比較＋中性區間建議）、`FormulaLine`/`CardBreakdown` anti-drift 透明度、`annualizedReturnOrSentinel`（NaN sentinel）。
- `src/utils/liquidity.ts`：`computeLiquidityScore`/`discountPctFromScore`/`resolveLiquidity(ByType)`（流動性百分位→折價，毛價先折、fail-toward-no-penalty）。
- `src/utils/predictor.ts`：`resolveGrowthRates`（manual/macro SSOT）、`predictPriceGrowthRate`/`predictRentGrowthRate`（手調線性 what-if，非擬合）。
- `src/utils/mcpClient.ts`：型別化件數查詢（`main_use` + `transaction_year_range`，杜絕完工年混用）；`ASSUMED_PRICE_YOY/ASSUMED_RENT_YOY` 為占位值。

### 2. 污染 bug 的根源（來自 investigation 與源碼對照）
- `src/App.tsx:handleCalculate`：`isPresale ? resolveLoan(買價−頭期款) : resolveLoan(買價)` → `financialForEngine.loanAmount`，單一 `loanAmount` 同餵兩卡。
- `src/utils/calculator.ts:calculateSellNow / calculateHoldAndRent`：`initialInvestment = property.purchasePrice − financial.loanAmount`、清償貸款 = `calculateRemainingPrincipal(financial.loanAmount, …)`。因此改預售頭期款會移動兩卡清償貸款與初始投入 → 污染（investigation #1/#3）。
- `src/components/forms/FinancialForm.tsx` 月供用 raw `data.loanAmount`（investigation #5）；ScenarioForm macro readout 存在但未回填房價年增率欄（investigation #4）。

### 3. 數值驗證（read-only node，對照 `calculateRemainingPrincipal` 等，scratch 已刪除）
- 攤還：原貸800/2.1%/30y → 已持有0/5/10年剩餘 = 800.00 / **699.05** / 586.94 萬；月供 29,971 元；equityBasis = 1000−800 = 200 萬。
- 三層範例（售價1300/N=10/股市6%/增值3%/月租3萬/空置5%/年成本2萬/V1）：SELL 淨現金 499.6 → 期末 894.8 萬；KEEP 房產淨值 1098.0 + 淨租金 231.4 → 期末 1329.4 萬；差額 +434.6 萬（財務傾向續抱）。

---

## 結論

1. **spec 完整且落地**：requirements 以 EARS 風格涵蓋 D-LOAN（甲案）、每個 D-FACTOR（公式/預設/可編輯/影響路徑）、三層 D-OUTPUT、全部 D-FIXES、全行透明度、資料來源誠實分層；design 給出攤還公式+worked example、因子模型、三層輸出數學（對帳到元）、連通矩陣、透明度層、重算/過期設計、測試策略、OPEN QUESTIONS。
2. **污染修復可證**：新模型兩卡只讀 loanModel 的 `remainingToday`/`remainingAtN`/`equityBasis`，只由原始購屋結構決定；記錄用頭期款不進攤還母數 → 污染路徑在結構上消失（design §2.3；對應反污染 unit/e2e 斷言）。
3. **誠實標示到位**：少子化/通膨/移轉棟數明確標示為「透過房價年增率與流動性折價入帳的透明假設，非擬合預測」；MCP 件數標示為「成交件數（流動性指標），非官方移轉棟數」。

## 建議（不實作）

- 先請 Jase 鎖定 8 項 OPEN QUESTIONS（尤其自住設算租金、維修%、出租所得稅預設、評分卡門檻、N 預設）再進實作。
- 實作時 FR-FIX-2 建議採「debounce 重算」（方案 A），徹底杜絕 stale 卡；若保留按鈕則必須顯示過期標示。
- 新增因子（維修費、出租所得稅）需同步擴充 `FinancialData` 欄位與 `calculateAnnualHoldingCosts`，並新增對應 `FormulaLine.id`，維持 anti-drift 透明度與 `tsc` 0-error 守衛。

---
**END OF REPORT**
