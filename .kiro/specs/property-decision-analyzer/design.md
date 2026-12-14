# 房產持有決策分析器 — 設計文件（Design）

**版本**: 2.1.0（MINOR：套用 8 項鎖定決策）
**對應需求**: `requirements.md` 2.1.0
**對應分支**: `end-wealth-redesign`（HEAD 57b4b42）
**治理**: PLANNING 產出，不修改 `src/`。本文件的試算數字已盡量以 read-only node 對照真實引擎公式（`calculateRemainingPrincipal` 等）。

---

## 0. 設計原則

1. **一個問題、一個已持有房屋貸款情境**：整個引擎只認得「一筆原始貸款 → 今日剩餘」，SELL 與 KEEP 共用它。
2. **期末財富（end-wealth）為對稱比較基準**：兩路都是「同一筆權益 N 年後值多少錢」。
3. **每個數字可手算（engine-sourced、anti-drift）**：顯示公式字串由引擎 local 內插，不另行重算。
4. **誠實分層**：MCP 真實 / 使用者假設 / 手調 what-if / 占位值，各有標籤。
5. **fail-closed / fail-toward-no-penalty**：資料不足時不懲罰、不丟錯。

---

## 1. 架構總覽

### 1.1 資料流（重新設計後）

```
使用者輸入
  ├─ 原始購屋結構（成屋：買價、自備款、原始銀行貸款、成數、鑑價｜預售屋：買價、頭期款、自備款、原始銀行貸款、成數、鑑價）
  ├─ 貸款條件（利率、年限、已持有年數/購入日期）
  ├─ KEEP 因子（出租租金、空置、管理費、維修%=1%現值、房屋稅、地價稅、保險、出租所得稅=預設開）
  ├─ 情境（N 預設5/範圍1-30、房價年增率、租金年增率、股市報酬率、成長率來源 manual/macro、通膨率=macro CPI 單一欄位[真正接線]）
  └─ 流動性設定（開關、折價上限）
            │
            ▼
   ┌─────────────────────────────────────────────┐
   │ loanModel: 原始購屋結構 → 今日剩餘貸款          │
   │   remainingToday = amortize(原貸,利率,年限,已持有)│
   │   equityBasis   = 買價 − 原貸                   │
   └─────────────────────────────────────────────┘
            │  （唯一貸款情境，餵進兩卡）
            ▼
   ┌───────────────┐        ┌───────────────┐
   │ SELL 引擎      │        │ KEEP 引擎      │
   │ 淨現金→股市複利 │        │ 租金+增值−成本−利息│
   └───────┬───────┘        └───────┬───────┘
           ▼                        ▼
      sellEndWealth            keepEndWealth
           └──────────┬─────────────┘
                      ▼
      ┌─────────────────────────────────┐
      │ 三層輸出                          │
      │  1 財務層：期末財富 + 差額         │
      │  2 風險評分卡：流動性燈號(+可選波動註記)│
      │  3 綜合建議：財務贏家即建議(紅燈僅加註)│
      └─────────────────────────────────┘
```

### 1.2 與現有程式碼的對應（重用 vs 改造）

| 既有 symbol（檔案） | 重新設計後角色 |
|---------------------|----------------|
| `calculateRemainingPrincipal`（calculator.ts） | **重用**，作為 loanModel 攤還核心 |
| `calculateSellNow` / `calculateHoldAndRent`（calculator.ts） | **改造**：移除 `financial.loanAmount = 新購解析`；改讀 loanModel 的 `remainingToday` 與 `equityBasis` |
| `sellEndWealth` / `holdEndWealth` / `decideRecommendation`（calculator.ts） | **重用**，作為財務層（第 1 層） |
| `resolveLoan` / `resolvePresaleFunding`（loanProgram.ts） | **改造語意**：僅用於「記錄原始購屋」預帶原貸金額，不再作為「新購驅動值」 |
| `resolveGrowthRates`（predictor.ts） | **重用**：SSOT 成長率來源（修 FR-FIX-3） |
| `resolveLiquidity` / `resolveLiquidityByType`（liquidity.ts） | **重用**：流動性折價 + 評分卡燈號來源 |
| `App.handleCalculate`（App.tsx） | **改造**：建立 loanModel；加入 recompute-on-change / stale 狀態（FR-FIX-2） |
| `FinancialForm`（FinancialForm.tsx） | **改造**：成屋/預售屋改為「原始購屋記錄」；月供單一來源（FR-FIX-4）；新增維修%/出租所得稅欄 |
| `ResultsPanel`（ResultsPanel.tsx） | **擴充**：三層輸出（財務層已有；新增評分卡與綜合建議區塊；新因子逐行明細） |

---

## 2. 貸款模型：原始購屋 → 今日剩餘貸款（D-LOAN，甲案）

### 2.1 公式

```
原貸 L0        = 使用者輸入「銀行貸款(當初)」（可由 成數×鑑價 預帶、可編輯）
remainingToday = calculateRemainingPrincipal(L0, 利率 r, 年限 term, 已持有 e)
             = L0 × [ (1+m)^(term·12) − (1+m)^(e·12) ] / [ (1+m)^(term·12) − 1 ]，m = r/100/12
equityBasis    = 買價(當初) − L0          ← 已持有房屋權益（＝當初實付頭期款）
remainingAtN   = calculateRemainingPrincipal(L0, r, term, e + N)   ← KEEP N 年後剩餘
```

- SELL 清償貸款 = `remainingToday`；KEEP N 年後清償 = `remainingAtN`。
- **兩卡 `initialInvestment = equityBasis`**（同一值，修掉污染）。
- 成屋/預售屋切換只影響「怎麼預帶 L0 與呈現原始資金結構」，不影響攤還與 equityBasis。

