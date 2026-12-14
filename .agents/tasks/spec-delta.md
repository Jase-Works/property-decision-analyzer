# Spec Delta — 鎖定 8 項 Human 決策

**日期**: 2026-10-18 · **分支**: `end-wealth-redesign`（HEAD 57b4b42）
**改動範圍**: 僅 docs —— `requirements.md`（2.0.0 → 2.1.0）、`design.md`（2.0.0 → 2.1.0）。**未**動 `src/`、tests、governance、.env/secrets。
**性質**: 將原 OPEN QUESTIONS 以 Human 鎖定決策解除，使 requirements/design 於實作前內部一致。

---

## 逐一決策 → 改了哪裡

### 決策 #1 — 自住設算租金：不支援，KEEP 僅出租（RENT-OUT）
- **requirements.md**：§0 KEEP 描述改為「繼續持有並出租」；§1.2 Out of Scope 新增「自住設算租金 IGNORE」；§3.1 FR-F1 由「租金收入／自住設算租金」改為「租金收入（出租情境 only）」，移除自住分支；§10 #1 鎖定。
- **design.md**：§1.1 資料流 KEEP 因子移除「設算租金」；§3.1 刪除「自住設算租金」列並加註「僅出租情境」；§9 #1 鎖定。

### 決策 #2 — 維修%/年：系統建議 1%/年（今日現值），可編輯
- **requirements.md**：§3.1 FR-F4 預設由「OPEN Q2（0.5–1%）」改為「1%/年，以今日現值計，system suggests / user-editable」；FR-F4 說明列同步；§10 #2 鎖定。
- **design.md**：§3.1 維修列公式基數明定「今日現值」、預設 1%、試算改為 1300×1%=13 萬/年；新增「維修費預設變更備註」保護 §4.1 oracle；§9 #2 鎖定。

### 決策 #3 — 出租所得稅：預設開啟（on），可編輯（可關/改率）
- **requirements.md**：§3.1 FR-F8 預設由「OPEN Q3（預設可關）」改為「預設開啟（prefilled/on），可關／改率」；新增 FR-F8 說明列；§10 #3 鎖定。
- **design.md**：§3.1 出租所得稅列預設改「預設開啟、系統預帶稅率/比例」；§5 連通矩陣綜所稅列改「預設開啟」；§9 #3 鎖定。

### 決策 #4 — 流動性燈號門檻：同城各區成交件數百分位三等分（前1/3綠、中1/3黃、後1/3紅）
- **requirements.md**：§4.2 新增 FR-O6b 明定三等分門檻（同城）；§10 #4 鎖定。
- **design.md**：§3.3 新增「折價 vs 燈號分工」說明（折價用連續 score、燈號用三等分）；§4.2 評分卡表流動性列門檻改為三等分，並加具名常數虛擬碼（pctl ≥2/3 綠 / 1/3–2/3 黃 / <1/3 或 null 紅，same-city 母體）；§9 #4 鎖定。

### 決策 #5 — 難以金錢量化因子：IGNORE，不實作；評分卡最小化
- **requirements.md**：§1.2 Out of Scope 新增此項；§3.4 由「入評分卡（FR-F19~22）」整段改為「IGNORE，不實作」，波動註記標為 trivial 才可選；§4.2 FR-O5 改為「評分卡最小化，只留流動性＋可選波動註記」，刪除資金彈性/房東心力；§10 #5 鎖定。
- **design.md**：§3.4 改為「IGNORE，不實作」；§4.2 評分卡表刪除資金彈性/房東心力列、僅留流動性（核心）＋波動（可選），並註明「已移除」；§1.1 資料流輸出框同步；§9 #5 鎖定。

### 決策 #6 — N：預設 5、範圍 1–30、可編輯
- **requirements.md**：§10 #6 鎖定（高階驗收 §9 與 §4 原已用 N）。
- **design.md**：§1.1 資料流情境標「N 預設5/範圍1-30」；§5 連通矩陣 N 列加註預設/範圍；§9 #6 鎖定。

### 決策 #7 — 綜合建議：財務期末財富贏家即建議；紅燈不翻轉只加 WARNING；保留 NEUTRAL_BAND
- **requirements.md**：§4.3 FR-O8 由「評分卡限定（含紅燈可能覆寫）」改為「財務贏家即建議，紅燈不翻轉、僅加 WARNING，保留 NEUTRAL_BAND_WAN」；§10 #7 鎖定。
- **design.md**：§4.3 決策規則區塊重寫（主結論＝財務贏家、流動性＝加註不翻轉、保留 NEUTRAL_BAND_WAN、紅燈 WARNING 文案）；§9 #7 鎖定。

### 決策 #8 — 通膨：真正接線（非 inert），透過 macro CPI 連到房價/租金成長
- **requirements.md**：§1.1 In Scope 總體因子加「含通膨」；§3.3 新增 FR-F16b（通膨必須接線、綁 CPI、改標籤）；§7 FR-T2 把通膨列為「inert 的例外」並要求改標籤；§10 #8 鎖定。
- **design.md**：§1.1 資料流情境加「通膨率[真正接線]」；§3.3 新增「通膨真正接線」小節（通膨率＝macro CPI single source、連接點 resolveGrowthRates、manual/macro 分流標籤、標籤改 what-if）；§5 連通矩陣通膨列由 **inert** 改為「= macro CPI 參數，驅動成長與結果」；§9 #8 鎖定。

