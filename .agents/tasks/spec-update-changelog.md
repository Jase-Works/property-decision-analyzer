# Spec 更新變更紀錄 — D1–D6 鎖定（Spec v2 Draft → v3 LOCKED）

**日期**：2026-10-05
**worktree**：`/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign`
**動作**：將 v2 Draft `design.md §9` 的六個 OPEN QUESTION 鎖定為六項設計決策（D1–D6），更新
`.kiro/specs/property-decision-analyzer/requirements.md` 與 `design.md`。
**範圍限制**：僅更新 spec 文件，**未**改動任何 app 原始碼（符合 STEP 0 要求）。
**對應 app 分支**：`end-wealth-redesign`（由 `transparency-connectivity` @ `ceecc8a` 分出）。

---

## 總覽

| 決策 | v2 OPEN QUESTION | v3 鎖定結果 | requirements 編碼 | design 編碼 |
|------|------------------|-------------|-------------------|-------------|
| **D1** | HOLD 側閒置現金流慣例 V1 還是也要 V2？ | **V1（名目，預設）+ V2（逐年再投資），可切換、逐分對帳、對稱性論述** | REQ-002（AC-002.2~002.7） | §1.2、§1.4、§1.5、§1.6、§2.2b、§5、§8.1 |
| **D2** | LTV 預設數字 / 是否細分首購·第二屋·新青安？ | **貸款方案選擇器（一般/新青安/軍公教築巢/自購住宅利息補貼）→ 可編輯 LTV/利率/額度上限，三者真正驅動模型；真實來源 + 誠實標示 + 適用性限制** | REQ-005（AC-005.1~005.8）、§5.1、§5.2 | §4.5、§4.6、§5、§6、§10 |
| **D3** | v1 房屋類型範圍（停車/工業納入？） | **全 6 類納入；停車空間、工業用標 beta** | REQ-004（AC-004.1、004.6） | §4.1 |
| **D4** | 建議門檻相對 2% 還是絕對金額？ | **絕對金額具名常數 `NEUTRAL_BAND_WAN`（預設 10 萬）** | REQ-003（AC-003.1、003.5） | §1.7、§4.4 |
| **D5** | 型別化件數 MCP 路徑（a per-district / b 不分類型）？ | **(a) per-district `search_actual_sales({ main_use })` + `transaction_year_range`；graceful cache/fallback** | REQ-006（AC-006.5、006.6） | §3、§4.2、§4.3 |
| **D6** | 房地合一稅可抵減成本是否修正？ | **Out of Scope（Phase 2）；保守稅基 + 程式碼/UI 註記** | §1.5、REQ-008（AC-008.5）、§5 | §5、§9 |

---

## D1 — HOLD 側淨租金慣例（V1 預設 + V2 可切換）

**v2 狀態**：§9 OQ1 標為「最重要」，預設 V1，V2 僅「列為可切換選項、待鎖定」。
**v3 變更**：
- **二者皆實作、使用者可切換、預設 V1**（REQ 1.4、AC-002.4）。
- 新增 **V2 逐年複利公式**（非集中近似）：`reinvestedRentalCF = Σ_{y=1..N} netRentalCF_y ×(1+r)^(N−y)`，含負現金流對稱處理（design §1.5）。
- 新增 **逐分對帳義務**（AC-002.5）與 **退化一致性測試** `r=0 → V2==V1`（design §1.6 #2、§8.1）。
- 新增 **對稱性論述**（AC-002.6、design §1.6 #3）：明確說明 V1 偏向 SELL（HOLD 淨租金未投股市）但房產本體仍對稱；V2 嚴格對稱但多一層假設；兩者皆消除舊「只給 SELL 股市加分」缺陷。
- 新增 worked example **§2.2b**（V2 示意值）與型別介面 `IdleCashConvention`、`holdEndWealth(..., yearlyNetRentalCF?)`（design §1.2）。
- 連通性矩陣新增「HOLD 淨租金慣例 V1/V2」列（design §6）。

## D2 — 貸款方案選擇器（取代純 LTV 預設）

**v2 狀態**：§9 OQ2 僅問「LTV 預設數字是否採用、是否細分首購/第二屋/新青安」；REQ-005 僅為「依房屋類型的可編輯 LTV 預設」。
**v3 變更**：
- **升級為「貸款方案選擇器」**：一般貸款 / 新青安 / 軍公教築巢 / 自購住宅利息補貼（REQ-005 AC-005.1）。
- 每方案帶入**三個可編輯參數**：LTV / 利率 / 額度上限（AC-005.2）。
- **三者真正驅動模型**（AC-005.3~005.5、design §4.6）：
  - LTV → loanAmount → initialInvestment → **SELL + HOLD 兩路徑期末財富**。
  - 利率 → 月供/剩餘本金/累計利息 → **HOLD**（SELL 清償貸款亦連動）。
  - 額度上限 → clamp 可貸額，**超出以一般貸款 LTV/利率補足（混合貸款、本金加權利率）**。
- **真實來源 + 誠實標示（HONESTY）**（AC-005.6、§5.1、§5.2）：
  - 已查證（標來源）：新青安（財政部，自 112/8/1：額度 1,000 萬、年限 40 年、寬限 5 年、補貼後最低約 1.775%、補貼至 115/7/31）；築巢優利貸（台灣銀行承辦、成數最高約 8.5 成、利率約 2.06%~2.185% 起）。
  - 無法可靠查證者（標 **「待確認佔位值，以實際銀行/官方公告為準」**，不虛構）：軍公教築巢最新一期細節、自購住宅利息補貼全部數字、隨政策/升息變動之即時值。
  - 明確重申**無即時核貸 API/MCP**（§5.1），不得虛構 API。
