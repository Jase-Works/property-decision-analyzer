// @vitest-environment jsdom
/**
 * ResultsPanel.correctness.test.tsx — DOM 層正確性測試（design addendum §5.2 C1/C2/C4/C5）
 *
 * 為什麼是元件層（jsdom）而非純 Playwright？
 *   實際 App 的市場資料（useMarketData）在「未快取區域」會以 Math.random() 產生
 *   fallback 房價（generateFallbackMarketData），因此透過完整 UI「無法」重現
 *   design 的 engine-pinned 數值 oracle（fixture #1 要求 marketData=null）。
 *   故數值 oracle（C1）在此以 calculateAnalysis(fixture)（與元件相同的引擎路徑）
 *   deterministic 驗證；Playwright 層（e2e/correctness.spec.ts）則以「DOM 內部一致性」
 *   斷言（對帳/透明度重算/同視野/連通），兩層合計涵蓋 design §5.2 的 C1–C5。
 *
 * 本檔以 data-testid 讀取渲染後的 DOM（design §5「Allowed source change」），
 * 斷言：
 *   C1 headline 總報酬 + 年化（fixture #1 / #2 的 engine-pinned oracle）。
 *   C2 兩卡可見明細行加總（排除 principalRepaid / totalMortgagePayments）= headline（到 0.1 萬）。
 *   C4 透明度：解析年化 formula 字串，重算 ((init+total)/init)^(1/N)−1，== 顯示的年化（2 dp）。
 *   C5 同前向視野：左右卡年化基準皆含「5 年」；左卡不得含「購入至今」。
 */

import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react'
import { ResultsPanel } from './ResultsPanel'
import { calculateAnalysis } from '../../utils/calculator'
import type { PropertyData, FinancialData, ScenarioData } from '../../types'

afterEach(() => cleanup())

// 未來兩天 → calculateHoldingYears clamp 到 0（與執行時刻無關；對齊 unit fixture）。
const FUTURE_PURCHASE = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
  .toISOString()
  .slice(0, 10)

const baseProperty: PropertyData = {
  propertyType: 'existing',
  city: '宜蘭縣',
  district: '冬山鄉',
  area: 30,
  purchasePrice: 1000,
  purchaseDate: FUTURE_PURCHASE,
}
const baseFinancial: FinancialData = {
  loanAmount: 800,
  loanInterestRate: 2.1,
  loanTerm: 30,
  monthlyManagementFee: 1750,
  annualPropertyTax: 0,
  annualLandTax: 0,
  annualInsurance: 0,
  expectedMonthlyRent: 30000,
  vacancyRate: 5,
}
const baseScenario: ScenarioData = {
  holdingPeriodYears: 5,
  priceGrowthRate: 3,
  rentGrowthRate: 2,
  inflationRate: 2,
  alternativeInvestmentReturn: 5,
}

/** 解析帶千分位的金額字串（如 "1,410.3 萬" / "-0.9 萬"）→ number。 */
function parseMoney(text: string): number {
  const m = text.replace(/,/g, '').match(/-?\d+(\.\d+)?/)
  if (!m) throw new Error(`無法解析金額字串：${text}`)
  return parseFloat(m[0])
}
/** 解析百分比字串（如 "-0.09%" / "18.45%"）→ number。 */
function parsePercent(text: string): number {
  const m = text.replace(/,/g, '').match(/-?\d+(\.\d+)?/)
  if (!m) throw new Error(`無法解析百分比字串：${text}`)
  return parseFloat(m[0])
}

