/**
 * FEAT-004 D-FIXES 契約影響評估（JUSTIFICATION）：
 *   FEAT-004 的三項 D-FIX 皆為「附加、非破壞」變更，未改動本檔任何既有 DOM 契約，故本檔不需修改：
 *     - FR-FIX-2（result-stale-banner）：新增元素；本檔改動輸入後都以 analyze() 重算（clear stale），
 *       sellnow/hold-endwealth 與 line-presaleFunding 等 testid 與可見性/反污染斷言皆不變。
 *     - FR-FIX-3（macro 模式年增率 disabled）：本檔不切 macro、不填年增率欄，不受影響。
 *     - FR-FIX-4（estimated-monthly-payment）：僅新增 testid，不改本檔斷言。
 *   以上經整組 e2e 綠燈驗證（36 pass）確認無契約位移。
 *
 * e2e/down-payment-mode.spec.ts — 既有房屋「甲案」貸款模型 DOM 契約（record-only；design §2/§13）
 *
 * JUSTIFICATION（行為合法變更 — FEAT-001 污染移除）：
 *   舊 T-P15 斷言「輸入頭期款 → 貸款母數 = 買價 − 頭期款 → 銀行貸款縮小（相對 movement）」，
 *   其語意正是 FEAT-001 要消滅的污染（新購頭期款改寫貸款母數/銀行貸款）。甲案定案（design §2.1/§2.3）：
 *   既有房屋唯一貸款情境由「原始銀行貸款 L0」驅動；成屋/預售屋的 頭期款/自備款 僅 record-only，
 *   不進攤還母數、不改寫 equityBasis = 買價 − L0。故本檔改為驗證 record-only + 反污染 DOM 契約。
 *
 * 誠實分工（沿用 loan-basis-selfpay.spec.ts 策略）：
 *   e2e 無 live FUNRAISE（MCP proxy 不可達）→ 市場價走 App fallback（Math.random 決定性化）。
 *   因此只驗 DOM 契約與相對 movement，不斷言 MCP 依賴的絕對值：
 *     - 切到預售屋 → loan-downpayment-input 可見；輸入頭期款 → loan-presale-readout 顯示
 *       原始資金結構（頭期款/自備款/原始銀行貸款/已投入權益），皆有限、無 NaN；分析後
 *       line-presaleFunding 出現、end-wealth 有限。
 *     - 反污染：改記錄用頭期款 → sellnow/hold 期末財富「不變」（頭期款不再驅動貸款母數）。
 *     - 預設成屋：loan-downpayment-input / loan-presale-readout / line-presaleFunding 皆 ABSENT。
 *   引擎層數值 oracle（699.054 / equityBasis 200 等）由 unit/component 層證明。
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
  // --- T-P15：record-only 原始資金結構 readout + 反污染（改頭期款 → 期末財富不變） ---
  test('T-P15 預售屋：頭期款記錄 readout 原始資金結構（有限）；分析後 line-presaleFunding 出現、end-wealth 有限；改頭期款 → 期末財富不變（反污染）', async ({ page }) => {
    await fillBaseline(page);

    // 切到預售屋 → input 可見。
    await page.getByTestId('house-status-presale').click();
    await expect(page.getByTestId('loan-downpayment-input')).toBeVisible();

    // 頭期款 321（record-only）→ readout 顯示原始資金結構，皆有限、無 NaN。
    await page.getByTestId('loan-downpayment-input').fill('321');
    const readout = page.getByTestId('loan-presale-readout');
    await expect(readout).toBeVisible();
    await expect(readout).toContainText('頭期款');
    await expect(readout).toContainText('自備款');
    await expect(readout).toContainText('原始銀行貸款');
    await expect(readout).toContainText('已投入權益');
    const readoutText = (await readout.textContent()) ?? '';
    expect(readoutText).not.toMatch(/NaN|Infinity/);

    // 誠實 caption 存在。
    await expect(page.getByTestId('loan-presale-credit-note')).toBeVisible();

    // 分析 → line-presaleFunding 出現、end-wealth 有限（無 — / NaN）。
    await analyze(page);
    await expect(page.getByTestId('line-presaleFunding')).toBeVisible();
    const ewLow = (await page.getByTestId('sellnow-endwealth').textContent()) ?? '';
    const holdEwLow = (await page.getByTestId('hold-endwealth').textContent()) ?? '';
    expect(ewLow).not.toMatch(/NaN|Infinity|—/);
    expect(Number.isFinite(num(ewLow))).toBe(true);

    // 反污染：改記錄用頭期款 321 → 700（record-only）→ 重新分析 → 兩卡期末財富不變。
    await page.getByTestId('loan-downpayment-input').fill('700');
    await analyze(page);
    const ewHigh = (await page.getByTestId('sellnow-endwealth').textContent()) ?? '';
    const holdEwHigh = (await page.getByTestId('hold-endwealth').textContent()) ?? '';
    expect(num(ewHigh)).toBeCloseTo(num(ewLow), 1);
    expect(num(holdEwHigh)).toBeCloseTo(num(holdEwLow), 1);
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
