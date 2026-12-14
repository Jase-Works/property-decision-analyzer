# 頭期款（down-payment）第三輸入模式 — 最終驗收摘要

**Date:** 2026-10-18
**Branch:** `end-wealth-redesign` (base `a900f8b`)
**Feature commit:** `4e9815d` — `feat(loan): add 頭期款 (down-payment) third input mode`
**Worktree:** `/Users/jaselin/Desktop/AI Agent/Kiro/property-decision-analyzer/.worktrees/end-wealth-redesign`
**Status:** APPROVED by implement-and-review loop；本步驟完成獨立全新驗證。**STOPPED on branch — 未 merge / 未 push / 未刪 worktree。**

---

## 1. 三模式模型（three-mode model）

貸款輸入模式 `loanInputMode` 由兩種擴充為三種（型別 `LoanInputMode` union）：

| 模式 | 語意 | 貸款金額來源 |
|------|------|--------------|
| `program`（**預設**，依方案 LTV 推算） | 選方案 → 以 LTV / 鑑價 / 額度上限推算 | `resolveLoan(...).loanAmount`（既有邏輯，**未更動**） |
| `manual`（自訂貸款金額） | 使用者直接輸入貸款金額 | 使用者輸入值 |
| `downPayment`（**新增**，頭期款） | 使用者輸入頭期款，借剩餘款項，受銀行上限封頂 | `resolveDownPaymentLoan(買價, 頭期款, bankMax)` |

這對應買方逐字陳述的心智模型：**買價 XXXX 萬 → 先付頭期款（現金）→ 剩餘款項再去跟銀行貸款；但銀行能貸的金額跟成數、鑑價、方案（與個人信用）有關而有上限。**

---

## 2. 銀行上限 + 超限提示（bank-max + over-max notice）邏輯

純函數 `resolveDownPaymentLoan(purchasePrice, downPaymentInput, bankMax)`：

```
wantLoan   = max(0, 買價 − 頭期款)
loanAmount = min(wantLoan, bankMax)      // 封頂於銀行上限；min 為 load-bearing
downPayment     = 買價 − loanAmount       // 封頂後實際頭期款（可能 > 使用者輸入）
capped          = wantLoan > bankMax + EPS
minDownPayment  = max(0, 買價 − bankMax)  // Y
```

- **貸款金額** = 買價 − 頭期款，封頂於 `bankMax`。
- **bankMax 重用既有天花板，逐位元相同**：由呼叫端傳入 `resolveLoan(...).loanAmount`，已含鑑價 floor / LTV / 額度上限 / 混合貸款 / 適用性回退。本函數**不呼叫 `resolveLoan`、不重算任何天花板數學**（design §2 單一真實來源）。
- **超限提示（capped 時）**：提示 **X = 銀行最多可貸（bankMax）**、**Y = 買價 − X = 最低頭期款（minDownPayment）**。文案明示「方案/成數/鑑價上限為估算基準，實際核貸另受**個人信用**等影響」。
- **個人信用未建模（not modeled）**：不虛構信用評分模型；bankMax 僅為方案/成數/鑑價估算基準。
- **`min` 為 load-bearing**：`resolveLoan` 不 clamp LTV ≤ 100，故 bankMax 可能 > 買價；此 `min` 保證 `loanAmount ≤ 買價`，不得化簡為 `= bankMax`（AC-5b 釘死：`resolveDownPaymentLoan(1000, 0, 1200) → 1000`）。
- **無除法 → 任何輸入（≥買價 / ≤0 / 空白 / NaN）皆有限、無 NaN/Infinity。**
- **利率（簡化）**：capped 與非 capped 皆餵 `resolvedLoan.blendedRate`，避免第二套利率權威；為保守簡化（不低估成本），於提示與 breakdown note 誠實標示「利率採方案/加權利率（簡化）」。

---

## 3. 變更的檔案 / 函數 / 型別 / testid

**型別（`src/types/index.ts`）**
- `LoanInputMode` union 加入 `'downPayment'`
- 新增 `DownPaymentResolved` interface（`loanAmount / downPayment / bankMax / wantLoan / capped / minDownPayment`）
- `ScenarioData.downPaymentResolved?`（optional）

**純邏輯（`src/utils/loanProgram.ts`）**
- 新增純函數 `resolveDownPaymentLoan(...)`；`resolveLoan` **未更動**

**引擎（`src/utils/calculator.ts`）**
- `appendEndWealthAndMetaLines` 內單一條件式 `metaLines.push({ id: 'financial.downPaymentCap', ... })`，**僅當 `downPaymentResolved?.capped === true`**；無任何算術變更

**App（`src/App.tsx`）**
- `downPaymentWan` state、三路 `financialForEngine`、串接 `downPaymentResolved`、deps 與新 props

**表單（`src/components/forms/FinancialForm.tsx`）**
- 第三個模式選擇器、頭期款區塊（input / readout / notice）、鑑價 gate 放寬為 program|downPayment、downPayment 模式下共用的 貸款金額/利率 設為 disabled 並衍生

