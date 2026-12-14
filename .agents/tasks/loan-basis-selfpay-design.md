# 貸款基準誠實化（鑑價比例）＋ 自備款/購屋雜費完整化 — Requirements + Technical Design

- **Branch**: `end-wealth-redesign`（既有 worktree，HEAD 4d67e9b；不新建 branch/worktree）
- **Stack**: React 19 + TS + Vite；Vitest `npm test`（242 passing）；build `npm run build`；lint `npm run lint`（oxlint）；E2E Playwright `npx playwright test`（27 passing, real chromium）
- **Scope**: Part A（鑑價基準誠實化）+ Part B（自備款 / 購屋雜費完整化）
- **本步驟僅設計，不寫實作碼。**

---

## 1. Summary

使用者（Jase）指出：貸款金額不是「成數 × 買價」，而是先有頭期款、貸款金額是「買價 − 頭期款」去貸。研究後確認兩個更根本的事實，本設計據此補兩塊誠實度缺口：

**VERIFIED FACTS（本 session 研究所得，權威）**
1. 銀行核貸基準是 **min(鑑價, 成交價) × LTV**，不是單純「成交價 × LTV」。鑑價（appraised value）常低於成交價；因此「只用成交價」會**高估貸款、低估頭期款**。
2. **頭期款 = 成交價 − 實際貸款金額**；**自備款 = 頭期款 + 雜費（仲介費/代書費/契稅/印花/裝潢等）**。所以 **頭期款 ≠ 自備款**。
3. **現況（CURRENT STATE）**：app 已正確計算 `頭期款 = purchasePrice − loanAmount`（見 `calculateSellNow` / `calculateHoldAndRent` 的 `initialInvestment` 與 `resolveLoan` 的 `initialInvestment`）。兩個缺口：
   - (G1) 貸款基準直接用 `purchasePrice`，沒有 `min(鑑價, 成交價)`；
   - (G2) 除了裸頭期款，沒有購屋成本 / 自備款的分解。

**本設計補 G1（Part A）與 G2（Part B）**，並以「預設值重現現況」為硬性不回歸條件。

> **不回歸精度模型（MEDIUM-1 釐清 — 全文以此為準）**：不回歸分兩層、各有對應測試：
> 1. **引擎層（嚴格相等 / exact）**：`resolveLoan(...)` 在 `appraisalRatioPct=100`（或未傳）時，回傳的 `loanAmount` / `initialInvestment` / `blendedRate` 與現況**嚴格相等（`toBe`，非 `toBeCloseTo`）**。此處是演算法 no-op（`min(price,price)=price`），exact 可達且應被 exact 測試證明（見 §12.1 T-A1）。
> 2. **顯示層（既有 oracle 容差）**：元件 oracle（`ResultsPanel.correctness.test.tsx`）以**顯示精度**斷言——金額 `toBeCloseTo(_, 1)`（1 位小數、萬元）、百分比 `toBeCloseTo(_, 2)`。這是既有既定容差，預設路徑下數字不變即滿足。
>
> 下文中「to-the-cent / 逐位不變」一律指**引擎層嚴格相等**；「oracle 不變 / 顯示不變」指**顯示層既有容差**。兩者分開主張，避免把顯示精度誤稱為逐分精度。

- **Part A**：新增**可選、使用者可調**的「鑑價比例」（appraisal-to-price ratio）輸入，**預設 100%**（鑑價=成交價，完全重現現況）。<100% 時貸款基準改為 `min(鑑價, 成交價) × LTV`，頭期款相應升高，並**真正**驅動 `loanAmount → 頭期款 → initialInvestment →` SELL 與 HOLD 兩路徑期末財富。
- **Part B**：新增**可選**的「其他購屋雜費」輸入（萬元，v1 單一可編輯數字即可），**預設 0**。呈現 頭期款 vs 自備款。**決策（見 §7）：雜費為顯示用（display-only）沉沒成本，不折進前瞻 end-wealth / initialInvestment。**

---

## 2. Functional Requirements

### Part A — 鑑價基準誠實化

- **FR-A1**：新增 `appraisalRatioPct`（鑑價比例，%）使用者輸入。UI 範圍 `min=1, max=100, step=1`（鼓勵使用者輸入合理值）；**引擎語意域為閉區間 `[0, 100]`**（與 §5.3 clamp 一致——`0` 是**合法且有定義**的輸入，代表「全額自付、不貸款」，非錯誤）；預設 **100**。
  > **域一致性說明（消解 review MEDIUM 的 `(0,100]` vs `[0,100]` 矛盾）**：先前草稿一處寫「語意上允許 `(0,100]`」（開區間、排除 0）與 §5.3 的 `Math.max(0, …)`（閉區間、含 0）相矛盾。**本設計統一採閉區間 `[0,100]`**：`0` 是有意義的邊界（鑑價 0 → 可貸基準 0 → 貸款 0 → 頭期款 = 成交價），§5.3/§5.4 的守衛與 AC-A4 皆以此為準。UI 下限設 `1` 只是輸入引導，不改引擎語意域（使用者若以程式/測試傳 0 仍被定義地處理）。
- **FR-A2**：`appraisalRatioPct = 100`（或未傳）時為演算法 no-op：**引擎層** `resolveLoan` 的 `loanAmount`/`initialInvestment`/`blendedRate` 與現況**嚴格相等**（`toBe`，T-A1 證明）；**顯示層**既有 oracle 數字在既定容差內不變（no baseline drift）。
- **FR-A3**：`appraisalRatioPct < 100` 時：
  - `appraisalValue = purchasePrice × appraisalRatioPct / 100`
  - 貸款可貸基準 `loanBase = min(appraisalValue, purchasePrice)`（鑑價 floor **在 LTV 之前**套用）
  - `baseLoanable = loanBase × LTV% / 100`
  - 貸款方案的 **額度上限（cap）/ 混合貸款（blend）/ 適用性回退（applicability-revert）邏輯，在此 `baseLoanable` 之上照常套用**（即鑑價只改「乘 LTV 的底數」，不改 cap/blend/revert 行為本身）。
- **FR-A4**：`appraisalRatioPct` 必須透過 `resolveLoan` / loan model 真正改變 `loanAmount`，進而 `頭期款(initialInvestment) = purchasePrice − loanAmount` 上升，並連動 SELL 與 HOLD **兩路徑**的 end-wealth（透過既有 `financialForEngine.loanAmount`）。
- **FR-A5**：鑑價比例是**使用者假設（USER ASSUMPTION）**，非抓取值，必須明確標示為假設。
- **FR-A6**：貸款讀數附近顯示誠實標籤（逐字，見 §8 L1）：
  > 「貸款金額以成交價估算；實務上銀行多以鑑價（常低於成交價）與成交價取低者核貸，實際頭期款可能更高。可調整下方鑑價比例反映此情況。」
- **FR-A7**：守衛極端 / 無效值，不得產生 `NaN` / `Infinity` / 負貸款 / 負頭期款。**明確的無效值映射（兩類不同、各有理由，均須以 AC 固定）**：
  - `undefined` / `NaN` / 非有限數 → **視為 100（no-op，等同未提供）**。理由：缺值/壞值應回到「完全重現現況」的安全預設，不應意外把使用者推進「借 0」的激烈狀態。
  - `≤ 0`（含負數，例 `-5`）→ **clamp 到 0 → 借 0、頭期款 = 成交價**。理由：負鑑價無現實意義，取最保守（借最少）側，且與「0 為合法全額自付」邊界連續。
  - `> 100` → clamp 到 100（鑑價不超過成交價假設；`min(appraisal, price)` 亦天然吸收）。
  > 兩類無效值（NaN→100 vs 負→0）**刻意不對稱**：缺值回安全現況、負值回最保守，二者皆有定義、皆非錯誤路徑。AC-A4 以具體值 `{NaN, -5, 0}` 斷言此映射。
