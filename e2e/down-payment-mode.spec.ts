/**
 * e2e/down-payment-mode.spec.ts — 頭期款（down-payment）第三輸入模式 DOM 契約（design §12 / T-DP12/T-DP13）
 *
 * 誠實分工（沿用 loan-basis-selfpay.spec.ts 策略）：
 *   e2e 無 live FUNRAISE（MCP proxy 不可達）→ 市場價走 App fallback（Math.random 決定性化）。
 *   因此只驗 DOM 契約與相對 movement，不斷言 MCP 依賴的絕對值：
 *     - 切到頭期款模式 → loan-downpayment-input 可見。
 *     - 頭期款 < 最低下限 → loan-downpayment-notice 可見（含 X/Y）；分析後 line-downPaymentCap 出現、
 *       end-wealth 有限（無 — / NaN）。
 *     - 頭期款 > 最低下限 → notice 消失、顯示的貸款額縮小（相對 movement）。
 *     - 預設 program 模式：三個新 testid 皆 ABSENT（T-DP13 回歸）。
 *   引擎層逐位 no-op 與數值 oracle 由 unit/component 層證明。
 *
 * baseline（買價 1500、LTV 預設 70、鑑價 100）→ bankMax = 1050、最低頭期款 Y = 450。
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

test.describe('頭期款模式 DOM 契約（design §12）', () => {
  // --- T-DP12：完整流程（頭期款 → loan/end-wealth 連動；超過上限 → 提示） ---
  test('T-DP12 頭期款 200（< 最低下限 450）→ notice 出現；分析後 line-downPaymentCap 出現、end-wealth 有限；提高到 700 → notice 消失、貸款額縮小', async ({ page }) => {
    await fillBaseline(page);

    // 切到頭期款模式 → input 可見。
    await page.getByTestId('loan-mode-downpayment').click();
    await expect(page.getByTestId('loan-downpayment-input')).toBeVisible();

    // 頭期款 200 < 450 → notice 出現，含 X（銀行最多可貸）與 Y（至少需準備）。
    await page.getByTestId('loan-downpayment-input').fill('200');
    const notice = page.getByTestId('loan-downpayment-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('銀行最多可貸');
    await expect(notice).toContainText('頭期款至少需準備');

    // 讀 readout 的貸款額（capped → = bankMax）。
    const readoutLow = (await page.getByTestId('loan-downpayment-readout').textContent()) ?? '';
    expect(readoutLow).not.toMatch(/NaN|Infinity/);
    const loanLow = num(readoutLow.split('您的貸款額')[1] ?? readoutLow);

    // 分析 → line-downPaymentCap 出現、end-wealth 有限（無 — / NaN）。
    await analyze(page);
    await expect(page.getByTestId('line-downPaymentCap')).toBeVisible();
    const ew = (await page.getByTestId('sellnow-endwealth').textContent()) ?? '';
    expect(ew).not.toMatch(/NaN|Infinity|—/);
    expect(Number.isFinite(num(ew))).toBe(true);

    // 提高頭期款到 700（> 450）→ notice 消失、貸款額縮小（1500 − 700 = 800 < 1050）。
    await page.getByTestId('loan-downpayment-input').fill('700');
    await expect(page.getByTestId('loan-downpayment-notice')).toHaveCount(0);
    const readoutHigh = (await page.getByTestId('loan-downpayment-readout').textContent()) ?? '';
    const loanHigh = num(readoutHigh.split('您的貸款額')[1] ?? readoutHigh);
    expect(loanHigh).toBeLessThan(loanLow);
    // 再分析 → cap 行消失（不再 capped）。
    await analyze(page);
    await expect(page.getByTestId('line-downPaymentCap')).toHaveCount(0);
  });

  // --- T-DP13：預設 program 模式回歸（三個新 testid ABSENT） ---
  test('T-DP13 預設 program 模式：loan-downpayment-input / -notice / line-downPaymentCap 皆 ABSENT', async ({ page }) => {
    await fillBaseline(page);
    // 預設 program 模式：頭期款 input 與 notice 不存在。
    await expect(page.getByTestId('loan-downpayment-input')).toHaveCount(0);
    await expect(page.getByTestId('loan-downpayment-notice')).toHaveCount(0);
    await analyze(page);
    await expect(page.getByTestId('line-downPaymentCap')).toHaveCount(0);
  });
});
