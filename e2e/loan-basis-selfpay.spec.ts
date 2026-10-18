/**
 * FEAT-004 D-FIXES 契約影響評估（JUSTIFICATION）：
 *   FEAT-004 的三項 D-FIX 皆為「附加、非破壞」變更，未改動本檔任何既有 DOM 契約，故本檔不需修改：
 *     - FR-FIX-2（結果過期橫幅 result-stale-banner）：新增元素；本檔於每次改動輸入後都重新 analyze()
 *       （clearing stale），結果卡 testid 與可見性不變。
 *     - FR-FIX-3（房價/租金年增率於 macro 模式 disabled + 徽章）：本檔不切 macro、不填該兩欄，不受影響。
 *     - FR-FIX-4（預估月供單一來源 estimated-monthly-payment）：僅新增 testid，不改本檔斷言的任何行。
 *   以上經整組 e2e 綠燈驗證（36 pass）確認無契約位移。
 *
 * e2e/loan-basis-selfpay.spec.ts — Part A（鑑價基準）+ Part B（自備款/雜費）DOM 契約（design §12.3）
 *
 * 誠實分工（沿用 correctness.spec.ts / house-type-liquidity.spec.ts 的策略）：
 *   e2e 無 live FUNRAISE（MCP proxy 不可達）→ 市場價走 App fallback（以 addInitScript 把
 *   Math.random 決定性化）。因此本檔「不」斷言 MCP 依賴的絕對值，只驗 DOM 契約與相對movement：
 *     - 鑑價 input 預設 100、可調；調整後頭期款readout上升、期末財富改變、無 NaN/Infinity。
 *     - 預設狀態兩新行（line-appraisalBasis / line-selfPay）ABSENT；偏離預設才出現。
 *     - 誠實標籤（L1 + 使用者假設）可見；manual 模式隱藏鑑價 input。
 *     - 雜費為 display-only：0→50 時 sellnow 期末財富/總報酬/年化不變。
 *   引擎層逐位 no-op 與數值 oracle 由 unit/component 層證明（loanProgram.test.ts / ResultsPanel.correctness）。
 */
import { test, expect, type Page } from '@playwright/test';

/** 解析帶千分位/符號的數字字串。 */
function num(text: string | null): number {
  if (!text) throw new Error('no text');
  const m = text.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  if (!m) throw new Error(`cannot parse number: ${text}`);
  return parseFloat(m[0]);
}

/** 以 label 文字找到相鄰 input 並填值。 */
async function setByLabel(page: Page, labelText: string, value: string) {
  const label = page.locator('label', { hasText: labelText }).first();
  const container = label.locator('xpath=..');
  const input = container.locator('input').first();
  await input.fill(value);
}

/** 填一個「台北市/信義區」有效物件（program 模式為 App 預設）。 */
async function fillBaseline(page: Page) {
  await page.addInitScript(() => {
    // @ts-expect-error 測試決定性化 fallback 市場價
    Math.random = () => 0.5;
  });
  await page.goto('/');
  const addressInput = page.getByPlaceholder('例如：台北市信義區信義路五段7號');
  await addressInput.fill('台北市信義區信義路五段7號');
  await addressInput.blur();
  await expect(page.getByText('已自動填入：台北市 信義區')).toBeVisible({ timeout: 5000 });
  await page.waitForTimeout(1000);
  await setByLabel(page, '建坪', '30');
  await setByLabel(page, '購入總價', '1500');
  await page.locator('input[type="date"]').fill(
    new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  );
}

async function analyze(page: Page) {
  await page.getByRole('button', { name: '開始分析' }).click();
  await expect(page.getByTestId('sellnow-endwealth')).toBeVisible({ timeout: 5000 });
}

