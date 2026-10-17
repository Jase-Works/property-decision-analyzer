// @vitest-environment jsdom
/**
 * App.downpayment.test.tsx — 頭期款（down-payment）第三輸入模式 App 連線（design §5/§7）
 *
 * 為什麼是元件層（jsdom）而非純 Playwright？
 *   與 App.concern1.test.tsx 同理：驗證 App 層的「3 模式切換不留 stale/NaN」需要在測試中
 *   驅動多個模式按鈕並讀出 readout/end-wealth；MCP 一律以 spy mock（NO live FUNRAISE）。
 *
 * 本檔斷言：
 *   T-DP11 模式切換無 stale/NaN：program → downPayment → manual → downPayment，
 *          任何 render 的 readout/end-wealth testid 皆不含 NaN/Infinity、皆為 money-shaped。
 *   T-DP8b（App 層兩路徑連動）：downPayment 模式下，改變頭期款 → sellnow/hold 期末財富皆改變。
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import App from './App';
import { McpClient, clearDistrictCountsMemo } from './utils/mcpClient';

const CONFIG_ID = 'test-config';

/** MCP spy：固定件數，使市場資料確定（NO live FUNRAISE）。 */
function installMcpSpy() {
  vi.spyOn(McpClient.prototype, 'callTool').mockImplementation(
    async (toolName: string, args: Record<string, unknown>) => {
      if (toolName === 'search_actual_sales') {
        const district = args.district as string;
        const table: Record<string, number> = { 信義區: 500, 大安區: 300, 中山區: 100 };
        if (!(district in table)) throw new Error('no data');
        return {
          averagePrice: 70,
          medianPrice: 70,
          transactionCount: table[district],
          priceRange: { min: 50, max: 90 },
          recentTransactions: [],
        };
      }
      if (toolName === 'actual-price-sale__aggregate_sales_by_district') {
        return {
          city: args.city,
          aggregations: [
            { district: '信義區', transaction_count: 500, avg_price: 7_000_000, median_price: 7_000_000 },
            { district: '大安區', transaction_count: 300, avg_price: 7_000_000, median_price: 7_000_000 },
            { district: '中山區', transaction_count: 100, avg_price: 7_000_000, median_price: 7_000_000 },
          ],
        };
      }
      throw new Error(`unexpected tool: ${toolName}`);
    },
  );
}

/** 以 label 文字找相鄰 input 並填值（取第一個「容器內有 input」的 label）。 */
function setByLabel(labelText: string, value: string) {
  const labels = screen.getAllByText(new RegExp(labelText));
  for (const label of labels) {
    const container = label.closest('div');
    const input = container?.querySelector('input');
    if (input) {
      fireEvent.change(input, { target: { value } });
      return;
    }
  }
  throw new Error(`no input for ${labelText}`);
}

/** 填妥一個「台北市/信義區」的有效物件。 */
function fillTaipeiXinyi() {
  const citySelect = document.querySelector('select') as HTMLSelectElement;
  fireEvent.change(citySelect, { target: { value: '台北市' } });
  const selects = document.querySelectorAll('select');
  fireEvent.change(selects[1], { target: { value: '信義區' } });
  setByLabel('建坪', '30');
  setByLabel('購入總價', '1500');
  const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
  fireEvent.change(dateInput, { target: { value: '2020-01-01' } });
}

function clickCalculate() {
  fireEvent.click(screen.getByRole('button', { name: '開始分析' }));
}

/** 解析帶千分位/符號的數字字串。 */
function num(text: string | null): number {
  if (!text) throw new Error('no text');
  const m = text.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  if (!m) throw new Error(`cannot parse number: ${text}`);
  return parseFloat(m[0]);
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

describe('DOWN-PAYMENT — App 連線（design §5/§7）', () => {
  it('T-DP11 模式切換無 stale/NaN：program → downPayment → manual → downPayment', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();

    // program（預設）→ 分析一次。
    clickCalculate();
    await waitFor(() => expect(screen.getByTestId('sellnow-endwealth')).toBeTruthy());

    // 切到 頭期款 模式，輸入一個頭期款，分析。
    fireEvent.click(screen.getByTestId('loan-mode-downpayment'));
    const dpInput = screen.getByTestId('loan-downpayment-input') as HTMLInputElement;
    fireEvent.change(dpInput, { target: { value: '300' } });
    clickCalculate();
    await waitFor(() => {
      expect(screen.getByTestId('loan-downpayment-readout').textContent).not.toMatch(/NaN|Infinity/);
    });

    // 切到 自訂金額 模式。
    fireEvent.click(screen.getByTestId('loan-mode-manual'));
    setByLabel('貸款金額', '800');
    clickCalculate();

    // 切回 頭期款 模式 → readout 應立即重現（state 未被污染）。
    fireEvent.click(screen.getByTestId('loan-mode-downpayment'));
    clickCalculate();

    // 任何 render 的 readout / end-wealth 皆不得含 NaN/Infinity、皆 money-shaped。
    const readout = screen.getByTestId('loan-downpayment-readout').textContent ?? '';
    const sellEw = screen.getByTestId('sellnow-endwealth').textContent ?? '';
    const holdEw = screen.getByTestId('hold-endwealth').textContent ?? '';
    for (const t of [readout, sellEw, holdEw]) {
      expect(t).not.toMatch(/NaN|Infinity/);
    }
    expect(Number.isFinite(num(sellEw))).toBe(true);
    expect(Number.isFinite(num(holdEw))).toBe(true);
  });

  it('T-DP8b App 層：downPayment 模式改變頭期款 → sellnow/hold 期末財富皆改變', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();
    fireEvent.click(screen.getByTestId('loan-mode-downpayment'));

    const dpInput = screen.getByTestId('loan-downpayment-input') as HTMLInputElement;
    fireEvent.change(dpInput, { target: { value: '200' } });
    clickCalculate();
    const sell0 = await waitFor(() => num(screen.getByTestId('sellnow-endwealth').textContent));
    const hold0 = num(screen.getByTestId('hold-endwealth').textContent);

    fireEvent.change(dpInput, { target: { value: '700' } });
    clickCalculate();
    const sell1 = num(screen.getByTestId('sellnow-endwealth').textContent);
    const hold1 = num(screen.getByTestId('hold-endwealth').textContent);

    expect(sell1).not.toBeCloseTo(sell0, 1);
    expect(hold1).not.toBeCloseTo(hold0, 1);
  });
});
