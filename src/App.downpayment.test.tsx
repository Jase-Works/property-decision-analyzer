// @vitest-environment jsdom
/**
 * App.downpayment.test.tsx — 房屋狀態（成屋/預售屋）貸款模型 App 連線（design §5/§7）
 *
 * 取代舊的「頭期款第三輸入模式」App 測試（舊模型已廢止；見 summary「被取代的測試」）。
 *
 * 為什麼是元件層（jsdom）而非純 Playwright？
 *   與 App.concern1.test.tsx 同理：驗證 App 層的「模式/狀態切換不留 stale/NaN」需要在測試中
 *   驅動多個按鈕並讀出 readout/end-wealth；MCP 一律以 spy mock（NO live FUNRAISE）。
 *
 * 本檔斷言：
 *   T-P11（AC-13）狀態/模式切換無 stale/NaN：program(成屋) → 預售屋 → manual → 預售屋，
 *          任何 render 的 readout/end-wealth testid 皆不含 NaN/Infinity、皆為 money-shaped。
 *   T-P12（AC-9 App 層兩路徑連動）：預售屋下，改變頭期款 → sellnow/hold 期末財富皆改變。
 *   T-P13（AC-11）選預售屋 + 輸入頭期款 → loan-presale-readout 顯示 LIVE resolveLoan(母數,…)
 *          推得的 4 個數字；loan-presale-credit-note 存在。
 *   T-P14（AC-12）預設成屋：loan-downpayment-input / loan-presale-readout / line-presaleFunding ABSENT。
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import App from './App';
import { McpClient, clearDistrictCountsMemo } from './utils/mcpClient';
import { resolveLoan } from './utils/loanProgram';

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

/** 填妥一個「台北市/信義區」的有效物件（買價 1500）。 */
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

describe('PRESALE — App 連線（design §5/§7）', () => {
  it('T-P11 狀態/模式切換無 stale/NaN：program(成屋) → 預售屋 → manual → 預售屋', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();

    // program（成屋，預設）→ 分析一次。
    clickCalculate();
    await waitFor(() => expect(screen.getByTestId('sellnow-endwealth')).toBeTruthy());

    // 切到 預售屋，輸入一個頭期款，分析。
    fireEvent.click(screen.getByTestId('house-status-presale'));
    const dpInput = screen.getByTestId('loan-downpayment-input') as HTMLInputElement;
    fireEvent.change(dpInput, { target: { value: '300' } });
    clickCalculate();
    await waitFor(() => {
      expect(screen.getByTestId('loan-presale-readout').textContent).not.toMatch(/NaN|Infinity/);
    });

    // 切到 自訂金額 模式（manual；此時房屋狀態仍為 presale 但 manual 忽略它）。
    fireEvent.click(screen.getByTestId('loan-mode-manual'));
    setByLabel('貸款金額', '800');
    clickCalculate();

    // 切回 方案模式（程式）→ 預售屋 readout 應立即重現（state 未被污染）。
    fireEvent.click(screen.getByTestId('loan-mode-program'));
    clickCalculate();

    // 任何 render 的 readout / end-wealth 皆不得含 NaN/Infinity、皆 money-shaped。
    const readout = screen.getByTestId('loan-presale-readout').textContent ?? '';
    const sellEw = screen.getByTestId('sellnow-endwealth').textContent ?? '';
    const holdEw = screen.getByTestId('hold-endwealth').textContent ?? '';
    for (const t of [readout, sellEw, holdEw]) {
      expect(t).not.toMatch(/NaN|Infinity/);
    }
    expect(Number.isFinite(num(sellEw))).toBe(true);
    expect(Number.isFinite(num(holdEw))).toBe(true);
  });

  it('T-P12 App 層：預售屋改變頭期款 → sellnow/hold 期末財富皆改變', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();
    fireEvent.click(screen.getByTestId('house-status-presale'));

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

  it('T-P13 預售屋：輸入頭期款 321（買價 1500）→ readout 顯示 LIVE 母數/銀行貸款/自備款/總現金', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();
    fireEvent.click(screen.getByTestId('house-status-presale'));

    const dpInput = screen.getByTestId('loan-downpayment-input') as HTMLInputElement;
    fireEvent.change(dpInput, { target: { value: '321' } });

    // 買價 1500、頭期款 321 → 母數 1179；銀行貸款由 App 的 LIVE resolveLoan(母數,…) 推得（LTV 預設 70）。
    const loanBasis = 1500 - 321; // 1179
    const bankLoan = resolveLoan(loanBasis, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount;
    const selfPay = loanBasis - bankLoan;
    const totalCash = 1500 - bankLoan;

    const readout = screen.getByTestId('loan-presale-readout').textContent ?? '';
    expect(readout).toContain(loanBasis.toFixed(1)); // 母數 1179.0
    expect(readout).toContain(bankLoan.toFixed(1)); // 銀行貸款
    expect(readout).toContain(selfPay.toFixed(1)); // 自備款
    expect(readout).toContain(totalCash.toFixed(1)); // 總現金
    expect(readout).not.toMatch(/NaN|Infinity/);

    // 誠實 caption 存在。
    expect(screen.getByTestId('loan-presale-credit-note')).toBeTruthy();
  });

  it('T-P14 預設成屋：loan-downpayment-input / loan-presale-readout / line-presaleFunding ABSENT', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();

    // 預設成屋：頭期款 input 與 presale readout 不存在。
    expect(screen.queryByTestId('loan-downpayment-input')).toBeNull();
    expect(screen.queryByTestId('loan-presale-readout')).toBeNull();

    clickCalculate();
    await waitFor(() => expect(screen.getByTestId('sellnow-endwealth')).toBeTruthy());
    // 成屋結果不含預售屋資金結構行。
    expect(screen.queryByTestId('line-presaleFunding')).toBeNull();
  });
});
