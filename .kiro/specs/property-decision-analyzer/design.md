# 設計文件 — 房產決策分析器重新設計（Property Decision Analyzer Redesign）

**文件版本**：Spec v3（六項鎖定決策 LOCKED；供實作與獨立審核）
**日期**：2026-10-05（v3 更新：鎖定 D1–D6）
**對應程式分支**：`end-wealth-redesign`（本 worktree）
**對應需求**：`requirements.md`（本目錄，v3）

> **v3 變更摘要**：將 v2 Draft §9 的六個 OPEN QUESTION 鎖定為 D1–D6（見各節 **【Dx 鎖定】** 標記）。本次僅更新 spec，**未**改動 app 原始碼；逐項變更對照見 `.agents/tasks/spec-update-changelog.md`。

---

## 0. 設計總綱

本次重新設計把 app 的 headline 從「報酬額（totalReturn）比較」升級為 **期末總財富（end-wealth）對稱比較（Option D）**，以根除「房子＋股票 vs 只有房子」的不公平（requirements §6.1）。核心精神：

> 兩條路都從**同一筆起始資金（頭期款）**出發，問**「N 年後各自擁有多少錢」**。這是最可手算、最自然對稱的框架。

保留 `transparency-connectivity` / `design-addendum` 已正確的部分（流動性折價、利息/本金拆分、逐行透明度、macro SSOT、`transaction_year_range` 件數、誠實標示、年化前向視野、NaN sentinel），**替換**被污染的建議邏輯，並**新增**六項鎖定決策（D1–D6）：

| 決策 | 一句話 | 主要編碼位置 |
|------|--------|--------------|
| **D1** | HOLD 淨租金慣例：V1（名目，預設）+ V2（再投資），可切換、逐分對帳、對稱性論述 | §1.4、§1.6、§2.2、§8.1 |
| **D2** | 貸款方案選擇器（4 方案）→ 帶入可編輯的 LTV/利率/額度上限，三者真正驅動模型；真實來源 + 誠實標示 + 適用性限制 | §4.5、§4.6、§6 |
| **D3** | 6 類 house type（main_use）含定義；停車空間/工業用標 beta | §4.1 |
| **D4** | 建議門檻 = 絕對金額具名常數 `NEUTRAL_BAND_WAN`（預設 10 萬） | §1.7、§4.4 |
| **D5** | 型別化流動性件數（main_use/per-district/transaction_year_range；graceful fallback） | §3、§4.2、§4.3 |
| **D6** | 房地合一稅可抵減成本 = Out of Scope（Phase 2）；保守稅基 + 註記 | §9（backlog）、§5 |

---

## 1. 目標架構：期末總財富引擎

### 1.1 核心概念與不變量

定義共同起始資金：

```
initialInvestment（頭期款）= purchasePrice − loanAmount
```

兩條路的期末財富都建立在這筆 `initialInvestment` 之上，確保 like-for-like。

**關鍵恆等式（引擎已驗證）**：

```
SELL 期末財富 = initialInvestment + sellNow.totalReturn
HOLD 期末財富(V1) = initialInvestment + holdAndRent.totalReturn
```

亦即：**期末財富框架並不需要推翻既有 totalReturn 的算術**，而是（a）把 headline 從「totalReturn」改為「initialInvestment + totalReturn」＝期末財富；（b）**修正建議與年化，使兩邊對稱**；（c）**D1**：明確提供並標示 HOLD 側現金流慣例（V1/V2）。這讓重構集中、低風險、可用既有 oracle 回歸測試守住。

### 1.2 新增／重構函數

於 `src/utils/calculator.ts`：

```ts
/** 期末財富結果（新增；兩路徑共用結構） */
export interface EndWealthResult {
  endWealth: number;          // N 年後總財富（萬元）
  initialInvestment: number;  // 共同起始資金（頭期款）
  cagr: number;               // 期末財富對初始的 N 年 CAGR（%）；sentinel → NaN
  breakdown: CardBreakdown;   // 逐行明細（engine-sourced）
}

/** HOLD 側淨租金慣例（D1） */
export type IdleCashConvention = 'nominal' | 'reinvest'; // V1 | V2；預設 'nominal'

/** SELL 路徑期末財富（新增） */
export function sellEndWealth(
  sellNow: SellNowResult,
  stockReturnRate: number,   // scenario.alternativeInvestmentReturn
  years: number,
): EndWealthResult;

/** HOLD 路徑期末財富（新增；D1：慣例參數可切換，預設 V1） */
export function holdEndWealth(
  holdAndRent: HoldAndRentResult,
  idleCashConvention: IdleCashConvention,   // D1 鎖定：預設 'nominal'(V1)
  stockReturnRate: number,
  years: number,
  yearlyNetRentalCF?: number[],             // D1 — V2 需逐年淨租金現金流
): EndWealthResult;

/** 建議（重構；D4：絕對金額門檻） */
export function decideRecommendation(
  sellEW: EndWealthResult,
  holdEW: EndWealthResult,
  neutralBandWan: number,    // D4 鎖定：具名常數 NEUTRAL_BAND_WAN，預設 10（萬）
): 'sell' | 'hold' | 'neutral';
```

`calculateAnalysis` 改為：先算 `sellNow` / `holdAndRent`（維持既有逐行），再包成 `sellEndWealth` / `holdEndWealth`（帶入 D1 慣例），最後 `decideRecommendation(sellEW, holdEW, NEUTRAL_BAND_WAN)`（D4）。

### 1.3 SELL 期末財富公式

```
netProceeds   = estimatedSellingPrice − transactionCosts − remainingLoan − capitalGainsTax
SELL_endWealth = netProceeds × (1 + stockReturnRate/100)^N
SELL_cagr      = (SELL_endWealth / initialInvestment)^(1/N) − 1     // 無法定義 → NaN sentinel
```

> `estimatedSellingPrice` 已含流動性折價（毛價 × discountFactor），折價在成本與稅之前（§3，沿用既有）。股市複利是 SELL 路徑的**本質**（賣掉的錢必然去某處），不是外加項。

### 1.4 HOLD 期末財富公式（D1 — 慣例 V1，預設）

```
propertyNetAtN = futureSellingPrice − futureTransactionCosts − futureCapitalGainsTax − remainingLoanAtN
netRentalCF    = totalRentalIncome − totalHoldingCosts − totalInterestPaid   // 持有期間淨租金現金流（名目加總）
HOLD_endWealth_V1 = propertyNetAtN + netRentalCF                              // 慣例 V1：名目加總
HOLD_cagr_V1   = (HOLD_endWealth_V1 / initialInvestment)^(1/N) − 1
```

> 說明：`futureSellingPrice` = 今日售價 ×(1+房價年增率)^N × discountFactor（HOLD 情境套成長，沿用既有）。本金償還**不**計入報酬，而是透過「清償 remainingLoanAtN」反映在 propertyNetAtN（本金已轉為資產）。
>
> **V1 的誠實標示**（AC-002.7）：卡片「如何計算」須寫明「持有期間淨租金以名目加總，未假設再投資（V1）；若欲與 SELL 的閒置現金對稱，見設定『淨租金再投資（V2）』」。