- **FR-A8**：鑑價比例僅在「依方案 LTV 推算」模式（`loanInputMode === 'program'`）生效並顯示；`manual` 模式下使用者直接輸入 `loanAmount`，鑑價不適用（避免 inert 控制；見 §6 決策）。

### Part B — 自備款 / 購屋雜費完整化

- **FR-B1**：新增 `otherPurchaseCostsWan`（其他購屋雜費，萬元）使用者輸入；v1 單一可編輯數字；範圍 `min=0, step=1`；預設 **0**。
- **FR-B2**：`otherPurchaseCostsWan = 0`（或未提供）時，雜費為 display-only 且不 push 任何行（§9），故**引擎輸出與 DOM 皆與現況相同**：引擎層所有被讀取的結果欄位嚴格不變（雜費不進任何計算），顯示層既有 oracle 在既定容差內不變。
- **FR-B3**：呈現兩個分離概念：
  - **頭期款** = `purchasePrice − loanAmount`（已存在）
  - **自備款（購屋當時總現金投入）** = `頭期款 + otherPurchaseCostsWan`
- **FR-B4**（決策，見 §7）：雜費為 **display-only**。**不**折進 `initialInvestment`、**不**改變 SELL/HOLD 任一前瞻 end-wealth、年化、建議、損益兩平。
- **FR-B5**：自備款行附誠實標籤（逐字，見 §8 L3）：
  > 「購屋雜費屬已發生成本(沉沒成本)，不影響『現在賣 vs 續抱』的前瞻比較」

---

## 3. Non-Functional Requirements

- **NFR-1 不回歸（兩層，見 §1 精度模型）**：預設（`appraisalRatioPct=100`、`otherPurchaseCostsWan=0`）下——
  - **引擎層（exact）**：`resolveLoan` 的 `loanAmount`/`initialInvestment`/`blendedRate` 與現況嚴格相等（T-A1 `toBe`）。
  - **顯示層（既有容差）**：既有 242 unit/component + 27 E2E 全綠，且 `ResultsPanel.correctness.test.tsx` 的 oracle（9.42% / 1410.3 / 843.6 …）在既定 `toBeCloseTo` 容差內不變。
- **NFR-2 無 NaN/Infinity**：所有新路徑在 ratio∈(0,100]、雜費≥0、以及 ratio 極小 / loan≥price 等邊界皆回有限值或既有 sentinel（NaN→UI '—'）。
- **NFR-3 anti-drift（延伸至新行）**：新增的鑑價 / 頭期款 / 自備款 FormulaLine 必須 **engine-sourced**——公式字串數字一律由引擎自身 local 以 `f()`/`fp()` 內插，ResultsPanel 純 render、不重算（延續既有 §5 契約）。
- **NFR-4 誠實標示**：鑑價比例標為 USER ASSUMPTION；雜費標為沉沒成本不入前瞻比較。
- **NFR-5 型別安全**：`npm run lint`（oxlint）0 error、`tsc` 0 error。

---

## 4. 現況資料流（研究結論，設計所依）

```
App.handleCalculate
  houseTypeProfile = HOUSE_TYPE_PROFILES[houseType]
  loanProfile      = LOAN_PROGRAM_PROFILES[loanProgram]
  resolvedLoan     = resolveLoan(purchasePrice, loanProgram, loanOverrides, houseTypeProfile)
                       └─ baseLoanable = purchasePrice × LTV%/100     ← G1：此處直接用 purchasePrice
                          cap/blend/revert → loanAmount, blendedRate
                          initialInvestment = purchasePrice − loanAmount
  financialForEngine = loanInputMode==='program'
                         ? { ...financial, loanAmount: resolvedLoan.loanAmount,
                                           loanInterestRate: resolvedLoan.blendedRate }
                         : financial
  scenarioWithParams = { ...scenario, loanProfile, resolvedLoan, loanOverrides, ... }
  calculateAnalysis(property, financialForEngine, scenarioWithParams, marketData)
     ├─ calculateSellNow   → initialInvestment = purchasePrice − financial.loanAmount  → netProceeds/pureProfit
     ├─ calculateHoldAndRent → initialInvestment = purchasePrice − financial.loanAmount → totalReturn
     ├─ sellEndWealth(sellNow, alt, N)   → SELL end-wealth
     ├─ holdEndWealth(holdAndRent, conv, alt, N) → HOLD end-wealth
     ├─ decideRecommendation(sellEW, holdEW, NEUTRAL_BAND_WAN)
     └─ appendEndWealthAndMetaLines(...) → 附 financial.loanProgram / financial.loanBlend 等 meta 行
```

**關鍵連動點**：`resolveLoan` 算出的 `loanAmount` 透過 `financialForEngine.loanAmount` 進入引擎；`calculateSellNow`/`calculateHoldAndRent` 都用 `property.purchasePrice − financial.loanAmount` 當 `initialInvestment`。因此 **Part A 只要讓 `resolveLoan` 的 `loanBase` 變成 `min(appraisal, price)`，整條鏈（頭期款 → 兩路徑 end-wealth）自動連動**，無需改引擎函式的算術。

---

## 5. Technical Design — Part A（鑑價基準）

### 5.1 設計決策與理由

**決策：把鑑價 floor 放進 `resolveLoan`（單一真實來源），而非散落在引擎各處。**
理由：`resolveLoan` 是 `loanAmount` 的唯一產生點；在此套 floor 可保證「一次改、處處連動」，且 cap/blend/revert 全部在 floor 之後的 `baseLoanable` 上運作，符合 FR-A3。引擎函式（`calculateSellNow`/`calculateHoldAndRent`）**不需改算術**，只消費 `financial.loanAmount`——降低回歸風險、天然滿足 NFR-1（ratio=100 → `min(price, price)=price` → 與現況逐位相同）。

**備選方案（否決）**：在 `calculateSellNow`/`calculateHoldAndRent` 內各自重算貸款基準。否決原因：兩處重複、易 drift、且 `manual` 模式語意會被污染。

### 5.2 型別變更（`src/types/index.ts`）

`LoanOverrides` 新增可選欄位（維持現有 `resolveLoan` 第三參數不變，threading 最小）：

```ts
export interface LoanOverrides {
  ltvPct?: number;
  ratePct?: number;
  cap?: number;
  /** 鑑價比例（%）。預設視為 100（鑑價=成交價）。USER ASSUMPTION，非抓取值。
   *  <100 時貸款基準 = min(成交價×比例/100, 成交價) × LTV（floor 在 LTV 前）。 */
  appraisalRatioPct?: number;
}
```

`ResolvedLoan` 新增可選 telemetry（供誠實顯示的鑑價 / 頭期款行，engine-sourced）：

```ts
export interface ResolvedLoan {
  loanAmount: number;
  blendedRate: number;
  initialInvestment: number;
  appliedProgram: LoanProgram;
  applicabilityReverted: boolean;
  /** 鑑價比例（%，解析後；未提供→100）。供 breakdown 顯示與 anti-drift。 */
  appraisalRatioPct: number;
  /** 鑑價值（萬元）= purchasePrice × appraisalRatioPct/100。 */
  appraisalValue: number;
  /** 實際乘 LTV 的可貸基準 loanBase = min(appraisalValue, purchasePrice)（萬元）。 */
  loanBase: number;
  /** 鑑價 floor 是否實際綁定（appraisalRatioPct<100 且 appraisalValue<purchasePrice）。 */
  appraisalBinding: boolean;
}
```

> 這些欄位可選/新增但**不破壞**既有呼叫：預設路徑 `appraisalRatioPct=100 → appraisalValue=price → loanBase=price`，`baseLoanable` 與現況相同。