> **equityBasis single source of truth（定案，消除 oracle 歧義）**：
> `equityBasis = 買價(當初) − L0`（原始銀行貸款）是**唯一**驅動兩卡初始投入與期末財富/CAGR 的權益量；oracle（200 萬）依此。
> - 使用者輸入的「自備款(當初)」/「頭期款」為 **呈現/對帳用**，**不**參與 equityBasis 計算（即使使用者輸入值 ≠ 買價−L0，計算仍以 買價−L0 為準）。
> - **一致性檢查（誠實提示，不改計算）**：
>   - 成屋：若 `|買價 − (自備款 + L0)| > ε`（ε=0.5 萬）→ 在原始資金結構明細行顯示誠實提示「輸入的自備款與（買價 − 銀行貸款）不符，試算以 買價 − 銀行貸款 為權益基礎」。
>   - 預售屋：若 `|買價 − (頭期款 + 自備款 + L0)| > ε` → 同樣顯示誠實提示。
>   - 提示**只標示、不覆寫** equityBasis（避免使用者少打一位數就污染 oracle 關鍵量）。
> - 理由：equityBasis 若隨「使用者自行輸入的自備款」浮動，兩卡初始投入會與攤還母數脫鉤，重現本次要消滅的「不可對帳期末財富」bug 類型。固定 single source 可保證 SELL/KEEP 恆等式成立。

### 2.2 Worked example（已以 read-only node 對照 `calculateRemainingPrincipal` 驗證）

輸入：買價 1000 萬、原貸 L0 = 800 萬、利率 2.1%、年限 30 年。

| 已持有 e | 今日剩餘本金 remainingToday |
|----------|----------------------------|
| 0 年 | 800.00 萬 |
| 5 年 | **699.05 萬** |
| 10 年 | 586.94 萬 |

- 月供 = 29,971 元/月。
- equityBasis = 1000 − 800 = **200 萬**（原始頭期款，即兩卡初始投入）。

> 注意：task brief 的例子「買價1000/原貸800/利率2.1%/年限30/已持有5年」→ remaining ≈ **699.05 萬**（非更低值），因 2.1% 低利率下前 5 年本金償還有限。

### 2.3 污染修復證明

- 舊路徑：`financial.loanAmount = resolveLoan(買價 − 頭期款).loanAmount`，預售頭期款直接改寫兩卡的清償貸款與 `initialInvestment = 買價 − loanAmount`（= 預售 totalCashNow 721）。
- 新路徑：兩卡只讀 loanModel 的 `remainingToday`／`remainingAtN`／`equityBasis`，三者**只由原始購屋結構（L0、r、term、e）決定**。預售「頭期款」只進入「原始資金結構呈現」，**不**進入攤還母數、**不**改寫 equityBasis。
- 因此改任何新購式輸入都不可能移動兩卡的清償貸款／初始投入 → 污染路徑在結構上消失（對應 FR-FIX-1、investigation #1/#3）。

### 2.4 邊界守衛（無 NaN/Infinity）
- `L0 ≤ 0` 或 `term ≤ 0` → remaining = 0。
- `e ≥ term` → remaining = 0（已清償）。
- `m = 0`（零利率）→ 線性攤還 `L0 × (1 − elapsedMonths/totalMonths)`。
- `equityBasis` 可為負（原貸 > 買價，罕見）→ 年化/CAGR sentinel 守衛回 `—`（NFR-3）。

---

## 3. 完整因子模型（D-FACTORS）

每個因子：**公式 / 預設 / 可編輯 / 路徑 / 試算**。金額單位「萬元」，除非標明。

### 3.1 KEEP 側（年成本與收入）

> KEEP 年持有成本（重用 `calculateAnnualHoldingCosts` 並**擴充維修費**）：
> `annualHoldingCosts = 管理費×12/1e4 + 房屋稅/1e4 + 地價稅/1e4 + 保險/1e4 + 維修費`
> 新增 `維修費 = 房屋今日現值 × 維修%/100`（決策 #2：預設 **1%/年、基數為今日現值**，system suggests / user-editable）。
> KEEP **僅出租（RENT-OUT）情境**（決策 #1）：不建模自住設算租金。

| 因子 | 公式 | 預設 | 可編輯 | 路徑 | 試算（例） |
|------|------|------|--------|------|-----------|
| 租金收入（出租） | `有效年租 = 月租×12×(1−空置%)`；逐年乘 `(1+租金年增率)` | 市場均租預帶 | 是 | KEEP | 月租3萬、空置5% → 首年 34.2 萬 |
| 空置率 | 乘入有效年租 | 5% | 是 | KEEP | — |
| 管理費 | `月費×12/1e4` | 坪數×100 元/月 | 是 | KEEP | 40 坪 → 4000 元/月 → 0.48 萬/年 |
| 維修/修繕（新增） | `今日現值 × 維修%/100` | **1%/年（基數=今日現值）** | 是 | KEEP | 現值1300 × 1% = 13.0 萬/年 |
| 房屋稅 | `年額/1e4` | 買價×0.1% | 是 | KEEP | 買價1000 → 1 萬/年 |
| 地價稅 | `年額/1e4` | 買價×0.05% | 是 | KEEP | 買價1000 → 0.5 萬/年 |
| 保險 | `年額/1e4` | 3000 元/年 | 是 | KEEP | 0.3 萬/年 |
| 出租所得稅（新增） | `有效年租 × 邊際稅率 × 課稅比例` | **預設開啟（on）**，系統預帶稅率/比例 | 是（可關/改率） | KEEP | 34.2 × 5% × 1 ≈ 1.71 萬/年（預設開啟） |
| 房貸利息 | 攤還表逐年利息（§2） | — | 由貸款參數 | KEEP | 見 `yearlyNetRentalCF` |
| 房價增值 | `今日售價 × (1+房價年增率)^N` | 年增率預帶/手調（macro 時含通膨 CPI，決策 #8） | 是 | KEEP | 1300 × 1.03^10 = 1747.1 |