### 1.5 HOLD 期末財富公式（D1 — 慣例 V2，可切換選項）

**【D1 鎖定】** V2 將持有期間**每一年**的淨租金現金流各自以股市報酬率複利到第 N 年末（逐年現金流各自複利，非集中近似）：

```
# 逐年淨租金現金流（第 y 年，y = 1..N）
netRentalCF_y = effectiveRent_y − annualHoldingCost − interest_y
# （interest_y 為第 y 年利息，由攤還表逐年本金差推得。）
#
# ⚠️ 「等額年金近似」(netRentalCF_y ≈ netRentalCF_total / N) 僅能作為開發過程中的過渡暫態、
#    且必須在 UI 明確標示「近似」；它【不是】AC-002.3 的可合併/可交付狀態。
#    合併與交付的最終實作【必須】使用攤還表導出的 yearlyNetRentalCF[]（逐年現金流各自複利），
#    不得以等額年金近似作為 shipped state（NIT-2）。

# 每一年現金流複利到第 N 年末（期末，年底現金流 → 複利 N−y 年）
reinvestedRentalCF = Σ_{y=1..N} netRentalCF_y × (1 + stockReturnRate/100)^(N − y)

HOLD_endWealth_V2 = propertyNetAtN + reinvestedRentalCF
HOLD_cagr_V2  = (HOLD_endWealth_V2 / initialInvestment)^(1/N) − 1
```

> **對稱性**：V2 下，SELL 的淨變現與 HOLD 的淨租金**都**以股市報酬率複利，兩邊閒置現金待遇一致 → 嚴格對稱。代價：多一層「HOLD 淨租金也投股市」假設、較難手算（故非預設）。
> **符號處理**：若某年 `netRentalCF_y < 0`（例利息大於租金），該負現金流亦以同一報酬率複利（視為當年需補貼的資金其機會成本），確保與 SELL 側對稱、不偏袒。
> **逐年化資料**：V2 需引擎提供 `yearlyNetRentalCF[]`（第 1..N 年）。`calculateHoldAndRent` 的租金迴圈已逐年計算有效租金，擴充為同時輸出逐年淨現金流（扣逐年持有成本與逐年利息）；逐年利息由攤還表 `calculateRemainingPrincipal(y-1)→(y)` 的本金差推得。

### 1.6 D1 — V1/V2 的對帳與對稱性論述（鎖定）

**【D1 鎖定】** 兩慣例皆須成立以下性質（AC-002.5、AC-002.6）：

1. **逐分對帳**：卡片可見行逐步加總 == 該慣例 headline（V1：propertyNetAtN + netRentalCF；V2：propertyNetAtN + reinvestedRentalCF），測試以引擎全精度為 oracle，顯示層 1 dp 捨入差異 ≤ 0.1。
2. **退化一致性**：WHEN stockReturnRate = 0，THEN V2 == V1（複利因子全為 1，Σ netRentalCF_y = netRentalCF_total）。此為 V2 的回歸守門測試。
3. **對稱性論述（UI 文字）**：
   - V1：「SELL 全額變現投股市、HOLD 淨租金不投；兩邊**房產本體**仍對稱（皆 initialInvestment + 自身 totalReturn），差別僅在 HOLD 的淨租金未投股市——預設此慣例因最可手算、假設最少。」
   - V2：「SELL 與 HOLD 的閒置現金都投股市 → 嚴格對稱；代價是多一層假設、較難逐步手算。」
   - 共同保證：「無論 V1/V2，比較基準都是『同一筆頭期款走這條路、N 年後有多少錢』，不再是舊版『只給 SELL 股市加分、HOLD 完全沒有』的不對稱。」

### 1.7 年化（CAGR）單一前向視野 + 建議門檻（D4）

兩路徑的 CAGR 皆以**同一段未來 N 年**年化（修正 §6.2）：

```
cagr = (endWealth / initialInvestment)^(1/N) − 1
```

- `annualizationYears` 一律 = `holdingPeriodYears`（前向 N）；**不得**使用「購入至今」的 `holdingYears`（沉沒期間）。
- 年化為**次要**資訊（headline 是期末財富）；每個年化旁標「以未來 N 年計」。
- N < 2 年時顯示「短期年化易放大」提醒（沿用既有）。

**【D4 鎖定】建議門檻（絕對金額）**：

```ts
/** 建議中性區間（萬元）。|HOLD期末財富 − SELL期末財富| ≤ 此值 → 中性。
 *  預設 10（NT$10 萬）：低於此金額的差異落在模型假設誤差內，視為無顯著差別。
 *  single source of truth；UI 顯示「中性區間 ±10 萬」。 */
export const NEUTRAL_BAND_WAN = 10;

diff = HOLD_endWealth − SELL_endWealth            // 萬元
diff >  NEUTRAL_BAND_WAN  → 'hold'
diff < −NEUTRAL_BAND_WAN  → 'sell'
|diff| ≤ NEUTRAL_BAND_WAN → 'neutral'
```

> **為何改絕對金額（取代 v2 的相對 2%）**：使用者的決策關心的是「兩條路差幾萬元」這種可感知的金額，而非相對百分比；相對門檻在期末財富很大時會把「差好幾十萬」仍判為中性，不符直覺。絕對門檻具名、可調、可手算，且與「期末財富（萬元）」同單位。

---

## 2. 完整 worked example（兩路徑，可手算對帳）

以 msg-8 的實際畫面數字為輸入（已於既有調查文件逐行 reconcile；並以真實引擎複算確認恆等式）：

**輸入**：purchasePrice=1321、loan=1000 → initialInvestment=321；N=5；股市報酬率 alt=5%；房價年增率 −2%；租金年增率 0%；流動性折價 0.5882%。

### 2.1 SELL 路徑（逐行）

| 行 | 公式（代入值） | 結果（萬） |
|----|----------------|-----------|
| 預估售價 | 毛價 1321.0 ×(1 − 0.5882%) | 1313.2 |
| 交易成本 | 1313.2 ×(4%+0.1%) + 3 | 56.8 |
| 清償貸款 | 1000 貸款攤還 3.6 年後剩餘本金 | 861.9 |
| 房地合一稅 | max(1313.2 − 1321.0,0)×20% | 0.0 |
| 淨變現金額 | 1313.2 − 56.8 − 861.9 − 0.0 | **394.5** |
| **SELL 期末財富** | 淨變現 394.5 ×(1.05)^5 | **503.5** |
| SELL CAGR | (503.5 / 321.0)^(1/5) − 1 | **9.4%** |

> 檢核：503.5 = initialInvestment 321.0 + sellNow.totalReturn 182.5（= 純獲利 73.5 + 變現投入股市 109.0）。恆等式成立 ✓。

### 2.2 HOLD 路徑（逐行，D1 慣例 V1 預設）