### 5.3 `resolveLoan` 變更（`src/utils/loanProgram.ts`）

在 `const price = Math.max(0, purchasePrice)` 之後、`baseLoanable` 之前插入鑑價 floor：

```ts
// 鑑價比例（USER ASSUMPTION；未提供→100，等同鑑價=成交價 → 完全重現現況）。
// 守衛（FR-A7 / NFR-2），語意域閉區間 [0,100]：
//   - undefined / NaN / 非有限 → 100（no-op，回安全現況）
//   - 其餘 → clamp 到 [0,100]（負值/<=0 → 0 → 借 0、頭期款=成交價；>100 → 100）
// 兩類無效值刻意不對稱（NaN→100 vs 負→0），見 FR-A7。
const rawRatio = overrides?.appraisalRatioPct;
const appraisalRatioPct =
  rawRatio === undefined || !Number.isFinite(rawRatio)
    ? 100
    : Math.min(100, Math.max(0, rawRatio));
const appraisalValue = (price * appraisalRatioPct) / 100;
const loanBase = Math.min(appraisalValue, price);      // 鑑價 floor 在 LTV 之前
const appraisalBinding = appraisalRatioPct < 100 && appraisalValue < price;

const baseLoanable = (loanBase * ltvPct) / 100;         // ← 原為 (price * ltvPct)/100
```

- **cap/blend 的 general 補足**：現況 `generalLoanable = (price * general.defaultLtvPct)/100 - cap`。**保持用 `loanBase` 取代 `price`**：`generalLoanable = (loanBase * general.defaultLtvPct)/100 - cap`，使鑑價 floor 一致套用於補足段（否則補足段會偷用成交價、破壞 floor 語意）。
- **`initialInvestment = price − loanAmount`** 不變（頭期款仍對成交價，正確：買方付的是成交價）。
- 回傳物件補 `appraisalRatioPct, appraisalValue, loanBase, appraisalBinding`。

**守衛細節（NFR-2；域 `[0,100]` 閉區間）**：
- `appraisalRatioPct = 0`（合法邊界，或負值被 clamp 到 0）→ `loanBase = 0` → `baseLoanable = 0` → `loanAmount = 0`（cap/blend 對 0 皆安全，`baseLoanable(0) <= cap` 成立）→ `initialInvestment = price`（全額自付，**恰等於 price，非僅 ≤ price**）；`blendedRate = ratePct`（有限）。無 NaN/Infinity。
- `appraisalRatioPct = undefined / NaN / 非有限` → 走 `? 100` 分支 → 與未傳完全相同（no-op）。**此與「負→0」刻意不同**（見 FR-A7 理由）。
- `price = 0` → 既有 `Math.max(0, purchasePrice)` 已處理；`loanBase=0`、`loanAmount=0`、`initialInvestment=0`。
- `ratio=100`（預設）→ `loanBase=price` → `baseLoanable` 與現況**逐位相同** → 滿足 FR-A2 / NFR-1。

### 5.4 Data-flow threading（Part A）

1. **App state**：新增 `const [appraisalRatioPct, setAppraisalRatioPct] = useState<number>(100)`。
2. **傳入 FinancialForm**：新增 props `appraisalRatioPct` / `onAppraisalRatioChange`。
3. **FinancialForm**：在「依方案 LTV 推算」區塊（`loanInputMode==='program'`）新增鑑價比例 input，`onChange` 呼叫 `onAppraisalRatioChange`。即時 `resolveLoan` readout 已用 `loanOverrides`，故需把鑑價併入傳給 `resolveLoan` 的 overrides（見下）。
4. **handleCalculate**：把鑑價併入傳給 `resolveLoan` 的 overrides：
   ```ts
   const effectiveOverrides: LoanOverrides = { ...loanOverrides, appraisalRatioPct };
   const resolvedLoan = resolveLoan(propertyData.purchasePrice, loanProgram, effectiveOverrides, houseTypeProfile);
   ```
   並把 `effectiveOverrides` 作為 `scenarioWithParams.loanOverrides`（讓 breakdown 的 LTV/利率/cap 顯示與實際一致）。
   `financialForEngine.loanAmount = resolvedLoan.loanAmount`（**自動**使鑑價連動兩路徑 end-wealth；無需改 `calculateSellNow`/`calculateHoldAndRent`）。
5. **FinancialForm 即時 readout**：同樣以 `{ ...loanOverrides, appraisalRatioPct }` 呼叫 `resolveLoan`，確保 form readout = 分析結果（延續「同一函數 → readout 與結果一致」契約）。

> **決策：鑑價比例作為 `LoanOverrides` 的一員 thread，而非獨立第五參數。** 理由：`resolveLoan` 簽名穩定、所有既有呼叫（含 FinancialForm readout）不破；鑑價語意上就是「影響可貸基準的可編輯假設」，與 LTV/rate/cap 同級。

### 5.5 Breakdown / anti-drift 行（Part A，engine-sourced）

**HIGH-1 修正（scope 查證結論）**：`appendEndWealthAndMetaLines(sellNow, holdAndRent, sellEW, holdEW, scenario, years)` 的現有簽名中**沒有** `property` / `purchasePrice` / 裸 `price` 在 scope（已查證 `calculator.ts` 行 1055–1205，零 `purchasePrice`/`property.`/standalone `price` 參照）。`scenario.resolvedLoan`（函式內以 `resolved` 取得）只帶 `appraisalValue` / `loanBase` 等 telemetry，**不帶**成交價。因此先前草稿在公式字串內插 `成交價 ${f(price)}` 會參照未定義值、無法編譯。

**決策（採 review 建議 (a)）：把 `purchasePrice: number` 作為 `appendEndWealthAndMetaLines` 的顯式新參數，由 `calculateAnalysis`（`property.purchasePrice` 在此 scope，已查證行 1033 呼叫點）傳入。** 連同 Part B 需要的 `initialInvestment` 與 `otherCosts`，本函式**總共新增 3 個參數**（`purchasePrice, initialInvestment, otherCosts`；`selfPay = initialInvestment + otherCosts` 於函式內 local 計算，非參數。見 §9 更新後的簽名）。理由：(1) 保留「min(鑑價 A, 成交價 B)」的誠實顯示——此顯示正是本設計的核心價值，不能退化成「只報 loanBase」；(2) 呼叫點已握有全部所需 local，threading 乾淨、單點。

> **否決備選 (b)（不內插成交價、純用 telemetry 造字串）**：雖可免於 threading `purchasePrice`，但會失去「鑑價 vs 成交價 取低」的對照顯示，削弱 Part A 要傳達的「銀行取低核貸」誠實訊息。故不採。

新增 meta 行（公式字串數字全由函式 local / 新參數以 `f()` 內插 → anti-drift）；**是否 push 由 §9 單一決策規則控管：僅 `resolved.appraisalBinding === true`（ratio<100 且鑑價<成交價）時 push，預設 ratio=100 時不 push**（見 §9、MEDIUM-3 消歧後的唯一規則）：

```ts
// 鑑價基準行（Part A）：engine-sourced，anti-drift。
// 僅 appraisalBinding===true 時 push（§9 單一規則）；預設 ratio=100 不 push → DOM 不回歸（AC-2）。
// purchasePrice 為本次新增的顯式參數（HIGH-1），成交價由它內插、不再參照未定義的 price。
if (resolved.appraisalBinding) {
  metaLines.push({
    id: 'financial.appraisalBasis',
    label: '鑑價基準',
    value: resolved.loanBase,
    unit: '萬',
    formula: `鑑價比例 ${resolved.appraisalRatioPct}% → 鑑價 ${f(resolved.appraisalValue)}；可貸基準 = min(鑑價 ${f(resolved.appraisalValue)}, 成交價 ${f(purchasePrice)}) = ${f(resolved.loanBase)}`,
    note: '鑑價＜成交價：銀行以兩者取低核貸，頭期款較「成交價估算」更高（鑑價比例為使用者假設，非抓取值）',
  });
}
```

