// @vitest-environment jsdom
/**
 * App.downpayment.test.tsx — 既有房屋「甲案」貸款模型 App 連線 + 反污染（design §2/§5；FEAT-001）
 *
 * JUSTIFICATION（行為合法變更 — FEAT-001 污染移除）：
 *   舊測試 T-P12 斷言「預售屋改變頭期款 → sellnow/hold 期末財富皆改變」，其語意正是 FEAT-001
 *   要消滅的污染（新購頭期款改寫兩卡清償貸款/初始投入）。甲案定案（design §2.1/§2.3）：既有房屋
 *   的唯一貸款情境由「原始銀行貸款 L0」驅動，equityBasis = 買價 − L0 為兩卡初始投入的唯一來源；
 *   成屋/預售屋的 自備款/頭期款 僅 record-only，不進攤還母數、不改寫 equityBasis。故本檔改為驗證
 *   **反污染**：改記錄用頭期款/自備款，兩卡 remainingLoan/initialInvestment/endwealth 不變。
 *
 * 為什麼是元件層（jsdom）而非 Playwright？
 *   同 App.concern1.test.tsx：需在測試中驅動多個輸入並讀 testid；MCP 一律以 spy mock
 *   （NO live FUNRAISE）。
 *
 * 本檔斷言：
 *   T-P11（切換無 stale/NaN）：program(成屋) → 預售屋 → manual → 預售屋，任何 render 的
 *          readout/end-wealth testid 皆不含 NaN/Infinity、皆 money-shaped。
 *   T-P12（AC3 反污染）：既有房屋（買價1000、L0=800、2.1%、30y、持有5），改 record-only
 *          頭期款/自備款 → sellnow-line-remainingLoan / sellnow-line-initialInvestment /
 *          hold-line-initialInvestment / 兩 *-endwealth 皆不變；initialInvestment = equityBasis = 200。
 *   T-P13（AC4 一致性提示）：輸入自備款 ≠ 買價 − L0（>ε）→ loan-consistency-note 顯示，
 *          但 initialInvestment（= equityBasis = 買價 − L0 = 200）不受影響。
 *   T-P14（預設成屋）：loan-downpayment-input / line-presaleFunding ABSENT。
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

/** 填妥一個「台北市/信義區」的有效物件（買價 1000）。 */
function fillTaipeiXinyi() {
  const citySelect = document.querySelector('select') as HTMLSelectElement;
  fireEvent.change(citySelect, { target: { value: '台北市' } });
  const selects = document.querySelectorAll('select');
  fireEvent.change(selects[1], { target: { value: '信義區' } });
  setByLabel('建坪', '30');
  setByLabel('購入總價', '1000');
  const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
  fireEvent.change(dateInput, { target: { value: '2020-01-01' } });
}

/**
 * 設定甲案原始購屋結構：方案利率 2.1%（對齊 canonical oracle）+ 原始銀行貸款 L0 + 已持有年數。
 * 一般貸款 program 預設利率為 2.2%；此處覆寫為 2.1% 使 remainingToday 對齊 699.05（canonical）。
 */