> **維修費預設變更備註（供 design-review）**：鎖定後維修預設由原「0.5%/年」改為「1%/年（今日現值）」。§4.1 的完整 worked example 使用的年持有成本假設（2 萬）為刻意固定的範例值（非套用 1% 預設），兩個 oracle（SELL 894.8 / KEEP 1329.4）據此保留；若實作以 1% 現值預設計維修（1300×1%=13 萬/年），該範例的 KEEP 淨租金會較低，屬預期行為，非回歸。

- **逐年淨租金現金流**（重用 `yearlyNetRentalCF`）：`CF_y = 有效年租_y − 年持有成本(含維修) − 第 y 年利息`。
- KEEP 期末財富：
  - V1（名目，預設）：`keepEndWealth = equityBasis + holdAndRent.totalReturn`（＝ `propertyNetAtN + Σ名目淨租金`）。
  - V2（再投資）：`propertyNetAtN + Σ_y CF_y × (1+股市%)^(N−y)`。

### 3.2 SELL 側

| 因子 | 公式 | 試算（售價1300、remain5=699.05、持有5–10y 15%稅） |
|------|------|--------|
| 售價 | 今日售價 basis（user>MCP>growth） | 1300 |
| 交易成本 | `售價×(4%+0.1%)+3` | 1300×4.1%+3 = 56.3 |
| 清償貸款 | `remainingToday`（§2） | 699.05 |
| 房地合一稅 | `max(售價−買價,0)×稅率` | max(1300−1000,0)×15% = 45.0 |
| 淨現金 | `售價−交易−清償−稅` | 1300−56.3−699.05−45 = **499.6** |
| → 股市報酬 | `淨現金×(1+股市%)^N` | 499.6 × 1.06^10 = **894.8** |

### 3.3 總體/市場因子 → 房價增值率 & 流動性折價（誠實：透明假設，非擬合預測）

**少子化 / 通膨 / 薪資 → 房價年增率**（macro 模式；`predictor.ts` 手調線性 what-if）：
```
房價年增率 = β0 + β1·CPI + β2·薪資成長 + β3·人口成長
           = 2.5 + 0.8·CPI + 1.2·薪資 + 0.3·人口   （係數為手調常數，非擬合）
租金年增率 = γ0 + γ1·CPI + γ2·薪資 + γ3·房價年增率 = 1.5 + 0.6·CPI + 0.8·薪資 + 0.2·房價
```
- 例：CPI 2.0、薪資 2.5、人口 −0.3 → 房價 = 2.5+1.6+3.0−0.09 = **7.01%/年**（即 investigation 中觀察到的 macro 7%）。
- 少子化 = 人口成長為負 → 透過 β3 壓低房價年增率；通膨 = CPI → 透過 β1 推升。
- **誠實**：係數是手調旋鈕，輸出為「情境假設 / what-if」，UI 必掛此標籤（FR-F16、FR-T3）。係數重新擬合屬 Phase 2（out-of-scope）。

**通膨（inflation）真正接線（決策 #8，CRITICAL）**：
- 畫面上**只有一個** CPI/通膨來源：`MacroAssumptionsEditor.cpiGrowthRate`（既有、真正驅動 `resolveGrowthRates(macro)`）。它即「通膨率」的 single source of truth。
- 因此調整通膨率（= macro CPI）→ `β1·CPI`（房價）與 `γ1·CPI`（租金）改變 → 房價/租金年增率改變 → SELL 未來售價、KEEP 未來售價與租金、期末財富皆隨之改變（**非 inert**）。
- 實作連接點：`resolveGrowthRates(predictor.ts:206)` 的 macro 分支讀 `macro.cpiGrowthRate`；此即通膨接線點，無需另拉欄位。

> **單一 CPI 來源的具體欄位處置（決策 #8 定案 — 方案 A，實作必依此，消除「兩個 CPI 欄位並存」歧義）**：
> 1. **移除** `ScenarioForm.inflationRate` 畫面欄位（ScenarioForm.tsx:282 目前標「僅供參考，未直接進入試算」的那個 inert 欄位）。
> 2. **移除** `ScenarioData.inflationRate` 型別欄位；同步清掉所有帶 `inflationRate: n` 的測試 fixture 與情境按鈕 preset（如 `ResultsPanel.correctness.test.tsx`、`ScenarioForm.tsx` 情境按鈕）。此為實作期必做的型別/fixture 清理，非本文件 docs 改動。
> 3. 通膨/CPI **唯一**由 `MacroAssumptionsEditor.cpiGrowthRate` 呈現與輸入。
> 4. **manual 成長模式**下該 slider 標示「僅於 macro 成長模式生效」且**不**覆寫使用者手填的 manual 房價/租金年增率（manual 模式通膨對該兩值不生效，誠實揭露，符合 FR-T2 不偽裝精神）。
> 5. UI 標籤：由舊「inflationRate 僅供參考 / informational only」改為「情境假設 / what-if（macro 模式透過 CPI→房價/租金成長進入試算）」。
>
> **接線斷言（§8 測試必含）**：(a) 畫面只有一個 CPI/通膨來源（移除後 `inflationRate` 欄位與型別皆不存在）；(b) macro 模式下改 `cpiGrowthRate` → 房價年增率、租金年增率、SELL/KEEP 期末財富**嚴格變動**（非 inert）；(c) manual 模式下改 `cpiGrowthRate` → 手填 manual 房價/租金年增率**不變**（誠實不生效）。
>
> 備註：方案 B（保留 ScenarioForm 單一欄雙向 bind 到 `cpiGrowthRate`、刪除 MacroAssumptionsEditor 的重複 slider）為同等可行的替代，但本案鎖定方案 A（移除 ScenarioForm 的 inert 欄位，CPI 統一落在既有 MacroAssumptionsEditor），避免跨元件雙向綁定的額外狀態同步。

