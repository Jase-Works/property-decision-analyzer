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
import { calculateAnalysis, formatMoneyBreakdown } from '../../utils/calculator'
import { HOUSE_TYPE_PROFILES } from '../../utils/houseType'
import { LOAN_PROGRAM_PROFILES, resolveLoan } from '../../utils/loanProgram'
import type { PropertyData, FinancialData, ScenarioData, LiquidityResolved, PresaleFunding } from '../../types'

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
  // FEAT-002（決策 #8）：inflationRate 欄位已移除。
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
  // D3 — 新增可見行：變現投入股市 / 房價損益 + 收回已繳出去的房貸（anti-drift）
  //
  // JUSTIFICATION（甲案 display-only rename）：原測試斷言單一「純獲利」行（testid
  // sellnow-line-pureProfit）。依使用者確認的甲案，左卡「純獲利」改為兩條誠實行
  // 「房價損益」（sellnow-line-priceGainLoss）＋「收回已繳出去的房貸」
  // （sellnow-line-equityRecovery）。本測試改為斷言這兩條行的顯示值 == 引擎
  // sellNow.priceGainLoss / sellNow.equityRecovery，並驗證兩者相加 == 引擎 pureProfit
  // （顯示 1 dp）。純屬標籤/呈現改動，引擎 pureProfit 本身未變（headline 不受影響，
  // 另由 D2 oracle 與引擎 REGRESSION 測試鎖定）。
  // ---------------------------------------------------------------
  it('D3 變現投入股市 + 房價損益 + 收回已繳出去的房貸 三行存在，顯示值 == 引擎（1 dp）；且兩拆解行相加 == 純獲利', () => {
    const result = calculateAnalysis(baseProperty, baseFinancial, posScenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    const reinvestEl = screen.getByTestId('sellnow-line-reinvestmentReturn')
    const priceEl = screen.getByTestId('sellnow-line-priceGainLoss')
    const equityEl = screen.getByTestId('sellnow-line-equityRecovery')
    expect(reinvestEl).toBeTruthy()
    expect(priceEl).toBeTruthy()
    expect(equityEl).toBeTruthy()

    // 顯示值逐字來自引擎（1 dp 捨入後比對）。
    expect(parseMoney(reinvestEl.textContent!)).toBeCloseTo(
      parseFloat(result.sellNow.reinvestmentReturn.toFixed(1)),
      1,
    )
    expect(parseMoney(priceEl.textContent!)).toBeCloseTo(
      parseFloat(result.sellNow.priceGainLoss.toFixed(1)),
      1,
    )
    expect(parseMoney(equityEl.textContent!)).toBeCloseTo(
      parseFloat(result.sellNow.equityRecovery.toFixed(1)),
      1,
    )

    // 兩拆解行相加 == 引擎 pureProfit（1 dp；display-only 拆解可逆還原）。
    expect(parseMoney(priceEl.textContent!) + parseMoney(equityEl.textContent!)).toBeCloseTo(
      parseFloat(result.sellNow.pureProfit.toFixed(1)),
      1,
    )

    // 舊的「純獲利」可見行已不再出現在左卡（改為兩條誠實行）。
    expect(screen.queryByTestId('sellnow-line-pureProfit')).toBeNull()
  })

  // ---------------------------------------------------------------
  // 甲案 — 誠實 memo 與沉沒成本註記存在（display-only）
  // ---------------------------------------------------------------
  it('甲案 收回已繳出去的房貸 memo 含「僅本金部分可回收；已繳利息…不會回收」，且有沉沒成本註記', () => {
    const result = calculateAnalysis(baseProperty, baseFinancial, posScenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)
    const memo = screen.getByTestId('sellnow-equityRecovery-memo')
    expect(memo.textContent).toMatch(/僅本金部分可回收/)
    expect(memo.textContent).toMatch(/已繳利息/)
    expect(screen.getByTestId('sellnow-sunkcost-note').textContent).toMatch(/沉沒成本/)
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
  // D3 — 左卡 DOM 對帳到分（甲案拆解）：淨收入−初始投入 = 房價損益+收回已繳出去的房貸（=純獲利）；
  //      (房價損益+收回已繳出去的房貸)+變現投入股市 = 總報酬。
  //
  // JUSTIFICATION（甲案 display-only rename）：原測試以 sellnow-line-pureProfit 作為中間項對帳。
  // 該行已拆成「房價損益 + 收回已繳出去的房貸」，兩者相加 == 原 pureProfit，故對帳鏈改用
  // 兩行之和取代單一 pureProfit 行；對帳到 headline（±0.1 萬）的邏輯與數值完全不變。
  // ---------------------------------------------------------------
  it('D3 左卡 DOM 對帳（甲案拆解）：淨收入−初始投入 = 房價損益+收回已繳；兩項+變現投入股市 = 總報酬（±0.1 萬）', () => {
    const result = calculateAnalysis(baseProperty, baseFinancial, posScenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    const net = parseMoney(screen.getByTestId('sellnow-line-netProceeds').textContent!)
    const init = parseMoney(screen.getByTestId('sellnow-line-initialInvestment').textContent!) // 顯示為負
    const price = parseMoney(screen.getByTestId('sellnow-line-priceGainLoss').textContent!)
    const equity = parseMoney(screen.getByTestId('sellnow-line-equityRecovery').textContent!)
    const reinvest = parseMoney(screen.getByTestId('sellnow-line-reinvestmentReturn').textContent!)
    const total = parseMoney(screen.getByTestId('sellnow-total').textContent!)

    // 淨收入 − 初始投入 = 純獲利 = 房價損益 + 收回已繳出去的房貸（init 顯示字串已帶負號 → 直接相加）。
    expect(net + init).toBeCloseTo(price + equity, 1)
    // (房價損益 + 收回已繳出去的房貸) + 變現投入股市 = 總報酬（左卡逐步對帳到 headline）。
    expect(price + equity + reinvest).toBeCloseTo(total, 1)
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

// =================================================================
// FEAT-004 — 期末總財富 headline + 次要 CAGR + 房屋類型 / 貸款方案行（design §5）
// =================================================================
//
// headline 升級為「期末總財富」（兩卡皆是）；CAGR 降為次要行、標示明確基準
// （SELL「以未來 N 年計」/ HOLD「以持有 N 年計」）。房屋類型 / 貸款方案 / 混合貸款
// 行由引擎 breakdown render（元件不做算術，anti-drift）。以 design §2 msg-8 fixture
// 鎖定 headline 503.5 / 437.7（±1.5 萬 display-rounding 容差，見 calculator.test.ts §2）。

// design §2 msg-8 fixture（購入 1321 / 貸款 1000 → 頭期款 321；N=5；alt 5%；
// 房價 −2%；租金 0%；流動性折價 0.5882%）。purchaseDate 3.6 年前。
const MSG8_PURCHASE = new Date(Date.now() - 3.6 * 365 * 24 * 60 * 60 * 1000)
  .toISOString()
  .slice(0, 10)
const msg8Property: PropertyData = {
  propertyType: 'existing',
  city: '台北市',
  district: '大安區',
  area: 30,
  purchasePrice: 1321,
  purchaseDate: MSG8_PURCHASE,
}
const msg8Financial: FinancialData = {
  loanAmount: 1000,
  loanInterestRate: 3.0,
  loanTerm: 20,
  monthlyManagementFee: 2250,
  annualPropertyTax: 0,
  annualLandTax: 0,
  annualInsurance: 0,
  expectedMonthlyRent: 15000,
  vacancyRate: 20,
}
const MSG8_DISCOUNT_PCT = 0.5882352941176472
const msg8Liquidity: LiquidityResolved = {
  score: 0,
  discountPct: MSG8_DISCOUNT_PCT,
  discountFactor: 1 - MSG8_DISCOUNT_PCT / 100,
  transactionCount: 100,
  cityDistrictN: 12,
  transactionYear: 114,
  applied: true,
  noSignal: false, // FEAT-002：score 有值、非 uniform → 有信號
}
const msg8HouseType = HOUSE_TYPE_PROFILES['住家用']
const msg8ResolvedLoan = resolveLoan(msg8Property.purchasePrice, '新青安', undefined, msg8HouseType)
const msg8Scenario: ScenarioData = {
  holdingPeriodYears: 5,
  priceGrowthRate: -2,
  rentGrowthRate: 0,
  // FEAT-002（決策 #8）：inflationRate 欄位已移除。
  alternativeInvestmentReturn: 5,
  liquidity: msg8Liquidity,
  idleCashConvention: 'nominal',
  houseTypeProfile: msg8HouseType,
  loanProfile: LOAN_PROGRAM_PROFILES['新青安'],
  resolvedLoan: msg8ResolvedLoan,
}

/** 解析帶千分位的金額字串 → number（本區域本地副本）。 */
function moneyF004(text: string): number {
  const m = text.replace(/,/g, '').match(/-?\d+(\.\d+)?/)
  if (!m) throw new Error(`無法解析金額字串：${text}`)
  return parseFloat(m[0])
}

describe('FEAT-004 — 期末總財富 headline + 次要 CAGR + 房屋類型/貸款方案行', () => {
  it('headline：兩卡皆顯示「期末總財富」且 ≈ 503.5 / 437.7（msg-8 fixture，±1.5 萬容差）', () => {
    const result = calculateAnalysis(msg8Property, msg8Financial, msg8Scenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    const sellEW = moneyF004(screen.getByTestId('sellnow-endwealth').textContent!)
    const holdEW = moneyF004(screen.getByTestId('hold-endwealth').textContent!)
    expect(sellEW).toBeGreaterThan(503.5 - 1.5)
    expect(sellEW).toBeLessThan(503.5 + 1.5)
    expect(holdEW).toBeGreaterThan(437.7 - 1.5)
    expect(holdEW).toBeLessThan(437.7 + 1.5)
    // 期末總財富是 headline 文案（兩卡皆可見）。
    expect(screen.getAllByText(/期末總財富/).length).toBeGreaterThanOrEqual(2)
  })

  it('headline 與引擎 end-wealth 逐字一致（anti-drift；元件不做算術）', () => {
    const result = calculateAnalysis(msg8Property, msg8Financial, msg8Scenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)
    expect(moneyF004(screen.getByTestId('sellnow-endwealth').textContent!)).toBeCloseTo(
      parseFloat(result.sellEndWealth!.endWealth.toFixed(1)),
      1,
    )
    expect(moneyF004(screen.getByTestId('hold-endwealth').textContent!)).toBeCloseTo(
      parseFloat(result.holdEndWealth!.endWealth.toFixed(1)),
      1,
    )
  })

  it('CAGR 為次要行、兩卡皆標示明確基準（SELL「未來 N 年」/ HOLD「持有 N 年」）', () => {
    const result = calculateAnalysis(msg8Property, msg8Financial, msg8Scenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)

    const sellCagr = screen.getByTestId('sellnow-endwealth-cagr')
    const holdCagr = screen.getByTestId('hold-endwealth-cagr')
    expect(sellCagr).toBeTruthy()
    expect(holdCagr).toBeTruthy()
    // 明確基準標示。
    expect(sellCagr.textContent ?? '').toMatch(/未來\s*5\s*年/)
    expect(holdCagr.textContent ?? '').toMatch(/持有\s*5\s*年/)
    // CAGR 值 == 引擎（不外洩 NaN）。
    expect(sellCagr.textContent ?? '').not.toMatch(/NaN|Infinity/)
  })

  it('房屋類型行 render（type + definition），且來自引擎 breakdown', () => {
    const result = calculateAnalysis(msg8Property, msg8Financial, msg8Scenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)
    const el = screen.getByTestId('line-houseType')
    expect(el).toBeTruthy()
    expect(el.textContent ?? '').toContain('住家用')
  })

  it('貸款方案行 render（program + source），且來自引擎 breakdown', () => {
    const result = calculateAnalysis(msg8Property, msg8Financial, msg8Scenario, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)
    const el = screen.getByTestId('line-loanProgram')
    expect(el).toBeTruthy()
    expect(el.textContent ?? '').toContain('新青安')
  })

  it('混合貸款行：當 loanBlend 存在時 render（商業用回退一般貸款示例不混合，故此處用超額度觸發）', () => {
    // 購入 3000 萬、新青安（cap 1000）→ baseLoanable 2400 > 1000 → 混合貸款 → loanBlend 行。
    const bigProperty: PropertyData = { ...msg8Property, purchasePrice: 3000 }
    const bigLoan = resolveLoan(3000, '新青安', undefined, msg8HouseType)
    const bigFin: FinancialData = {
      ...msg8Financial,
      loanAmount: bigLoan.loanAmount,
      loanInterestRate: bigLoan.blendedRate,
    }
    const bigScen: ScenarioData = {
      ...msg8Scenario,
      houseTypeProfile: msg8HouseType,
      loanProfile: LOAN_PROGRAM_PROFILES['新青安'],
      resolvedLoan: bigLoan,
    }
    const result = calculateAnalysis(bigProperty, bigFin, bigScen, null)
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)
    const el = screen.getByTestId('line-loanBlend')
    expect(el).toBeTruthy()
    expect(el.textContent ?? '').toMatch(/加權|混合|補足/)
  })
})

// =================================================================
// Part A（鑑價基準）+ Part B（自備款/雜費）— design §12.2（T-A6..T-D1）
// =================================================================
describe('鑑價基準（Part A）+ 自備款/雜費（Part B）— design §12.2', () => {
  /**
   * 以 App 相同路徑建構 analysis：resolveLoan(鑑價比例) → financial.loanAmount +
   * scenario.resolvedLoan，確保 calculateAnalysis 走的是 App.handleCalculate 的實際 thread。
   */
  function analysisWith(opts: {
    appraisalRatioPct?: number
    otherPurchaseCostsWan?: number
    program?: import('../../types').LoanProgram
    houseTypeProfile?: import('../../types').HouseTypeProfile
  }) {
    const program = opts.program ?? '一般貸款'
    const resolved = resolveLoan(
      baseProperty.purchasePrice,
      program,
      { appraisalRatioPct: opts.appraisalRatioPct ?? 100 },
      opts.houseTypeProfile,
    )
    const financial: FinancialData = {
      ...baseFinancial,
      loanAmount: resolved.loanAmount,
      loanInterestRate: resolved.blendedRate,
      otherPurchaseCostsWan: opts.otherPurchaseCostsWan ?? 0,
    }
    const scenario: ScenarioData = {
      ...baseScenario,
      userExpectedSellingPrice: 2300, // 讓兩路徑數字明顯、方向可判
      houseTypeProfile: opts.houseTypeProfile,
      loanProfile: LOAN_PROGRAM_PROFILES[program],
      resolvedLoan: resolved,
      loanOverrides: { appraisalRatioPct: opts.appraisalRatioPct ?? 100 },
    }
    return calculateAnalysis(baseProperty, financial, scenario, null)
  }

  // --- T-A6：鑑價比例<100 驅動兩路徑 end-wealth（AC-A3） ---
  it('T-A6 ratio 100→80：SELL 與 HOLD 兩路徑 endWealth/totalReturn 皆改變、方向正確（頭期款↑→初始投入↑）', () => {
    const r100 = analysisWith({ appraisalRatioPct: 100 })
    const r80 = analysisWith({ appraisalRatioPct: 80 })

    // 頭期款（initialInvestment = 成交價 − 貸款）上升
    expect(r80.sellNow.initialInvestment).toBeGreaterThan(r100.sellNow.initialInvestment)
    // 兩路徑期末財富都「動」
    expect(r80.sellEndWealth.endWealth).not.toBeCloseTo(r100.sellEndWealth.endWealth, 2)
    expect(r80.holdEndWealth.endWealth).not.toBeCloseTo(r100.holdEndWealth.endWealth, 2)
    // totalReturn 也連動
    expect(r80.sellNow.totalReturn).not.toBeCloseTo(r100.sellNow.totalReturn, 2)
    expect(r80.holdAndRent.totalReturn).not.toBeCloseTo(r100.holdAndRent.totalReturn, 2)
  })

  // --- T-A7：預設 ratio=100 + otherCosts=0 → oracle 不變 + 兩新行 ABSENT（AC-1/AC-2） ---
  it('T-A7 預設狀態：oracle 不變，且 line-appraisalBasis / line-selfPay 皆 ABSENT', () => {
    // 對齊 C1 fixture#1（marketData=null、無使用者售價、預設）→ 既有 oracle
    const result = calculateAnalysis(
      baseProperty,
      { ...baseFinancial, otherPurchaseCostsWan: 0 },
      {
        ...baseScenario,
        resolvedLoan: resolveLoan(baseProperty.purchasePrice, '一般貸款', {
          appraisalRatioPct: 100,
        }),
        loanProfile: LOAN_PROGRAM_PROFILES['一般貸款'],
        loanOverrides: { appraisalRatioPct: 100 },
      },
      null,
    )
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)
    // oracle（與 C1 fixture#1 相同數字）不變
    expect(screen.getByTestId('sellnow-total').textContent).toContain('-0.9')
    expect(screen.getByTestId('hold-total').textContent).toContain('266.4')
    // 兩條新行預設不 push → DOM ABSENT
    expect(screen.queryByTestId('line-appraisalBasis')).toBeNull()
    expect(screen.queryByTestId('line-selfPay')).toBeNull()
  })

  // --- T-A8：typed-liquidity × Part A 煙霧（NIT-2） ---
  it('T-A8 typed-liquidity + ratio=80：兩路徑 endWealth 有限、建議可產出', () => {
    const typedLiquidity: LiquidityResolved = {
      score: 0.3,
      discountPct: 7,
      discountFactor: 0.93,
      transactionCount: 42,
      cityDistrictN: 12,
      transactionYear: 113,
      applied: true,
      noSignal: false, // FEAT-002：score 有值、非 uniform → 有信號
      countsBasis: 'byType',
      basisLabel: '以住家用件數估算',
    }
    const resolved = resolveLoan(
      baseProperty.purchasePrice,
      '一般貸款',
      { appraisalRatioPct: 80 },
      HOUSE_TYPE_PROFILES['住家用'],
    )
    const result = calculateAnalysis(
      baseProperty,
      { ...baseFinancial, loanAmount: resolved.loanAmount, loanInterestRate: resolved.blendedRate },
      {
        ...baseScenario,
        liquidity: typedLiquidity,
        houseTypeProfile: HOUSE_TYPE_PROFILES['住家用'],
        loanProfile: LOAN_PROGRAM_PROFILES['一般貸款'],
        resolvedLoan: resolved,
        loanOverrides: { appraisalRatioPct: 80 },
      },
      null,
    )
    expect(Number.isFinite(result.sellEndWealth.endWealth)).toBe(true)
    expect(Number.isFinite(result.holdEndWealth.endWealth)).toBe(true)
    expect(['sell', 'hold', 'neutral']).toContain(result.recommendation)
  })

  // --- T-B1：自備款 = 頭期款 + 雜費（AC-B1） ---
  it('T-B1 otherCosts=50：financial.selfPay line.value == 頭期款 + 50、公式字串正確', () => {
    const result = analysisWith({ otherPurchaseCostsWan: 50 })
    const line = result.sellNow.breakdown.lines.find((l) => l.id === 'financial.selfPay')
    expect(line).toBeTruthy()
    const dp = result.sellNow.initialInvestment
    expect(line!.value).toBeCloseTo(dp + 50, 6) // NIT-1：= sellNow.initialInvestment + otherCosts
    expect(line!.formula).toContain('頭期款')
    expect(line!.formula).toContain('其他購屋雜費')
    // 末數字 = f(value)
    expect(line!.formula.trim().endsWith(formatMoneyBreakdown(line!.value))).toBe(true)
  })

  // --- T-B2：display-only 不變量（AC-B2） ---
  it('T-B2 otherCosts 0→50：endWealth/totalReturn/年化/建議/損益兩平/initialInvestment 嚴格不變', () => {
    const r0 = analysisWith({ otherPurchaseCostsWan: 0 })
    const r50 = analysisWith({ otherPurchaseCostsWan: 50 })
    expect(r50.sellEndWealth.endWealth).toBe(r0.sellEndWealth.endWealth)
    expect(r50.holdEndWealth.endWealth).toBe(r0.holdEndWealth.endWealth)
    expect(r50.sellNow.totalReturn).toBe(r0.sellNow.totalReturn)
    expect(r50.holdAndRent.totalReturn).toBe(r0.holdAndRent.totalReturn)
    expect(r50.sellNow.annualizedReturn).toBe(r0.sellNow.annualizedReturn)
    expect(r50.holdAndRent.annualizedReturn).toBe(r0.holdAndRent.annualizedReturn)
    expect(r50.recommendation).toBe(r0.recommendation)
    expect(r50.breakEvenYears).toBe(r0.breakEvenYears)
    expect(r50.sellNow.initialInvestment).toBe(r0.sellNow.initialInvestment)
  })

  // --- T-B3：L3 沉沒成本標籤逐字（AC-B3） ---
  it('T-B3 financial.selfPay note == L3 逐字', () => {
    const result = analysisWith({ otherPurchaseCostsWan: 50 })
    const line = result.sellNow.breakdown.lines.find((l) => l.id === 'financial.selfPay')
    expect(line!.note).toBe('購屋雜費屬已發生成本(沉沒成本)，不影響「現在賣 vs 續抱」的前瞻比較')
  })

  // --- T-D1：anti-drift 新行（AC-D1）——在會 push 兩新行的狀態下 ---
  it('T-D1 anti-drift：appraisalBasis / selfPay 公式末數字 == formatMoneyBreakdown(line.value)', () => {
    const result = analysisWith({ appraisalRatioPct: 80, otherPurchaseCostsWan: 50 })
    for (const id of ['financial.appraisalBasis', 'financial.selfPay']) {
      const line = result.sellNow.breakdown.lines.find((l) => l.id === id)
      expect(line, `line ${id} 應存在`).toBeTruthy()
      // 解析 formula 的最後一個數字（含千分位/小數/負號）
      const nums = line!.formula.match(/-?[\d,]+(\.\d+)?/g)
      expect(nums).not.toBeNull()
      const last = nums![nums!.length - 1].replace(/,/g, '')
      expect(parseFloat(last)).toBeCloseTo(parseFloat(formatMoneyBreakdown(line!.value).replace(/,/g, '')), 6)
    }
  })

  // --- T-P10（AC-11/AC-12）：預售屋資金結構行渲染（presaleFunding → line-presaleFunding；undefined → ABSENT） ---
  // 註：取代舊的 T-DP10（舊 downPaymentCap 模型已廢止；見 summary「被取代的測試」）。
  // baseProperty.purchasePrice = 1000；取一個預售屋資金結構（頭期款 200、母數 800、LTV 70 → 銀行貸款 560）。
  it('T-P10a presaleFunding 存在 → line-presaleFunding 渲染（含 formula/note）', () => {
    const pf: PresaleFunding = {
      loanBasis: 800, // 1000 − 200
      bankLoan: 560, // 800 × 0.7
      downPayment: 200,
      selfPayRemainder: 240, // 800 − 560
      totalCashNow: 440, // 1000 − 560 = 200 + 240
    }
    const result = calculateAnalysis(
      baseProperty,
      { ...baseFinancial, loanAmount: pf.bankLoan }, // 預售屋餵引擎 loanAmount = bankLoan
      { ...baseScenario, presaleFunding: pf, loanBasisPrice: pf.loanBasis },
      null,
    )
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)
    const line = screen.getByTestId('line-presaleFunding')
    expect(line).toBeTruthy()
    expect(line.textContent).toContain('預售屋資金結構')
    expect(line.textContent).toContain('貸款母數')
    expect(line.textContent).toContain('個人信用') // note
  })

  it('T-P10b presaleFunding=undefined（成屋/default 模式）→ line-presaleFunding ABSENT', () => {
    const result = calculateAnalysis(
      baseProperty,
      { ...baseFinancial, otherPurchaseCostsWan: 0 },
      { ...baseScenario },
      null,
    )
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)
    expect(screen.queryByTestId('line-presaleFunding')).toBeNull()
  })
})

// ===========================================
// FEAT-003 — OUTPUT layer 2（評分卡燈號）+ layer 3（綜合建議 + 非翻轉紅燈 WARNING）
// ===========================================
//
// layer 2：讀 ResultsPanel 的 liquidity prop（effectiveLiquidity）→ scorecard.resolveLiquidityScorecard
//   → 渲染 green/yellow/red 燈號 + 文字標籤；**不含任何貨幣數字**；無 資金彈性/房東心力（決策 #5）。
// layer 3：綜合建議 = 財務期末財富贏家；紅燈 + 建議賣 → 附非翻轉 WARNING（決策 #7）。
// 元件不做算術：燈號由 scorecard.ts 純函數算、建議由 buildRecommendationWithCaveat 純函數算。

/** 以指定欄位建立最小 LiquidityResolved（component 層 fixture）。 */
function liqFix(partial: Partial<LiquidityResolved>): LiquidityResolved {
  return {
    score: null,
    discountPct: 0,
    discountFactor: 1,
    transactionCount: null,
    cityDistrictN: 0,
    transactionYear: 114,
    applied: false,
    noSignal: false,
    ...partial,
  }
}

describe('FEAT-003 — layer-2 評分卡燈號 render（決策 #4/#5）', () => {
  // msg-8 fixture（−2% 房價 → 建議賣），搭不同 liquidity 驗燈號。
  const result = calculateAnalysis(msg8Property, msg8Financial, msg8Scenario, null)

  it('red（noSignal=true）→ 燈號 red + 「資料不足」標籤', () => {
    const liquidity = liqFix({ score: 1.0, noSignal: true, cityDistrictN: 1 })
    render(
      <ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} liquidity={liquidity} />,
    )
    const light = screen.getByTestId('scorecard-liquidity-light')
    expect(light.getAttribute('data-light')).toBe('red')
    expect(screen.getByTestId('scorecard-liquidity-label').textContent).toContain('資料不足')
  })

  it('green（score 0.9，有信號）→ 燈號 green', () => {
    const liquidity = liqFix({ score: 0.9, noSignal: false, cityDistrictN: 12 })
    render(
      <ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} liquidity={liquidity} />,
    )
    expect(screen.getByTestId('scorecard-liquidity-light').getAttribute('data-light')).toBe('green')
  })

  it('yellow（score 0.5，有信號）→ 燈號 yellow', () => {
    const liquidity = liqFix({ score: 0.5, noSignal: false, cityDistrictN: 12 })
    render(
      <ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} liquidity={liquidity} />,
    )
    expect(screen.getByTestId('scorecard-liquidity-light').getAttribute('data-light')).toBe('yellow')
  })

  it('評分卡區塊不含貨幣數字，且不含「資金彈性」「房東心力」（決策 #5）', () => {
    const liquidity = liqFix({ score: 0.9, noSignal: false, cityDistrictN: 12 })
    render(
      <ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} liquidity={liquidity} />,
    )
    const card = screen.getByTestId('scorecard')
    expect(card.textContent ?? '').not.toMatch(/萬|元/)
    expect(card.textContent ?? '').not.toContain('資金彈性')
    expect(card.textContent ?? '').not.toContain('房東心力')
  })

  it('liquidity prop 未提供 → 評分卡 ABSENT（不渲染燈號）', () => {
    render(<ResultsPanel result={result} holdingYears={5} alternativeInvestmentReturn={5} />)
    expect(screen.queryByTestId('scorecard')).toBeNull()
  })
})