| 行 | 公式（代入值） | 結果（萬） |
|----|----------------|-----------|
| 累計租金收入 | Σ 第1..5年有效年租（0%成長、20%空置） | 72.0 |
| 累計持有成本 | 2.7 ×5 | 13.5 |
| 累計利息支出 | 累計房貸 − 已還本金 | 113.5 |
| 淨租金現金流（netRentalCF） | 72.0 − 13.5 − 113.5 | **−55.0** |
| 預估未來售價 | 1321.0 ×(1−2%)^5 ×(1−0.5882%) | 1187.1 |
| 未來交易成本 | 1187.1 ×(4%+0.1%) + 3 | 51.7 |
| 未來房地合一稅 | max(1187.1 − 1321.0,0)×15% | 0.0 |
| 清償剩餘貸款 | 攤還 3.6+5 年後剩餘本金 | 642.6 |
| 房產期末淨值（propertyNetAtN） | 1187.1 − 51.7 − 0.0 − 642.6 | **492.8** |
| **HOLD 期末財富（V1）** | 492.8 + (−55.0) | **437.7** |
| HOLD CAGR（V1） | (437.7 / 321.0)^(1/5) − 1 | **6.4%** |

> 檢核：437.7 = initialInvestment 321.0 + holdAndRent.totalReturn 116.7。恆等式成立 ✓。
>
> **逐分對帳說明（顯示捨入）**：headline 437.7 由引擎**全精度**值 `initialInvestment + holdAndRent.totalReturn` 捨入而得，為對帳 oracle（AC-002.5）。表中 `492.8` 與 `−55.0` 為各自 1-dp 顯示值，其直接相加為 492.8 − 55.0 = 437.8，與 headline 437.7 相差 0.1 純屬顯示捨入（全精度 propertyNetAtN + netRentalCF = 437.7xx）。測試一律以引擎全精度為 oracle、顯示層容差 ≤ 0.1（design §1.6 #1），不得以 1-dp 顯示值互減宣稱不對帳。

### 2.2b HOLD 路徑（D1 慣例 V2 示意，同一組輸入）

此例 `netRentalCF_total = −55.0`。下方**僅為手算示意**採等額年金近似 `netRentalCF_y ≈ −11.0/年`（因文件無逐年攤還表資料可手算）；**交付實作不得使用此近似**，須以攤還表導出的 `yearlyNetRentalCF[]` 逐年複利（NIT-2，見 §1.5）。各年以 5% 複利到第 5 年末：

```
reinvestedRentalCF ≈ −11.0 ×[(1.05)^4 + (1.05)^3 + (1.05)^2 + (1.05)^1 + (1.05)^0]
                   = −11.0 × 5.5256 ≈ −60.8
HOLD_endWealth_V2 ≈ 492.8 + (−60.8) = 432.0（示意；逐年精確值以引擎為準）
```

> V2 下負淨租金亦以機會成本率放大，HOLD 期末略低於 V1（因本例淨租金為負）；此為對稱待遇的正確結果（HOLD 每年要補貼的資金，其機會成本與 SELL 的股市報酬同率計算）。退化測試：alt=0 時 V2 == V1 == 437.7。

### 2.3 建議（D4 修正後，絕對金額門檻）

```
# V1
diff = HOLD 437.7 − SELL 503.5 = −65.8（萬）
−65.8 < −NEUTRAL_BAND_WAN(−10) → 建議「賣」
```

**此例結論：建議「賣」**（SELL 期末財富 503.5 > HOLD 437.7，差 65.8 萬，遠超中性區間 ±10 萬）。

### 2.4 三種框架對照（示範「不再不公平翻轉」）

以 msg-8 同一組輸入，三種框架的建議：

| 框架 | SELL 側 | HOLD 側 | 建議 |
|------|---------|---------|------|
| **現況（偏誤）**：含股市 SELL totalReturn vs 純房產 HOLD totalReturn | 182.5 | 116.7 | 賣 |
| **純房產（Option A）**：SELL 純獲利 vs HOLD totalReturn | 73.5 | 116.7 | 持有（翻轉！） |
| **本設計（Option D 期末財富 V1）**：SELL 期末財富 vs HOLD 期末財富 | 503.5 | 437.7 | 賣（diff 65.8 > 10） |

**關鍵說明**：此例在房價 **−2%（悲觀）** 下，期末財富框架給「賣」——這是**公平且正確**的，因為續抱一間逐年跌價的房子、淨租金又為負，期末財富確實低於賣掉投股市。「現況偏誤」之所以是 bug，不在於結論剛好相同，而在於**比較基準不對稱**；期末財富框架讓兩邊都「initialInvestment + 自身 totalReturn」，基準一致。

**正成長情境下的對照（第二個 worked scenario，方向性）**：改房價 **+3%**、租金 **+1%**（其餘輸入同 msg-8），SELL 期末財富不變（503.5，SELL 用今日售價、不套成長率）；HOLD 側未來售價隨 +3% 成長 → `futureSellingPrice = 1321.0 ×(1.03)^5 ×(1−0.5882%) ≈ 1522.4`，扣未來交易成本/房地合一稅（15%）/清償剩餘貸款後 `propertyNetAtN` 大幅上升，加上 +1% 租金使 netRentalCF 改善，HOLD 期末財富明顯高於 SELL。
> **具體數值以引擎全精度為準**（HOLD 期末財富取決於攤還表與逐年租金的引擎內部值，此處不手工 pin 單一精確值以免 false precision）；但方向明確：`diff = HOLD − SELL` 為**顯著正值（遠大於中性區間 +10 萬）** → **建議「持有」**。此時三種框架一致指向持有，無翻轉。
>
> **兩個 worked scenario 的對照（gate 要求）**：§2.1–§2.3 的 **−2% 房價** 情境給「賣」（逐行手算對帳到 cent）；本 **+3% 房價 / +1% 租金** 情境給「持有」（方向性，精確值由引擎 oracle 覆蓋，見 §8.1「建議無不公平翻轉」掃描測試 {−2,0,1,2,3,5}%）。兩情境方向正確即證明「無不公平翻轉」。

---

## 3. 流動性折價（沿用，不重寫算術；D5 擴充型別化）

沿用 `src/utils/liquidity.ts` 既有、已驗證的設計：

- `computeLiquidityScore`：同城同年各區成交件數的百分位（0..1）；ties 取較低 rank；資料不足 → null 或 1.0（fail toward no penalty）。
- `discountPctFromScore`：線性反向映射 `discountPct = min + (max−min)×(1−score)`；係數具名（`LIQUIDITY_DISCOUNT`）、可覆寫、可歸零。
- 折價套用於**毛售價**、在成本與稅之前（SELL `estimatedSellingPrice`、HOLD `futureSellingPrice` 皆成長後再折價）。
- `discountFactor` 透過 `scenario.liquidity` thread 進引擎，SELL／HOLD／損益兩平／圖表共用同一值（SSOT）。

**【D5 鎖定】房屋類型型別化**：流動性分數的「成交件數」來源，由「全區（不分類型）」擴充為「依選定 `main_use` 的型別化件數」（§4.2、§4.3）。**折價算術不變**，只是餵入的 counts 來源帶上 `main_use`；型別化失敗則回退不分類型件數並明確標示（AC-006.6）。

---

## 4. 房屋類型 + 貸款方案模型

