/**
 * e2e/down-payment-mode.spec.ts — 房屋狀態（成屋/預售屋）貸款模型 DOM 契約（design §13 / T-P15/T-P16）
 *
 * 取代舊的「頭期款第三輸入模式」e2e（舊模型 loan=min(買價−頭期款, 買價×LTV) 已廢止；
 * 見 summary「被取代的測試」）。
 *
 * 誠實分工（沿用 loan-basis-selfpay.spec.ts 策略）：
 *   e2e 無 live FUNRAISE（MCP proxy 不可達）→ 市場價走 App fallback（Math.random 決定性化）。
 *   因此只驗 DOM 契約與相對 movement，不斷言 MCP 依賴的絕對值：
 *     - 切到預售屋 → loan-downpayment-input 可見；輸入頭期款 → loan-presale-readout 顯示
 *       貸款母數/銀行貸款/自備款/總現金 4 個欄位（皆有限，無 NaN）；分析後 line-presaleFunding
 *       出現、end-wealth 有限。
 *     - 頭期款增加 → 貸款母數縮小 → 顯示的銀行貸款縮小（相對 movement）。
 *     - 預設成屋模式：loan-downpayment-input / loan-presale-readout / line-presaleFunding 皆 ABSENT。
 *   引擎層數值 oracle（321→700/300/621 等）由 unit/component 層證明。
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

/** 填一個「台北市/信義區」有效物件（成屋為 App 預設）。 */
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

test.describe('房屋狀態（成屋/預售屋）DOM 契約（design §13）', () => {
  // --- T-P15：完整流程（切預售屋 → 頭期款 → readout 4 數字 + line-presaleFunding + end-wealth 有限） ---
  test('T-P15 預售屋：頭期款 321 → readout 4 欄位有限；分析後 line-presaleFunding 出現、end-wealth 有限；頭期款升到 700 → 顯示貸款縮小', async ({ page }) => {
    await fillBaseline(page);

    // 切到預售屋 → input 可見。
    await page.getByTestId('house-status-presale').click();
    await expect(page.getByTestId('loan-downpayment-input')).toBeVisible();

    // 頭期款 321 → readout 顯示 貸款母數/銀行貸款/自備款/總現金，皆有限。
    await page.getByTestId('loan-downpayment-input').fill('321');
    const readoutLow = page.getByTestId('loan-presale-readout');
    await expect(readoutLow).toBeVisible();
    await expect(readoutLow).toContainText('貸款母數');
    await expect(readoutLow).toContainText('銀行貸款');
    await expect(readoutLow).toContainText('自備款');
    await expect(readoutLow).toContainText('今日總現金');
    const readoutLowText = (await readoutLow.textContent()) ?? '';
    expect(readoutLowText).not.toMatch(/NaN|Infinity/);
    // 擷取「銀行貸款」欄位的數字（頭期款 321 → 母數 1179）。
    const bankLoanLow = num(readoutLowText.split('銀行貸款')[1] ?? readoutLowText);

    // 誠實 caption 存在。
    await expect(page.getByTestId('loan-presale-credit-note')).toBeVisible();

    // 分析 → line-presaleFunding 出現、end-wealth 有限（無 — / NaN）。
    await analyze(page);
    await expect(page.getByTestId('line-presaleFunding')).toBeVisible();
    const ew = (await page.getByTestId('sellnow-endwealth').textContent()) ?? '';
    expect(ew).not.toMatch(/NaN|Infinity|—/);
    expect(Number.isFinite(num(ew))).toBe(true);

    // 頭期款升到 700（母數 800 < 1179）→ 顯示的銀行貸款縮小（相對 movement）。
    await page.getByTestId('loan-downpayment-input').fill('700');
    const readoutHighText = (await page.getByTestId('loan-presale-readout').textContent()) ?? '';
    const bankLoanHigh = num(readoutHighText.split('銀行貸款')[1] ?? readoutHighText);
    expect(bankLoanHigh).toBeLessThan(bankLoanLow);
  });

  // --- T-P16：預設成屋模式回歸（預售屋 testid 皆 ABSENT） ---
  test('T-P16 預設成屋：loan-downpayment-input / loan-presale-readout / line-presaleFunding 皆 ABSENT，貸款 = 買價 × 成數', async ({ page }) => {
    await fillBaseline(page);
    // 預設成屋：頭期款 input 與 presale readout 不存在。
    await expect(page.getByTestId('loan-downpayment-input')).toHaveCount(0);
    await expect(page.getByTestId('loan-presale-readout')).toHaveCount(0);
    // 成屋 program 模式：loan-resolved-readout 顯示 買價 × 成數推算的貸款額（有限）。
    const resolved = (await page.getByTestId('loan-resolved-readout').textContent()) ?? '';
    expect(resolved).not.toMatch(/NaN|Infinity/);
    expect(Number.isFinite(num(resolved))).toBe(true);
    await analyze(page);
    await expect(page.getByTestId('line-presaleFunding')).toHaveCount(0);
  });
});