**結果面板（`src/components/results/ResultsPanel.tsx`）**
- 渲染 `line-downPaymentCap` 列並納入 meta-block guard

**新 testid**：`loan-mode-downpayment`、`loan-downpayment-input`、`loan-downpayment-readout`、`loan-downpayment-notice`、`line-downPaymentCap`

---

## 4. 新增的測試（+20 unit / +2 e2e）

- `src/utils/loanProgram.test.ts` **+8**：T-DP1（嚴格預設回歸 `toBe(924.7)`）、T-DP2/3（LIVE resolveLoan 封頂/未封頂）、T-DP4（≥買價→0）、T-DP5（0/負/NaN、bankMax≤price）、**T-DP5b（load-bearing min：`(1000,0,1200)→1000`）**、T-DP6（bankMax 0）、T-DP7（鑑價互動 LIVE）、T-DP8（兩路期末財富皆變動）
- `src/App.downpayment.test.tsx` **新 +2**：T-DP8b（App 連動）、T-DP11（模式切換 program→downPayment→manual→downPayment 無殘留 NaN/Infinity）
- `src/components/forms/FinancialForm.downpayment.test.tsx` **新 +4**：T-DP9a 選擇器 / T-DP9b readout（LIVE resolveLoan bankMax=924.7）/ T-DP9c notice X+Y + 未捨入不變式 / T-DP9d notice 隱藏
- `src/utils/calculator.test.ts` **+3**：capped 時 cap 行存在 + anti-drift；!capped 時缺席；undefined 時缺席
- `src/components/results/ResultsPanel.correctness.test.tsx` **+2**：T-DP10a/b 渲染與預設缺席
- `e2e/down-payment-mode.spec.ts` **新 +2**：T-DP12（頭期款 200 < 下限 450 → notice 出現、cap 行出現、end-wealth 有限；提高到 700 → notice 消失、貸款額縮小）、T-DP13（預設 program 模式三個新 testid 皆 ABSENT）

---

## 5. 預設模式到分（to-the-cent）保留 — 明確確認

- **DEFAULT（`program`）模式重現基準數字到分**：T-DP1 以 `resolveLoan(1321,'一般貸款',{ltvPct:70,appraisalRatioPct:100}).loanAmount` **`toBe(924.7)`** 嚴格相等釘死。
- `downPaymentResolved` 在 program/manual 模式為 `undefined`，故 `financial.downPaymentCap` 列**永不 push** → breakdown DOM 不回歸；e2e T-DP13 確認三個新 testid 在預設模式皆缺席。
- 單元數僅上升（258 → 278），**無任何既有數字被更動** → 這是嚴格保留的可觀測特徵。引擎 `resolveLoan` 與所有 `calculate*`/`sellEndWealth`/`holdEndWealth`/`decideRecommendation` 與 base 逐位元相同（已核 `git diff`）。

---

## 6. 全新驗證結果（fresh verification，本步驟獨立重跑）

於 worktree 根目錄執行，node_modules 已存在（未需 `npm install`）：

| 檢查 | 指令 | 結果 |
|------|------|------|
| Build（`tsc -b && vite build`） | `npm run build` | **PASS — 0 TS errors**（2494 modules transformed；chunk-size 警告僅資訊性） |
| Unit / component | `npm test`（`vitest run`） | **PASS — 278 passed / 278**（11 files，0 failed）= 基準 258 + 新增 20 |
| Lint | `npm run lint`（`oxlint`） | **PASS — exit 0；15 warnings / 0 errors** = 基準 floor（15w/0e）。changed files（App.tsx / FinancialForm.tsx）之警告為既有 set-state-in-effect / exhaustive-deps（smart-defaults effect），**無 NEW 警告** |
| E2E | `npx playwright test` | **PASS — 36 passed / 36**（real chromium）= 基準 34 + 新增 2 |

### 計數 vs 基準

| 套件 | 基準 | 本次全新驗證 | Delta |
|------|------|--------------|-------|
| Unit | 258 | **278** | +20 |
| E2E | 34 | **36** | +2 |
| TS errors | 0 | **0** | 0 |
| Lint warnings / errors | 15 / 0 | **15 / 0** | 0 / 0 |

---

## 7. Git 狀態

- Feature 單一 commit **`4e9815d`** 位於 base **`a900f8b`** 之上（`git log a900f8b..HEAD` 僅此一筆）。
- Branch `end-wealth-redesign` **無 upstream**（`no upstream configured`）→ **未 push、未 merge**。
- 工作區僅有驗證/審查副產物未提交：`.agents/tasks/code-review.md`（修改）、`.agents/tasks/code-review.json`（新檔）、`playwright-report/index.html`（本次重跑再生）；皆非功能原始碼，功能原始碼全數已提交。
- 未觸碰 `.kiro/steering/governance/**`、`.env`、`.env.local`、secrets（`git diff --name-only` 確認）。

**結論：頭期款模式已就緒，分支 `end-wealth-redesign` 等待使用者 review。STOPPED — nothing merged / pushed / worktree deleted。**