- **單卡來源（NIT-1）**：`appraisalBasis` 與 §7.3 的 `selfPay` 兩新行**只從 `sellNow.breakdown` 讀取**——ResultsPanel 以 `lineOf(sellNow.breakdown, id)` 純 render，沿用既有 `property.houseType` / `financial.loanProgram` 的單卡慣例（已查證 `ResultsPanel.tsx` 行 137–139 的 `lineOf` 只讀 `sellNow.breakdown`）。雖然 `pushUniqueLines` 會把 meta 行同時加進兩卡 breakdown，但顯示端只讀 SELL 卡，故無雙重顯示。§9 表格與 §10 testid 均據此。
- 既有 `financial.loanProgram` / `financial.loanBlend` 行不變（blend 會自動反映 floor 後的 `loanAmount`）。
- **頭期款行**：現況 SELL/HOLD 卡已各有 `sellNow.initialInvestment` / `hold.initialInvestment` 行（`購入價 X − 貸款 Y = 頭期款`）。此值會**自動**隨鑑價升高（因 `loanAmount` 下降）——anti-drift 天然成立，無需改這兩行的產生碼。

---

## 6. 模式互動決策（Part A × loanInputMode）

- **`program` 模式**：鑑價比例生效並顯示（FR-A8）。
- **`manual` 模式**：使用者直接輸入 `loanAmount`，鑑價 floor 不適用。**決策：manual 模式隱藏鑑價比例 input**，避免「可調卻不影響結果」的 inert 控制（與現況「manual 模式隱藏 LTV/利率/cap」一致）。
  - **NIT-3 修正（L1 措辭不得指向不存在的控制）**：L1 誠實標籤的 `program` 模式版本含「可調整下方鑑價比例反映此情況」一句，指向該 input。**在 `manual` 模式下，此 input 不 render，故 L1 不得出現該句**。採用兩種作法**擇一**（實作可自由選，但須滿足「不指向缺席控制」）：
    1. **manual 模式直接隱藏整個 L1 標籤**（最簡單、零歧義）；或
    2. **manual 模式顯示 L1 的精簡版**——保留「貸款金額以成交價估算；實務上銀行多以鑑價…實際頭期款可能更高」的提示，但**移除**「可調整下方鑑價比例反映此情況」一句（因無對應 input）。
  - 本設計**推薦作法 1（manual 隱藏 L1）**，與「manual 隱藏 LTV/利率/cap」一致、最不易 drift；§8 L1 的逐字字串僅在 `program` 模式 render。

---

## 7. Technical Design — Part B（自備款 / 購屋雜費）＋ 費用處理決策

### 7.1 費用是否進入分析數學？——**決策：DISPLAY-ONLY（沉沒成本，不入前瞻比較）**

**本設計採用 RECOMMENDED 做法，理由已對引擎原始碼查證（見下第 2、3 點與行號）。reviewer 複核重點為 §7.1 末的「不回答歷史回本」範圍取捨是否可接受，而非 display-only 的技術正確性。**

**決策**：`otherPurchaseCostsWan` 為**顯示用**，用來呈現完整的「購屋當時總現金投入」＝ 頭期款 + 雜費（＝自備款）。**不**折進 `initialInvestment`、**不**改變 SELL/HOLD 任一前瞻 end-wealth / 年化 / 建議 / 損益兩平。

**理由（documented rationale — 下列第 2、3 點已對 `calculator.ts` 原始碼逐項查證，非推論）**：

1. **決策框架是增量、前瞻的「現在賣 vs 續抱」**。購屋已發生，仲介費/代書費/契稅/印花/裝潢等在**買的當下**就付掉了，相對於「此刻起」的決策是 **sunk cost（沉沒成本）**。前瞻比較問的是「從現在到第 N 年，賣掉去投股 vs 續抱收租，哪邊期末財富高」，雜費不在這段未來現金流裡。

2. **雜費對 SELL 與 HOLD 是同一個常數，折進去也不會改變建議——但會製造失真的 CAGR。** 這點由引擎結構決定且已查證（`calculator.ts`）：
   - 建議只看 `diff = holdEW.endWealth − sellEW.endWealth`（`decideRecommendation`，行 1108 附近）。
   - `sellEndWealth` 的 `endWealth = netProceeds × (1+alt%)^N`（行 783），`holdEndWealth` 的 `endWealth = propertyNetAtN + 淨租金`（行 833/845），**兩者都不讀 `initialInvestment` 來算 `endWealth`**。因此把雜費加進 `initialInvestment` 對 `endWealth`、對 `diff`、對建議 **完全無影響**（雜費在 `diff` 中兩邊相抵）。
   - 但 CAGR 會受害：`sellEW.cagr`/`holdEW.cagr` 經 `endWealthCagrOrSentinel` → `(endWealth/initialInvestment)^(1/N)−1`（行 753–761、784）。若把雜費加進 `initialInvestment`（分母變大）卻不動 `endWealth`（分子不變），**兩邊 CAGR 會同時被壓低**，顯示「兩個都變差」卻無助於賣抱抉擇——這是對使用者的誤導，不是資訊增益。

3. **折進 `initialInvestment` 會破壞既有 end-wealth 恆等式（no-regression 契約）。** 已查證：`holdEndWealth` 以恆等式反推 `initialInvestment = (propertyNetAtN + netRentalCFTotal) − totalReturn`（行 826–835），而 `sellEndWealth` 取 `sellNow.initialInvestment = purchasePrice − loanAmount`（行 782）。恆等式 `endWealth === initialInvestment + totalReturn`（V1）是既有數值 oracle 與對稱建議（`NEUTRAL_BAND_WAN`）所依賴。若只在 SELL 側把雜費加進 `initialInvestment`，恆等式即破；若要兩側一致地加又不破恆等式，必須同步調整 `totalReturn`——那等於宣稱「雜費是一筆前瞻損益」，與沉沒成本定性矛盾，且會動到 242 個既有 oracle。

4. **結論：display-only 是「不製造假訊號」而非「忽略資訊」。** 雜費只在「自備款」顯示行出現、清楚標示為沉沒成本——**no silent double-count、no hidden sunk cost in the forward comparison、no CAGR 分母污染、no 恆等式破壞**。

> **誠實揭露此決策的代價（本設計承認的限制，L3 標籤須傳達此意）**：display-only 代表本工具**不回答**「我（含雜費的）總現金投入要幾年才回本」這類**歷史回收**問題——它只回答前瞻的「現在賣 vs 續抱」。對想看「連雜費一起算、整筆購屋投資划不划算」的使用者，自備款行提供了**完整現金投入的能見度**（頭期款＋雜費），但刻意不把它接進賣抱比較。若未來要新增「含取得成本的歷史回收/總投資報酬」視圖，屬獨立功能（見 §13 Out of Scope），不在本變更。這是**有意識的範圍取捨**，不是遺漏。

> **邊界誠實註（房地合一稅基）**：稅基理論上可扣抵部分取得成本（仲介費/契稅等），現況稅基 = 售價 − 購入價（未扣，偏保守/稅偏高，已於既有 note 標示為 Phase 2）。本設計**不**在此引入稅基扣抵（維持現況保守估計與 to-the-cent 不回歸）；若未來要讓雜費影響稅基，屬獨立 Phase 2 變更，需另設計。

### 7.2 型別變更（`src/types/index.ts`）

