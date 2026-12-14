import { test, expect, type Page } from '@playwright/test';

/**
 * e2e/house-type-liquidity.spec.ts — CONCERN-1：房屋類型 → 流動性 readout 的 DOM 契約
 *
 * 誠實分工（為何不在 e2e 斷言「型別化移動」）：
 *   e2e 無 live FUNRAISE（MCP proxy 不可達）→ fetchDistrictCountsByType / fetchDistrictCounts
 *   皆回 null → App 的 effectiveLiquidity 回退「靜態快取 resolveLiquidity」。因此型別化「真的
 *   移動」由元件層 src/App.concern1.test.tsx（注入確定性 MCP）驗證；本 e2e 於真實 chromium
 *   驗 DOM 契約：流動性 readout（百分位 / 折價）渲染且數值有限、無 NaN；切換房屋類型後 readout
 *   保持一致（不崩、不出現 NaN/Infinity）。沿用 correctness.spec.ts 的「DOM 內部一致性」策略。
 *
 * 既有 25 e2e（correctness + street-pricing）保持不動且續過。
 */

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

/** 填一個「台北市/信義區」有效物件（信義區在靜態快取 → 回退時百分位可讀）。 */
async function fillTaipeiXinyi(page: Page) {
  await page.addInitScript(() => {
    Math.random = () => 0.5; // 決定性化 fallback 市場價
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

test.describe('CONCERN-1 房屋類型 → 流動性 readout（DOM 契約）', () => {
  test('流動性 readout 渲染（百分位 + 折價），數值有限、無 NaN', async ({ page }) => {
    await fillTaipeiXinyi(page);

    // readout 直接可見（ScenarioForm 流動性區塊無摺疊）。
    await expect(page.getByTestId('liquidity-percentile')).toBeVisible();
    await expect(page.getByTestId('liquidity-discount')).toBeVisible();

    const discountText = (await page.getByTestId('liquidity-discount').textContent()) ?? '';
    expect(discountText).not.toMatch(/NaN|Infinity/);
    // 信義區在靜態快取 → 折價為有限數值（回退路徑亦然）。
    expect(Number.isFinite(num(discountText))).toBe(true);
  });

  test('切換房屋類型 → readout 保持一致（不崩、折價仍有限、無 NaN）', async ({ page }) => {
    await fillTaipeiXinyi(page);

    const readDiscount = async () =>
      (await page.getByTestId('liquidity-discount').textContent()) ?? '';

    // 住家用（預設）→ 讀折價。
    await expect(page.getByTestId('house-type-select')).toHaveValue('住家用');
    const d0 = await readDiscount();
    expect(d0).not.toMatch(/NaN|Infinity/);
    expect(Number.isFinite(num(d0))).toBe(true);

    // 切到商業用 → readout 仍渲染、折價仍為有限數值（e2e 無 live MCP → 回退靜態快取，
    // 不崩不 NaN；誠實回退時 basis 標籤顯示「流動性以不分類型件數估算」）。
    await page.getByTestId('house-type-select').selectOption('商業用');
    await expect(page.getByTestId('liquidity-discount')).toBeVisible();
    const d1 = await readDiscount();
    expect(d1).not.toMatch(/NaN|Infinity/);
    expect(Number.isFinite(num(d1))).toBe(true);

    // 若型別化回退（e2e 常見）→ 誠實 basis 標籤出現；否則至少 readout 仍一致。
    const basis = page.getByTestId('liquidity-basis');
    if (await basis.count()) {
      await expect(basis).toContainText('流動性以不分類型件數估算');
    }

    // 分析仍可完成、期末財富無 NaN/Infinity（切換房屋類型後 UI 仍健康）。
    await page.getByRole('button', { name: '開始分析' }).click();
    await expect(page.getByTestId('sellnow-endwealth')).toBeVisible({ timeout: 5000 });
    const ew = (await page.getByTestId('sellnow-endwealth').textContent()) ?? '';
    expect(ew).not.toMatch(/NaN|Infinity/);
    expect(num(ew)).toBeGreaterThan(0);
  });
});