---

## 保留不動（刻意）
- 甲案貸款模型（§2 D-LOAN）：原始購屋→攤還今日剩餘；`equityBasis = 買價 − 原始銀行貸款`；成屋/預售屋只記錄原始結構、不餵新購頭期款（FR-LOAN-1/4、FR-FIX-1）。本次僅依使用者訊息 #5 細化輸入欄位（成屋＝自備款+銀行貸款；預售屋＝頭期款+自備款+銀行貸款，標示由使用者輸入），語意不變。
- Worked-example oracles：原貸800/2.1%/30y/持有5年 → remaining ≈ **699.05**；equityBasis = **200 萬**；完整範例 SELL **894.8** vs KEEP **1329.4**（差額 +434.6）。全部保留。
- 其餘 D-FIXES（§5）、透明度（§6/§7）、測試策略（§8）骨架不變。

---

## ⚠️ 需 design-review 檢查的衝突/張力點（iteration 2：已收斂）

1. **維修預設 0.5%→1%（今日現值）vs 既有 worked example**（design §3.1 備註、§9.1）— **PASS（review 已確認）**
   - §4.1 完整範例用「固定年持有成本 2 萬」得出 oracle（KEEP 1329.4）；它**未**套用新 1% 現值預設（1300×1%=13 萬/年）。
   - design §3.1 備註已說明「範例固定值 ≠ 實作預設」，oracle 據此保留。

2. **通膨 manual vs macro 分流**（design §3.3）— **已定案**
   - 通膨透過 macro CPI 生效；manual 模式下房價/租金年增率由使用者直接指定、通膨不覆寫，欄位誠實標示「僅於 macro 成長模式生效」。macro 模式為真正驅動值（符合 #8）、manual 模式誠實揭露不生效（符合 FR-T2）。

3. **通膨單一 CPI 來源（決策 #8，原 MEDIUM）→ 已定案為方案 A**（design §3.3、§5、§9）
   - **移除** `ScenarioForm.inflationRate` 畫面欄位與 `ScenarioData.inflationRate` 型別；CPI/通膨**唯一**來源 = 既有 `MacroAssumptionsEditor.cpiGrowthRate`（真正驅動 `resolveGrowthRates(macro)`）。
   - 實作期同步清理所有帶 `inflationRate:n` 的測試 fixture 與情境 preset。畫面僅一個 CPI 來源，杜絕「兩個 CPI 欄位並存」矛盾。接線斷言入 design §8。

4. **流動性 score 連續值 vs 燈號三等分 + no-signal（決策 #4，原 MEDIUM）→ 已定案**（design §3.3、§4.2、requirements FR-O6b）
   - 折價金額用連續百分位 `score`（no-signal=1.0 fail-toward-no-penalty → 折價 0%）；燈號用三等分 `pctl`，且 **no-signal（score=null / cityDistrictN≤1 / uniform(max===min)）一律歸紅並標「資料不足」**，明文禁止沿用折價的 score=1.0 判綠。ties 取較低 rank 兩處一致。
   - **可實作性補強（iteration 2 design-review F-1，原 MEDIUM）→ 已定案**：原規則要求偵測 `uniform(max===min)`，但現行 `LiquidityResolved` 無 counts 陣列、無旗標，uniform 塌縮為 `score=1.0` 與「真·最高百分位」二義，燈號端無從分辨。定案於 `LiquidityResolved` 新增 `noSignal: boolean`（= `score=null ∨ cityDistrictN≤1 ∨ max===min`），於 `resolveLiquidity`／`resolveLiquidityByType.fromCounts` 等 counts-in-scope 處設定；燈號僅讀此旗標判紅。型別/引擎變更規格記於 design §3.3、§4.2、§5、§8，requirements FR-O6b；為實作期落實，docs 不改 `src/`。

5. **equityBasis vs 使用者輸入自備款/頭期款（design-review 新增 MEDIUM）→ 已定案**（design §2.1、§5、requirements §2）
   - `equityBasis = 買價 − L0` 為唯一 single source（oracle 200 萬依此）；使用者輸入自備款/頭期款為呈現/對帳用、不進計算；不一致（>ε）時顯示誠實提示但不覆寫 equityBasis。

6. **決策 #5 移除 FR-F19~F22 後的編號空缺** — **PASS（NIT-1）**
   - requirements §3.4 已加編號備註標明 F19~F22 已停用、不重編 F1~F18；§4.2 FR-O5 已改寫、§9 驗收未逐項引用 F19~F22。

7. **worked-example 房地合一稅率 15% 為示意值（NIT-2）** — **PASS（已加備註）**
   - design §4.1 完整範例持有 15 年時以 **15%** 示意稅率導出 pinned oracle（KEEP 1329.4）；真實引擎 `getCapitalGainsTaxRate(15)` 落在 >10 年級距 = **10%**。design §4.1 已加備註標明示意稅率 ≠ 引擎級距，headline oracle 由引擎全精度計算，備註不改任何 pinned oracle。非 blocking。

---

**END OF SPEC DELTA**