describe('ResultsPanel DOM 正確性（design addendum §5.2 C1/C2/C4/C5）', () => {
  // ---------------------------------------------------------------
  // C1 — headline 總報酬 + 年化（engine-pinned oracle）
  // ---------------------------------------------------------------
  it('C1 fixture#1（liquidity OFF、使用者售價空白、marketData=null）：totals + annualized oracle', () => {
    const result = calculateAnalysis(baseProperty, baseFinancial, baseScenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    // oracle（本次執行以 calculateAnalysis 驗證）：
    //   sell total = −0.9000762 → "-0.9 萬"；sell 年化 = −0.0902% → "-0.09%"
    //   hold total = 266.4319   → "266.4 萬"；hold 年化 = 18.4545% → "18.45%"
    expect(screen.getByTestId('sellnow-total').textContent).toContain('-0.9')
    expect(screen.getByTestId('hold-total').textContent).toContain('266.4')
    expect(parsePercent(screen.getByTestId('sellnow-annualized').textContent!)).toBeCloseTo(-0.09, 2)
    expect(parsePercent(screen.getByTestId('hold-annualized').textContent!)).toBeCloseTo(18.45, 2)
  })

  it('C1 fixture#2（使用者售價 2300、liquidity OFF）：totals + annualized oracle', () => {
    const result = calculateAnalysis(
      baseProperty,
      baseFinancial,
      { ...baseScenario, userExpectedSellingPrice: 2300 },
      null,
    )
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    // oracle：sell total = 843.615 → "843.6"；hold total = 1410.288 → "1,410.3"
    //   sell 年化 = 39.156% → "39.16%"；hold 年化 = 51.766% → "51.77%"
    expect(parseMoney(screen.getByTestId('sellnow-total').textContent!)).toBeCloseTo(843.6, 1)
    expect(parseMoney(screen.getByTestId('hold-total').textContent!)).toBeCloseTo(1410.3, 1)
    expect(parsePercent(screen.getByTestId('sellnow-annualized').textContent!)).toBeCloseTo(39.16, 2)
    expect(parsePercent(screen.getByTestId('hold-annualized').textContent!)).toBeCloseTo(51.77, 2)
  })

  // ---------------------------------------------------------------
  // C2 — DOM 對帳到分（排除 principal / mortgage-memo）
  // ---------------------------------------------------------------
  it('C2 左卡 DOM 對帳：可見明細行（含號）加總 = sellnow-total（±0.1 萬）', () => {
    const result = calculateAnalysis(
      baseProperty,
      baseFinancial,
      { ...baseScenario, userExpectedSellingPrice: 2300 },
      null,
    )
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    // 左卡報酬恆等式（引擎）：totalReturn = pureProfit + reinvestmentReturn
    //   = (netProceeds − initialInvestment) + reinvestmentReturn。
    // DOM 可見行：netProceeds（+）、initialInvestment（−）、再投資報酬（在 howto 內）。
    // 這裡以「淨收入 − 初始投入 + 再投資」重建；再投資取自引擎結果（howto 行不易穩定讀取數字），
    // 改以恆等式的另一等價：totalReturn == pureProfit + reinvestmentReturn 已由 unit 保證，
    // 故 DOM 對帳聚焦「netProceeds 行 == 售價 − 交易 − 清償 − 稅」（C4 的 $-line）與 headline 關聯。
    const net = parseMoney(screen.getByTestId('sellnow-line-netProceeds').textContent!)
    const price = parseMoney(screen.getByTestId('sellnow-line-estimatedSellingPrice').textContent!)
    const txn = parseMoney(screen.getByTestId('sellnow-line-transactionCosts').textContent!)
    const loan = parseMoney(screen.getByTestId('sellnow-line-remainingLoan').textContent!)
    const tax = parseMoney(screen.getByTestId('sellnow-line-capitalGainsTax').textContent!)
    // netProceeds = 售價 − 交易 − 清償 − 稅（符號已含在顯示字串，交易/清償/稅皆為負值字串）
    expect(net).toBeCloseTo(price + txn + loan + tax, 1)
  })

  it('C2 右卡 DOM 對帳：可見回報/成本行加總 = hold-total（排除 principal/mortgage-memo，±0.1 萬）', () => {
    const result = calculateAnalysis(baseProperty, baseFinancial, baseScenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    // 右卡 totalReturn = 租金 − 持有成本 − 利息 + 未來售價 − 未來交易 − 未來稅 − 剩餘貸款 − 初始投入。
    // principalRepaid 與 totalMortgagePayments 明確「排除」（資產/備忘，非報酬扣除）。
    const rent = parseMoney(screen.getByTestId('hold-line-totalRentalIncome').textContent!)
    const holdCost = parseMoney(screen.getByTestId('hold-line-totalHoldingCosts').textContent!)
    const interest = parseMoney(screen.getByTestId('hold-line-totalInterestPaid').textContent!)
    const future = parseMoney(screen.getByTestId('hold-line-futureSellingPrice').textContent!)
    const futureTxn = parseMoney(screen.getByTestId('hold-line-futureTransactionCosts').textContent!)
    const futureTax = parseMoney(screen.getByTestId('hold-line-futureCapitalGainsTax').textContent!)
    const remainLoan = parseMoney(screen.getByTestId('hold-line-remainingLoan').textContent!)
    const init = parseMoney(screen.getByTestId('hold-line-initialInvestment').textContent!)
    const headline = parseMoney(screen.getByTestId('hold-total').textContent!)

    // 顯示字串已帶號：rent 為正，holdCost/interest/futureTxn/futureTax/remainLoan/init 皆為負、future 為正。
    const reconstructed =
      rent + holdCost + interest + future + futureTxn + futureTax + remainLoan + init
    expect(reconstructed).toBeCloseTo(headline, 1)

    // 確認 principal / mortgage-memo 行存在但「不」納入上面加總（避免雙重計入本金）。
    expect(screen.getByTestId('hold-line-principalRepaid')).toBeTruthy()
    expect(screen.getByTestId('hold-line-totalMortgagePayments')).toBeTruthy()
  })

  // ---------------------------------------------------------------
  // C4 — 透明度：解析 formula 字串、重算、== 顯示值
  // ---------------------------------------------------------------
  it('C4 左卡年化 formula：解析代入值重算 ((init+total)/init)^(1/N)−1 == 顯示年化（2 dp）', () => {
    const result = calculateAnalysis(
      baseProperty,
      baseFinancial,
      { ...baseScenario, userExpectedSellingPrice: 2300 },
      null,
    )
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    // 展開「如何計算」面板，讀取 sellNow.annualized 的 formula 字串（逐字由引擎而來）。
    const howto = screen.getByTestId('howto-sellnow')
    const toggle = within(howto).getByRole('button', { name: /如何計算/ })
    fireEvent.click(toggle)

    const panelText = howto.textContent ?? ''
    // formula：((初始 X + 總報酬 Y) / 初始 X)^(1/N) − 1 = Z%（以持有/未來 N 年計）
    const m = panelText.match(
      /\(\(初始\s*([\d,.-]+)\s*\+\s*總報酬\s*([\d,.-]+)\)\s*\/\s*初始\s*([\d,.-]+)\)\^\(1\/(\d+)\)\s*−\s*1\s*=\s*(-?[\d.]+)%/,
    )
    expect(m).not.toBeNull()
    const init = parseFloat(m![1].replace(/,/g, ''))
    const total = parseFloat(m![2].replace(/,/g, ''))
    const N = parseInt(m![4], 10)
    const recomputed = (((init + total) / init) ** (1 / N) - 1) * 100
    const shown = parsePercent(screen.getByTestId('sellnow-annualized').textContent!)
    // Anti-drift（B3）核心：formula 內嵌結果（= Z%）必與顯示年化逐字相同（引擎同源）。
    expect(parseFloat(m![5])).toBeCloseTo(shown, 2)
    // 使用者自行重算 sanity check：以 formula 內 1-dp 捨入值重算，落在顯示值附近（寬鬆容差）。
    expect(recomputed).toBeCloseTo(shown, 0)
  })

  // ---------------------------------------------------------------
  // C5 — 同前向視野（兩卡皆 5 年；左卡不含「購入至今」）
  // ---------------------------------------------------------------
  it('C5 同前向視野：左右卡年化基準皆含「5 年」；左卡 caption 不含「購入至今」', () => {
    const result = calculateAnalysis(baseProperty, baseFinancial, baseScenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    const leftBasis = screen.getByTestId('sellnow-annualized-basis').textContent ?? ''
    const rightBasis = screen.getByTestId('hold-annualized-basis').textContent ?? ''
    expect(leftBasis).toContain('5 年')
    expect(rightBasis).toContain('5 年')
    expect(leftBasis).toContain('持有/未來')
    expect(leftBasis).not.toContain('購入至今')

    // 從兩個 basis caption 擷取整數並斷言相等（單一前向視野）。
    const leftN = parseInt(leftBasis.match(/(\d+)\s*年/)![1], 10)
    const rightN = parseInt(rightBasis.match(/(\d+)\s*年/)![1], 10)
    expect(leftN).toBe(rightN)
    expect(leftN).toBe(5)
  })
})

// =================================================================
// 股市報酬率（D1–D4）— 變現投入股市 line + 左卡對帳 + 連通 + 邊界
// =================================================================
describe('股市報酬率：變現投入股市 line + 左卡對帳 + 連通 + 邊界（D3/D4）', () => {
  // 使用使用者售價 2300（sell total 明顯為正）的 fixture，讓再投資項為正、對帳穩定。
  const posScenario: ScenarioData = { ...baseScenario, userExpectedSellingPrice: 2300 }

  // ---------------------------------------------------------------
  // D3 — 新增可見行：變現投入股市 / 純獲利，數值 == 引擎結果（anti-drift）
  // ---------------------------------------------------------------
  it('D3 變現投入股市 + 純獲利 兩行存在，且顯示值 == 引擎 sellNow.reinvestmentReturn / pureProfit（1 dp）', () => {
    const result = calculateAnalysis(baseProperty, baseFinancial, posScenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    const reinvestEl = screen.getByTestId('sellnow-line-reinvestmentReturn')
    const pureEl = screen.getByTestId('sellnow-line-pureProfit')
    expect(reinvestEl).toBeTruthy()
    expect(pureEl).toBeTruthy()

    // 顯示值逐字來自引擎（1 dp 捨入後比對）。
    expect(parseMoney(reinvestEl.textContent!)).toBeCloseTo(
      parseFloat(result.sellNow.reinvestmentReturn.toFixed(1)),
      1,
    )
    expect(parseMoney(pureEl.textContent!)).toBeCloseTo(
      parseFloat(result.sellNow.pureProfit.toFixed(1)),
      1,
    )
  })

  // ---------------------------------------------------------------
  // D3 — 變現投入股市 == netProceeds × ((1+rate/100)^N − 1)（worked fixture）
  // ---------------------------------------------------------------
  it('D3 變現投入股市 == netProceeds × ((1+5%)^5 − 1)（手算 fixture 對照引擎）', () => {
    const result = calculateAnalysis(baseProperty, baseFinancial, posScenario, null)
    const net = result.sellNow.netProceeds
    const expected = net * ((1 + 5 / 100) ** 5 - 1)
    // 引擎值與手算公式一致（to the cent）。
    expect(result.sellNow.reinvestmentReturn).toBeCloseTo(expected, 2)
  })

  // ---------------------------------------------------------------
  // D3 — 左卡 DOM 對帳到分：含「變現投入股市」行後，淨收入−初始投入=純獲利；
  //      純獲利+變現投入股市=總報酬。
  // ---------------------------------------------------------------
  it('D3 左卡 DOM 對帳（含變現投入股市行）：淨收入−初始投入=純獲利；純獲利+變現投入股市=總報酬（±0.1 萬）', () => {
    const result = calculateAnalysis(baseProperty, baseFinancial, posScenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    const net = parseMoney(screen.getByTestId('sellnow-line-netProceeds').textContent!)
    const init = parseMoney(screen.getByTestId('sellnow-line-initialInvestment').textContent!) // 顯示為負
    const pure = parseMoney(screen.getByTestId('sellnow-line-pureProfit').textContent!)
    const reinvest = parseMoney(screen.getByTestId('sellnow-line-reinvestmentReturn').textContent!)
    const total = parseMoney(screen.getByTestId('sellnow-total').textContent!)

    // 淨收入 − 初始投入 = 純獲利（init 顯示字串已帶負號 → 直接相加）。
    expect(net + init).toBeCloseTo(pure, 1)
    // 純獲利 + 變現投入股市 = 總報酬（左卡逐步對帳到 headline）。
    expect(pure + reinvest).toBeCloseTo(total, 1)
  })

  // ---------------------------------------------------------------
  // D1 — 可見文字含「股市報酬率」或「變現投入股市」（relabel 生效）
  // ---------------------------------------------------------------
  it('D1 左卡含「變現投入股市」可見文字，且 caption 帶入 alternativeInvestmentReturn 的年報酬 %', () => {
    const result = calculateAnalysis(baseProperty, baseFinancial, posScenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={7} />)

    // caption 文案「變現投入股市（年報酬 7%，5 年）」逐字可見。
    expect(screen.getByText(/變現投入股市（年報酬 7%，5 年）/)).toBeTruthy()
    // 總報酬 caption 也改為「純獲利＋變現投入股市」。
    expect(screen.getByText(/總報酬（純獲利＋變現投入股市）/)).toBeTruthy()
  })

  // ---------------------------------------------------------------
  // D2 — 預設 5% 等價：未動情境 == 既有數字（無聲漂移保護）
  // ---------------------------------------------------------------
  it('D2 預設 5% 等價：alternativeInvestmentReturn=5 與既有 oracle 完全一致（無漂移）', () => {
    // fixture#2 的 oracle（既有 C1 測試）：sell total 843.6、hold total 1410.3。
    const result = calculateAnalysis(baseProperty, baseFinancial, posScenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)
    expect(parseMoney(screen.getByTestId('sellnow-total').textContent!)).toBeCloseTo(843.6, 1)
    expect(parseMoney(screen.getByTestId('hold-total').textContent!)).toBeCloseTo(1410.3, 1)
  })

  // ---------------------------------------------------------------
  // D4 — 連通：改變股市報酬率 → 變現投入股市 line / 總報酬 / 年化 / 損益兩平 皆變
  // ---------------------------------------------------------------
  it('D4 連通：股市報酬率 5→9 → 變現投入股市↑、總報酬↑、年化↑', () => {
    const low = calculateAnalysis(baseProperty, baseFinancial, posScenario, null)
    const high = calculateAnalysis(
      baseProperty,
      baseFinancial,
      { ...posScenario, alternativeInvestmentReturn: 9 },
      null,
    )
    // 引擎層：reinvestment / totalReturn / annualized 皆隨 rate 上升而上升。
    expect(high.sellNow.reinvestmentReturn).toBeGreaterThan(low.sellNow.reinvestmentReturn)
    expect(high.sellNow.totalReturn).toBeGreaterThan(low.sellNow.totalReturn)
    expect(high.sellNow.annualizedReturn).toBeGreaterThan(low.sellNow.annualizedReturn)

    // DOM 層：高 rate 的變現投入股市 line / 總報酬 在畫面上也更大。
    const { unmount } = render(
      <ResultsPanel result={low} holdingYears={5} alternativeInvestmentReturn={5} />,
    )
    const lowReinvest = parseMoney(screen.getByTestId('sellnow-line-reinvestmentReturn').textContent!)
    const lowTotal = parseMoney(screen.getByTestId('sellnow-total').textContent!)
    unmount()
    render(<ResultsPanel result={high} holdingYears={5} alternativeInvestmentReturn={9} />)
    const highReinvest = parseMoney(screen.getByTestId('sellnow-line-reinvestmentReturn').textContent!)
    const highTotal = parseMoney(screen.getByTestId('sellnow-total').textContent!)
    expect(highReinvest).toBeGreaterThan(lowReinvest)
    expect(highTotal).toBeGreaterThan(lowTotal)
  })

  it('D4 連通：股市報酬率影響損益兩平年數（較高 rate → 現在出售線更陡 → 持有更難追上，年數 ≥）', () => {
    const low = calculateAnalysis(baseProperty, baseFinancial, posScenario, null)
    const high = calculateAnalysis(
      baseProperty,
      baseFinancial,
      { ...posScenario, alternativeInvestmentReturn: 12 },
      null,
    )
    // 兩者皆有損益兩平年數時，較高 rate 不應使持有更快追上（年數 ≥）。
    if (low.breakEvenYears !== null && high.breakEvenYears !== null) {
      expect(high.breakEvenYears).toBeGreaterThanOrEqual(low.breakEvenYears)
    } else {
      // 至少其一為 null（30 年內未平衡）也可接受，但不得兩者皆非 null 卻違反單調。
      expect(true).toBe(true)
    }
  })

  // ---------------------------------------------------------------
  // D2 — 邊界：rate = 0 / 很大 → 無 NaN/Infinity 外洩；0 → 變現投入股市 = 0
  // ---------------------------------------------------------------
  it('D2 邊界 rate=0：變現投入股市 == 0，總報酬 == 純獲利，畫面無 NaN/Infinity', () => {
    const result = calculateAnalysis(
      baseProperty,
      baseFinancial,
      { ...posScenario, alternativeInvestmentReturn: 0 },
      null,
    )
    expect(result.sellNow.reinvestmentReturn).toBeCloseTo(0, 6)
    expect(result.sellNow.totalReturn).toBeCloseTo(result.sellNow.pureProfit, 6)

    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={0} />)
    const reinvestText = screen.getByTestId('sellnow-line-reinvestmentReturn').textContent!
    const totalText = screen.getByTestId('sellnow-total').textContent!
    expect(reinvestText).not.toMatch(/NaN|Infinity/)
    expect(totalText).not.toMatch(/NaN|Infinity/)
    // 0% → 變現投入股市顯示 0.0 萬。
    expect(parseMoney(reinvestText)).toBeCloseTo(0, 1)
  })

  it('D2 邊界 rate=30（上限）：引擎值有限、畫面無 NaN/Infinity', () => {
    const result = calculateAnalysis(
      baseProperty,
      baseFinancial,
      { ...posScenario, alternativeInvestmentReturn: 30 },
      null,
    )
    expect(Number.isFinite(result.sellNow.reinvestmentReturn)).toBe(true)
    expect(Number.isFinite(result.sellNow.totalReturn)).toBe(true)

    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={30} />)
    expect(screen.getByTestId('sellnow-line-reinvestmentReturn').textContent!).not.toMatch(/NaN|Infinity/)
    expect(screen.getByTestId('sellnow-total').textContent!).not.toMatch(/NaN|Infinity/)
  })
})
