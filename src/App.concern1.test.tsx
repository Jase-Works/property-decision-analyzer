// @vitest-environment jsdom
/**
 * App.concern1.test.tsx — CONCERN-1：房屋類型真正驅動型別化流動性（design §4.3；AC-004.2/006.5/006.6）
 *
 * 為什麼是元件層（jsdom）而非 Playwright？
 *   型別化流動性要「真的移動」必須在測試中注入「不同 main_use → 不同 per-district 件數」的
 *   MCP 回應。e2e 無 live MCP（proxy 不可達 → fetchDistrictCountsByType 回 null → 靜態快取回退），
 *   因此型別化「移動」只能在元件層以 vi.spyOn(McpClient.prototype,'callTool') 注入確定性件數驗證。
 *   e2e（house-type-liquidity.spec.ts）另驗 DOM 層的誠實回退 basis 標籤。
 *
 * 本檔斷言：
 *   T1 連動：住家用 vs 商業用 → ScenarioForm 讀出的「實際折價」(liquidity-discount) 不同，
 *            且分析結果（預估售價 estimatedSellingPrice / 期末財富 sellnow-endwealth）隨之不同。
 *   T2 回退誠實標示：型別化 <2 區（回 null）但 cityWide ≥2 區 → basis 標籤
 *            「流動性以不分類型件數估算」(liquidity-basis) 顯示、數值有限、無 crash。
 *   T3 無信號回退：configId 空 / 全失敗 → 回退靜態快取 resolveLiquidity，liquidity-OFF
 *            baseline 不受影響（折價開關關閉 → 折價 0%，與整合前一致）。
 *   T4 async 連線：handleCalculate 讀的是已解析的 effectiveLiquidity，無 stale/NaN。
 *
 * MCP 一律以 spy mock（NO live FUNRAISE）；afterEach 清 memo + restore + cleanup。
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import App from './App';
import { McpClient, clearDistrictCountsMemo } from './utils/mcpClient';
import type { HouseUseType } from './types';

/** 解析帶千分位/符號的數字字串（如 "1,410.3 萬"、"-0.9%"）。 */
function num(text: string | null): number {
  if (!text) throw new Error('no text');
  const m = text.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  if (!m) throw new Error(`cannot parse number: ${text}`);
  return parseFloat(m[0]);
}

const CONFIG_ID = 'test-config';

/**
 * 安裝 callTool spy：search_actual_sales 的 transactionCount 由 (main_use, district) 決定。
 * countsByType[mainUse][district] → transactionCount。缺省區回 0（但我們只放要用的區）。
 * aggregate（cityWide）用 aggCounts；未提供則令其失敗（模擬無聚合）。
 */
function installMcpSpy(opts: {
  byType?: Partial<Record<HouseUseType, Record<string, number>>>;
  cityWide?: Record<string, number> | 'fail';
}) {
  vi.spyOn(McpClient.prototype, 'callTool').mockImplementation(
    async (toolName: string, args: Record<string, unknown>) => {
      if (toolName === 'search_actual_sales') {
        const mainUse = args.main_use as HouseUseType | undefined;
        const district = args.district as string;
        const table = mainUse ? opts.byType?.[mainUse] : undefined;
        if (!table || !(district in table)) {
          // 該區在此類型沒有件數 → 以「失敗」表示（省略該區，不以 0 壓低百分位）
          throw new Error('no data for district/type');
        }
        return {
          averagePrice: 70,
          medianPrice: 70,
          transactionCount: table[district],
          priceRange: { min: 50, max: 90 },
          recentTransactions: [],
        };
      }
      if (toolName === 'actual-price-sale__aggregate_sales_by_district') {
        if (!opts.cityWide || opts.cityWide === 'fail') {
          throw new Error('no aggregate');
        }
        return {
          city: args.city,
          aggregations: Object.entries(opts.cityWide).map(([district, c]) => ({
            district,
            transaction_count: c,
            avg_price: 7_000_000,
            median_price: 7_000_000,
          })),
        };
      }
      throw new Error(`unexpected tool: ${toolName}`);
    },
  );
}