**移轉棟數/成交件數 → 流動性折價**（`liquidity.ts`；FUNRAISE 實價登錄件數）：
```
score       = 選定區成交件數在同城各區的百分位（0..1；ties 取較低 rank；資料不足→null）
discountPct = enabled && score!=null ? maxDiscountPct×(1−score) : 0   （預設 maxDiscountPct=5%）
毛售價      = 售價 basis × (1 − discountPct/100)   ← 於交易成本與稅之前
```
- 例：某區 score=0.2 → 折價 5%×0.8 = 4%；毛售價 ×0.96。
- **折價 vs 燈號分工**：連續 `score` 百分位驅動**折價金額**（上式，不變）；§4.2 的流動性**燈號**（綠/黃/紅）另以「同城各區的三等分（thirds）」判定（決策 #4，見 §4.2）。兩者同源於 `score`，但燈號用三段離散門檻。
  - **no-signal 語意刻意不同**：`computeLiquidityScore` 在 `N<=1` 與 `uniform(max===min)` 兩種資料不足情況回傳 `score=1.0`（fail-toward-no-penalty，供折價用 → 折價 0%，不懲罰）。**燈號不得沿用此 1.0 判綠**；燈號端對 `score=null`、`cityDistrictN<=1`、`uniform` 一律**歸紅並標「資料不足」**（§4.2）。此為決策 #4「資料不足亦歸紅」與誠實標示的要求。

> **no-signal 必須由引擎顯式攜帶旗標（型別/引擎變更，決策 #4 可實作性定案；修 design-review F-1）**：
>
> **問題**：三種 no-signal 中，`score===null` 與 `cityDistrictN<=1` 可由現有 `LiquidityResolved` 推得，但 **`uniform(max===min)` 無法**——uniform 時 `computeLiquidityScore` 回 `1.0`，與「選定區為真·最高百分位」的合法 `score=1.0` 完全無法區分。現行 `LiquidityResolved` 只暴露 `score / discountPct / discountFactor / transactionCount / cityDistrictN / transactionYear / applied / countsBasis / basisLabel`，**沒有** counts 原始陣列、**也沒有** uniform/no-signal 旗標，故評分卡端無從得知「全城各區件數相同（必紅）」。若不補旗標，自然實作會把 uniform 的資料稀疏城市以 `score=1.0` 畫成綠燈——正是決策 #4 禁止的「偽裝成容易脫手」。
>
> **定案（實作必依此；本文件僅規格，不改 `src/`）**：於 `LiquidityResolved` 新增單一判別旗標：
> ```ts
> // src/types/index.ts — LiquidityResolved 新增欄位
> /**
>  * no-signal（資料不足/無信號）旗標（決策 #4）。
>  * true ⟺ score===null || cityDistrictN<=1 || uniform(max===min)。
>  * 燈號端一律據此歸紅；折價端不受影響（仍 fail-toward-no-penalty）。
>  */
> noSignal: boolean
> ```
> 設定點**必須**在 **counts 仍在 scope 的地方**（唯一能知道 `max===min` 之處）：
> - `resolveLiquidity`（liquidity.ts）：城市不在快取的 early-return 分支 `noSignal: true`；主回傳處以 `counts` 計 `const uniform = cityDistrictN >= 1 && Math.max(...counts) === Math.min(...counts)`，`noSignal = score === null || cityDistrictN <= 1 || uniform`。
> - `resolveLiquidityByType.fromCounts`（liquidity.ts）：`values` 即 counts，同式計 `uniform`/`noSignal`；`noSignal()` 基底結果 `noSignal: true`。
>
> **燈號端只讀 `resolved.noSignal`**（§4.2），**不得**自行從 `score` 的數值大小反推 uniform（因 `score=1.0` 二義）。
> 連通矩陣（§5）與測試（§8）同步記錄此欄位。
- 件數以 `main_use`（型別化）+ `transaction_year_range`（成交年，非完工年）查詢；型別化不足 → 回退不分類型全城件數並標示「流動性以不分類型件數估算」。
- **誠實**：件數是「成交件數（流動性指標）」，非官方移轉棟數、非預測。

### 3.4 難量化因子（決策 #5：IGNORE，不實作）
- **決策 #5（已鎖定）**：房東心力、資金彈性（作為獨立評分項）、個人規劃 → **完全不實作**（無註記、無 toggle、無評分）。
- **波動（股市 vs 房產穩定）**：**可選**。僅在實作成本極低（trivial）時加入一則唯讀註記；否則省略。
- 評分卡因此只剩「流動性燈號」為核心（§4.2）。

---

## 4. 三層輸出設計（D-OUTPUT）

### 4.1 第 1 層 — 財務層期末財富（對帳到元）