`FinancialData` 新增可選欄位（可選以確保既有 fixture 不破；未提供→視為 0）：

```ts
export interface FinancialData {
  // ... 既有欄位
  /** 其他購屋雜費（萬元；仲介費/代書費/契稅等）。預設 0。
   *  DISPLAY-ONLY 沉沒成本：僅用於呈現「自備款 = 頭期款 + 雜費」，
   *  不進前瞻 end-wealth / initialInvestment（design §7.1）。 */
  otherPurchaseCostsWan?: number;
}
```

> **決策：放在 `FinancialData` 而非 `ScenarioData`。** 理由：雜費是財務/購屋成本資料，與 loan 同屬 FinancialForm 的「貸款資訊」語意群；且它**不**參與引擎算術，不污染 scenario 的計算 threading。

### 7.3 自備款計算（純顯示，engine-sourced 以維持 anti-drift）

雖為 display-only，仍於引擎層組 FormulaLine（讓數字 engine-sourced、ResultsPanel 不算術）。在 `appendEndWealthAndMetaLines` 新增（讀 `financial`——需把 `financial` 傳入該函式，或改在 `calculateAnalysis` 內已有的 local 計算後附加）：

**threading 細節**：`appendEndWealthAndMetaLines` 目前簽名不含 `financial` / `property`。設計上在 `calculateSellNow` 內已有 `initialInvestment`（= 頭期款）；最乾淨的做法是**在 `calculateAnalysis` 計算 `const otherCosts = financial.otherPurchaseCostsWan ?? 0`，再把 `sellNow.initialInvestment` 與 `otherCosts` 傳進 `appendEndWealthAndMetaLines`，於函式內 `const selfPay = initialInvestment + otherCosts`**。注意這與 HIGH-1 的 `purchasePrice` 參數是**同一次簽名擴充**——本函式一次新增 3 個參數（`purchasePrice, initialInvestment, otherCosts`，見 §9 簽名與 §5.5），Part A 用 `purchasePrice`、Part B 用 `initialInvestment`/`otherCosts`。於函式內組行：

```ts
// 自備款行（Part B）：display-only 沉沒成本，engine-sourced（anti-drift）。
// 僅 otherCosts>0 時 push（§9 單一規則）；預設 0 不 push → DOM 不回歸（AC-2）。
const selfPay = initialInvestment + otherCosts;
if (otherCosts > 0) {
  metaLines.push({
    id: 'financial.selfPay',
    label: '自備款（購屋當時總現金投入）',
    value: selfPay,                       // = sellNow.initialInvestment + otherCosts
    unit: '萬',
    formula: `頭期款 ${f(initialInvestment)} + 其他購屋雜費 ${f(otherCosts)} = ${f(selfPay)}`,
    note: '購屋雜費屬已發生成本(沉沒成本)，不影響「現在賣 vs 續抱」的前瞻比較',
  });
}
```

- **push 規則（§9 單一決策，MEDIUM-3 消歧）**：`otherCosts > 0` 時才 push `financial.selfPay`；`otherCosts <= 0`（預設 0 / 未提供）**不 push** → 預設 DOM 行數不變（AC-2）。上方 `if` 以 `otherCosts` gating（實作為 `if (otherCosts > 0) metaLines.push({...})`）。
- **此行不被任何 end-wealth / 建議 / 年化 / 損益兩平讀取**——純顯示。
- **單卡來源（NIT-1）**：與 `appraisalBasis` 相同，ResultsPanel 以 `lineOf(sellNow.breakdown, 'financial.selfPay')` 只從 SELL 卡讀取並純 render；`pushUniqueLines` 雖加進兩卡，顯示端僅讀一卡，無雙重顯示。
- anti-drift：公式字串最後一個數字 = `f(selfPay)` = `f(line.value)`，數字全由 local 內插。

### 7.4 Data-flow threading（Part B）

1. **App state**：`const [otherPurchaseCostsWan, setOtherPurchaseCostsWan] = useState<number>(0)`——或直接作為 `financialData` 的欄位由 FinancialForm 的 `handleChange('otherPurchaseCostsWan', v)` 管理（**決策：後者**，因它屬 `FinancialData`，沿用既有 form 機制，threading 最少）。
2. **FinancialForm**：在「貸款資訊」區塊新增「其他購屋雜費（萬元）」input，`onChange` → `handleChange('otherPurchaseCostsWan', parseFloat||0)`。
3. **handleCalculate**：`financialForEngine` 已 `...financialData`，故 `otherPurchaseCostsWan` 自動帶入 `financial`。引擎讀 `financial.otherPurchaseCostsWan ?? 0`，僅用於 §7.3 顯示行。**不**進 `loanAmount`/`initialInvestment`。

---

## 8. 誠實標籤（逐字，須 render）

- **L1（Part A，貸款讀數附近，FinancialForm）—— 僅 `program` 模式 render（NIT-3）**：
  > 貸款金額以成交價估算；實務上銀行多以鑑價（常低於成交價）與成交價取低者核貸，實際頭期款可能更高。可調整下方鑑價比例反映此情況。

  > **模式注意（NIT-3）**：上方逐字字串尾句「可調整下方鑑價比例反映此情況」指向鑑價比例 input，該 input 僅在 `program` 模式存在。因此 **L1 整段僅於 `program` 模式顯示**（§6 推薦作法 1）；`manual` 模式不顯示 L1（或若顯示則須移除該尾句，見 §6 作法 2），避免指向不存在的控制。E2E E-A4 僅在 `program` 模式斷言 L1。
- **L2（Part A，鑑價比例 input caption）**：標為使用者假設，例：「鑑價比例為**使用者假設**（非抓取值）；100% = 鑑價等於成交價」。
- **L3（Part B，自備款行 note）**：
  > 購屋雜費屬已發生成本(沉沒成本)，不影響「現在賣 vs 續抱」的前瞻比較

  > **設計註（不改上行逐字內容）**：此 note 同時傳達 (a) 雜費是沉沒成本、(b) 因此賣抱比較**刻意不**納入它。實作若在 tooltip / 次行有額外空間，可補一句「本行僅呈現你購屋時的完整現金投入，不代表回本或總投資報酬」以消除「為何顯示卻不參與計算」的疑問（見 §7.1 代價揭露）。主 note 逐字維持上方權威字串，額外說明為可選補充、不得取代或弱化之。

---

## 9. 精確檔案 / 函式變更清單

| 檔案 | 變更 | 說明 |
|---|---|---|
| `src/types/index.ts` | `LoanOverrides += appraisalRatioPct?` | Part A input |
| `src/types/index.ts` | `ResolvedLoan += appraisalRatioPct, appraisalValue, loanBase, appraisalBinding` | Part A telemetry（engine-sourced 顯示） |
| `src/types/index.ts` | `FinancialData += otherPurchaseCostsWan?` | Part B input（display-only） |
| `src/utils/loanProgram.ts` | `resolveLoan`：加鑑價 floor（`loanBase=min(appraisalValue,price)`）於 LTV 前；general 補足段改用 `loanBase`；回傳補 4 欄 | Part A 核心（單一真實來源） |
| `src/utils/calculator.ts` | `appendEndWealthAndMetaLines`：**新增 3 個顯式參數** `purchasePrice`（HIGH-1，成交價內插用）、`initialInvestment`（頭期款）、`otherCosts`（雜費；`selfPay` 於函式內 = `initialInvestment + otherCosts`）；`appraisalBinding` 時 push `financial.appraisalBasis` 行、`otherCosts>0` 時 push `financial.selfPay` 行 | A/B breakdown，anti-drift |
| `src/utils/calculator.ts` | `calculateAnalysis`：算 `const otherCosts = financial.otherPurchaseCostsWan ?? 0`、`const selfPay = sellNow.initialInvestment + otherCosts`，並將 `property.purchasePrice` 與 `sellNow.initialInvestment` / `otherCosts` 傳入 `appendEndWealthAndMetaLines`（呼叫點已有這些 local 在 scope，已查證行 1033） | A/B threading + HIGH-1 |
| `src/App.tsx` | `appraisalRatioPct` state + `effectiveOverrides` 併入 `resolveLoan` + 傳 props 給 FinancialForm；`otherPurchaseCostsWan` 由 `financialData` 帶入 | A/B threading |
| `src/components/forms/FinancialForm.tsx` | 鑑價比例 input（program 模式）+ L1/L2 標籤；其他購屋雜費 input；readout 以 `{...loanOverrides, appraisalRatioPct}` 呼叫 `resolveLoan` | A/B UI |
| `src/components/results/ResultsPanel.tsx` | 以 `lineOf(...,'financial.appraisalBasis')` / `'financial.selfPay'` 純 render 兩新行（含 `data-testid`） | A/B 顯示，anti-drift |