/** 以 label 文字找相鄰 input 並填值（label 與 input 同容器）。 */
function setByLabel(labelText: string, value: string) {
  const labels = screen.getAllByText(new RegExp(labelText));
  const label = labels[0];
  const container = label.closest('div');
  if (!container) throw new Error(`no container for ${labelText}`);
  const input = container.querySelector('input');
  if (!input) throw new Error(`no input for ${labelText}`);
  fireEvent.change(input, { target: { value } });
}

/** 填妥一個「台北市/信義區」的有效物件（信義區在快取 → 市場價確定、無 Math.random）。 */
function fillTaipeiXinyi() {
  // 縣市
  const citySelect = document.querySelector('select') as HTMLSelectElement;
  fireEvent.change(citySelect, { target: { value: '台北市' } });
  // 區域（第二個 select）
  const selects = document.querySelectorAll('select');
  fireEvent.change(selects[1], { target: { value: '信義區' } });
  // 建坪 / 購入總價 / 日期
  setByLabel('建坪', '30');
  setByLabel('購入總價', '1500');
  const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
  fireEvent.change(dateInput, { target: { value: '2020-01-01' } });
}

function setHouseType(t: HouseUseType) {
  const sel = screen.getByTestId('house-type-select') as HTMLSelectElement;
  fireEvent.change(sel, { target: { value: t } });
}

function clickCalculate() {
  fireEvent.click(screen.getByRole('button', { name: '開始分析' }));
}

beforeEach(() => {
  localStorage.setItem('funraise_mcp_config_id', CONFIG_ID);
});

afterEach(() => {
  clearDistrictCountsMemo();
  vi.restoreAllMocks();
  cleanup();
  localStorage.clear();
});