function setExistingHomeLoan(l0: string, elapsed: string) {
  const rateInput = screen.getByTestId('loan-rate-input') as HTMLInputElement;
  fireEvent.change(rateInput, { target: { value: '2.1' } });
  const l0Input = screen.getByTestId('loan-original-bank-loan-input') as HTMLInputElement;
  fireEvent.change(l0Input, { target: { value: l0 } });
  const eInput = screen.getByTestId('loan-elapsed-years-input') as HTMLInputElement;
  fireEvent.change(eInput, { target: { value: elapsed } });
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

describe('甲案貸款模型 — App 連線 + 反污染（design §2/§5；FEAT-001）', () => {
  it('T-P11 狀態/模式切換無 stale/NaN：program(成屋) → 預售屋 → manual → 預售屋', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();
    setExistingHomeLoan('800', '5');

    // program（成屋，預設）→ 分析一次。
    clickCalculate();
    await waitFor(() => expect(screen.getByTestId('sellnow-endwealth')).toBeTruthy());

    // 切到 預售屋，輸入一個記錄用頭期款，分析。
    fireEvent.click(screen.getByTestId('house-status-presale'));
    const dpInput = screen.getByTestId('loan-downpayment-input') as HTMLInputElement;
    fireEvent.change(dpInput, { target: { value: '300' } });
    clickCalculate();
    await waitFor(() => {
      expect(screen.getByTestId('loan-presale-readout').textContent).not.toMatch(/NaN|Infinity/);
    });

    // 切到 自訂金額 模式（manual）。
    fireEvent.click(screen.getByTestId('loan-mode-manual'));
    setByLabel('貸款金額', '800');
    clickCalculate();

    // 切回 方案模式（程式）。
    fireEvent.click(screen.getByTestId('loan-mode-program'));
    clickCalculate();

    const readout = screen.getByTestId('loan-presale-readout').textContent ?? '';
    const sellEw = screen.getByTestId('sellnow-endwealth').textContent ?? '';
    const holdEw = screen.getByTestId('hold-endwealth').textContent ?? '';
    for (const t of [readout, sellEw, holdEw]) {
      expect(t).not.toMatch(/NaN|Infinity/);
    }
    expect(Number.isFinite(num(sellEw))).toBe(true);
    expect(Number.isFinite(num(holdEw))).toBe(true);
  });

  it('T-P12 反污染（AC3）：既有房屋改 record-only 頭期款/自備款 → 兩卡清償貸款/初始投入/期末財富不變', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();
    // 等區域市場資料（MCP spy）到達再分析：否則第一次分析以買價回退當售價、第二次改用區域均價，
    // 兩次期末財富差異來自市場資料到達時序，而非 record-only 頭期款/自備款。
    await waitFor(() => {
      expect(screen.getByPlaceholderText(/區域均價推估/)).toBeTruthy();
    }, { timeout: 3000 });
    // 關閉流動性折價，使 SELL 售價/淨現金在兩次計算間完全確定（排除 async 流動性折價時序干擾，
    // 專注驗證「record-only 頭期款/自備款不污染兩卡」）。
    const toggle = screen.getByText('套用流動性折價').closest('label')!.querySelector('input')!;
    fireEvent.click(toggle); // 預設開 → 關
    await waitFor(() => {
      const d = screen.getByTestId('liquidity-discount').textContent ?? '';
      expect(d).toMatch(/0(\.0+)?%/);
    }, { timeout: 3000 });
    // 既有房屋：原始銀行貸款 L0 = 800、已持有 5 年 → remainingToday ≈ 699.1；equityBasis = 1000 − 800 = 200。
    setExistingHomeLoan('800', '5');
    fireEvent.click(screen.getByTestId('house-status-presale'));

    const dpInput = screen.getByTestId('loan-downpayment-input') as HTMLInputElement;
    const selfPayInput = screen.getByTestId('loan-selfpay-input') as HTMLInputElement;

    // 第一次：頭期款 200、自備款 0。
    fireEvent.change(dpInput, { target: { value: '200' } });
    clickCalculate();
    // 這些是「扣除項」行，顯示帶前導負號（-200.0 萬）；取絕對值對帳金額。
    const remain0 = await waitFor(() => Math.abs(num(screen.getByTestId('sellnow-line-remainingLoan').textContent)));
    const sellInit0 = Math.abs(num(screen.getByTestId('sellnow-line-initialInvestment').textContent));
    const holdInit0 = Math.abs(num(screen.getByTestId('hold-line-initialInvestment').textContent));
    const sellEw0 = num(screen.getByTestId('sellnow-endwealth').textContent);
    const holdEw0 = num(screen.getByTestId('hold-endwealth').textContent);

    // equityBasis = 買價 − L0 = 200（兩卡初始投入）。
    expect(sellInit0).toBeCloseTo(200, 1);
    expect(holdInit0).toBeCloseTo(200, 1);
    // 清償貸款 = remainingToday（L0=800, 2.1%, 30y, e=5）≈ 699.1。
    expect(remain0).toBeCloseTo(699.1, 0);

    // 第二次：大幅改記錄用頭期款 700、自備款 150（皆 record-only）。
    fireEvent.change(dpInput, { target: { value: '700' } });
    fireEvent.change(selfPayInput, { target: { value: '150' } });
    clickCalculate();
    const remain1 = Math.abs(num(screen.getByTestId('sellnow-line-remainingLoan').textContent));
    const sellInit1 = Math.abs(num(screen.getByTestId('sellnow-line-initialInvestment').textContent));
    const holdInit1 = Math.abs(num(screen.getByTestId('hold-line-initialInvestment').textContent));
    const sellEw1 = num(screen.getByTestId('sellnow-endwealth').textContent);
    const holdEw1 = num(screen.getByTestId('hold-endwealth').textContent);

    // 反污染：改 record-only 頭期款/自備款 → 兩卡清償貸款/初始投入/期末財富完全不變。
    expect(remain1).toBeCloseTo(remain0, 1);
    expect(sellInit1).toBeCloseTo(sellInit0, 1);
    expect(holdInit1).toBeCloseTo(holdInit0, 1);
    expect(sellEw1).toBeCloseTo(sellEw0, 1);
    expect(holdEw1).toBeCloseTo(holdEw0, 1);
    // equityBasis 仍 = 200（不被 record-only 輸入污染）。
    expect(sellInit1).toBeCloseTo(200, 1);
  });

  it('T-P15 市場資料晚於分析到達 → 結果標記過期（請重新分析）；重算後售價改用區域均價', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();
    // 市場資料尚未到達即分析：售價以買價回退（≈ 1000，扣流動性折價）。
    clickCalculate();
    const price0 = await waitFor(() => num(screen.getByTestId('sellnow-line-estimatedSellingPrice').textContent));
    expect(price0).toBeLessThanOrEqual(1000);
    // 市場資料到達 → 預估售價基準改變 → 必須標記過期，不能讓使用者看著回退售價的結果。
    await waitFor(() => {
      expect(screen.getByTestId('result-stale-banner')).toBeTruthy();
    }, { timeout: 3000 });
    clickCalculate();
    await waitFor(() => expect(screen.queryByTestId('result-stale-banner')).toBeNull());
    const price1 = num(screen.getByTestId('sellnow-line-estimatedSellingPrice').textContent);
    expect(price1).not.toBeCloseTo(price0, 0);
  });

  it('T-P13 一致性提示（AC4）：輸入自備款 ≠ 買價 − L0 → 提示顯示，但 equityBasis 仍 = 200', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();
    setExistingHomeLoan('800', '5'); // equityBasis = 200

    // 成屋：輸入自備款 123（≠ 200，差 77 > ε 0.5）→ 一致性提示顯示。
    const selfPayInput = screen.getByTestId('loan-selfpay-input') as HTMLInputElement;
    fireEvent.change(selfPayInput, { target: { value: '123' } });
    expect(screen.getByTestId('loan-consistency-note')).toBeTruthy();

    clickCalculate();
    const sellInit = await waitFor(() => Math.abs(num(screen.getByTestId('sellnow-line-initialInvestment').textContent)));
    // 引擎 equityBasis 固定 = 買價 − L0 = 200，不受輸入自備款 123 影響。
    expect(sellInit).toBeCloseTo(200, 1);
  });

  it('T-P14 預設成屋：loan-downpayment-input ABSENT；結果不含 line-presaleFunding', async () => {
    installMcpSpy();
    render(<App />);
    fillTaipeiXinyi();
    setExistingHomeLoan('800', '5');

    // 預設成屋：頭期款 input 不存在（預售專屬）。
    expect(screen.queryByTestId('loan-downpayment-input')).toBeNull();

    clickCalculate();
    await waitFor(() => expect(screen.getByTestId('sellnow-endwealth')).toBeTruthy());
    // 成屋結果不含預售屋資金結構行。
    expect(screen.queryByTestId('line-presaleFunding')).toBeNull();
  });
});