- **適用性限制（applicability limits）**（AC-005.7、design §4.6）：selfUseOnly 方案（新青安/自購/築巢）+ 非自用房屋類型（商業用/工業用/停車空間）→ UI 顯示「此優惠一般限自用住宅，[類型] 通常不適用」並**自動回退一般貸款參數**。
- 新增型別 `LoanProgram`、`LoanProgramProfile`、常數表 `LOAN_PROGRAM_PROFILES`（含 `verified`、`selfUseOnly`、`note` 誠實欄位；design §4.5）。
- 連通性矩陣新增「貸款方案 / LTV / 利率 / 額度上限」四列（design §6）；透明度新增 `financial.loanProgram`、`financial.loanBlend` 行（design §5）。

## D3 — 6 類房屋類型含定義 + beta

**v2 狀態**：§9 OQ3 問「停車空間、工業用是否納入 v1 或標 beta」；REQ-004 列 6 類定義但未定 beta。
**v3 變更**：
- **全 6 類納入**（住家用/一般事務所/辦公用/商業用/工業用/停車空間），每類**擴寫定義/說明**（AC-004.1）。
- **停車空間、工業用標示 `isBeta=true`「beta — 資料較少，僅供參考」**（AC-004.6、design §4.1）。
- 型別 `HouseTypeProfile` 新增 `isBeta`、`isSelfUseOnly`（後者供 D2 適用性判定；design §4.1）。

## D4 — 建議門檻改絕對金額

**v2 狀態**：AC-003.1 用相對門檻 `threshold = max(SELL,HOLD) × 2%`；§9 OQ4 問是否改絕對金額。
**v3 變更**：
- 門檻改為**絕對金額具名常數** `NEUTRAL_BAND_WAN = 10`（萬元）（AC-003.1、AC-003.5、design §1.7、§4.4）。
- 規則：`diff = HOLD − SELL`；`diff > 10 → 持有`、`diff < −10 → 賣`、`|diff| ≤ 10 → 中性`。
- 建議文案須載明中性區間 ±10 萬與所採 HOLD 慣例（AC-003.4）。
- 文件化理由：「低於此金額差異落在模型假設誤差內，視為無顯著差別」；§2.3 worked example 更新為絕對門檻判定。

## D5 — 型別化流動性件數

**v2 狀態**：§9 OQ5 問「(a) per-district 帶 main_use / (b) 只型別化價格」。
**v3 變更**：
- 採 **(a)**：per-district `search_actual_sales({ main_use })` 計數，一律 `transaction_year_range`（AC-006.5、design §4.2、§4.3）。
- **graceful cache/fallback**（AC-006.6）：memo key 擴充含 `main_use`（防跨類型污染）；型別化失敗 → 退「不分類型件數 + 明確標示」→ 靜態快取 → 整合前行為；永不 block/丟錯。
- design §3 標明「折價算術不變，只換 counts 來源」。

## D6 — 房地合一稅可抵減成本 Out of Scope

**v2 狀態**：§9 OQ6 問「是否同時修正可輸入可抵減成本」，暫列 enhancement。
**v3 變更**：
- **明確鎖定為 Out of Scope（Phase 2）**（REQ 1.5、design §9.2）。
- 維持**保守稅基**（售價 − 購入價，未扣可抵減成本，稅額偏高）。
- 新增**程式碼/UI 註記義務**（AC-008.5、design §5 稅行 note）：「稅基未扣可抵減取得成本/改良費用，為保守估計（偏高）；精確稅基屬 Phase 2」。

---

## 一併明確「保留」的正確透明度／連通性行為（STEP 0 要求）

以下既有正確行為在 v3 spec 中**明確保留**（design §7.1、requirements REQ-006~010）：

- 流動性折價套用於**毛售價**、於交易成本與稅**之前**（避免重複計算）；SELL/HOLD/損益兩平/圖表共用同一 `discountFactor`（SSOT）。
- 利息/本金拆分：利息計入報酬、本金償還轉為資產（售屋時從剩餘貸款扣除）。
- 逐行透明度由**引擎同源**（engine-sourced）內插，`ResultsPanel` 純 render、不漂移（anti-drift）。
- 總體假設 SSOT，標示為**情境假設/what-if**，非預測；macro 模型維持**手調 what-if**（重新擬合＝Phase 2，Out of Scope）。
- 誠實的「成交件數/流動性指標」語意（非官方移轉棟數、非預測）。
- 無 false precision（NaN/Infinity → sentinel '—'；公式字串位數與卡片一致）。
- 年化前向單一視野（`annualizationYears = holdingPeriodYears`），不回歸混用視野。

---

## 驗證與下一步

- 本次為 spec 文件更新（L3，文件類），**未**改 app 原始碼；無需執行 build/test（屬 Phase 1 規劃產出）。
- 檔案落點（worktree 內）：
  - `.kiro/specs/property-decision-analyzer/requirements.md`（v3）
  - `.kiro/specs/property-decision-analyzer/design.md`（v3）
  - `.agents/tasks/spec-update-changelog.md`（本檔）
- 下一步：進入 design review → TDD 實作（依 design §8 測試策略，V1/V2 oracle、D2 連動與混合貸款、D5 mock MCP、D4 門檻邊界、無 NaN）。

**END OF CHANGELOG**