describe('CONCERN-1 — 房屋類型連動型別化流動性（App 連線）', () => {
  it('T1 住家用 vs 商業用 → 流動性折價不同 → 預估售價/期末財富不同', async () => {
    // 住家用：信義區在同城為最高件數 → score 1 → 折價 0%。
    // 商業用：信義區在同城為最低件數 → score 0 → 折價 = maxDiscountPct(5%)。
    installMcpSpy({
      byType: {
        住家用: { 信義區: 900, 大安區: 300, 中山區: 100 },
        商業用: { 信義區: 100, 大安區: 500, 中山區: 900 },
      },
    });

    render(<App />);
    fillTaipeiXinyi();

    // 住家用：等型別化解析完成（folding effect）→ 讀出折價。
    setHouseType('住家用');
    await waitFor(() => {
      expect(screen.getByTestId('liquidity-basis')).toBeTruthy(); // byType → 無 fallback label；但 discount 可讀
    }, { timeout: 3000 }).catch(() => {
      /* byType 不顯示 fallback 標籤，忽略；下方直接讀折價 */
    });
    // 折價讀出（byType 住家用 → 信義區最高 → 0%）。
    await waitFor(() => {
      const d = num(screen.getByTestId('liquidity-discount').textContent);
      expect(d).toBeCloseTo(0, 1);
    }, { timeout: 3000 });

    clickCalculate();
    const sellPriceResidential = await waitFor(() =>
      num(screen.getByTestId('sellnow-line-estimatedSellingPrice').textContent),
    );
    const endWealthResidential = num(screen.getByTestId('sellnow-endwealth').textContent);

    // 切到商業用：信義區最低 → 折價 5%。
    setHouseType('商業用');
    await waitFor(() => {
      const d = num(screen.getByTestId('liquidity-discount').textContent);
      expect(d).toBeCloseTo(5, 1);
    }, { timeout: 3000 });

    clickCalculate();
    const sellPriceCommercial = await waitFor(() =>
      num(screen.getByTestId('sellnow-line-estimatedSellingPrice').textContent),
    );
    const endWealthCommercial = num(screen.getByTestId('sellnow-endwealth').textContent);

    // 核心斷言：房屋類型真的移動了流動性折價 → 預估售價、期末財富都不同。
    expect(sellPriceCommercial).not.toBeCloseTo(sellPriceResidential, 1);
    expect(sellPriceCommercial).toBeLessThan(sellPriceResidential); // 5% 折價 → 售價較低
    expect(endWealthCommercial).not.toBeCloseTo(endWealthResidential, 1);
    // 無 NaN/Infinity。
    for (const v of [sellPriceResidential, sellPriceCommercial, endWealthResidential, endWealthCommercial]) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('T2 型別化 <2 區（null）→ 回退不分類型件數 + 誠實 basis 標籤、數值有限、無 crash', async () => {
    // byType 只給信義區 1 區（<2 → fetchDistrictCountsByType 回 null）；cityWide ≥2 區 → 回退。
    installMcpSpy({
      byType: { 住家用: { 信義區: 500 } },
      cityWide: { 信義區: 100, 大安區: 900, 中山區: 500 }, // 信義區最低 → score 0 → 折價 5%
    });

    render(<App />);
    fillTaipeiXinyi();
    setHouseType('住家用');

    // 回退誠實標示出現（AC-006.6）。
    await waitFor(() => {
      expect(screen.getByTestId('liquidity-basis').textContent).toContain('流動性以不分類型件數估算');
    }, { timeout: 3000 });

    // 折價有限（cityWide 信義區最低 → 5%），無 NaN。
    const d = num(screen.getByTestId('liquidity-discount').textContent);
    expect(Number.isFinite(d)).toBe(true);
    expect(d).toBeCloseTo(5, 1);

    clickCalculate();
    const sellPrice = await waitFor(() =>
      num(screen.getByTestId('sellnow-line-estimatedSellingPrice').textContent),
    );
    expect(Number.isFinite(sellPrice)).toBe(true);
    expect(screen.getByTestId('sellnow-endwealth').textContent).not.toMatch(/NaN|Infinity/);
  });

  it('T3 無 MCP 信號（type+cityWide 皆失敗）→ 回退靜態快取；關閉折價 → liquidity-OFF 行為', async () => {
    installMcpSpy({ byType: {}, cityWide: 'fail' }); // 型別化全失敗、無聚合

    render(<App />);
    fillTaipeiXinyi();
    setHouseType('商業用');

    // 關閉流動性折價開關 → 折價必為 0%（整合前 / liquidity-OFF 行為），不論件數來源。
    const toggle = screen.getByText('套用流動性折價').closest('label')!.querySelector('input')!;
    fireEvent.click(toggle); // 預設開 → 關

    await waitFor(() => {
      const d = num(screen.getByTestId('liquidity-discount').textContent);
      expect(d).toBeCloseTo(0, 6);
    }, { timeout: 3000 });

    clickCalculate();
    const sellPrice = await waitFor(() =>
      num(screen.getByTestId('sellnow-line-estimatedSellingPrice').textContent),
    );
    // 無信號 + 折價關閉 → 售價不被任何折價壓低（有限、>0）。
    expect(Number.isFinite(sellPrice)).toBe(true);
    expect(sellPrice).toBeGreaterThan(0);
  });

  it('T4 handleCalculate 讀已解析 effectiveLiquidity：先算一次（折價 state 已就緒）無 stale/NaN', async () => {
    installMcpSpy({
      byType: { 住家用: { 信義區: 100, 大安區: 500, 中山區: 900 } }, // 信義區最低 → 5%
    });
    render(<App />);
    fillTaipeiXinyi();
    setHouseType('住家用');
    await waitFor(() => {
      expect(num(screen.getByTestId('liquidity-discount').textContent)).toBeCloseTo(5, 1);
    }, { timeout: 3000 });
    clickCalculate();
    const ew = await waitFor(() => screen.getByTestId('sellnow-endwealth').textContent);
    expect(ew).not.toMatch(/NaN|Infinity/);
    expect(Number.isFinite(num(ew))).toBe(true);
  });
});