### 4.1 房屋類型資料模型（D3：enum + 定義 + beta）

**【D3 鎖定】** 於 `src/types/index.ts` 新增（與既有 `PropertyType='presale'|'new'|'existing'|'old'` 併存；語意不同：`PropertyType`=屋齡/新舊，`HouseUseType`=使用用途/`main_use`）：

```ts
/** 房屋使用類型（對應 FUNRAISE main_use） */
export type HouseUseType =
  | '住家用' | '一般事務所' | '辦公用' | '商業用' | '工業用' | '停車空間';

export interface HouseTypeProfile {
  type: HouseUseType;
  definition: string;        // UI 顯示的定義／說明（見 requirements AC-004.1）
  isBeta: boolean;           // D3：停車空間 / 工業用 = true（「資料較少，僅供參考」）
  isSelfUseOnly: boolean;    // 一般視為自用住宅（供 D2 方案適用性判定）；住家用/一般事務所=true
}
```

6 類定義／beta 旗標見 requirements AC-004.1；**停車空間、工業用 `isBeta=true`**（AC-004.6）。

### 4.2 MCP 查詢設計（型別化件數與價格；D5）

於 `src/utils/mcpClient.ts` 擴充。本節把 D3/D5 的「以 `main_use` 驅動」具體化到**工具參數名、enum 對映、per-district 列舉迴圈、呼叫次數與 memo**，避免實作者誤建單次呼叫版（會靜默退化成 null/1.0 fail-open，使 D5 看似連通實則失效）。

#### 4.2.1 `searchActualSales` 的 `main_use` 參數合約（Finding 2）

既有 `searchActualSales(city, district, { propertyType })` 只送 `property_type`（預設 `'住宅'`），**從不送 `main_use`**。D3/D5 擴充其簽章（**擴充既有方法，不新增平行方法**，以免兩套查詢行為漂移）：

```ts
// src/utils/mcpClient.ts（擴充既有簽章）
async searchActualSales(
  city: string,
  district: string,
  options?: {
    mainUse?: HouseUseType;      // D3/D5 新增；提供時以 main_use 驅動
    propertyType?: string;       // 既有；僅在未提供 mainUse 時沿用（預設 '住宅'）
    minArea?: number;
    maxArea?: number;
    months?: number;
    rocYear?: number;            // 提供時改用 transaction_year_range（見 4.2.3）
  }
): Promise<ActualSalesResult>
```

送出 arguments 的規則（鎖定）：

- **WHEN `options.mainUse` 有值**：送 `main_use: <value>`，且**省略 `property_type`**（兩者互斥，避免工具端以 property_type 蓋過 main_use）。
- **WHEN `options.mainUse` 未提供**：維持既有行為，送 `property_type: options.propertyType ?? '住宅'`（向後相容，`fetchMarketData` 等既有呼叫不受影響）。
- **一律不送 `building_type`**（辦公/商辦用 `building_type` 會拿到誤導的 0 筆，見本節 ⚠️）。
- **年份基準參數互斥規則（MEDIUM-2，鎖定）**：
  - **WHEN `options.rocYear` 有值**：送 `transaction_year_range: rocToTransactionYearRange(rocYear)`，且**省略 `months`**（兩者互斥，`transaction_year_range` 優先）。理由：`months`（最近 N 個月）與 `transaction_year_range`（成交年範圍）是兩套不同的時間篩選，同時送出會讓工具端雙重篩選或忽略其一，造成「件數年份基準不明」——正是 AC-004.3 要防的成交年 vs 建物完工年／月數混用 bug。既有 `searchActualSales` body 目前送 `months: options?.months || 12`（`src/utils/mcpClient.ts:231`），擴充後須改為：`rocYear` 有值則送 `transaction_year_range` 並**不送** `months`。
  - **WHEN `options.rocYear` 未提供**：維持既有 `months: options?.months ?? 12` 行為（向後相容）。
  - 此規則同時適用 §4.2.2 的單一區型別化價格路徑與 §4.2.3 的 per-district 件數路徑（兩者都以 `{ mainUse, rocYear }` 呼叫）。§8.2 以 mock 斷言固定：**`rocYear` 有值時送出 args 含 `transaction_year_range` 且不含 `months`**。

**HouseUseType → `main_use` 字串對映（verbatim，6 值）**：`HouseUseType` 的 6 個 enum 值**即**送往工具的 `main_use` 字串，逐字相同、不做任何轉換：

| HouseUseType（enum 值） | 送出的 `main_use` 字串 |
|-------------------------|------------------------|
| `'住家用'` | `住家用` |
| `'一般事務所'` | `一般事務所` |
| `'辦公用'` | `辦公用` |
| `'商業用'` | `商業用` |
| `'工業用'` | `工業用` |
| `'停車空間'` | `停車空間` |

> **參數名查證狀態（誠實標示）**：上述 `main_use` 參數名與 6 個接受值係依 FUNRAISE 工具說明採用；**實作第一步必須先 `client.listTools()` / `tools/list` 探測 `search_actual_sales` 的 input schema 確認參數名**（可能為 `main_use`）。WHEN schema 探測顯示參數名或接受值與此處不符，THEN 以 schema 為準並更新本表，**不得**硬寫一個未經探測的名稱（錯誤參數名會回傳誤導的 0 筆，正是本設計要防的 `building_type` 陷阱）。此點於 §8.2 以 mock 斷言「送出 args 含 `main_use`、不含 `building_type`」固定。

#### 4.2.2 型別化價格基準（供 `resolveExpectedSellingPrice` mcp 分支）

以 `searchActualSales(city, district, { mainUse, rocYear })` 取該類型 `averagePrice`／`medianPrice`，作為「區域價格基準」。單一區、單次呼叫即可（價格基準只需選定區自身）。

#### 4.2.3 型別化流動性件數：per-district 列舉迴圈（Finding 1，D5 核心）

`computeLiquidityScore(selectedCount, counts[])` 需要**全城每一區**的該類型件數才能算百分位，但 `search_actual_sales` **一次只回一區**（`ActualSalesResult.transactionCount`），且既有城市級 `aggregate_sales_by_district` **不支援 `main_use`**。因此 D5 必須新增一個**列舉全城各區、逐區查詢、組裝 counts map** 的函數：

```ts
// src/utils/mcpClient.ts（新增；型別化版的 fetchDistrictCounts）
/**
 * 取得全城各區「該 main_use 的成交件數」map（district → transaction_count），供型別化流動性排名。
 * 區清單來源：src/data/taiwan-cities.ts 的 getDistrictsByCity(city)，回傳 CityData.districts（string[]）。
 */
export async function fetchDistrictCountsByType(
  configId: string,
  city: string,
  rocYear: number,
  mainUse: HouseUseType,
): Promise<Record<string, number> | null>
```

鎖定行為：