**SELL**（`sellEndWealth`，重用）：
```
sellEndWealth = netProceeds × (1 + 股市%/100)^N
恆等式：sellEndWealth === equityBasis + sellNow.totalReturn
```
**KEEP**（`holdEndWealth`，重用）：
```
propertyNetAtN = futureSellingPrice − futureTxCost − futureTax − remainingAtN
V1: keepEndWealth = equityBasis + holdAndRent.totalReturn = propertyNetAtN + Σ名目淨租金
V2: keepEndWealth = propertyNetAtN + Σ CF_y×(1+股市%)^(N−y)
```

**完整 worked example**（買價1000/原貸800/2.1%/30y/已持有5年；售價1300；N=10；股市6%；房價增值3%；月租3萬、空置5%、年持有成本2萬；V1；已以 node 對照引擎公式）：

| 項目 | SELL | KEEP |
|------|------|------|
| 今日售價 | 1300 | — |
| 清償貸款（§2） | 699.05（今日剩餘） | — |
| 交易成本 | 56.3 | 未來 futTx（見下） |
| 房地合一稅 | 45.0 | 未來 futTax |
| 淨現金 | 499.6 | — |
| N 年後房產淨值 propertyNetAtN | — | futPrice 1747.1 − futTx − futTax − remainingAtN 462.4 = **1098.0** |
| N 年淨租金（名目） | — | 租金 374.5 − 利息 123.0 − 持有成本 20 = **231.4**（含持有成本已入；中間值為顯示四捨五入，精確為 231.5，不影響 headline） |
| **期末總財富** | 499.6 × 1.06^10 = **894.8** | 1098.0 + 231.4 = **1329.4** |
| **差額** | — | KEEP − SELL = **+434.6 萬（財務傾向續抱）** |

> **中間值四捨五入備註**：淨租金組件「374.5 − 123.0 − 20」精確為 231.5，表中 231.4 為顯示四捨五入；headline KEEP **1329.4** 與差額 **+434.6** 由引擎全精度計算，不受此顯示捨入影響。實作者**無需**逐位對齊 231.4，只需保證 headline 與 brief oracle（SELL 894.8 / KEEP 1329.4 / 差額 +434.6）一致。
>
> 對帳規則：UI 顯示的 `期末總財富` 行 formula 以引擎 local（netProceeds、propertyNetAtN、淨租金）內插，使用者可逐項相加還原到 headline；SELL 恆等式與 KEEP V1 恆等式保證「初始投入 + 自身 totalReturn === 期末財富」（已存在於 calculator.ts 註解與 `sellEndWealth`/`holdEndWealth` 實作）。
>
> **房地合一稅率備註（NIT-2，供實作者，不影響 oracle）**：此 worked example 為手搭說明值，持有 5+10=15 年時套用 **15% 作為示意稅率**以導出 pinned oracle（propertyNetAtN 1098.0 → KEEP 1329.4）。**真實引擎** `getCapitalGainsTaxRate(15)` 落在 **>10 年級距 = 10%**。示意的 15% 僅為範例教學用；實作者請以引擎實際級距（15 年→10%）為準，勿把示意稅率誤認為引擎級距。headline oracle 由引擎全精度計算（§4.1 已載明無需逐位對齊中間值），此備註不改變任何 pinned oracle。

### 4.2 第 2 層 — 風險評分卡（不金錢化；最小化）

評分卡**最小化**（決策 #5）：核心只有流動性燈號；波動註記可選（trivial 才做）。

| 評分項 | 來源 | 綠 | 黃 | 紅 |
|--------|------|----|----|----|
| 流動性/脫手難易（核心） | `liquidity.score` 百分位 → **同城各區三等分** | 前 1/3（top third，容易脫手）且非 no-signal | 中間 1/3（middle third） | 後 1/3（bottom third）**或 no-signal 資料不足**（score=null / cityDistrictN≤1 / uniform） |
| 股市 vs 房產波動（**可選**，trivial 才做） | 股市報酬率設定 + 定性唯讀註記 | — | — | — |

**流動性燈號門檻（決策 #4，已鎖定）** — 具名常數、single source of truth：
```
令 cityDistrictN = 同城有件數資料之區數
   rank = 選定區由少到多的名次（0-based，ties 取較低 rank）
   pctl = rank / max(cityDistrictN−1, 1)        // 0..1，與折價所用 score 同源

no-signal（資料不足/無信號）—— 由引擎顯式旗標 resolved.noSignal 攜帶（見 §3.3）：
   resolved.noSignal === true
     ⟺ score === null                （選定區不在集合）
        OR cityDistrictN <= 1          （singleton/空集合）
        OR uniform(max === min)        （全城各區件數相同，無法分出高低）
   —— uniform 僅在 counts 仍在 scope 的引擎端可知，故必須由 noSignal 旗標帶出，
      燈號端不可從 score 數值反推（score=1.0 對「真·最高」與「uniform/singleton」二義）。

燈號（燈號端只讀 resolved.noSignal 與 pctl，不自行判 uniform）：
  紅：resolved.noSignal === true  OR  pctl < 1/3
  黃：!noSignal  且  1/3 ≤ pctl < 2/3
  綠：!noSignal  且  pctl ≥ 2/3
```
- 以「同城（same city）」為比較母體（非跨城）。
- **燈號與折價雖同源於 `score`，但 no-signal 語意各自正確、不得共用**：
  - **折價**沿用 `computeLiquidityScore` 的 fail-toward-no-penalty（`N<=1` 或 `uniform` → `score=1.0` → 折價 0%，不懲罰變現）。
  - **燈號**則對 no-signal **保守歸紅並標示「資料不足」**；**明文禁止**把折價用的 `score=1.0`（no-signal）當成 `pctl=1.0` 判成綠燈。資料稀疏/無信號城市不得偽裝成「容易脫手」（違反誠實標示與決策 #4「資料不足亦歸紅」）。
