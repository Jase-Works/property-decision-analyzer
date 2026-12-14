# 「現在出售」純獲利 → 誠實拆解（甲案，display-only）— 變更摘要

分支：`end-wealth-redesign`
性質：**UI 標籤 / 呈現層** 改動；**不改任何計算結果**（headline / 期末財富 / 總報酬 / 年化 / 建議 / KEEP 卡全部 byte-identical）。
來源：使用者確認的「甲」選項；背景調查見 `.agents/tasks/sellnow-profit-framing-investigation.md`。

---

## 問題（why）

「現在出售」卡顯示單一行「純獲利 +136 萬」，使用者覺得誤導：買 1321 萬、賣 ~1317 萬（房價其實小虧），
卻出現正的「純獲利」。原因：`純獲利 = 淨收入 − 原始頭期款`，其中絕大部分是**過去已還本金的淨值回收**
（~197 萬），房價價差其實 ≈ −3.9 萬。「純獲利」一詞讓人誤以為是買賣賺賠。計算框架（從今天往前看、
過去＝沉沒成本）是**正確的**，只需誠實呈現。

---

## 做了什麼（甲案）

把「現在出售」卡上原本單一的「純獲利」行，**拆成兩條誠實行**，兩者皆直接讀引擎既有中間值（anti-drift）：

1. **房價損益** = 預估售價 − 購入價（房子本身的漲跌；本例 ≈ **−3.9 萬**，小虧）。
   - testid：`sellnow-line-priceGainLoss`；引擎欄位 `sellNow.priceGainLoss`。
2. **收回已繳出去的房貸**（使用者指定用語）= `純獲利 − 房價損益`（＝已還本金以「剩餘貸款變少」
   形式回到口袋的淨值回收殘差）。
   - testid：`sellnow-line-equityRecovery`；引擎欄位 `sellNow.equityRecovery`。
   - 誠實 memo（testid `sellnow-equityRecovery-memo`）：「僅本金部分可回收；已繳利息（資金成本）
     不會回收」。引擎若能由攤還導出「購入至今已繳利息」（`elapsedInterestPaid > 0`）則附上數字
     （例：已繳利息 ≈ 94.87 萬，沉沒成本不計入）；否則維持質性描述（**不杜撰數字**）。
   - 沉沒成本註記（testid `sellnow-sunkcost-note`）：過去已繳房貸為沉沒成本，不計入前向比較
     （與右卡 KEEP 同一前向視野）。

舊的單一「純獲利」可見行（testid `sellnow-line-pureProfit`）已從卡片移除。
（引擎 breakdown 仍保留 `sellNow.pureProfit` 內部對帳行，供「如何計算」明細與既有恆等式使用。）

---

## 反漂移 / 對帳證明（to the cent）

- **嚴格恆等式**（新增 regression 測試）：`priceGainLoss + equityRecovery === pureProfit`。
  `equityRecovery` 由殘差定義（`pureProfit − priceGainLoss`），故**在數學上必然**還原 pureProfit。
- **headline 不變**：`totalReturn === pureProfit + reinvestmentReturn`、`sellEndWealth = 初始投入 + 總報酬`
  皆未受影響（引擎 `pureProfit` 本身一行未動）。
- **數值實證**（買1321 / 貸1000@2.1%/21年 / 已持有5年 / 售價1317.1 / 股市5%，對齊調查報告情境）：

  | 項目 | 值（萬） |
  |---|---|
  | 預估售價 | 1317.10 |
  | 房價損益（priceGainLoss） | **−3.90** |
  | 收回已繳出去的房貸（equityRecovery） | **142.78** |
  | 兩者相加（sum） | **138.88** |
  | 純獲利（pureProfit，引擎） | **138.88** ✅ 相等 |
  | 購入至今已繳利息（memo，由攤還導出） | 94.87 |
  | 總報酬（totalReturn，不變） | 265.93 |

  （使用者畫面為 136，因實際貸款年限/利率略不同；拆解恆等式對任何輸入皆成立，與此範例無關。）

---

## 引擎來源（elapsedInterestPaid，非杜撰）

由既有純函數導出：
`已繳利息(過去) = 月付(calculateMonthlyPayment) × 已持有月數 − 已還本金(原始貸款 − 今日剩餘本金)`。
守衛：`holdingYears <= 0`（未來購入日 / 尚未持有）→ `elapsedInterestPaid = 0`，memo 退回質性描述。

---

## 測試

- **引擎單元測試**（`src/utils/calculator.test.ts`，新增 9 個）：
  - 恆等式 `房價損益 + 收回已繳 === 純獲利`（canonical holdingYears=0 與真實已持有 5 年兩情境，10 dp）。
  - `房價損益 = 售價 − 買價`、小虧情境為負。
  - `equityRecovery` 有攤還時為正且 == 殘差定義。
  - `elapsedInterestPaid` == `月付×月數 − 已還本金`（6 dp）；canonical（無過去繳款）時 === 0。
  - breakdown 含兩行、value == 結果欄位、memo 含「僅本金部分可回收 / 已繳利息」。
  - **REGRESSION**：加入拆解後 `pureProfit` / `totalReturn` / `sellEndWealth` 恆等式不變。
- **元件 DOM 測試**（`src/components/results/ResultsPanel.correctness.test.tsx`）：
  - 更新 D3 兩個測試（附 JUSTIFICATION）：原以 `sellnow-line-pureProfit` 對帳，改為兩條新行；
    斷言顯示值 == 引擎、兩行相加 == pureProfit、舊 `sellnow-line-pureProfit` 行已不存在。
  - 新增：memo 與沉沒成本註記文字存在。
- **Playwright**（`e2e/correctness.spec.ts`，新增 1 個，real chromium）：
  現在出售卡顯示「房價損益」+「收回已繳出去的房貸」、舊 `sellnow-line-pureProfit` count=0、
  memo 含「僅本金部分可回收 / 已繳利息」、兩行+變現投入股市對帳到總報酬（±0.1 萬）。

---

## Gate 結果

| Gate | 結果 |
|---|---|
| `npm run build`（TS） | ✅ 0 error |
| `npm test`（Vitest） | ✅ 366 pass（baseline 357 + 新增 9 引擎；元件檔由 36→38） |
| `npm run lint`（oxlint） | ✅ 變更檔（calculator.ts / types / ResultsPanel.tsx）無新增 warning（既有 warning 全在未改動檔） |
| `npx playwright test` | ✅ 37 pass（baseline 36 + 新增 1；real chromium） |

---

## 未完全可驗證 / 註記

- `elapsedInterestPaid` 在本案例可由攤還導出（memo 顯示數字）；若 `holdingYears <= 0` 則 memo 維持
  質性描述（不杜撰）——此為設計上的誠實回退，非缺陷。
- 未改動：`.kiro/steering/governance/**`、`.env`、secrets；MCP 於測試中 mock。