1. **區清單列舉來源**：以 `getDistrictsByCity(city): string[]`（`src/data/taiwan-cities.ts:102`，回傳 `CityData.districts`；`CityData` 定義於 `src/types/index.ts:256`，`districts: string[]` 於 `:258`）取得該城市各區清單。查無該城市 → `getDistrictsByCity` 回傳空陣列 `[]` → 本函數回傳 `null`（下游 fallback）。
2. **逐區查詢**：對每一區發 `searchActualSales(city, district, { mainUse, rocYear })`（內部送 `main_use` + `transaction_year_range`，見 §4.2.1 / 下方第 4 點）。
3. **有界併發**：以小型併發池（例：一次至多 5 區的 `Promise` 批次，或 `Promise.allSettled` + chunk）避免一次打爆 proxy；**預期呼叫次數 = 該城市的區數**（如台北市 12 次、新北市 29 次），故**強烈依賴 memo**（第 5 點）讓重複 render 零成本。
4. **件數年份**：每筆查詢一律帶 `transaction_year_range`（由具名 helper `rocToTransactionYearRange(rocYear)` 建立），**NEVER** `year_range`（建物完工年）——結構上杜絕 2.7× 混用 bug（AC-004.3）。
5. **memo**：沿用 `fetchDistrictCounts` 的 in-memory memo 機制，但 **key 擴充為 `configId|city|rocYear|main_use`**（AC-006.6，避免跨類型污染）；只快取成功結果，失敗不快取以便重試。
6. **逐區失敗處理（graceful，不污染排名）**：某區查詢失敗（網路/MCP 錯誤）→ **省略該區（不計入 counts map），不以 0 代入**（0 會被誤判為「該區該類型零成交」而壓低百分位）。
7. **可用性門檻 → fallback**：WHEN 成功解析的區數 `< 2`（無法形成有意義的百分位）→ 回傳 `null`；呼叫端據此**回退不分類型的 `fetchDistrictCounts`** 並掛「以不分類型件數估算」標示（AC-006.6）。
8. **graceful 整體**：任何階段的例外一律收斂為 `null`、不丟錯、不 block UI（沿用既有 `fetchDistrictCounts` pattern）。

> ⚠️ 依 MCP 工具說明：查辦公室/商辦須用 `main_use`（辦公用／一般事務所／商業用），不可只用 `building_type`（會拿到誤導的 0 筆）。本設計一律以 `main_use` 驅動型別化查詢，且在 §8.2 以 mock 斷言固定。

### 4.3 房屋類型 → 流動性分數（D5）

型別化件數經 §4.2.3 的 `fetchDistrictCountsByType` 組裝為全城各區 map 後，餵入既有 `computeLiquidityScore`（算術不變）：

```ts
// resolveLiquidity 的型別化路徑（概念示意；折價算術與 §3 完全相同）
const countsByType = await fetchDistrictCountsByType(configId, city, rocYear, mainUse);
if (countsByType && Object.keys(countsByType).length >= 2) {
  const selectedCount = countsByType[selectedDistrict] ?? null;   // 選定區不在 map → null（不猜測）
  const score = computeLiquidityScore(selectedCount, Object.values(countsByType));
  // → discountPctFromScore(score, settings) → discountFactor（標示：依 {type} 件數）
} else {
  // 型別化不可得 → 回退不分類型 fetchDistrictCounts（city-wide aggregate），
  // 掛「流動性以不分類型件數估算」標示（AC-006.6）
}
```

型別化後，「脫手難易度」反映**該類型**的市場熱度（例：商業用件數通常遠少於住家用 → 分數低 → 折價高 → 誠實呈現「較難脫手」）。`computeLiquidityScore` 的既有邊界（`selectedCount=null → null`、`N≤1 → 1.0`、uniform → 1.0）不變；型別化只改變餵入的 counts 來源，不改折價公式。

### 4.4 建議門檻常數（D4）

見 §1.7：`NEUTRAL_BAND_WAN = 10`（萬），具名、single source of truth、UI 顯示「中性區間 ±10 萬」、文件化理由。

### 4.5 貸款方案模型（D2：方案 → 三個可編輯參數）

**【D2 鎖定】** 於 `src/types/index.ts` 新增，於 `src/utils/` 新增具名常數表（single source of truth；非魔術數字）：

```ts
/** 貸款方案（D2） */
export type LoanProgram = '一般貸款' | '新青安' | '軍公教築巢' | '自購住宅利息補貼';

export interface LoanProgramProfile {
  program: LoanProgram;
  source: string;              // 來源機關（誠實標示）
  defaultLtvPct: number;       // 貸款成數預設（可編輯）
  defaultRatePct: number;      // 利率預設（可編輯）
  loanCapWan: number;          // 額度上限（萬元；可編輯；Infinity → 無上限）
  verified: boolean;           // true=可由官方來源查證；false=「待確認佔位值」
  selfUseOnly: boolean;        // 是否一般限自用住宅（適用性限制 AC-005.7）
  note: string;                // UI 誠實標籤
}
```

**提案預設值表（D2 鎖定；查證於 2026-10，見 requirements §5.2）**：

```ts
export const LOAN_PROGRAM_PROFILES: Record<LoanProgram, LoanProgramProfile> = {
  '一般貸款': {
    source: '市場經驗值', defaultLtvPct: 70, defaultRatePct: 2.2, loanCapWan: Infinity,
    verified: false, selfUseOnly: false,
    note: '一般商業房貸，市場經驗值，以實際銀行核貸為準',
  },
  '新青安': {
    source: '財政部（自112/8/1）', defaultLtvPct: 80, defaultRatePct: 1.775, loanCapWan: 1000,
    verified: true, selfUseOnly: true,
    note: '財政部新青安：額度上限1,000萬、年限40年、寬限5年、補貼後最低約1.775%（補貼至115/7/31）；1,000萬為優惠適用上限非保證核貸，以實際銀行核貸為準',
  },
  '軍公教築巢': {
    source: '銓敘部／台灣銀行承辦', defaultLtvPct: 85, defaultRatePct: 2.185, loanCapWan: 500,
    // defaultRatePct 2.185 = 台灣銀行公告區間「2.06%~2.185% 起」之上緣「起」值，非確認之當期利率；verified:false 即因當期確切利率/額度未經官方逐項查證（NIT-1）。
    verified: false, selfUseOnly: true,
    note: '全國公教員工房屋貸款（築巢優利貸）台灣銀行承辦、成數最高約8.5成、利率約2.06%~2.185%起（預設值 2.185% 取區間「起」上緣，非確認當期值）；最新一期確切額度上限/年限/加碼為【待確認佔位值，以實際銀行/官方公告為準】',
  },
  '自購住宅利息補貼': {
    source: '內政部住宅補貼', defaultLtvPct: 80, defaultRatePct: 1.9, loanCapWan: 250,
    verified: false, selfUseOnly: true,
    note: '內政部自購住宅貸款利息補貼：依郵政儲金二年期定儲機動利率計息、政府補貼減碼；確切額度上限/補貼減碼/地區級距為【待確認佔位值，以實際公告為準】',
  },
};
```

- **可查證者**（新青安、築巢部分要點）：`verified` 標 true 的欄位附來源；仍提醒「以實際核貸為準」。
- **待確認者**：`軍公教築巢` 最新一期細節、`自購住宅利息補貼` 全部數字、額度上限隨政策變動值 → UI 掛「待確認佔位值，以實際銀行／官方公告為準」旗標（AC-005.6），**不得虛構**。
- 所有值使用者可覆寫（UI slider/input）。