- 實作提示：燈號端**只依賴 `resolved.noSignal`**（§3.3 定義，於 `resolveLiquidity`/`resolveLiquidityByType.fromCounts` 的 counts-in-scope 處計算），不得只看 `score` 的數值大小；`score=1.0` 在 UI 端無法區分「真·最高百分位」與「uniform/singleton 的 no-signal 回退值」，故 uniform 偵測必須在引擎端完成並經 `noSignal` 旗標傳遞。
- **已移除**：資金彈性、當房東心力評分項（決策 #5）。
- 評分卡以燈號/徽章呈現，**不**併入金額（FR-O6）。

### 4.3 第 3 層 — 綜合建議決策規則

**決策 #7（已鎖定）：財務期末財富贏家即為建議；流動性紅燈不翻轉，只加 WARNING。**
```
diff = keepEndWealth − sellEndWealth          （萬元；重用 decideRecommendation）
主結論（財務贏家 = 建議）：
  diff >  NEUTRAL_BAND_WAN  → 建議「傾向續抱」
  diff < −NEUTRAL_BAND_WAN  → 建議「傾向賣」
  |diff| ≤ NEUTRAL_BAND_WAN → 「兩者接近」（財務上無顯著差別）
任一 endWealth 非有限 → neutral（fail toward 不下強烈建議）
保留既有絕對中性區間常數 NEUTRAL_BAND_WAN（若 calculator.ts 已定義）。

流動性燈號 = 加註，不翻轉（NOT override）：
  - 建議「傾向賣」且流動性紅燈 → 主建議「傾向賣」不變，旁顯明確 WARNING：
      「⚠️ 脫手不易（流動性紅燈，同城後 1/3），實際變現時間/折價風險高」
  - 建議「傾向賣」且流動性黃燈 → 輕度 caveat（可選）。
  - 「兩者接近」→ 可引用流動性燈號作為軟性傾向說明，但不產生強制結論。
```
- 最終輸出一段**理由敘述**，同時引用財務差額與流動性燈號（FR-O7/O8），非單一冷數字。
- **紅燈絕不覆寫財務贏家**（決策 #7）；WARNING 與主建議並列呈現。

---

## 5. INPUT → OUTPUT 連通矩陣（每個畫面輸入都可追蹤到輸出，無靜默 inert）

| 輸入（畫面欄位） | 經過哪個函數 | 驅動哪些輸出 |
|------------------|--------------|--------------|
| 買價(當初) | loanModel.equityBasis；房地合一稅基 | 兩卡初始投入、稅、期末財富 |
| 銀行貸款(當初) L0 | `calculateRemainingPrincipal` | 兩卡清償貸款、利息、equityBasis、期末財富 |
| 自備款(當初)（使用者輸入） | 呈現/對帳用；**不**進 equityBasis（equityBasis 固定 = 買價 − L0）；觸發一致性檢查 `|買價 −(自備款+L0)|>ε` | 原始資金結構明細行 + 不符時誠實提示 |
| 頭期款（預售，使用者輸入，記錄用） | 原始資金結構呈現（不進攤還、不進 equityBasis）；觸發一致性檢查 `|買價 −(頭期款+自備款+L0)|>ε` | 僅「原始購屋資金結構」明細行（誠實標示）+ 不符時誠實提示 |
| 利率 / 年限 / 已持有年數 | `calculateRemainingPrincipal` | 兩卡清償貸款、利息、月供 |
| 成數 LTV / 鑑價比例 | `resolveLoan`（僅預帶 L0） | 預帶的「銀行貸款(當初)」建議值 + 鑑價基準明細行 |
| 今日售價（user/MCP/growth） | `resolveExpectedSellingPrice` | SELL 售價、KEEP 未來售價 |
| 房價年增率（manual/macro） | `resolveGrowthRates` → KEEP | KEEP 未來售價、期末財富；macro 時欄位顯示模型值（FR-FIX-3） |
| 租金年增率 | KEEP 逐年租金 | KEEP 租金、淨租金 CF |
| 股市報酬率 | `sellEndWealth` / KEEP V2 | SELL 期末財富（opportunity cost）、V2 再投資 |
| 空置率/管理費/維修%/房屋稅/地價稅/保險/出租所得稅 | `calculateAnnualHoldingCosts`(擴充)/租金 | KEEP 年成本、淨租金、期末財富 |
| 流動性開關/折價上限 | `resolveLiquidity(ByType)` | 兩卡毛售價折價、評分卡流動性燈號 |
| 流動性 no-signal 旗標 `resolved.noSignal`（新增；於 counts-in-scope 處計算 = `score===null \|\| cityDistrictN<=1 \|\| max===min`，決策 #4/F-1） | `resolveLiquidity` / `resolveLiquidityByType.fromCounts` | 評分卡流動性燈號：`noSignal===true → 紅「資料不足」`（燈號端唯一的 uniform/no-signal 判據，不從 `score` 反推） |
| 房屋類型 main_use | `resolveLiquidityByType` | 型別化件數 → 流動性折價、評分卡 |
| N（持有年數；預設 5、範圍 1–30，決策 #6） | 全引擎 | 兩卡期末財富、年化、差額、建議 |
| idleCashConvention V1/V2 | `holdEndWealth` | KEEP 期末財富 |
| 通膨率（**唯一欄位** = `MacroAssumptionsEditor.cpiGrowthRate`，決策 #8；舊 `ScenarioForm.inflationRate` 已移除） | `resolveGrowthRates`(macro) 讀 `macro.cpiGrowthRate` | macro 模式房價/租金年增率 → SELL/KEEP 未來售價、KEEP 租金、兩卡期末財富。**非 inert**；標籤「what-if（macro 模式透過 CPI→成長進入試算）」。manual 模式標「僅於 macro 生效」且不覆寫 manual 年增率 |
| 綜所稅邊際稅率（新增，出租所得稅預設開啟） | KEEP 出租所得稅 | KEEP 年成本（預設開啟，可關/改率） |