**更新後的 `appendEndWealthAndMetaLines` 簽名（HIGH-1）**：

```ts
function appendEndWealthAndMetaLines(
  sellNow: SellNowResult,
  holdAndRent: HoldAndRentResult,
  sellEW: EndWealthResult,
  holdEW: EndWealthResult,
  scenario: ScenarioData,
  years: number,
  purchasePrice: number,      // ← 新增（HIGH-1）：成交價，供 appraisalBasis 公式內插 min(鑑價, 成交價)
  initialInvestment: number,  // ← 新增：頭期款（= sellNow.initialInvestment），供 selfPay 公式
  otherCosts: number,         // ← 新增：其他購屋雜費（= financial.otherPurchaseCostsWan ?? 0），display-only
): void
// 呼叫點（calculateAnalysis，行 ~1033）：
// appendEndWealthAndMetaLines(sellNow, holdAndRent, sellEW, holdEW, scenario, N,
//   property.purchasePrice, sellNow.initialInvestment, financial.otherPurchaseCostsWan ?? 0);
// 函式內：const selfPay = initialInvestment + otherCosts;
```

> **§9 決策 — 新行 push 規則（MEDIUM-3 已消歧，單一且確定，不再是 open question）**：
> 兩條新 meta 行採**「僅在偏離預設時 push」**的單一規則，以保預設 DOM 行數不回歸（AC-2）：
> - `financial.appraisalBasis`：**僅 `resolved.appraisalBinding === true`（即 `appraisalRatioPct < 100` 且 `appraisalValue < price`）時 push**；預設 ratio=100 → `appraisalBinding=false` → **不 push**。
> - `financial.selfPay`：**僅 `otherCosts > 0` 時 push**；預設 0 → **不 push**。
>
> 此規則取代先前 §5.5 中「一律顯示 / ratio=100 時亦可顯示『鑑價=成交價』」的矛盾措辭——**§5.5 已改為僅 `appraisalBinding` 為真時 push，與本處一致**。選此規則而非「永遠 push」的理由：既有 242 unit/component + 27 E2E 的 DOM 行數斷言不必更動，to-the-cent 與 DOM 兩個不回歸條件同時滿足；偏離預設（使用者主動調鑑價或填雜費）才新增行，符合「新資訊才新顯示」的直覺。
>
> **對應測試（AC-2 / T-A7 / E-A1 須新增的斷言）**：在 `appraisalRatioPct=100` 且 `otherPurchaseCostsWan=0` 的預設狀態下，`line-appraisalBasis` 與 `line-selfPay` 兩個 testid **必須不存在（ABSENT）**；調整後才出現。

---

## 10. 新增 data-testid（供 Playwright）

| testid | 位置 | 用途 |
|---|---|---|
| `loan-appraisal-input` | FinancialForm 鑑價比例 input | 調整鑑價比例 |
| `loan-appraisal-note` | FinancialForm L1/L2 標籤容器 | 斷言誠實標籤存在 |
| `other-purchase-costs-input` | FinancialForm 雜費 input | 調整雜費 |
| `line-appraisalBasis` | ResultsPanel 鑑價基準行 | 斷言鑑價基準公式 / floor |
| `line-selfPay` | ResultsPanel 自備款行 | 斷言 自備款 = 頭期款 + 雜費 + 沉沒成本標籤 |

既有可複用：`loan-resolved-readout`（頭期款讀數）、`sellnow-line-initialInvestment` / `hold-line-initialInvestment`（頭期款）、`sellnow-endwealth` / `sellnow-total` / `sellnow-annualized`（連動/不回歸斷言）、`loan-mode-program` / `loan-mode-manual`。

---

## 11. Acceptance Criteria（具體、可測、編號）

**不回歸（兩層，見 §1 精度模型）**
- **AC-0（引擎層 exact no-op）**：`resolveLoan(price, program, {})` 與 `resolveLoan(price, program, { appraisalRatioPct: 100 })` 的 `loanAmount` / `initialInvestment` / `blendedRate` **嚴格相等（`toBe`）**。此為 to-the-cent 主張的權威證明（T-A1）。
- **AC-1（顯示層 oracle）**：預設（`appraisalRatioPct=100`、`otherPurchaseCostsWan=0`）下，`ResultsPanel.correctness.test.tsx` 既有 oracle（9.42% / −0.09% / 18.45% / 843.6 / 1410.3 等）在既定 `toBeCloseTo` 容差內不變。
- **AC-2（DOM 不回歸）**：預設下既有 242 unit/component + 27 E2E 全綠；既有 DOM 結構（行數）不變——**且明確斷言 `line-appraisalBasis` 與 `line-selfPay` 兩個 testid 在預設狀態（ratio=100 且 otherCosts=0）下不存在（ABSENT）**（§9 單一 push 規則的直接可測後果）。

**Part A**
- **AC-A1**：`resolveLoan(price, program, { appraisalRatioPct: 100 })` 的 `loanAmount` / `initialInvestment` / `blendedRate` 與未傳 `appraisalRatioPct` 時**完全相同**（no-op）。
- **AC-A2**：`appraisalRatioPct < 100`（例 80）時，`loanBase = price × 0.8`、`baseLoanable = loanBase × LTV`、`loanAmount` 下降、`initialInvestment = price − loanAmount` 上升；且 cap/blend/revert 仍在 `baseLoanable` 上套用（例：新青安 cap 1000 仍綁定於 floor 後基準）。
- **AC-A3**：`appraisalRatioPct < 100` 實際驅動 **SELL 與 HOLD 兩路徑** end-wealth 改變（因 `loanAmount`→`initialInvestment`→`netProceeds`/`totalReturn`）。
- **AC-A4（守衛，明確值映射）**：輸出一律無 `NaN`/`Infinity`、`loanAmount ≥ 0`、`initialInvestment ≤ price`、`blendedRate` 有限，且具體映射被固定：
  - `appraisalRatioPct = NaN`（及 `undefined` / 非有限）→ **視為 100**：結果與 no-op 相同（`loanAmount`/`initialInvestment`/`blendedRate` 等於未傳時）。
  - `appraisalRatioPct = -5`（負）→ clamp 到 0 → `loanAmount = 0`、`initialInvestment === price`（**嚴格等於**，非僅 ≤）。
  - `appraisalRatioPct = 0`（合法邊界）→ `loanAmount = 0`、`initialInvestment === price`（**嚴格等於**）、`blendedRate = ratePct`。
- **AC-A5**：L1 誠實標籤逐字出現於貸款讀數附近；鑑價比例標為使用者假設（L2）。
- **AC-A6**：`manual` 模式不顯示鑑價 input（FR-A8/§6）。