### 4.6 貸款方案 → 模型連動（D2：三參數真正驅動）

**【D2 鎖定】** 連動鏈（AC-005.3~AC-005.5）：

```
# 1. LTV + 額度上限 → loanAmount（含混合貸款）
baseLoanable = purchasePrice × LTV%/100
if baseLoanable ≤ loanCapWan:
    loanAmount = baseLoanable
    blendedRate = program.ratePct
else:
    # 超出額度上限部分以「一般貸款」補足（混合）
    capPart       = loanCapWan                       # 以方案利率
    excessWanted  = baseLoanable − loanCapWan
    excessLoanable= min(excessWanted, purchasePrice × 一般LTV%/100 − loanCapWan, excessWanted)
    excessPart    = max(0, excessLoanable)           # 以一般利率
    loanAmount    = capPart + excessPart
    # 加權利率（供月供/利息計算；以本金加權）
    blendedRate   = (capPart × program.ratePct + excessPart × 一般ratePct) / loanAmount

# 2. loanAmount → initialInvestment → 兩路徑期末財富（AC-005.3）
initialInvestment = purchasePrice − loanAmount
#   → SELL：清償貸款(remainingLoan)、netProceeds、SELL_endWealth 連動
#   → HOLD：剩餘貸款、propertyNetAtN、HOLD_endWealth 連動

# 3. 利率(blendedRate) → 月供/剩餘本金/累計利息 → HOLD（AC-005.4）
monthlyPayment = calculateMonthlyPayment(loanAmount, blendedRate, loanTerm)
#   → totalInterestPaid → HOLD netRentalCF / totalReturn / endWealth 連動
#   → SELL remainingLoan 亦隨 blendedRate 連動
```

- **適用性限制（AC-005.7）**：`selectedProgram.selfUseOnly && !houseTypeProfile.isSelfUseOnly`（例：新青安 + 商業用/工業用/停車空間）→ UI 顯示「此優惠一般限自用住宅，[類型] 通常不適用」，並**自動回退為「一般貸款」參數**（LTV/利率/額度上限）。住家用、一般事務所視為自用（`isSelfUseOnly=true`），其餘視為非自用。
- **誠實標示**：見 §4.5 note 欄；`verified=false` 之值掛「待確認佔位值」。

### 4.7 房屋類型 → 價格基準

預估售價 precedence（沿用 `resolveExpectedSellingPrice`，mcp 分支改為型別化）：

```
user 輸入 > 型別化 MCP 均價（該 main_use averagePrice × area） > 成長率公式回退
```

---

## 5. 透明度層（anti-drift）+ D6 稅基註記

沿用 `FormulaLine` / `CardBreakdown` 機制（`types/index.ts`）：每行的 `value` 與 `formula` 字串中的數字，皆由引擎自身 local 變數內插（不另行重算），`ResultsPanel` 純 render、不做算術。

**新增行**（期末財富 + 房屋類型 + 貸款方案 + 稅基註記）：

| 卡 | 新 FormulaLine id | formula 字串（代入引擎 local） |
|----|-------------------|-------------------------------|
| SELL | `sellNow.endWealth` | `淨變現 {netProceeds} ×(1+股市報酬率 {alt}%)^{N} = {sellEndWealth}` |
| SELL | `sellNow.endWealthCagr` | `({sellEndWealth}/{initial})^(1/{N}) − 1 = {cagr}` |
| HOLD | `hold.endWealth` | V1：`房產期末淨值 {propertyNetAtN} + 淨租金 {netRentalCF} = {holdEndWealth}`；V2：`房產期末淨值 {propertyNetAtN} + 再投資淨租金 {reinvestedRentalCF} = {holdEndWealth}` + note（慣例 V1/V2 + 對稱性說明） |
| HOLD | `hold.endWealthCagr` | `({holdEndWealth}/{initial})^(1/{N}) − 1 = {cagr}` |
| 房屋類型 | `property.houseType` | `類型 {type}（{definition}）{beta ? '；beta：資料較少僅供參考' : ''}` |
| 貸款方案 | `financial.loanProgram` | `方案 {program}（{source}）；LTV {ltv}% / 利率 {rate}% / 額度上限 {cap} 萬{verified ? '' : '（待確認佔位值，以實際核貸為準）'}` |
| 貸款方案 | `financial.loanBlend` | 混合貸款時：`方案額度 {capPart} 萬@{progRate}% + 一般補足 {excessPart} 萬@{genRate}% → 加權利率 {blendedRate}%` |
| 流動性 | 既有 `estimatedSellingPrice` note | 擴充：`依 {type} 成交件數 {count} 件 → 流動性百分位 → 折價 {pct}%`（型別化失敗則標「以不分類型件數估算」） |
| 稅（D6） | 既有 `capitalGainsTax` note | **擴充**：`稅基 = 售價 − 購入價，未扣可抵減取得成本/改良費用，為保守估計（偏高）；精確稅基屬 Phase 2` |

**不變量**（AC-008.4）：卡片可見行逐步加總（淨變現 / 房產期末淨值 + 淨租金[V1] 或 + 再投資淨租金[V2]）必須對帳到 headline 期末財富。測試以此為 oracle（V1、V2 各一組）。

---

## 6. INPUT → OUTPUT 連通性矩陣