---

## 6. 透明度層（engine-sourced、anti-drift）涵蓋所有新因子

- 重用 `FormulaLine` / `CardBreakdown` 機制：每行 `value` 與 `formula` 字串的數字同取自引擎 local，不另算（既有契約）。
- 新增/擴充的逐行明細（新 `FormulaLine.id`）：
  - `loan.remainingToday`：`原貸 L0 依已持有 e 年攤還 → remainingToday`
  - `loan.equityBasis`：`買價 − 原貸 L0 = equityBasis`
  - `keep.maintenance`：`現值 × 維修%/100 = 維修費/年`
  - `keep.rentalIncomeTax`：`有效年租 × 邊際稅率 × 課稅比例 = 出租所得稅/年`（開啟時才 push）
  - `property.originalFunding`：原始購屋資金結構（成屋/預售屋呈現，誠實標示「記錄用、不進攤還」）
- 既有行（售價、交易成本、清償、稅、淨收入、利息/本金拆行、期末財富/CAGR、流動性折價、macro 註記）一律保留（FR-FIX-5 不回歸）。
- `tsc -b` 0 error 作為 telemetry 完整性守衛（NFR-4）。

---

## 7. Recompute-on-change / 過期狀態 & 成長率來源顯示

### 7.1 FR-FIX-2 重算或過期標示
- 設計選項（實作擇一；建議 A）：
  - **A（建議）debounce 重算**：以 `useEffect` 監看所有引擎輸入，debounce（~300ms）後呼叫 `calculateAnalysis`，結果卡永遠對應當前輸入。優點：杜絕 stale；缺點：MCP 相依值需確保已 resolved（沿用現有 `effectiveLiquidity` 已就緒才用的 pattern）。
  - **B 明確過期旗標**：保留「開始分析」按鈕，但輸入變更後將 `result` 標為 `stale`，結果卡顯示「⚠️ 輸入已變更，請重新分析」並視覺弱化，直到重新點擊。
- 任一方案都必須保證：**表單顯示值與結果卡的貸款基礎永不並存不一致**（修 investigation #2）。

### 7.2 FR-FIX-3 成長率來源顯示
- `growthMode === 'macro'` 時：房價年增率欄位顯示 `resolveGrowthRates(macro)` 推得值（或停用手動欄 + 「由模型推導」徽章）。ScenarioForm 已有 `resolvedGrowth` readout；需把**同一值回填/覆蓋顯示欄位**，杜絕 −2% 欄位與 7% 引擎值矛盾。

### 7.3 FR-FIX-4 月供單一來源
- FinancialForm「預估月供」改讀 `displayResolved.loanAmount / blendedRate`（program 模式），與貸款金額欄一致（目前用 raw `data.loanAmount`）。

---

## 8. 測試策略（實作後由 unit + e2e 證明；QA 留在機器上）

### 8.1 Unit（vitest；重用既有測試骨架）
- **攤還正確性**：`calculateRemainingPrincipal(800,2.1,30,5) ≈ 699.05`；`e=0 → 800`；`e≥term → 0`；`m=0` 線性；負/0 無 NaN/Infinity。
- **equityBasis**：`買價 − 原貸`，兩卡相同；與任何「記錄用頭期款/自備款」無關（**反污染斷言**：改預售頭期款或自備款，兩卡清償貸款/初始投入/equityBasis 不變）。**一致性提示斷言**：輸入自備款 ≠ 買價−L0（超過 ε）→ 顯示誠實提示，但 equityBasis 與兩卡期末財富維持以 買價−L0 計算（不被使用者輸入污染）。
- **每因子效果**：維修%↑ → KEEP 年成本↑、期末財富↓；空置率↑ → 淨租金↓；出租所得稅開啟 → KEEP↓；房價年增率↑ → KEEP 未來售價↑；股市%↑ → SELL 期末財富↑。
- **期末財富對帳（兩路徑）**：`sellEndWealth === equityBasis + sellNow.totalReturn`；`keepEndWealth(V1) === equityBasis + holdAndRent.totalReturn`；逐行相加還原 headline。
- **建議規則**：diff 跨越 ±`NEUTRAL_BAND_WAN` 的三態；非有限 → neutral。
- **流動性**：百分位、ties、資料不足 null → 折價 0；型別化回退標籤。
- **成長率 SSOT**：manual 逐字；macro 由模型推得且 source 標示。
- **通膨接線（決策 #8）**：畫面僅一個 CPI 來源（`cpiGrowthRate`，`inflationRate` 欄位/型別已移除）；macro 模式改 `cpiGrowthRate` → 房價/租金年增率與 SELL/KEEP 期末財富嚴格變動；manual 模式改 `cpiGrowthRate` → 手填年增率不變（誠實不生效）。
- **流動性 no-signal 旗標（決策 #4 / F-1）**：`resolveLiquidity` 與 `resolveLiquidityByType.fromCounts` 在 `score=null`、`cityDistrictN<=1`、`uniform(max===min)` 三種情況皆回 `resolved.noSignal===true`；其餘情況 `false`。**關鍵 uniform 斷言**：uniform counts（如 `[7,7,7]`）→ `resolved.noSignal===true`（即使 `score===1.0`）**且** `discountPct===0`（折價端仍 fail-toward-no-penalty）。燈號端據 `noSignal` 判紅，不得因 `score=1.0` 判綠。
- **無 NaN/Infinity**：年化/CAGR sentinel → `—`。