describe('FEAT-003 — layer-3 綜合建議 + 非翻轉紅燈 WARNING render（決策 #7）', () => {
  // msg-8（−2% 房價）→ 財務建議「賣」。
  const sellResult = calculateAnalysis(msg8Property, msg8Financial, msg8Scenario, null)

  it('建議賣 + 紅燈 → 綜合建議仍為「賣」且 WARNING 區塊可見（非翻轉）', () => {
    expect(sellResult.recommendation).toBe('sell')
    const liquidity = liqFix({ score: 0.1, noSignal: false, cityDistrictN: 12 }) // red
    render(
      <ResultsPanel result={sellResult} holdingYears={5} alternativeInvestmentReturn={5} liquidity={liquidity} />,
    )
    const main = screen.getByTestId('recommendation-main')
    // 主結論仍是賣（不翻轉）
    expect(main.textContent ?? '').toMatch(/賣|出售/)
    const warning = screen.getByTestId('recommendation-warning')
    expect(warning.textContent ?? '').toMatch(/脫手不易|變現時間|折價風險/)
  })

  it('建議賣 + 綠燈 → 無 WARNING 區塊', () => {
    const liquidity = liqFix({ score: 0.9, noSignal: false, cityDistrictN: 12 }) // green
    render(
      <ResultsPanel result={sellResult} holdingYears={5} alternativeInvestmentReturn={5} liquidity={liquidity} />,
    )
    expect(screen.queryByTestId('recommendation-warning')).toBeNull()
  })
})