| 畫面參數 | 來源元件 | 驅動的輸出 | 經由函數 |
|----------|----------|------------|----------|
| purchasePrice | PropertyForm | initialInvestment、CGT 基準、兩路徑期末財富 | `calculateSellNow` / `calculateHoldAndRent` / `sellEndWealth` / `holdEndWealth` |
| loanAmount（或 D2 LTV 推得） | FinancialForm / 貸款方案 | 清償貸款、利息、initialInvestment、兩路徑期末財富 | `calculateRemainingPrincipal` / 兩引擎 |
| **貸款方案（D2）** | FinancialForm（新） | 帶入 LTV/利率/額度上限 → loanAmount/利息 → 兩路徑期末財富 | `LOAN_PROGRAM_PROFILES` → §4.6 連動 |
| **LTV（D2 可編輯）** | FinancialForm（新） | loanAmount（受額度上限 clamp、混合）→ initialInvestment → 兩路徑期末財富 | §4.6 |
| **利率（D2 可編輯）** | FinancialForm（新） | 月供、剩餘本金、累計利息 → HOLD；SELL 清償貸款 | `calculateMonthlyPayment` / `calculateRemainingPrincipal` |
| **額度上限（D2 可編輯）** | FinancialForm（新） | 限制可貸額、超出以一般貸款補足（混合利率）→ 兩路徑 | §4.6 |
| loanInterestRate、loanTerm | FinancialForm | 月供、剩餘本金、利息 | `calculateMonthlyPayment` / `calculateRemainingPrincipal` |
| 持有成本（管理費/稅/保險） | FinancialForm | 累計持有成本 → netRentalCF → HOLD 期末財富 | `calculateAnnualHoldingCosts` |
| expectedMonthlyRent、vacancyRate | FinancialForm | 累計租金 / 逐年淨租金 → netRentalCF → HOLD 期末財富（V1/V2） | `calculateEffectiveAnnualRent` |
| **N（持有年數）** | ScenarioForm | 兩路徑複利期數、年化基準、圖表 X 軸 | 兩引擎 / `sellEndWealth` / `holdEndWealth` / `generateYearlyProjections` |
| **股市報酬率** | ScenarioForm | SELL 期末財富複利、（V2 時）HOLD 淨租金再投資、損益兩平折現 | `sellEndWealth` / `holdEndWealth` / `calculateBreakEvenYears` |
| 房價年增率（manual） | ScenarioForm | HOLD 未來售價 | `calculateHoldAndRent` |
| 租金年增率（manual） | ScenarioForm | HOLD 累計/逐年租金 | `calculateHoldAndRent` |
| **growthMode = macro** | ScenarioForm | 房價/租金年增率（覆寫 manual）→ HOLD | `resolveGrowthRates` → 兩引擎 |
| macro CPI/薪資/人口 | MacroAssumptionsEditor | （macro 模式下）房價/租金年增率 → HOLD | `predictPriceGrowthRate` / `predictRentGrowthRate` |
| **房屋類型（main_use，D3/D5）** | PropertyForm（新） | 型別化件數→流動性→折價；型別化均價→價格基準；beta 標示；D2 適用性 | `fetchDistrictCountsByType(…, mainUse)`（§4.2.3）/ `resolveLiquidity`（型別化路徑 §4.3）/ `searchActualSales({ mainUse })`（§4.2.1~4.2.2）/ `resolveExpectedSellingPrice` / `HOUSE_TYPE_PROFILES` |
| **HOLD 淨租金慣例 V1/V2（D1）** | ScenarioForm（新） | HOLD 期末財富（名目 vs 逐年再投資） | `holdEndWealth(idleCashConvention)` |
| 流動性開關 / maxDiscount | ScenarioForm | discountFactor → 兩路徑售價 | `resolveLiquidity` / `discountPctFromScore` |
| 使用者預估售價 | ScenarioForm | 兩路徑售價基準（precedence user>mcp>growth） | `resolveExpectedSellingPrice` |

**沉默失效檢查**（AC-009.1）：任何不驅動輸出的控制項（例如純顯示的市場 YoY、流動性百分位 readout）須標示「僅供顯示，不影響計算」。目前既知的純顯示項：MarketDataPanel 的流動性百分位（只讀）、market YoY（假設值標示）。

---

## 7. Migration / 相容性

### 7.1 保留（reuse，已驗證正確）

- 流動性折價（毛價先折、SSOT thread、可關可調）—— `liquidity.ts` 全部保留。
- 利息/本金拆分（利息計入報酬、本金轉資產）—— `calculateHoldAndRent` 保留。
- 逐行透明度（`FormulaLine`/`CardBreakdown`，引擎同源字串）—— 保留並擴充。
- macro SSOT（`resolveGrowthRates`，標示 what-if 非預測）—— 保留；重新擬合＝Phase 2（D-adjacent，Out of Scope）。
- FUNRAISE 件數以 `transaction_year_range`、誠實標示「成交件數/流動性指標」—— 保留；D5 擴充 main_use。
- NaN sentinel + `formatPercent/Money` 守衛 —— 保留。
- 年化前向視野（`annualizationYears = holdingPeriodYears`）—— 保留（§6.2 修正不回歸）。

### 7.2 替換（REPLACE，被污染的邏輯）

- **headline**：從 `totalReturn` 改為 `endWealth`（= initialInvestment + totalReturn[或 V2 再投資版]）。
- **建議（D4）**：`calculateAnalysis` 的 `difference = holdAndRent.totalReturn − sellNow.totalReturn`、相對 5% 門檻 **替換**為 `decideRecommendation(sellEW, holdEW, NEUTRAL_BAND_WAN)`（對稱期末財富 + 絕對金額門檻）。
- **年化語意**：headline 旁的 CAGR 改以期末財富/initial 的前向 N 年計。
- **UI 文案**：SELL 卡「變現投入股市」正名為「SELL 路徑本質」；兩卡 headline 標為「N 年後總財富」；HOLD 卡標示 D1 慣例。
- **過時型別註解修正（實作必做）**：`src/types/index.ts` 的 `SellNowResult.annualizationYears` 註解目前寫「現在出售＝購入至今的實際持有年數」，與鎖定的前向 N 視野（`annualizationYears = holdingPeriodYears`，§1.7/§7.1）**矛盾**，正是 §6.2 禁止回歸的 bug 文字。實作時**必須**將該註解更正為「現在出售與持有出租均以未來 N 年（holdingPeriodYears）年化（單一前向視野；design §1.7）」，與第 217 行 HOLD 側註解一致；此為語意正確性修正，不影響 runtime，但避免實作者被型別註解誤導。

### 7.3 分支策略

本 worktree `end-wealth-redesign` 即為實作分支（由 `transparency-connectivity` 分出，承接其通過的 oracle 測試）。期末財富 headline + 建議替換是語意變更，會改動既有「建議方向」oracle——於本分支明確更新這些 oracle（屬預期語意修正，非回歸）。完成後以 §8 測試策略 + 獨立 audit（`14-audit-protocol.md`）驗收再合併。

---

## 8. 測試策略（讓 QA 留在機器上，不丟給使用者）

### 8.1 Unit（`calculator.test.ts` 擴充）

| 測試 | 目的 | Oracle |
|------|------|--------|
| end-wealth 恆等式 | `sellEndWealth == initial + sellNow.totalReturn`；`holdEndWealth(V1) == initial + holdAndRent.totalReturn` | §2 worked example 全精度值 |
| 期末財富對帳（V1/V2） | 卡片可見行逐步加總 == headline endWealth（V1、V2 各一組） | §2.1 / §2.2 / §2.2b |
| **D1 — V2 退化一致性** | stockReturnRate=0 → V2 == V1 | §1.6 #2 |
| **D1 — V2 逐年複利** | 以逐年淨租金陣列驗證 `Σ CF_y×(1+r)^(N−y)`，含負現金流 | §1.5 |
| 對稱公平性 | 證明建議用對稱期末財富（非含股市 sell vs 純房產 hold） | §2.4 |
| **D4 — 絕對金額門檻** | diff 掃描跨越 ±10 萬邊界，建議在 sell/neutral/hold 正確切換；常數具名 | §1.7 |
| 建議無不公平翻轉 | 掃描房價年增率 {−2,0,1,2,3,5}%，建議方向與期末財富一致 | 引擎掃描 |
| 年化前向視野 | `annualizationYears === holdingPeriodYears` | §1.7 |
| **D3 — 房屋類型→流動性** | 給定型別化 counts，`computeLiquidityScore` 正確（ties/singleton/uniform/null）；beta 類型旗標 | `liquidity.test.ts` + 型別化案例 |
| **D2 — 方案帶入 + 可編輯** | 選方案帶入 LTV/利率/額度上限；覆寫後連動 | `LOAN_PROGRAM_PROFILES` |
| **D2 — LTV 驅動** | LTV 改變 → loanAmount → initialInvestment → 兩路徑期末財富連動 | §4.6 |
| **D2 — 利率驅動** | 利率改變 → 月供/剩餘本金/累計利息 → HOLD 連動 | §4.6 |
| **D2 — 額度上限 + 混合** | 需求貸款 > 上限 → 超出以一般 LTV/利率補足、加權利率正確 | §4.6 |
| **D2 — 適用性回退** | selfUseOnly 方案 + 非自用類型 → 回退一般貸款、顯示提示 | AC-005.7 |
| **D2 — 誠實標示** | verified=false 之方案值掛「待確認佔位值」旗標 | §4.5 |
| 無 NaN/Infinity | 極端輸入（0 坪/0 價/N=0/LTV100%→頭期款0/超大股市率）→ sentinel '—' | `annualizedReturnOrSentinel` + endWealth 守衛 |
| 流動性 OFF 回歸 | 折價關閉完全重現整合前基準 | 既有 regression 測試 |
| **D6 — 稅基保守註記** | 房地合一稅行帶「未扣可抵減成本、保守」註記 | AC-008.5 |