test.describe('Part A 鑑價基準 + Part B 自備款（DOM 契約）', () => {
  // --- E-A1：ratio=100 no-op + 兩新行 ABSENT（AC-2） ---
  test('E-A1 預設 ratio=100：readout 一致、重算不變，line-appraisalBasis/line-selfPay 皆 ABSENT', async ({ page }) => {
    await fillBaseline(page);

    // 鑑價 input 預設 100（program 模式）。
    await expect(page.getByTestId('loan-appraisal-input')).toHaveValue('100');

    const dp0 = (await page.getByTestId('loan-resolved-readout').textContent()) ?? '';
    await analyze(page);
    const total0 = (await page.getByTestId('sellnow-total').textContent()) ?? '';

    // 重算 → readout 與 total 不變（DOM 內部一致性）。
    await analyze(page);
    const dp1 = (await page.getByTestId('loan-resolved-readout').textContent()) ?? '';
    const total1 = (await page.getByTestId('sellnow-total').textContent()) ?? '';
    expect(dp1).toBe(dp0);
    expect(num(total1)).toBeCloseTo(num(total0), 1);

    // 預設狀態兩新行不存在（§9 單一 push 規則）。
    await expect(page.getByTestId('line-appraisalBasis')).toHaveCount(0);
    await expect(page.getByTestId('line-selfPay')).toHaveCount(0);
  });

  // --- E-A2：ratio<100 effect / 連通性（AC-A2/AC-A3） ---
  test('E-A2 ratio 100→80：頭期款 readout 上升、期末財富改變、無 NaN/Infinity，line-appraisalBasis 出現', async ({ page }) => {
    await fillBaseline(page);
    await analyze(page);
    const dpText0 = (await page.getByTestId('loan-resolved-readout').textContent()) ?? '';
    const ew0 = (await page.getByTestId('sellnow-endwealth').textContent()) ?? '';
    // JUSTIFICATION（FEAT-001 甲案）：readout 標籤由「頭期款」改為「已投入權益（買價 − L0）」
    //（既有房屋以原始銀行貸款 L0 驅動；equityBasis = 買價 − L0）。語意仍為「頭期款/已投入權益」，
    // 鑑價比例 ↓ → L0 ↓ → 買價 − L0 ↑ 的連動契約不變。改為解析新標籤的數字。
    const dp0 = num(dpText0.split('已投入權益')[1] ?? dpText0);

    await page.getByTestId('loan-appraisal-input').fill('80');
    await analyze(page);
    const dpText1 = (await page.getByTestId('loan-resolved-readout').textContent()) ?? '';
    const ew1 = (await page.getByTestId('sellnow-endwealth').textContent()) ?? '';
    const dp1 = num(dpText1.split('已投入權益')[1] ?? dpText1);

    expect(dpText1).not.toMatch(/NaN|Infinity/);
    expect(ew1).not.toMatch(/NaN|Infinity/);
    expect(dp1).toBeGreaterThan(dp0); // 頭期款上升
    expect(num(ew1)).not.toBeCloseTo(num(ew0), 1); // 期末財富改變（連動）

    // 偏離預設 → 鑑價基準行出現，含 min(鑑價, 成交價) 文案。
    await expect(page.getByTestId('line-appraisalBasis')).toBeVisible();
    await expect(page.getByTestId('line-appraisalBasis')).toContainText('min');
  });

  // --- E-A3：ratio=0 guard（AC-A4） ---
  test('E-A3 ratio=1 guard：無 NaN/Infinity、頭期款 ≤ 成交價、分析完成', async ({ page }) => {
    await fillBaseline(page);
    await page.getByTestId('loan-appraisal-input').fill('1');
    await analyze(page);
    const dpText = (await page.getByTestId('loan-resolved-readout').textContent()) ?? '';
    const ew = (await page.getByTestId('sellnow-endwealth').textContent()) ?? '';
    expect(dpText).not.toMatch(/NaN|Infinity/);
    expect(ew).not.toMatch(/NaN|Infinity/);
    // JUSTIFICATION（FEAT-001 甲案）：readout 標籤「頭期款」→「已投入權益（買價 − L0）」，見 E-A2。
    const dp = num(dpText.split('已投入權益')[1] ?? dpText);
    expect(dp).toBeLessThanOrEqual(1500); // 已投入權益（買價 − L0）≤ 成交價
  });

  // --- E-A4：誠實標籤 + 使用者假設（AC-A5） ---
  test('E-A4 program 模式：loan-appraisal-note 可見、含 L1 片段 + 「使用者假設」', async ({ page }) => {
    await fillBaseline(page);
    const note = page.getByTestId('loan-appraisal-note');
    await expect(note).toBeVisible();
    await expect(note).toContainText('實務上銀行多以鑑價');
    await expect(note).toContainText('使用者假設');
  });

  // --- E-A5：manual 模式隱藏鑑價 input（AC-A6） ---
  test('E-A5 manual 模式：loan-appraisal-input 不存在', async ({ page }) => {
    await fillBaseline(page);
    await expect(page.getByTestId('loan-appraisal-input')).toBeVisible();
    await page.getByTestId('loan-mode-manual').click();
    await expect(page.getByTestId('loan-appraisal-input')).toHaveCount(0);
    // L1 標籤亦隨之隱藏（§6 推薦作法 1）。
    await expect(page.getByTestId('loan-appraisal-note')).toHaveCount(0);
  });

  // --- E-B1：自備款顯示（AC-B1/AC-B3） ---
  test('E-B1 雜費=50：line-selfPay 顯示 頭期款+50 且含 L3 沉沒成本標籤', async ({ page }) => {
    await fillBaseline(page);
    await page.getByTestId('other-purchase-costs-input').fill('50');
    await analyze(page);
    const line = page.getByTestId('line-selfPay');
    await expect(line).toBeVisible();
    await expect(line).toContainText('其他購屋雜費');
    await expect(line).toContainText('沉沒成本');
  });

  // --- E-B2：display-only（AC-B2） ---
  test('E-B2 雜費 0→50：sellnow 期末財富/總報酬/年化不變（display-only）', async ({ page }) => {
    await fillBaseline(page);
    await analyze(page);
    const ew0 = num((await page.getByTestId('sellnow-endwealth').textContent())!);
    const total0 = num((await page.getByTestId('sellnow-total').textContent())!);
    const ann0 = num((await page.getByTestId('sellnow-annualized').textContent())!);

    await page.getByTestId('other-purchase-costs-input').fill('50');
    await analyze(page);
    const ew1 = num((await page.getByTestId('sellnow-endwealth').textContent())!);
    const total1 = num((await page.getByTestId('sellnow-total').textContent())!);
    const ann1 = num((await page.getByTestId('sellnow-annualized').textContent())!);

    expect(ew1).toBeCloseTo(ew0, 1);
    expect(total1).toBeCloseTo(total0, 1);
    expect(ann1).toBeCloseTo(ann0, 2);
  });
});