**Part B**
- **AC-B1**：`otherPurchaseCostsWan = 50`、頭期款 = 200 → 自備款行顯示 `250`（= 200 + 50），公式字串 `頭期款 200.0 + 其他購屋雜費 50.0 = 250.0`。
- **AC-B2（display-only）**：改變 `otherPurchaseCostsWan`（0→50）時，SELL/HOLD 的 `endWealth`、`totalReturn`、`annualizedReturn`、`recommendation`、`breakEvenYears`、`initialInvestment` **完全不變**（沉沒成本不入前瞻比較）。
- **AC-B3**：L3 沉沒成本標籤逐字出現於自備款行。

**anti-drift（延伸至新行）**
- **AC-D1**：`financial.appraisalBasis` 與 `financial.selfPay` 行的 `formula` 字串「最後一個數字」= `f(line.value)`；數字全由引擎 local 內插（ResultsPanel 不重算）。

---

## 12. Test Plan

> 沿用既有兩層分工：**數值 oracle / display-only 不變量在元件層（jsdom, `calculateAnalysis` 同引擎路徑）**；**Playwright 於 real chromium 驗 DOM 契約與連動**（不依賴隨機 fallback 市場價的絕對值）。

### 12.1 Unit — `src/utils/loanProgram.test.ts`（擴充）
- **T-A1（引擎層嚴格 no-op — to-the-cent 的權威證明，MEDIUM-2）**：於 `resolveLoan` 層以**嚴格相等**斷言（非 `toBeCloseTo`），證明 `appraisalRatioPct=100` ≡ 未傳（AC-0 / NFR-1 引擎層）：
  ```ts
  it('T-A1 exact no-op: appraisalRatioPct=100 ≡ omitted (strict equality)', () => {
    const a = resolveLoan(1500, '一般貸款', {});
    const b = resolveLoan(1500, '一般貸款', { appraisalRatioPct: 100 });
    expect(b.loanAmount).toBe(a.loanAmount);            // 嚴格，非 toBeCloseTo
    expect(b.initialInvestment).toBe(a.initialInvestment);
    expect(b.blendedRate).toBe(a.blendedRate);
  });
  ```
  （用一個會觸發 blend 的高價 fixture 再跑一次，確保 cap/blend 路徑也是 exact no-op。）
- **T-A2（floor 生效）**：`appraisalRatioPct=80`、一般貸款 LTV70 → `loanBase=price×0.8`、`loanAmount=loanBase×0.7`、`initialInvestment` 上升（AC-A2）。
- **T-A3（cap/blend 仍套用）**：新青安（cap 1000）+ 高價 + `appraisalRatioPct<100` → cap 綁定於 floor 後 `baseLoanable`；blend 的 general 補足用 `loanBase`（AC-A2）。
- **T-A4（revert 不受影響）**：selfUseOnly 方案 + 非自用類型 + `appraisalRatioPct<100` → 仍 `applicabilityReverted=true`，floor 套在回退後一般貸款基準上。
- **T-A5（守衛，明確值映射，AC-A4）**：
  - `appraisalRatioPct ∈ {NaN, undefined}` → 結果**嚴格等於** `resolveLoan(price, program, {})`（視為 100）。
  - `appraisalRatioPct ∈ {-5, 0}` → `loanAmount === 0`、`initialInvestment === price`（嚴格）、`blendedRate` 有限。
  - `appraisalRatioPct = 0.0001` → 無 NaN/Infinity、`loanAmount ≥ 0`、`initialInvestment ≤ price`。

### 12.2 Component — `src/components/results/ResultsPanel.correctness.test.tsx`（擴充，`calculateAnalysis` 同路徑）
- **T-A6（兩路徑連動）**：固定 fixture，`appraisalRatioPct=100` vs `80` → SELL 與 HOLD `endWealth`/`totalReturn` 皆改變且方向正確（頭期款↑→ initialInvestment↑）（AC-A3）。
- **T-A7（ratio=100 oracle 不變 + 新行 ABSENT）**：fixture 下既有 oracle 數字在既定 `toBeCloseTo` 容差內不變（AC-1）；**且斷言 `queryByTestId('line-appraisalBasis')` 與 `queryByTestId('line-selfPay')` 皆為 `null`**（預設狀態不 push，AC-2）。
- **T-A8（NIT-2 — typed-liquidity × Part A 煙霧測試）**：於有 typed-liquidity（具體屋型、非 OFF）的 fixture 下設 `appraisalRatioPct=80`，斷言 SELL/HOLD `endWealth` 皆為有限數（`Number.isFinite`）、建議可產出——確認鑑價 floor 與 typed-liquidity 折扣同時作用時不產生 NaN/Infinity（cheap confidence；兩者都碰 end-wealth 輸入）。
- **T-B1（自備款 = 頭期款 + 雜費）**：`otherPurchaseCostsWan=50`、頭期款=200 → `financial.selfPay` line.value=250、公式字串正確（AC-B1）。
- **T-B2（display-only 不變量）**：`otherPurchaseCostsWan` 0→50，斷言 `sellEndWealth/holdEndWealth/recommendation/breakEvenYears/sellNow.initialInvestment` **嚴格不變**（AC-B2；雜費不進任一計算路徑）。
- **T-B3（label 存在）**：`financial.selfPay` 行 note = L3 逐字（AC-B3）。
- **T-D1（anti-drift 新行）**：對 `financial.appraisalBasis` / `financial.selfPay`，解析 formula 末數字 == `formatMoneyBreakdown(line.value)`（AC-D1）。此測試須在 **會 push 兩新行的狀態下**跑（ratio<100 且 otherCosts>0），否則行不存在。

### 12.3 E2E — `e2e/loan-basis-selfpay.spec.ts`（新檔，real chromium，DOM 契約）
- **E-A1（ratio=100 no-op + 新行 ABSENT）**：填基準 fixture → 記 `loan-resolved-readout` 頭期款 + `sellnow-total`；確認鑑價 input 預設 100；重算 → 數字不變（DOM 內部一致性）；**且斷言 `line-appraisalBasis` 與 `line-selfPay` 兩 testid 在預設狀態下 `count === 0`**（AC-2）。
- **E-A2（ratio<100 effect）**：把 `loan-appraisal-input` 設 80 → `loan-resolved-readout` 頭期款**上升**、`sellnow-endwealth` 改變、無 NaN/Infinity（AC-A2/AC-A3）。
- **E-A3（ratio=0 guard）**：`loan-appraisal-input` 設 0（或 1）→ 無 NaN/Infinity、頭期款 ≤ 成交價、可完成分析（AC-A4）。
- **E-A4（標籤 + 使用者假設）**：`loan-appraisal-note` 可見且含 L1 逐字片段、含「使用者假設」（AC-A5）。
- **E-A5（manual 模式無鑑價 input）**：切 `loan-mode-manual` → `loan-appraisal-input` 不存在（AC-A6）。
- **E-B1（自備款顯示）**：`other-purchase-costs-input` 設 50 → `line-selfPay` 顯示 = 頭期款+50、含 L3 沉沒成本標籤（AC-B1/AC-B3）。
- **E-B2（display-only）**：記 `sellnow-endwealth`/`sellnow-total`/`sellnow-annualized`；把雜費 0→50 重算 → 這三者**不變**（AC-B2）。

---

## 13. Out of Scope
- 房地合一稅基扣抵取得成本（維持現況保守估計；屬 Phase 2，§7.1 邊界註）。
- 真實鑑價抓取 / live underwriting API（鑑價比例恆為使用者假設）。
- 雜費的細項拆分 UI（v1 單一數字；若 reviewer 要小拆分可後續）。
- manual 模式下的鑑價 floor（語意不適用）。

---