### 8.2 Integration / MCP（mock，不打 live）

| 測試 | 目的 |
|------|------|
| 房屋類型 MCP 連通（mocked，D5） | `searchActualSales({ mainUse })` 以 **mock client** 回傳型別化件數/均價；斷言送出 args **含 `main_use`（值 = enum 字串 verbatim）**、**含 `transaction_year_range`**、**不含 `building_type`**、**不含 `property_type`（有 mainUse 時）**、**不含 `months`（有 rocYear 時，MEDIUM-2 互斥規則）**、**NEVER `year_range`**（§4.2.1） |
| `fetchDistrictCountsByType` per-district 列舉（D5） | mock client 下，驗證對 `getDistrictsByCity(city)` 回傳的每一區各發一次查詢（**呼叫次數 = 區數**）、組裝 `district→count` map、逐區失敗省略該區（非 0）、成功區數 `< 2` → 回傳 null（§4.2.3） |
| 參數名 schema 探測 gate（Finding 2） | mock `tools/list` 回傳 `search_actual_sales` input schema；驗證實作在硬寫參數名前先探測、且當 schema 參數名與預設不符時以 schema 為準（不硬寫未探測名稱） |
| MCP 不可用 graceful | 網路失敗 / 任一區失敗過多 → null → 退回不分類型 `fetchDistrictCounts` + 「以不分類型件數估算」標示 / 靜態快取 / 整合前行為，UI 不 block、不丟錯 |
| memo key 含 main_use（D5） | key = `configId|city|rocYear|main_use`；不同類型不互相污染快取、重複 render 不重打 N 次 |

> **governance 測試隔離**（`04-testing-policy.md`）：所有 MCP 呼叫一律 mock，不打 live FUNRAISE production；測試資料自足、測後清理。

### 8.3 E2E（Playwright，列舉即可）

- 填入 msg-8 輸入 → 期末財富 headline 顯示 SELL 503.5 / HOLD 437.7（V1）、建議「賣」。
- 切 D1 慣例 V1↔V2 → HOLD 期末財富與明細連動（alt=0 時兩者相等）。
- 切換房屋類型 → 流動性/價格基準 readout 改變；停車空間/工業用顯示 beta。
- 切換貸款方案 → LTV/利率/額度上限帶入；調 LTV/利率 → initialInvestment 與兩路徑數字連動；新青安 + 商業用 → 顯示「限自用住宅」並回退一般貸款。
- 關閉流動性折價 → 數字回退。

---

## 9. 已鎖定決策與 Phase 2 backlog

### 9.1 六項鎖定決策（取代 v2 §9 OPEN QUESTIONS）

| # | v2 OPEN QUESTION | v3 鎖定結果 |
|---|------------------|-------------|
| 1 | HOLD 側閒置現金流慣例 | **D1**：V1（名目，**預設**）+ V2（逐年再投資）兩者皆實作、可切換、逐分對帳、對稱性論述 |
| 2 | LTV 預設數字 / 是否細分 | **D2**：改為「貸款方案選擇器」（一般/新青安/軍公教築巢/自購住宅利息補貼），各帶可編輯 LTV/利率/額度上限、真實來源 + 誠實標示 + 適用性限制 |
| 3 | v1 房屋類型範圍 | **D3**：全 6 類納入；**停車空間、工業用標 beta** |
| 4 | 建議門檻（相對 2%？） | **D4**：改**絕對金額**具名常數 `NEUTRAL_BAND_WAN`（預設 10 萬） |
| 5 | 型別化件數 MCP 路徑 | **D5**：採 per-district `search_actual_sales({ main_use })` + `transaction_year_range`；graceful cache/fallback（失敗退不分類型 + 標示） |
| 6 | 房地合一稅基可抵減成本 | **D6**：**Out of Scope（Phase 2）**；保守稅基 + 程式碼/UI 註記 |

### 9.2 Phase 2 backlog（確認 Out of Scope）

- predictor 係數重新擬合（`PRICE_MODEL`/`RENT_MODEL` 改資料擬合）——macro 維持手調 what-if。
- 房地合一稅精確稅基（可輸入可抵減取得成本/改良費用、重購退稅、自用住宅 400 萬免稅額等，D6）。
- 真實 YoY 房價/租金資料擬合（取代 `ASSUMED_*` 占位常數）。
- 貸款方案即時核貸 API（經查證不存在；維持可編輯預設 + 誠實標示）。

---

## 10. 風險與緩解

| 風險 | 緩解 |
|------|------|
| 改 headline/建議會動既有 oracle 測試 | 本分支明確更新 oracle，標為語意修正；保留流動性/透明度回歸測試不動 |
| D1 — V2 逐年現金流讓「可手算」變難 | 預設 V1；V2 附完整公式字串 + 退化測試（alt=0 → V2==V1）；逐年利息由攤還表推得 |
| D2 — 貸款方案數字被誤認為真實即時核貸 | 強制誠實標籤；verified=false 掛「待確認佔位值」；不虛構 API；適用性限制自動回退 |
| D2 — 混合貸款加權利率算錯 | 以本金加權、單一函數集中、單元測試覆蓋「需求 > 上限」案例 |
| D5 — 型別化 MCP 查詢增加延遲/多次查詢 | memo（key 含 main_use）+ graceful fallback（退不分類型 + 標示）；UI 不 block |
| D4 — 絕對門檻在超大/超小標的失準 | 具名常數、UI 顯示「中性區間 ±10 萬」、文件化理由；可調 |
| 房價 −2% 等悲觀情境給「賣」被誤解為 bug | 卡片明述「期末財富只在資料支持時倒向某方」；提供框架對照說明 |
| D6 — 保守稅基高估稅額 | 程式碼/UI 註記「保守、精確稅基屬 Phase 2」；避免使用者誤判 |

---

**END OF DESIGN（v3 — D1–D6 LOCKED）**