### 8.2 元件/整合（@testing-library/react）
- 評分卡渲染：各燈號門檻 → 綠/黃/紅正確；**燈號端僅讀 `resolved.noSignal`**：`noSignal===true`（null/singleton/uniform）→ 紅並標「資料不足」（即使 `score===1.0`）；`noSignal===false` 時才依 `pctl` 三等分（決策 #4 / F-1）。
- 通膨單一來源：畫面不存在 `ScenarioForm.inflationRate` 欄位（已移除）；唯一 CPI 輸入為 `MacroAssumptionsEditor.cpiGrowthRate`（決策 #8）。
- 綜合建議：財務贏家 × 評分卡 → 正確敘述與加註。
- 連通性：改每個畫面輸入 → 對應輸出變動（連通矩陣逐列）；inert 欄位有誠實標籤。
- FR-FIX-3：macro 模式欄位顯示模型值，不顯示矛盾手動值。
- FR-FIX-4：月供 = 解析後 loanAmount 推得。

### 8.3 E2E（Playwright）
- 反污染端到端：記錄原始購屋（成屋/預售屋）→ 改「頭期款（記錄用）」→ 兩卡清償貸款/初始投入不變。
- 重算/過期：改輸入 → 結果卡重算（A）或顯示「輸入已變更，請重新分析」（B）。
- 三層輸出齊備且 headline 可由逐行明細手算對帳。
- MCP 不可用 → graceful（折價 0%、不 crash）。

---

## 9. LOCKED DECISIONS（已鎖定，取代原 OPEN QUESTIONS；同 requirements §10）

> 2026-10-18 Human 鎖定；以下為設計定案。

1. **自住設算租金**：不支援（§0、§3.1）。KEEP 僅出租情境。
2. **維修%/年**：預設 **1%/年、基數=今日現值**，可編輯（§3.1）。
3. **出租所得稅**：**預設開啟**，系統預帶稅率/比例，可關/改率（§3.1、§5）。
4. **流動性燈號門檻**：**同城各區三等分** —— 前 1/3 綠、中間 1/3 黃、後 1/3 紅（§4.2）。
5. **難量化因子**：IGNORE，不實作；評分卡只剩流動性（+可選波動註記）（§3.4、§4.2）。
6. **N 預設/範圍**：預設 5、範圍 1–30、可編輯（§1.1、§5）。
7. **綜合建議規則**：財務贏家即建議；紅燈不翻轉，只加 WARNING；保留 `NEUTRAL_BAND_WAN`（§4.3）。
8. **通膨率**：真正接線——**單一來源 = `MacroAssumptionsEditor.cpiGrowthRate`**（方案 A：移除 `ScenarioForm.inflationRate` 欄位與型別）；調整即改變房價/租金成長與結果；manual 模式標「僅於 macro 生效」；標籤改為 what-if（§3.3、§5）。

### 9.1 design-review 已覆核的鎖定衝突點（iteration 2 收斂）
- **維修預設 0.5%→1% 現值**：§4.1 完整 worked example 的持有成本假設（2 萬/年）是固定範例值、未套 1% 現值預設；oracle（SELL 894.8 / KEEP 1329.4）據此保留。§3.1 備註已標示「範例固定值 ≠ 1% 現值預設」區隔。**（review PASS）**
- **通膨單一來源（決策 #8，原 MEDIUM → 已定案）**：採**方案 A**——移除 `ScenarioForm.inflationRate` 欄位與 `ScenarioData.inflationRate` 型別，CPI/通膨唯一落在 `MacroAssumptionsEditor.cpiGrowthRate`；manual 模式標「僅於 macro 生效」且不覆寫手填年增率；fixture 同步清理（§3.3）。接線斷言已入 §8。
- **流動性燈號 no-signal（決策 #4，原 MEDIUM → 已定案）**：燈號對 `score=null`／`cityDistrictN<=1`／`uniform(max===min)` 一律歸紅並標「資料不足」，明文禁止沿用折價的 `score=1.0` 判綠（§3.3、§4.2）。
- **流動性 no-signal 可實作性（F-1，iteration 2 MEDIUM → 已定案）**：原燈號規則要求偵測 `uniform(max===min)`，但現行 `LiquidityResolved` 無 counts 陣列、無 uniform 旗標，uniform 會塌縮為 `score=1.0` 與「真·最高百分位」二義，評分卡無從分辨。**定案**：於 `LiquidityResolved` 新增 `noSignal: boolean`（= `score===null || cityDistrictN<=1 || max===min`），於 `resolveLiquidity` 與 `resolveLiquidityByType.fromCounts` 等 counts 仍在 scope 處設定；燈號端只讀此旗標（§3.3、§4.2、§5、§8）。此為型別/引擎變更規格，實作期落實，本文件不改 `src/`。
- **equityBasis vs 使用者輸入自備款（原 MEDIUM → 已定案）**：`equityBasis = 買價 − L0` 為唯一 single source（oracle 依此）；使用者輸入自備款/頭期款為呈現/對帳用、不進計算；不一致時顯示誠實提示但不覆寫 equityBasis（§2.1、§5、requirements §2）。
- **流動性 score 連續值 vs 燈號三等分**：折價用連續百分位、燈號用三等分，兩者同源但離散化與 no-signal 語意各自正確（折價 fail-toward-no-penalty；燈號 no-signal 歸紅）（§3.3、§4.2）。**（review PASS）**

---

**END OF DESIGN**