## 14. Decisions & Assumptions（design review 後——皆已拍板，無未決項）

> 本節原為「需 design review 確認」的清單；review（1 HIGH / 3 MEDIUM / 3 NIT）後所有項目已解決並拍板，不再有交回 reviewer 的 open question。

1. **§7.1 費用 display-only 決策（DECIDED — review 複核後評為 SOUND）**：仲介費/代書費/契稅為沉沒成本，不入前瞻 sell-vs-hold；不碰稅基。理由已對 `calculator.ts` 逐項查證（雜費在建議 `diff` 兩邊相抵 → 建議不變；但折進 `initialInvestment` 會污染 CAGR 分母並破壞 `endWealth===initialInvestment+totalReturn` 恆等式）。review 已獨立查證此推理成立，並確認「不回答歷史回本」的範圍取捨在 §7.1 / L3 / §13 中誠實揭露、可接受。**結案，非開放辯論。**
2. **§9 新行 push 規則（DECIDED — MEDIUM-3 消歧完成）**：**唯一規則**＝「僅偏離預設時 push」：`appraisalBinding===true`（ratio<100 且鑑價<成交價）才 push `appraisalBasis`；`otherCosts>0` 才 push `selfPay`。預設 ratio=100 且 otherCosts=0 → 兩行皆不 push → DOM 不回歸。§5.5 與 §9 措辭已統一（移除先前「一律顯示」的矛盾）；AC-2 / T-A7 / E-A1 已加「新行 ABSENT」斷言。**不再是二擇一。**
3. **鑑價比例併入 `LoanOverrides`**（非第五參數），穩定 `resolveLoan` 簽名——既有呼叫（含 FinancialForm readout）不破。
4. **`otherPurchaseCostsWan` 置於 `FinancialData`**（非 scenario），因不參與引擎算術（display-only）。
5. **general 補足段改用 `loanBase`**（而非 `price`），使鑑價 floor 一致套用於混合貸款補足（review 查證此為必要變更，否則補足段偷用成交價、破壞 floor 語意）。
6. **`appendEndWealthAndMetaLines` 新增 3 個顯式參數（DECIDED — HIGH-1 修正）**：`purchasePrice`（成交價，供 `min(鑑價, 成交價)` 顯示）＋ `initialInvestment` ＋ `otherCosts`，由 `calculateAnalysis` 傳入（呼叫點 local 皆在 scope）。取代先前在函式內參照未定義 `price` 的錯誤。
7. **不回歸精度模型（DECIDED — MEDIUM-1 釐清）**：「to-the-cent」＝引擎層 `resolveLoan` 嚴格相等（T-A1 `toBe`）；顯示層沿用既有 `toBeCloseTo` 容差。兩者分開主張。
8. **manual 模式 L1 措辭（DECIDED — NIT-3）**：L1 僅於 `program` 模式 render（推薦），避免尾句指向被隱藏的鑑價 input。

---

## 15. Design-Review 回應（loop-back，對 `design-review.json` 逐項）

本節逐項回應 review（verdict: CHANGES_REQUESTED，1 HIGH / 3 MEDIUM / 3 NIT）。所有 finding 皆已 **RESOLVED**，無 backlog、無忽略。

| Finding | Severity | 處置 | 落點 |
|---|---|---|---|
| **HIGH-1** `appendEndWealthAndMetaLines` 無 `price`/`purchasePrice` 在 scope，§9 未 thread | HIGH | **RESOLVED**（採 (a)）：新增顯式參數 `purchasePrice`（＋ Part B 的 `initialInvestment`/`otherCosts`，共 3 參數），由 `calculateAnalysis` 傳入（呼叫點 scope 已查證）。公式字串改內插 `purchasePrice`，不再參照未定義 `price`。 | §5.5、§9 簽名區塊、§9 表格、§14-6 |
| **MEDIUM-1** 「to-the-cent」超出 oracle（display 精度）所能證明 | MEDIUM | **RESOLVED**：導入「不回歸精度模型」——引擎層嚴格相等（exact）vs 顯示層既有 `toBeCloseTo` 容差，全文分開主張；FR-A2/FR-B2/NFR-1/AC 全部改寫對齊。 | §1 精度模型、FR-A2、FR-B2、NFR-1、AC-0/1/2、§14-7 |
| **MEDIUM-2** 缺引擎層嚴格相等 no-op 測試 | MEDIUM | **RESOLVED**：新增 **T-A1** `resolveLoan` 層 `toBe`（非 `toBeCloseTo`）嚴格相等測試（`loanAmount`/`initialInvestment`/`blendedRate`），含 blend 路徑再跑一次；對應 AC-0。 | §12.1 T-A1、AC-0 |
| **MEDIUM-3** 「預設不 push」未決 + §5.5 與 §9 對 `appraisalBasis` 矛盾；AC-2 依賴之 | MEDIUM | **RESOLVED**：拍板**單一規則**「僅偏離預設才 push」（`appraisalBinding===true` / `otherCosts>0`）；§5.5 改為 `if (resolved.appraisalBinding)`、移除「一律顯示」矛盾措辭；AC-2 / T-A7 / E-A1 新增「兩新行 testid ABSENT」斷言。 | §5.5、§7.3、§9 決策、AC-2、T-A7、E-A1、§14-2 |
| **（review 文件 MEDIUM 另述）** 域 `(0,100]` vs clamp `[0,100]` 自相矛盾；NaN vs 負值映射未固定 | MEDIUM | **RESOLVED**：統一採閉區間 `[0,100]`（0 為合法全額自付）；FR-A7 明確固定 `NaN/undefined→100`、`≤0→0`（兩者刻意不對稱並附理由）；AC-A4/T-A5 以具體值固定、`0` 案斷言 `initialInvestment===price`（嚴格）。 | FR-A1、FR-A7、§5.3 守衛、AC-A4、T-A5 |
| **NIT-1** 新行應明示自 `sellNow.breakdown` 單卡讀取 | NIT | **RESOLVED**：§5.5 / §7.3 均註明 `lineOf(sellNow.breakdown, id)` 單卡讀取、沿用既有慣例，`pushUniqueLines` 加兩卡但顯示僅讀一卡。 | §5.5、§7.3 |
| **NIT-2** typed-liquidity × Part A 未測 | NIT | **RESOLVED**：新增 **T-A8** 煙霧測試（typed-liquidity + `appraisalRatioPct=80` → end-wealth 有限）。 | §12.2 T-A8 |
| **NIT-3** manual 模式 L1 指向被隱藏的鑑價 input | NIT | **RESOLVED**：L1 僅於 `program` 模式 render（推薦作法 1），或 manual 顯示精簡版移除尾句（作法 2）；E-A4 僅在 program 模式斷言 L1。 | §6、§8 L1、E-A4、§14-8 |

**Part B 費用處理決策**：review 明確評為 **SOUND（display-only 沉沒成本、`自備款=頭期款+雜費`、不入前瞻比較、無 silent sunk-cost/double-count）**，理由已對 `calculator.ts` 行號查證。本次未改動該決策實質，僅修正其**顯示 gating**（MEDIUM-3）使 §5.5/§9 一致、AC-2 可測。§7.1 的「不回答歷史回本」範圍取捨維持誠實揭露（§7.1 代價段、L3、§13）。

**淨效果**：HIGH 與 MEDIUM 全消、三個 NIT 全處理；設計現為單一拍板版本，無交回 reviewer 的 open question，權威需求（Part A 預設 100% 重現現況、`min(鑑價,成交價)×LTV` floor 在 LTV 前且 cap/blend 照常、連動兩路徑 end-wealth、誠實鑑價標籤、ratio=0 guard；Part B 預設 0、自備款顯示、誠實沉沒成本標籤、無 double-count）全數保留。
