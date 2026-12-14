/**
 * 計算引擎回歸測試 (Vitest)
 *
 * 這些測試把 calculator.ts 目前「正確」的行為鎖定成 oracle，
 * oracle 數值來自 .agents/tasks/calc-audit-2026-10-05.md 的手算驗證。
 * 後續 FEAT 的重構都必須維持這些數字（除非 oracle 本身被明確修正）。
 *
 * 注意：oracle 精度多為 2 dp，攤還相關中間值可到 3-4 dp，
 * 因此使用 toBeCloseTo 搭配各自標註的精度。
 */

import { describe, it, expect, vi } from 'vitest'
import {
  calculateMonthlyPayment,
  calculateRemainingPrincipal,
  resolveExistingHomeLoan,
  calculateHoldAndRent,
  calculateSellNow,
  calculateBreakEvenYears,
  generateYearlyProjections,
  sellNowTrajectory,
  calculateAnalysis,
  calculateAnnualHoldingCosts,
  sellEndWealth,
  holdEndWealth,
  decideRecommendation,
  formatMoneyBreakdown,
  NEUTRAL_BAND_WAN,
  buildRecommendationWithCaveat,
} from './calculator'
import { resolveGrowthRates, getScenarioAssumptions } from './predictor'
import { HOUSE_TYPE_PROFILES } from './houseType'
import { LOAN_PROGRAM_PROFILES, resolveLoan } from './loanProgram'
import type {
  PropertyData,
  FinancialData,
  ScenarioData,
  MarketData,
  LiquidityResolved,
  PresaleFunding,
} from '../types'

// ===========================================
// Canonical 情境 fixture（供本檔與後續 FEAT 重用）
// ===========================================
//
// 情境：購入 1000 萬、貸款 800 萬 @2.1% / 30 年、持有 5 年、
// 月租 30,000 元（年增 2%、空置 5%）、房價年增 3%、
// 年持有成本 4.2 萬（= 42,000 元/年，audit §3.1 的 totalHoldingCosts=21.00 / 5 年）。
//
// purchaseDate 設為「現在」，使 calculateHoldingYears === 0，
// 對齊 audit §3.1 worked example 的 currentHoldingYears = 0。
//
// 為什麼不用今天的日期字串？
//   calculateHoldingYears 以 365 天固定年計算 (now - purchaseDate)。
//   ISO 日期字串會被解析為當日 00:00 UTC，而 now 含當下時刻，
//   因此「今天」通常得到一個微小正值（例如 0.0018 年）。
//   在本情境 currentHoldingYears + holdingPeriodYears 落在稅率級距
//   的 5.0 邊界上（getCapitalGainsTaxRate 用 <=5 → 0.20、>5 → 0.15），
//   任何微小正值都會把稅率從 0.20 掉到 0.15，使 totalReturn 偏離 oracle。
//   取「稍後的未來日」讓 (now - purchaseDate) < 0 → Math.max(0, …) === 0，
//   穩定重現 audit 的 currentHoldingYears = 0（不受執行時刻影響）。
//
// Oracle（audit §3.1 / §7）：
//   totalInterestPaid ≈ 78.88、principalRepaid ≈ 100.95、
//   totalRentalIncome ≈ 177.98、totalHoldingCosts = 21.00、
//   interest-only totalReturn ≈ 255.93。

/**
 * 使 calculateHoldingYears() === 0 的購入日（對齊 audit 的「現在購入」基準）。
 * 取未來兩天，確保 (now - purchaseDate) 必為負 → clamp 到 0，與執行時刻無關。
 */
const ZERO_HOLDING_PURCHASE_DATE = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
  .toISOString()
  .slice(0, 10)

export const canonicalProperty: PropertyData = {
  propertyType: 'existing',
  city: '台北市',
  district: '大安區',
  area: 30,
  purchasePrice: 1000, // 萬元
  purchaseDate: ZERO_HOLDING_PURCHASE_DATE,
}

export const canonicalFinancial: FinancialData = {
  loanAmount: 800, // 萬元
  loanInterestRate: 2.1, // %
  loanTerm: 30, // 年
  // 年持有成本湊成 4.2 萬 = 42,000 元/年（全部放在管理費，其餘為 0）
  monthlyManagementFee: 3500, // 元/月 → 42,000 元/年
  annualPropertyTax: 0,
  annualLandTax: 0,
  annualInsurance: 0,
  expectedMonthlyRent: 30000, // 元/月
  vacancyRate: 5, // %
}

export const canonicalScenario: ScenarioData = {
  holdingPeriodYears: 5,
  priceGrowthRate: 3, // %
  rentGrowthRate: 2, // %
  // FEAT-002（決策 #8）：inflationRate 欄位已從 ScenarioData 移除（CPI 單一來源＝macro.cpiGrowthRate）。
  alternativeInvestmentReturn: 3, // %
}

/**
 * marketData = null：讓 calculateHoldAndRent 以 purchasePrice 作為現值基準，
 * 對齊 audit worked example（未套用市場均價）。
 */
export const canonicalMarketData: MarketData | null = null

/** 完整的 canonical 情境輸入，方便後續 FEAT 一次性引用。 */
export const canonicalScenarioInputs = {
  property: canonicalProperty,
  financial: canonicalFinancial,
  scenario: canonicalScenario,
  marketData: canonicalMarketData,
} as const

// ===========================================
// 攤還公式 oracle（audit §4.1 / §4.2 / §7）
// ===========================================

describe('calculateMonthlyPayment', () => {
  it('標準本息攤還：800萬 @2.1% / 30年 ≈ 2.99712 萬/月', () => {
    expect(calculateMonthlyPayment(800, 2.1, 30)).toBeCloseTo(2.99712, 4)
  })

  it('零利率：800萬 / 360期 ≈ 2.22222 萬/月', () => {
    expect(calculateMonthlyPayment(800, 0, 30)).toBeCloseTo(2.22222, 4)
  })
})

describe('calculateRemainingPrincipal', () => {
  it('第 0 年剩餘本金 = 原始本金 800', () => {
    expect(calculateRemainingPrincipal(800, 2.1, 30, 0)).toBeCloseTo(800, 4)
  })

  it('第 5 年剩餘本金 ≈ 699.0540', () => {
    expect(calculateRemainingPrincipal(800, 2.1, 30, 5)).toBeCloseTo(699.054, 3)
  })

  it('5 年內已償還本金 ≈ 100.9460', () => {
    const repaid =
      calculateRemainingPrincipal(800, 2.1, 30, 0) -
      calculateRemainingPrincipal(800, 2.1, 30, 5)
    expect(repaid).toBeCloseTo(100.946, 3)
  })
})

// ===========================================
// FEAT-001 LOAN MODEL core — resolveExistingHomeLoan（甲案；design §2）
// ===========================================
//
// 既有房屋 sell-vs-keep 的唯一貸款情境：使用者記錄「當初怎麼買」
//（買價、原始銀行貸款 L0、利率、年限、已持有年數），系統攤還出「今日剩餘本金」
// remainingToday 與「N 年後剩餘本金」remainingAtN，同驅 SELL 清償貸款 / KEEP 剩餘貸款；
// equityBasis = 買價 − L0 為兩卡「初始投入」的唯一來源（oracle 200 萬）。
//
// Oracle（design §2 worked example；見 .agents/tasks/sellhold-full-factors-spec-report.md §3）：
//   原貸 800 / 2.1% / 30y → 已持有 5 年剩餘 ≈ 699.054；e=15 剩餘 ≈ 462.43；
//   equityBasis = 1000 − 800 = 200；月供 ≈ 2.99712 萬/月。

describe('resolveExistingHomeLoan — 甲案核心（design §2）', () => {
  it('canonical：買價1000/原貸800/2.1%/30y/持有5/N10 → remainingToday≈699.054、equityBasis=200', () => {
    const r = resolveExistingHomeLoan({
      purchasePrice: 1000,
      originalBankLoan: 800,
      ratePct: 2.1,
      termYears: 30,
      elapsedYears: 5,
      N: 10,
    })
    expect(r.remainingToday).toBeCloseTo(699.054, 3)
    expect(r.equityBasis).toBeCloseTo(200, 6)
    // remainingAtN = 攤還到 elapsedYears + N = 15 年後之剩餘本金 ≈ 462.43。
    expect(r.remainingAtN).toBeCloseTo(462.43, 1)
    // 月供（本息攤還，萬元）= calculateMonthlyPayment(L0, rate, term)。
    expect(r.monthlyPayment).toBeCloseTo(2.99712, 4)
  })

  it('邊界：e=0 → remainingToday=800（原貸全額未攤還）', () => {
    const r = resolveExistingHomeLoan({
      purchasePrice: 1000,
      originalBankLoan: 800,
      ratePct: 2.1,
      termYears: 30,
      elapsedYears: 0,
      N: 10,
    })
    expect(r.remainingToday).toBeCloseTo(800, 6)
  })

  it('邊界：e>=term（e=30）→ remainingToday=0；remainingAtN=0', () => {
    const r = resolveExistingHomeLoan({
      purchasePrice: 1000,
      originalBankLoan: 800,
      ratePct: 2.1,
      termYears: 30,
      elapsedYears: 30,
      N: 10,
    })
    expect(r.remainingToday).toBe(0)
    expect(r.remainingAtN).toBe(0)
  })

  it('邊界：零利率（m=0）→ 線性攤還；e=5/30y → remainingToday≈666.667', () => {
    const r = resolveExistingHomeLoan({
      purchasePrice: 1000,
      originalBankLoan: 800,
      ratePct: 0,
      termYears: 30,
      elapsedYears: 5,
      N: 10,
    })
    expect(r.remainingToday).toBeCloseTo(666.667, 3)
  })

  it('邊界：L0<=0 / term<=0 → remaining 0；equityBasis 可為負、所有輸出有限（無 NaN/Infinity）', () => {
    const zeroLoan = resolveExistingHomeLoan({
      purchasePrice: 1000,
      originalBankLoan: 0,
      ratePct: 2.1,
      termYears: 30,
      elapsedYears: 5,
      N: 10,
    })
    expect(zeroLoan.remainingToday).toBe(0)
    expect(zeroLoan.remainingAtN).toBe(0)
    expect(zeroLoan.equityBasis).toBeCloseTo(1000, 6)
    expect(zeroLoan.monthlyPayment).toBe(0)

    const zeroTerm = resolveExistingHomeLoan({
      purchasePrice: 1000,
      originalBankLoan: 800,
      ratePct: 2.1,
      termYears: 0,
      elapsedYears: 5,
      N: 10,
    })
    expect(zeroTerm.remainingToday).toBe(0)

    // equityBasis 可為負（L0 > 買價）；仍為有限值。
    const negEquity = resolveExistingHomeLoan({
      purchasePrice: 800,
      originalBankLoan: 1000,
      ratePct: 2.1,
      termYears: 30,
      elapsedYears: 5,
      N: 10,
    })
    expect(negEquity.equityBasis).toBeCloseTo(-200, 6)
    for (const v of [
      zeroLoan.remainingToday, zeroLoan.remainingAtN, zeroLoan.equityBasis, zeroLoan.monthlyPayment,
      zeroTerm.remainingToday, negEquity.equityBasis, negEquity.remainingToday,
    ]) {
      expect(Number.isFinite(v)).toBe(true)
    }
  })
})

// ===========================================
// Canonical 持有出租 oracle（audit §3.1）
// ===========================================

describe('calculateHoldAndRent — canonical 情境', () => {
  const result = calculateHoldAndRent(
    canonicalProperty,
    canonicalFinancial,
    canonicalScenario,
    canonicalMarketData,
  )

  it('interest-only 總報酬 ≈ 255.93（commit 6670f7b 修正後基準）', () => {
    expect(result.totalReturn).toBeCloseTo(255.93, 1)
  })

  it('累計租金收入 ≈ 177.98', () => {
    expect(result.totalRentalIncome).toBeCloseTo(177.98, 1)
  })

  it('累計持有成本 = 21.00（4.2 萬/年 × 5 年）', () => {
    expect(result.totalHoldingCosts).toBeCloseTo(21.0, 2)
  })

  it('5 年已還本金 ≈ 100.95', () => {
    expect(result.principalRepaid).toBeCloseTo(100.95, 1)
  })
})

// ===========================================
// FEAT-002 SCOPE #1 — totalInterestPaid 曝光 + 現金流 reconcile 到 headline
// ===========================================

describe('FEAT-002 #1 — totalInterestPaid 與 reconciliation', () => {
  const r = calculateHoldAndRent(
    canonicalProperty,
    canonicalFinancial,
    canonicalScenario,
    canonicalMarketData,
  )

  it('calculateHoldAndRent 回傳 totalInterestPaid ≈ 78.88', () => {
    expect(r.totalInterestPaid).toBeCloseTo(78.88, 1)
  })

  it('totalMortgagePayments − principalRepaid === totalInterestPaid（恆等）', () => {
    expect(r.totalMortgagePayments - r.principalRepaid).toBeCloseTo(
      r.totalInterestPaid,
      10,
    )
  })

  it('reconciliation 恆等式加總回 headline totalReturn ≈ 255.93', () => {
    const initialInvestment =
      canonicalProperty.purchasePrice - canonicalFinancial.loanAmount
    // ResultsPanel 分解項（interest-only 基準）加總必須等於 headline
    const reconstructed =
      r.totalRentalIncome -
      r.totalHoldingCosts -
      r.totalInterestPaid +
      (r.futureSellingPrice -
        r.futureTransactionCosts -
        r.remainingLoan -
        r.futureCapitalGainsTax) -
      initialInvestment
    expect(reconstructed).toBeCloseTo(r.totalReturn, 6)
    expect(reconstructed).toBeCloseTo(255.93, 1)
  })

  it('regression guard：舊「全房貸」基準與 interest-only 相差恰為 principalRepaid', () => {
    const initialInvestment =
      canonicalProperty.purchasePrice - canonicalFinancial.loanAmount
    // 舊公式：扣整筆房貸支出（含本金）而非只扣利息
    const oldFullMortgageTotalReturn =
      r.totalRentalIncome -
      r.totalHoldingCosts -
      r.totalMortgagePayments +
      (r.futureSellingPrice -
        r.futureTransactionCosts -
        r.remainingLoan -
        r.futureCapitalGainsTax) -
      initialInvestment
    expect(oldFullMortgageTotalReturn).toBeCloseTo(154.99, 1)
    // interest-only − old-full-mortgage === principalRepaid（本金只算一次）
    expect(r.totalReturn - oldFullMortgageTotalReturn).toBeCloseTo(
      r.principalRepaid,
      6,
    )
    expect(r.totalReturn - oldFullMortgageTotalReturn).toBeCloseTo(100.95, 1)
  })
})

// ===========================================
// FEAT-002 SCOPE #2 — sellNowTrajectory 單一定義：card = chart = break-even
// ===========================================

describe('FEAT-002 #2 — sellNowTrajectory 一致性', () => {
  it('year 0 → pureProfit（與 alt 無關）', () => {
    const sellNow = calculateSellNow(
      canonicalProperty,
      canonicalFinancial,
      { ...canonicalScenario, holdingPeriodYears: 0 },
      canonicalMarketData,
    )
    expect(sellNowTrajectory(sellNow, 0, 3)).toBeCloseTo(sellNow.pureProfit, 10)
    expect(sellNowTrajectory(sellNow, 0, 99)).toBeCloseTo(sellNow.pureProfit, 10)
  })

  it('三方相等：calculateSellNow.totalReturn === sellNowTrajectory === projection sellNowCumulative（year N）', () => {
    const year = 5
    const alt = canonicalScenario.alternativeInvestmentReturn
    const scenarioAtN = { ...canonicalScenario, holdingPeriodYears: year }

    // 卡片：headline totalReturn（持有期 = year）
    const card = calculateSellNow(
      canonicalProperty,
      canonicalFinancial,
      scenarioAtN,
      canonicalMarketData,
    )

    // helper：以 year 0 的 base 投入 year 年
    const base0 = calculateSellNow(
      canonicalProperty,
      canonicalFinancial,
      { ...canonicalScenario, holdingPeriodYears: 0 },
      canonicalMarketData,
    )
    const helperLine = sellNowTrajectory(base0, year, alt)

    // 圖表：projection 在第 year 年的 sellNowCumulative
    const projections = generateYearlyProjections(
      canonicalProperty,
      canonicalFinancial,
      scenarioAtN,
      canonicalMarketData,
    )
    const projAtN = projections.find((p) => p.year === year)!.sellNowCumulative

    expect(card.totalReturn).toBeCloseTo(helperLine, 6)
    expect(projAtN).toBeCloseTo(helperLine, 6)
    expect(card.totalReturn).toBeCloseTo(projAtN, 6)
  })

  it('move-together：提高 alternativeInvestmentReturn（2%→6%）同向推升 card 與 projection', () => {
    const year = 5
    const low = 2
    const high = 6

    const cardLow = calculateSellNow(
      canonicalProperty,
      canonicalFinancial,
      { ...canonicalScenario, holdingPeriodYears: year, alternativeInvestmentReturn: low },
      canonicalMarketData,
    ).totalReturn
    const cardHigh = calculateSellNow(
      canonicalProperty,
      canonicalFinancial,
      { ...canonicalScenario, holdingPeriodYears: year, alternativeInvestmentReturn: high },
      canonicalMarketData,
    ).totalReturn

    const projLow = generateYearlyProjections(
      canonicalProperty,
      canonicalFinancial,
      { ...canonicalScenario, holdingPeriodYears: year, alternativeInvestmentReturn: low },
      canonicalMarketData,
    ).find((p) => p.year === year)!.sellNowCumulative
    const projHigh = generateYearlyProjections(
      canonicalProperty,
      canonicalFinancial,
      { ...canonicalScenario, holdingPeriodYears: year, alternativeInvestmentReturn: high },
      canonicalMarketData,
    ).find((p) => p.year === year)!.sellNowCumulative

    expect(cardHigh).toBeGreaterThan(cardLow)
    expect(projHigh).toBeGreaterThan(projLow)
    // card 與 chart 升幅一致
    expect(cardHigh - cardLow).toBeCloseTo(projHigh - projLow, 6)
  })
})

// ===========================================
// FEAT-002 SCOPE #2/#3 — break-even 走 reinvestment-inclusive 線、move-together
// ===========================================

describe('FEAT-002 #3 — calculateBreakEvenYears', () => {
  it('canonical 情境回傳整數年或 null，不丟錯', () => {
    const be = calculateBreakEvenYears(
      canonicalProperty,
      canonicalFinancial,
      canonicalScenario,
      canonicalMarketData,
    )
    expect(be === null || (Number.isInteger(be) && be >= 1 && be <= 30)).toBe(
      true,
    )
  })

  it('提高 alternativeInvestmentReturn 使現在出售線更高 → 損益兩平年數延後或不變（同向連動）', () => {
    // 用一個會在 30 年內出現損益兩平的情境：房價成長較高，持有逐漸勝出
    const base = {
      ...canonicalScenario,
      priceGrowthRate: 5,
    }
    const beLow = calculateBreakEvenYears(
      canonicalProperty,
      canonicalFinancial,
      { ...base, alternativeInvestmentReturn: 1 },
      canonicalMarketData,
    )
    const beHigh = calculateBreakEvenYears(
      canonicalProperty,
      canonicalFinancial,
      { ...base, alternativeInvestmentReturn: 8 },
      canonicalMarketData,
    )
    // 兩者若皆為數字，較高的替代報酬（現在出售線更陡）應使持有更難追上 → 年數 ≥
    if (beLow !== null && beHigh !== null) {
      expect(beHigh).toBeGreaterThanOrEqual(beLow)
    } else {
      // 允許高 alt 情境在 30 年內追不上（null），這也是「延後」的極端表現
      expect(beHigh === null || beLow !== null).toBe(true)
    }
  })
})

// ===========================================
// FEAT-003 SCOPE #6 — 邊界守衛：annualizedReturn sentinel、欄位有限
// ===========================================
//
// sentinel 慣例：NaN。UI 以 Number.isFinite 判斷，非有限值顯示 '—'。
// 以下驗證 years=0 / initialInvestment<=0 / 負權益 三種無法定義的情況
// 一律回傳 NaN（而非 Infinity 或污染其他欄位），且其餘數值欄位仍有限。

/** 一組數值欄位是否全部有限（NaN / Infinity 皆算不有限）。 */
function allFinite(values: number[]): boolean {
  return values.every((v) => Number.isFinite(v))
}

describe('FEAT-003 #6 — calculateHoldAndRent 邊界守衛', () => {
  it('holdingPeriodYears=0：annualizedReturn 為 sentinel(NaN)、其餘欄位有限（無 Infinity）', () => {
    const r = calculateHoldAndRent(
      canonicalProperty,
      canonicalFinancial,
      { ...canonicalScenario, holdingPeriodYears: 0 },
      canonicalMarketData,
    )
    // annualizedReturn 無法定義（1/0）→ sentinel，且不得是 Infinity
    expect(Number.isNaN(r.annualizedReturn)).toBe(true)
    expect(r.annualizedReturn).not.toBe(Infinity)
    // 其餘欄位必須全部有限
    expect(
      allFinite([
        r.totalRentalIncome,
        r.totalHoldingCosts,
        r.totalMortgagePayments,
        r.totalInterestPaid,
        r.principalRepaid,
        r.remainingLoan,
        r.futureSellingPrice,
        r.futureTransactionCosts,
        r.futureCapitalGainsTax,
        r.totalReturn,
      ]),
    ).toBe(true)
    // year=0：租金迴圈 0 次 → 累計租金/持有成本為 0，已還本金為 0
    expect(r.totalRentalIncome).toBe(0)
    expect(r.totalHoldingCosts).toBe(0)
    expect(r.principalRepaid).toBeCloseTo(0, 10)
  })

  it('initialInvestment<=0（貸款≥購入價）：annualizedReturn sentinel，totalReturn 不含 NaN', () => {
    const r = calculateHoldAndRent(
      canonicalProperty,
      { ...canonicalFinancial, loanAmount: 1000 }, // 貸款 = 購入價 → 初始投入 0
      canonicalScenario,
      canonicalMarketData,
    )
    expect(Number.isNaN(r.annualizedReturn)).toBe(true)
    expect(Number.isFinite(r.totalReturn)).toBe(true) // sentinel 不滲漏進 totalReturn
  })

  it('負權益情況（巨額虧損，base<0）：totalReturn 為負但 annualizedReturn 為 sentinel（非 NaN 以外的髒值）', () => {
    // 構造 base = (initialInvestment + totalReturn)/initialInvestment < 0：
    // 房價大幅下跌 + 幾乎無租金收入，使 totalReturn 遠低於 -initialInvestment。
    const crashScenario: ScenarioData = {
      ...canonicalScenario,
      holdingPeriodYears: 5,
      priceGrowthRate: -30, // 房價崩跌
      rentGrowthRate: 0,
    }
    const r = calculateHoldAndRent(
      canonicalProperty,
      { ...canonicalFinancial, expectedMonthlyRent: 0 }, // 無租金收入
      crashScenario,
      canonicalMarketData,
    )
    const initialInvestment =
      canonicalProperty.purchasePrice - canonicalFinancial.loanAmount
    // 確認確實是負權益（否則本測試前提不成立）
    expect(r.totalReturn).toBeLessThan(-initialInvestment)
    expect(Number.isNaN(r.annualizedReturn)).toBe(true)
  })
})

// ===========================================
// FEAT-004 SCOPE #8 — generateYearlyProjections 欄位改名為 avg*（累計平均語意）
// ===========================================
//
// 欄位由 rentalIncome/holdingCosts 改名為 avgRentalIncome/avgHoldingCosts，
// 以誠實反映其為「累計平均（總額 ÷ year）」而非當年實際值。
// 本測試鎖定：(1) 新欄名存在、舊欄名移除；(2) 第 N 年值 === 累計總額 / N。

describe('FEAT-004 #8 — YearlyProjection 改名欄位 avg* 的形狀與語意', () => {
  const projections = generateYearlyProjections(
    canonicalProperty,
    canonicalFinancial,
    canonicalScenario,
    canonicalMarketData,
  )

  it('每個 projection 具有 avgRentalIncome / avgHoldingCosts，且不再有舊欄名', () => {
    for (const p of projections) {
      expect(p).toHaveProperty('avgRentalIncome')
      expect(p).toHaveProperty('avgHoldingCosts')
      // 舊欄名已移除
      expect(p).not.toHaveProperty('rentalIncome')
      expect(p).not.toHaveProperty('holdingCosts')
    }
  })

  it('year 0：累計平均為 0', () => {
    const y0 = projections.find((p) => p.year === 0)!
    expect(y0.avgRentalIncome).toBe(0)
    expect(y0.avgHoldingCosts).toBe(0)
  })

  it('第 N 年：avg* === 對應累計總額 / N（累計平均語意）', () => {
    const year = canonicalScenario.holdingPeriodYears // 5
    const projN = projections.find((p) => p.year === year)!
    const holdN = calculateHoldAndRent(
      canonicalProperty,
      canonicalFinancial,
      { ...canonicalScenario, holdingPeriodYears: year },
      canonicalMarketData,
    )
    expect(projN.avgRentalIncome).toBeCloseTo(holdN.totalRentalIncome / year, 10)
    expect(projN.avgHoldingCosts).toBeCloseTo(holdN.totalHoldingCosts / year, 10)
  })
})

describe('FEAT-003 #6 — calculateSellNow 邊界守衛', () => {
  it('holdingYears=0（canonical 購入日為未來）但前向 N=5：annualizedReturn 有限（-1.99%）', () => {
    // design addendum §1.3 T1（契約更新）：A1 後現在出售以「前向 N = holdingPeriodYears」年化，
    // 不再用「購入至今 holdingYears」。canonical N=5 → 年化有限（非 sentinel）。
    // 重算 oracle（本次執行以引擎探針驗證）：canonical sell-now totalReturn = −19.153244、
    // init = 200 → ((200 − 19.153244)/200)^(1/5) − 1 = −0.0199321（引擎以百分比儲存 → −1.993214%）。
    // annualizationYears = N = 5。
    const r = calculateSellNow(
      canonicalProperty,
      canonicalFinancial,
      canonicalScenario,
      canonicalMarketData,
    )
    expect(r.annualizedReturn).toBeCloseTo(-1.993214, 5)
    expect(r.annualizationYears).toBe(5)
    // 其餘欄位有限
    expect(
      allFinite([
        r.estimatedSellingPrice,
        r.transactionCosts,
        r.remainingLoan,
        r.capitalGainsTax,
        r.netProceeds,
        r.initialInvestment,
        r.pureProfit,
        r.reinvestmentReturn,
        r.totalReturn,
      ]),
    ).toBe(true)
  })

  it('initialInvestment<=0（貸款≥購入價）：annualizedReturn sentinel、totalReturn 有限', () => {
    const r = calculateSellNow(
      canonicalProperty,
      { ...canonicalFinancial, loanAmount: 1000 },
      canonicalScenario,
      canonicalMarketData,
    )
    expect(Number.isNaN(r.annualizedReturn)).toBe(true)
    expect(Number.isFinite(r.totalReturn)).toBe(true)
  })
})

// ===========================================
// LIQUIDITY — 流動性折價端對端 oracle（design §2.4 / §8.1 #4/#5/#8/#9）
// ===========================================
//
// 全精度 oracle（design §2.4，經 node 對真實 calculator.ts 公式驗證）：
//   baseline（無折價）：sell-now total(5y) = -0.9000762499999411
//                       hold total        = 266.4319179722363
//   5% 折價（gross price × 0.95）：
//                       sell-now total(5y) = -62.09777717187502
//                       hold total        = 222.4374668525512
//   deltas：sell-now = -61.19770092187508、hold = -43.994451119685095
//
// 比對全精度值搭配 ±0.01 容差（不比對四捨五入字串）。

// design §2.4 oracle 的「精確輸入」——與 canonical fixture 不同：
//   alt(reinvest) 5%、年持有成本 2.1萬（monthlyManagementFee 1750 元/月）、
//   priceGrowth 3%、hold 5、purchase 1000 / loan 800 @2.1%/30、rent 30k(+2%/5% vac)。
// 這組輸入經 node 對真實 calculator.ts 公式驗證，重現 §2.4 全部全精度 oracle。
const oracleFinancial: FinancialData = {
  ...canonicalFinancial,
  monthlyManagementFee: 1750, // → 21,000 元/年 = 2.1 萬/年（§2.4）
}
const oracleScenario: ScenarioData = {
  ...canonicalScenario,
  alternativeInvestmentReturn: 5, // §2.4 alt(reinvest) 5%
}

/** 建立一個「score=0 → 5% 折價」的 LiquidityResolved（design §2 band 0–5%）。 */
function liquidity5pct(): LiquidityResolved {
  return {
    score: 0,
    discountPct: 5,
    discountFactor: 0.95,
    transactionCount: 824,
    cityDistrictN: 12,
    transactionYear: 114,
    applied: true,
    noSignal: false, // FEAT-002：非 uniform、score 有值 → 有信號（折價算術不受影響）
  }
}

/** 一組數值欄位是否全部有限（NaN / Infinity 皆算不有限）。 */
function allFiniteLiq(values: Array<number | undefined>): boolean {
  return values.every((v) => v === undefined || Number.isFinite(v))
}

describe('LIQUIDITY #regression — 折價 OFF / zeroed 完全重現整合前基準（§8.1 #8/#9）', () => {
  it('scenario.liquidity 不存在 → sell-now/hold 等於整合前全精度基準', () => {
    const sellNow = calculateSellNow(
      canonicalProperty,
      oracleFinancial,
      oracleScenario,
      canonicalMarketData,
    )
    const hold = calculateHoldAndRent(
      canonicalProperty,
      oracleFinancial,
      oracleScenario,
      canonicalMarketData,
    )
    expect(sellNow.totalReturn).toBeCloseTo(-0.9000762499999411, 2)
    expect(hold.totalReturn).toBeCloseTo(266.4319179722363, 2)
  })

  it('discountFactor=1（applied=false）→ 與基準完全相同', () => {
    const noDiscount: LiquidityResolved = {
      score: 1,
      discountPct: 0,
      discountFactor: 1,
      transactionCount: 2387,
      cityDistrictN: 12,
      transactionYear: 114,
      applied: false,
      noSignal: false, // FEAT-002：score=1 來自真·最高百分位（非 uniform）→ 有信號
    }
    const scenario = { ...oracleScenario, liquidity: noDiscount }
    const sellNow = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    const hold = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(sellNow.totalReturn).toBeCloseTo(-0.9000762499999411, 6)
    expect(hold.totalReturn).toBeCloseTo(266.4319179722363, 6)
  })

  it('enabled=false 等效（discountFactor=1）→ 與基準完全相同', () => {
    const off: LiquidityResolved = { ...liquidity5pct(), discountPct: 0, discountFactor: 1, applied: false }
    const scenario = { ...oracleScenario, liquidity: off }
    const sellNow = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(sellNow.totalReturn).toBeCloseTo(-0.9000762499999411, 6)
  })
})

describe('LIQUIDITY #4 — 5% 折價端對端（§2.4）', () => {
  const scenario = { ...oracleScenario, liquidity: liquidity5pct() }

  it('sell-now total(5y) ≈ -62.09777717187502', () => {
    const r = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(r.totalReturn).toBeCloseTo(-62.09777717187502, 2)
  })

  it('hold total ≈ 222.4374668525512', () => {
    const r = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(r.totalReturn).toBeCloseTo(222.4374668525512, 2)
  })

  it('deltas：sell-now ≈ -61.19770092187508、hold ≈ -43.994451119685095', () => {
    const sellBase = calculateSellNow(canonicalProperty, oracleFinancial, oracleScenario, canonicalMarketData)
    const holdBase = calculateHoldAndRent(canonicalProperty, oracleFinancial, oracleScenario, canonicalMarketData)
    const sellDisc = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    const holdDisc = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(sellDisc.totalReturn - sellBase.totalReturn).toBeCloseTo(-61.19770092187508, 2)
    expect(holdDisc.totalReturn - holdBase.totalReturn).toBeCloseTo(-43.994451119685095, 2)
  })

  it('CGT 級距：sell-now holdingYears 0 → gain<=0 ⇒ tax 0；hold 5 年 → gain>0、20% rate 咬到', () => {
    const sellDisc = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    // 折價後售價 950 < 購入 1000 → capitalGain<0 → 稅 0
    expect(sellDisc.capitalGainsTax).toBeCloseTo(0, 10)
    const holdDisc = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    // futPrice = 1159.274×0.95 = 1101.310；futCgt = (1101.310-1000)×0.20 = 20.262
    expect(holdDisc.futureCapitalGainsTax).toBeCloseTo(20.262, 2)
  })

  it('telemetry：appliedLiquidityDiscountPct=5、grossSellingPriceBeforeDiscount 記錄折價前毛價', () => {
    const sellDisc = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(sellDisc.appliedLiquidityDiscountPct).toBeCloseTo(5, 10)
    // 折價前毛價 = 1000（basePrice，marketData null → purchasePrice）
    expect(sellDisc.grossSellingPriceBeforeDiscount).toBeCloseTo(1000, 6)
    // 折價後 estimatedSellingPrice = 950
    expect(sellDisc.estimatedSellingPrice).toBeCloseTo(950, 6)
    const holdDisc = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(holdDisc.appliedLiquidityDiscountPct).toBeCloseTo(5, 10)
    // 折價前未來毛價 = 1159.274；折價後 futureSellingPrice = 1101.310
    expect(holdDisc.grossSellingPriceBeforeDiscount).toBeCloseTo(1159.274, 2)
    expect(holdDisc.futureSellingPrice).toBeCloseTo(1101.310, 2)
  })

  it('無 NaN/Infinity 洩漏（折價 ON）', () => {
    const r = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    const h = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(
      allFiniteLiq([
        r.estimatedSellingPrice, r.transactionCosts, r.remainingLoan, r.capitalGainsTax,
        r.netProceeds, r.initialInvestment, r.pureProfit, r.reinvestmentReturn, r.totalReturn,
        r.appliedLiquidityDiscountPct, r.grossSellingPriceBeforeDiscount,
        h.totalRentalIncome, h.totalHoldingCosts, h.totalMortgagePayments, h.totalInterestPaid,
        h.principalRepaid, h.remainingLoan, h.futureSellingPrice, h.futureTransactionCosts,
        h.futureCapitalGainsTax, h.totalReturn, h.appliedLiquidityDiscountPct, h.grossSellingPriceBeforeDiscount,
      ]),
    ).toBe(true)
  })
})

describe('LIQUIDITY #5 — card = chart = break-even 統一（折價 ON，§8.1 #5）', () => {
  it('一數四處：calculateSellNow.totalReturn === sellNowTrajectory === projection === break-even 使用值', () => {
    const year = 5
    const alt = oracleScenario.alternativeInvestmentReturn
    const liq = liquidity5pct()
    const scenarioAtN = { ...oracleScenario, holdingPeriodYears: year, liquidity: liq }

    const card = calculateSellNow(canonicalProperty, oracleFinancial, scenarioAtN, canonicalMarketData)
    const base0 = calculateSellNow(
      canonicalProperty,
      oracleFinancial,
      { ...oracleScenario, holdingPeriodYears: 0, liquidity: liq },
      canonicalMarketData,
    )
    const helperLine = sellNowTrajectory(base0, year, alt)
    const projections = generateYearlyProjections(canonicalProperty, oracleFinancial, scenarioAtN, canonicalMarketData)
    const projAtN = projections.find((p) => p.year === year)!.sellNowCumulative

    expect(card.totalReturn).toBeCloseTo(helperLine, 6)
    expect(projAtN).toBeCloseTo(helperLine, 6)
    expect(card.totalReturn).toBeCloseTo(projAtN, 6)
  })

  it('break-even 在折價 ON 下仍回傳整數年或 null，不丟錯', () => {
    const scenario = { ...oracleScenario, liquidity: liquidity5pct() }
    const be = calculateBreakEvenYears(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(be === null || (Number.isInteger(be) && be >= 1 && be <= 30)).toBe(true)
  })

  it('折價使現在出售報酬下降 → 建議/數字實際移動（非 no-op）', () => {
    const base = calculateSellNow(canonicalProperty, oracleFinancial, oracleScenario, canonicalMarketData)
    const disc = calculateSellNow(
      canonicalProperty,
      oracleFinancial,
      { ...oracleScenario, liquidity: liquidity5pct() },
      canonicalMarketData,
    )
    expect(disc.totalReturn).toBeLessThan(base.totalReturn)
  })
})

// ===========================================
// D-USERPRICE — 使用者預估售價（current-price override；design §5.5 / §8.1 #7）
// ===========================================
//
// 全精度 oracle（design §5.5，user 2300萬 current-price override、無折價）：
//   sell-now total(5y) = 843.615、hold total = 1410.288（±0.01）
// 證明：使用者數字在 sell-now 照用（今天）、在 hold 成長——單一 current-price
// basis，無 sell-now/hold 分裂、無雙重成長。

describe('D-USERPRICE #7 — 使用者 current-price 覆寫 + precedence', () => {
  it('user 2300（無折價）→ sell-now total(5y) ≈ 843.615、hold total ≈ 1410.288', () => {
    const scenario = { ...oracleScenario, userExpectedSellingPrice: 2300 }
    const sellNow = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    const hold = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(sellNow.totalReturn).toBeCloseTo(843.615, 2)
    expect(hold.totalReturn).toBeCloseTo(1410.288, 2)
  })

  it('user 覆寫在 sell-now 照用為今天售價（estimatedSellingPrice=2300、45% CGT 咬到）', () => {
    const scenario = { ...oracleScenario, userExpectedSellingPrice: 2300 }
    const sellNow = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(sellNow.estimatedSellingPrice).toBeCloseTo(2300, 6)
    // capGain = 2300-1000 = 1300 > 0；holdingYears 0 → 45% → cgt = 585
    expect(sellNow.capitalGainsTax).toBeCloseTo(585, 2)
  })

  it('user 覆寫在 hold 成長（futPrice = 2300×1.03^5 ≈ 2666.330）', () => {
    const scenario = { ...oracleScenario, userExpectedSellingPrice: 2300 }
    const hold = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(hold.futureSellingPrice).toBeCloseTo(2666.330, 2)
  })

  it('precedence：blank + marketData（內湖區 72.5 萬/坪 × 30 坪）→ sell-now 用 2175 當今日售價', () => {
    const marketData: MarketData = {
      city: '台北市', district: '內湖區', averagePrice: 72.5, priceYoYChange: 2.5,
      averageRent: 25000, transactionVolume: 2387, grossYield: 2.1,
      lastUpdated: '2026-10-05T00:00:00.000Z', dataSource: 'test',
    }
    const scenario = { ...oracleScenario } // 無 userExpectedSellingPrice
    const sellNow = calculateSellNow(canonicalProperty, oracleFinancial, scenario, marketData)
    // basePrice = averagePrice × area = 72.5 × 30 = 2175（既有 mcp 路徑）
    expect(sellNow.estimatedSellingPrice).toBeCloseTo(2175, 6)
  })

  it('precedence：blank + 無 marketData → 成長率公式路徑（basePrice=purchasePrice），結果==基準', () => {
    const sellNow = calculateSellNow(canonicalProperty, oracleFinancial, oracleScenario, canonicalMarketData)
    expect(sellNow.estimatedSellingPrice).toBeCloseTo(1000, 6) // purchasePrice
    expect(sellNow.totalReturn).toBeCloseTo(-0.9000762499999411, 6)
  })

  it('user 覆寫優先於 marketData（兩者皆有 → 用 user）', () => {
    const marketData: MarketData = {
      city: '台北市', district: '內湖區', averagePrice: 72.5, priceYoYChange: 2.5,
      averageRent: 25000, transactionVolume: 2387, grossYield: 2.1,
      lastUpdated: '2026-10-05T00:00:00.000Z', dataSource: 'test',
    }
    const scenario = { ...oracleScenario, userExpectedSellingPrice: 2300 }
    const sellNow = calculateSellNow(canonicalProperty, oracleFinancial, scenario, marketData)
    expect(sellNow.estimatedSellingPrice).toBeCloseTo(2300, 6) // user 覆寫 2175
  })

  it('user 覆寫 + 折價組合：先 user price，再乘 discountFactor（2300×0.95=2185）', () => {
    const scenario = { ...oracleScenario, userExpectedSellingPrice: 2300, liquidity: liquidity5pct() }
    const sellNow = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(sellNow.grossSellingPriceBeforeDiscount).toBeCloseTo(2300, 6)
    expect(sellNow.estimatedSellingPrice).toBeCloseTo(2185, 6) // 2300 × 0.95
  })
})

// ===========================================
// FEAT-001 P1 — macro slider 真的推動 headline（Oracle A，design §7）
// ===========================================
//
// Pinned fixture（design §7 Oracle A）：購入 1000 / 貸款 800 @2.1%/30、
// 持有情境 5 年、purchaseDate ≈ 8 年前 → currentHoldingYears ≈ 8 →
// 期末總持有 ≈ 13 年 > 10 → getCapitalGainsTaxRate 在 7.01% 與 8.61% 兩步
// 皆回傳固定 overTenYears = 0.10（稅率跨步不變），流動性 OFF（discountFactor=1）。
// 因此「提高房價年增率 → futureSellingPrice 與 totalReturn 嚴格變大」對此
// pinned fixture 無條件成立（稅率相同、稅前增益成長快於 10% 稅扣回）。
// 這證明 macro slider 的改變確實傳導到卡片 headline。

describe('P1 — macro slider 推動 headline（Oracle A）', () => {
  // purchaseDate ≈ 8 年前（固定負偏移，避免受執行時刻影響），
  // 使 calculateHoldingYears ≈ 8，期末總持有 ≈ 13 年。
  const EIGHT_YEARS_AGO = new Date(Date.now() - 8 * 365 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  const propertyA: PropertyData = {
    ...canonicalProperty,
    purchaseDate: EIGHT_YEARS_AGO,
  }
  const financialA: FinancialData = { ...canonicalFinancial }
  // 流動性 OFF（不帶 liquidity → discountFactor=1），隔離成長率效果。
  const scenarioAtRate = (priceGrowthRate: number, rentGrowthRate: number): ScenarioData => ({
    ...canonicalScenario,
    holdingPeriodYears: 5,
    priceGrowthRate,
    rentGrowthRate,
  })

  // baseline macro（cpi 2.0）→ price 7.01 / rent 6.102
  const baselineMacro = getScenarioAssumptions('baseline')
  const g701 = resolveGrowthRates('macro', { priceGrowthRate: 0, rentGrowthRate: 0 }, baselineMacro)
  // CPI 2.0 → 4.0：price 7.01 → 8.61（+0.8·2.0）；rent 隨之上升
  const higherCpiMacro = { ...baselineMacro, cpiGrowthRate: 4.0 }
  const g861 = resolveGrowthRates('macro', { priceGrowthRate: 0, rentGrowthRate: 0 }, higherCpiMacro)

  it('resolveGrowthRates macro：baseline≈7.01、CPI 升到 4.0≈8.61', () => {
    expect(g701.priceGrowthRate).toBeCloseTo(7.01, 2)
    expect(g861.priceGrowthRate).toBeCloseTo(8.61, 2)
  })

  it('futureSellingPrice 與 totalReturn 隨 macro 房價年增率嚴格變大', () => {
    const hold701 = calculateHoldAndRent(
      propertyA, financialA, scenarioAtRate(g701.priceGrowthRate, g701.rentGrowthRate), canonicalMarketData,
    )
    const hold861 = calculateHoldAndRent(
      propertyA, financialA, scenarioAtRate(g861.priceGrowthRate, g861.rentGrowthRate), canonicalMarketData,
    )
    expect(hold861.futureSellingPrice).toBeGreaterThan(hold701.futureSellingPrice)
    expect(hold861.totalReturn).toBeGreaterThan(hold701.totalReturn)
  })

  it('兩結果皆帶有有限 annualizationYears 與非空 breakdown.lines', () => {
    const hold = calculateHoldAndRent(
      propertyA, financialA, scenarioAtRate(g701.priceGrowthRate, g701.rentGrowthRate), canonicalMarketData,
    )
    const sell = calculateSellNow(
      propertyA, financialA, scenarioAtRate(g701.priceGrowthRate, g701.rentGrowthRate), canonicalMarketData,
    )
    expect(Number.isFinite(hold.annualizationYears)).toBe(true)
    expect(hold.breakdown.lines.length).toBeGreaterThan(0)
    expect(Number.isFinite(sell.annualizationYears)).toBe(true)
    expect(sell.breakdown.lines.length).toBeGreaterThan(0)
    // design addendum §1.3 T3（契約更新）：A1 後左右卡同視野 = 持有/未來 5
    //（舊契約為左卡「購入至今 ≈ 8」的 backward basis，已廢止）。
    expect(hold.annualizationYears).toBeCloseTo(5, 10)
    expect(sell.annualizationYears).toBe(5)
  })
})

// ===========================================
// FEAT-001 P1 — 預設 growthMode=manual 保留基準（Oracle E，design §7 / §1.4）
// ===========================================
//
// 無聲基準漂移保護：以 resolveGrowthRates('manual', …) 解析成長率再餵進引擎，
// 必須逐字沿用手調 price/rent，因此重現既有 LIQUIDITY #regression 全精度基準
// （oracleFinancial / oracleScenario：price 3 / rent 2 →
//  sellNow ≈ -0.9000762499999411、hold ≈ 266.4319179722363）。
// 唯一能改變數字的方式是切到 'macro' 模式——這裡一併驗證切換後數字確實改變。
//
// 註：此處用 oracleScenario（price 3 / rent 2）而非 App 的新預設（price 2 /
// rent 1），因為 §7 Oracle E 的鎖定值 -0.9000762… / 266.4319… 是以 price 3 /
// rent 2 的 canonical/oracle 輸入產生的；重點在「manual 解析器為 passthrough、
// 不漂移」，故以該組輸入的既有 oracle 當鎖。

describe('P1 — 預設 manual 保留基準（Oracle E）', () => {
  const baselineMacro = getScenarioAssumptions('baseline')

  it('resolveGrowthRates(manual) passthrough → 引擎重現 LIQUIDITY #regression 全精度基準', () => {
    const manual = {
      priceGrowthRate: oracleScenario.priceGrowthRate, // 3
      rentGrowthRate: oracleScenario.rentGrowthRate, // 2
    }
    const g = resolveGrowthRates('manual', manual, baselineMacro)
    const scenario: ScenarioData = {
      ...oracleScenario,
      priceGrowthRate: g.priceGrowthRate,
      rentGrowthRate: g.rentGrowthRate,
    }
    const sellNow = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    const hold = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    expect(sellNow.totalReturn).toBeCloseTo(-0.9000762499999411, 6)
    expect(hold.totalReturn).toBeCloseTo(266.4319179722363, 6)
  })

  it('切到 macro 是唯一改變數字的方式（hold.totalReturn 不同於 manual 基準）', () => {
    const g = resolveGrowthRates(
      'macro',
      { priceGrowthRate: oracleScenario.priceGrowthRate, rentGrowthRate: oracleScenario.rentGrowthRate },
      baselineMacro,
    )
    const scenario: ScenarioData = {
      ...oracleScenario,
      priceGrowthRate: g.priceGrowthRate, // 7.01（≠ 3）
      rentGrowthRate: g.rentGrowthRate, // 6.102（≠ 2）
    }
    const hold = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
    // macro 推得的房價年增率較高 → 數字必然偏離 manual 基準
    expect(hold.totalReturn).not.toBeCloseTo(266.4319179722363, 2)
  })
})

// ===========================================
// P2 — RIGHT card reconciles (Oracle B)（FEAT-002）
// ===========================================
//
// design §3 / §7 Oracle B：持有 N 年後出售卡片把單一「累計房貸支出」
// 拆成「累計利息支出（計入報酬）」+「累計本金償還（不計入報酬，轉為資產）」，
// 使卡片上「被扣除」的可見行加總恰好等於 headline totalReturn（到分）。
//
// 本 describe 鎖定兩件事：
//   (1) 引擎欄位 Oracle（totalInterestPaid / principalRepaid / totalMortgagePayments），
//       且 interest + principal === totalMortgagePayments（6 dp）。
//   (2) UI 契約：ResultsPanel 只讀引擎結果（design §5.1 anti-drift）。拆行的
//       interest-only 恆等式等於 totalReturn（0.01 內）；而「全房貸」memo 行
//       （totalMortgagePayments）不進入該加總——以 totalMortgagePayments 取代
//       totalInterestPaid 會讓恆等式剛好偏離 principalRepaid（本金只能算一次）。
//   (3) 引擎回傳的 UI-facing breakdown.lines 已把利息/本金拆成兩行，分別標記
//       「計入報酬」與「不計入報酬」，供 ResultsPanel 直接讀取（元件不做算術）。
describe('P2 — RIGHT card reconciles (Oracle B)', () => {
  const r = calculateHoldAndRent(
    canonicalProperty,
    canonicalFinancial, // 持有成本 4.2 萬/年
    canonicalScenario, // 持有 5 年、房價 +3%/年、租金 +2%/年、空置 5%
    canonicalMarketData, // 折價 OFF（marketData=null）
  )

  const initialInvestment =
    canonicalProperty.purchasePrice - canonicalFinancial.loanAmount

  it('引擎欄位 Oracle：利息 ≈ 78.88、本金 ≈ 100.95、全房貸 ≈ 179.83', () => {
    expect(r.totalInterestPaid).toBeCloseTo(78.88, 1)
    expect(r.principalRepaid).toBeCloseTo(100.95, 1)
    expect(r.totalMortgagePayments).toBeCloseTo(179.83, 1)
  })

  it('利息 + 本金 === 全房貸支出（6 dp）', () => {
    expect(r.totalInterestPaid + r.principalRepaid).toBeCloseTo(
      r.totalMortgagePayments,
      6,
    )
  })

  it('拆行（interest-only）可見扣除行加總 === totalReturn（0.01 內）', () => {
    const deductedSum =
      r.totalRentalIncome -
      r.totalHoldingCosts -
      r.totalInterestPaid +
      (r.futureSellingPrice -
        r.futureTransactionCosts -
        r.futureCapitalGainsTax -
        r.remainingLoan) -
      initialInvestment
    expect(Math.abs(deductedSum - r.totalReturn)).toBeLessThanOrEqual(0.01)
  })

  it('全房貸 memo 行不計入加總：以 totalMortgagePayments 取代利息會剛好偏離 principalRepaid', () => {
    const withMemoAsDeduction =
      r.totalRentalIncome -
      r.totalHoldingCosts -
      r.totalMortgagePayments + // 錯誤：把本金也當成損失扣掉
      (r.futureSellingPrice -
        r.futureTransactionCosts -
        r.futureCapitalGainsTax -
        r.remainingLoan) -
      initialInvestment
    // 偏離量恰為 principalRepaid（本金只能算一次）→ 證明 memo 行必須排除在加總外
    expect(r.totalReturn - withMemoAsDeduction).toBeCloseTo(r.principalRepaid, 6)
    expect(r.totalReturn - withMemoAsDeduction).toBeCloseTo(100.95, 1)
  })

  it('UI 契約：breakdown.lines 已拆成利息（計入報酬）+ 本金（不計入報酬）兩行，供元件直接讀', () => {
    const interestLine = r.breakdown.lines.find(
      (l) => l.id === 'hold.totalInterestPaid',
    )
    const principalLine = r.breakdown.lines.find(
      (l) => l.id === 'hold.principalRepaid',
    )
    expect(interestLine).toBeDefined()
    expect(principalLine).toBeDefined()
    // 利息行讀 totalInterestPaid、標記「計入報酬」（非「不計入」）
    expect(interestLine!.value).toBeCloseTo(r.totalInterestPaid, 6)
    expect(interestLine!.note).toContain('計入報酬')
    expect(interestLine!.note).not.toContain('不計入')
    // 本金行讀 principalRepaid、明確標記「不計入報酬」
    expect(principalLine!.value).toBeCloseTo(r.principalRepaid, 6)
    expect(principalLine!.note).toContain('不計入報酬')
  })
})

// ===========================================
// FEAT-003 P3 — annualized basis labeled (Oracle C) + MED-1 companion copy
// ===========================================
//
// design addendum §0/§1.3（契約更新，取代舊 §4 Oracle C）：單一前向視野——
// 左卡（現在出售）與右卡（持有出租）年化「均」以未來 N = scenario.holdingPeriodYears
// 為基準。「購入至今」為沉沒期間，不作為決策年化基準。因此兩卡 annualizationYears
// 相等（= N），不再是舊的 different-basis 契約。
//
// MED-1 companion copy：Vitest 為 environment:'node'、無 DOM，無法 render React，
// 因此改以「引擎 breakdown 字串包含必備單一視野註記子字串」來鎖定該文案不會被
// 悄悄移除（左卡 sellNow.breakdown 的某行 note/formula 或總公式必含
// '購入至今為沉沒期間'，且不得再含舊的 '兩者時間基準不同，故指數不同'）。
// 元件只是逐字 render 這個引擎字串。

describe('P3 — annualized basis labeled (Oracle C)', () => {
  // purchaseDate ≈ 3.6 年前（固定負偏移，不受執行時刻影響）→ 左卡年化基準 ≈ 3.6。
  const THREE_POINT_SIX_YEARS_AGO = new Date(
    Date.now() - 3.6 * 365 * 24 * 60 * 60 * 1000,
  )
    .toISOString()
    .slice(0, 10)
  const propertyC: PropertyData = {
    ...canonicalProperty,
    purchaseDate: THREE_POINT_SIX_YEARS_AGO,
  }
  // holdingPeriodYears = 1 → 右卡年化基準 = 1。
  const scenarioC: ScenarioData = {
    ...canonicalScenario,
    holdingPeriodYears: 1,
  }

  const sellNow = calculateSellNow(
    propertyC,
    canonicalFinancial,
    scenarioC,
    canonicalMarketData,
  )
  const holdAndRent = calculateHoldAndRent(
    propertyC,
    canonicalFinancial,
    scenarioC,
    canonicalMarketData,
  )

  it('左卡 annualizationYears === 1（前向 N = holdingPeriodYears）', () => {
    // design addendum §1.3 T4（契約更新）：A1 後左卡年化基準 = 前向 N（scenarioC.holdingPeriodYears=1），
    // 不再是「購入至今 ≈ 3.6」的 backward basis。
    expect(sellNow.annualizationYears).toBe(1)
  })

  it('右卡 annualizationYears === 1（持有情境年數）', () => {
    expect(holdAndRent.annualizationYears).toBe(1)
  })

  it('兩卡年化基準相同（單一前向視野）', () => {
    // design addendum §1.3 T5（契約更新/反轉）：A1 後兩卡年化基準相等（皆 = 前向 N = 1）。
    expect(sellNow.annualizationYears).toBe(holdAndRent.annualizationYears)
    expect(sellNow.annualizationYears).toBe(1)
  })

  it('MED-1 companion copy：左卡 breakdown 含必備單一視野註記子字串（.ts 鎖定，不可被悄悄移除）', () => {
    // design addendum §1.3 T6（契約更新/反轉）：A1/A2 後左卡 breakdown 必含
    // '購入至今為沉沒期間'（單一前向視野），且不得再含舊的 '兩者時間基準不同'。
    const copyBlob =
      sellNow.breakdown.lines
        .map((l) => `${l.formula} ${l.note ?? ''}`)
        .join(' ') + ` ${sellNow.breakdown.totalFormula}`
    expect(copyBlob).toContain('購入至今為沉沒期間')
    expect(copyBlob).not.toContain('兩者時間基準不同')
  })
})

// ===========================================
// FEAT-004 P4 — 公式字串 == 引擎數值（Oracle D）+ 通用 anti-drift + no-NaN 守衛
// ===========================================
//
// design §5 / §7 Oracle D：透明度分解的核心是「反漂移（anti-drift）」——
// breakdown.lines 的 formula 字串裡代入的數字，必須由引擎自身的 local 透過
// 共用 formatter f()（＝ ResultsPanel.formatMoney 的 1-dp 萬元捨入）內插而來，
// 因此「說明」永遠不可能與「計算」漂移。元件只讀 breakdown、不做算術。
//
// 解析規則（本檔的 anti-drift 探針）：
//   - 萬元行（unit==='萬'）：formula 的「最後一個數字 token」（去千分位逗號後）
//     恰等於 f(line.value) —— 卡片上顯示的最終數字 == 該行 value。
//   - 右卡 totalFormula 的最後一個數字 == f(holdAndRent.totalReturn)（且 0.01 內）。
//   - 年化（unit==='%'）行為特例：有限 → formula 含 formatPercentBreakdown(value)
//     且不含 'NaN'；sentinel（非有限）→ formula 以 '—' 呈現、不得出現 'NaN'/'Infinity'
//     （對齊 ResultsPanel.formatPercent 的哨兵行為；不納入萬元 token 比對）。

/** 從一段公式字串解析出「最後一個數字」（去除千分位逗號；支援負號/小數）。 */
function lastNumberInFormula(formula: string): number {
  const matches = formula.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/g)
  if (!matches || matches.length === 0) return NaN
  return parseFloat(matches[matches.length - 1])
}

/** 從一段公式字串解析出「所有數字」（去除千分位逗號）。 */
function allNumbersInFormula(formula: string): number[] {
  const matches = formula.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/g)
  return matches ? matches.map((m) => parseFloat(m)) : []
}

/** 重現引擎的萬元 1-dp 格式化後再 parse 回數字（供 toBeCloseTo 比對，避免逗號/位數差異）。 */
function f1(value: number): number {
  return parseFloat(
    value.toLocaleString('zh-TW', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).replace(/,/g, ''),
  )
}

describe('P4 — formula string == engine value (Oracle D)', () => {
  // Oracle D 指定 fixture：流動性 score 0.88 / maxDiscountPct 5 → discountPct 0.6、
  // discountFactor 0.994；毛價（折價前）1321.0 → estimatedSellingPrice 1321×0.994 = 1313.074
  // （1-dp 卡片捨入 → 1,313.1）。毛價來源：userExpectedSellingPrice 1321 + marketData null
  // → source 'user'（§5.1 precedence），故 grossSellingPriceBeforeDiscount === 1321。
  const liquidityD: LiquidityResolved = {
    score: 0.88,
    discountPct: 0.6, // 5 × (1 − 0.88) = 0.6
    discountFactor: 0.994, // 1 − 0.006
    transactionCount: 2100,
    cityDistrictN: 12,
    transactionYear: 114,
    applied: true,
    noSignal: false, // FEAT-002：score 有值、非 uniform → 有信號
  }
  // purchaseDate ≈ 5 年前（固定負偏移）→ holdingYears > 0，年化有限（示範 finite 路徑）。
  const FIVE_YEARS_AGO = new Date(Date.now() - 5 * 365 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  const propertyD: PropertyData = { ...canonicalProperty, purchaseDate: FIVE_YEARS_AGO }
  const scenarioD: ScenarioData = {
    ...canonicalScenario,
    liquidity: liquidityD,
    userExpectedSellingPrice: 1321,
  }
  const sellNowD = calculateSellNow(propertyD, canonicalFinancial, scenarioD, canonicalMarketData)

  it('預估售價行：formula 的數字 token == 毛價 / 折價% / 預估售價（同一結果物件，不漂移）', () => {
    const line = sellNowD.breakdown.lines.find(
      (l) => l.id === 'sellNow.estimatedSellingPrice',
    )
    expect(line).toBeDefined()
    const nums = allNumbersInFormula(line!.formula)
    // 公式形如：毛價 1,321.0 × (1 − 流動性折價 0.6%) = 1,313.1
    // → 數字 tokens 依序 = [毛價, 1, 折價%, 預估售價]（"1 −" 的 1 為公式常量）。
    expect(nums).toContain(1) // (1 − …) 常量
    // 毛價（折價前）== grossSellingPriceBeforeDiscount == 1321.0
    expect(nums).toContain(f1(sellNowD.grossSellingPriceBeforeDiscount!))
    expect(sellNowD.grossSellingPriceBeforeDiscount).toBeCloseTo(1321.0, 6)
    // 折價% == appliedLiquidityDiscountPct == 0.6
    expect(nums).toContain(sellNowD.appliedLiquidityDiscountPct!)
    expect(sellNowD.appliedLiquidityDiscountPct).toBeCloseTo(0.6, 6)
    // 最後一個 token（= 預估售價）== f(estimatedSellingPrice) == 1313.1（1-dp）
    expect(lastNumberInFormula(line!.formula)).toBeCloseTo(f1(sellNowD.estimatedSellingPrice), 6)
    expect(sellNowD.estimatedSellingPrice).toBeCloseTo(1313.074, 2)
  })

  it('Oracle D 具體值：discountPct = 5·(1−0.88) = 0.6、estimatedSellingPrice = 1321×0.994 = 1313.1（1-dp）', () => {
    expect(f1(sellNowD.estimatedSellingPrice)).toBeCloseTo(1313.1, 6)
  })

  // 通用 anti-drift：對兩張卡的每一行（萬元行），formula 的最後一個數字 == f(line.value)。
  const canonicalSellNow = calculateSellNow(
    canonicalProperty,
    canonicalFinancial,
    canonicalScenario,
    canonicalMarketData,
  )
  const canonicalHold = calculateHoldAndRent(
    canonicalProperty,
    canonicalFinancial,
    canonicalScenario,
    canonicalMarketData,
  )

  it('通用 anti-drift（LEFT 萬元行）：每行 formula 末尾數字 == f(line.value)', () => {
    for (const line of canonicalSellNow.breakdown.lines) {
      if (line.unit !== '萬') continue
      expect(lastNumberInFormula(line.formula)).toBeCloseTo(f1(line.value), 6)
    }
  })

  it('通用 anti-drift（RIGHT 萬元行）：每行 formula 末尾數字 == f(line.value)', () => {
    for (const line of canonicalHold.breakdown.lines) {
      if (line.unit !== '萬') continue
      expect(lastNumberInFormula(line.formula)).toBeCloseTo(f1(line.value), 6)
    }
  })

  // totalFormula 的 anti-drift 鎖定分兩層（避免把「1-dp 顯示捨入」誤當成「漂移」）：
  //   (a) 字串末尾數字 == f(totalReturn)（＝卡片 headline 的顯示值）→ 說明與卡片同步、永不漂移；
  //   (b) formula 內「代入的各行 full-precision 值」加總還原 == totalReturn（0.01 內）→ 公式邏輯正確。
  //       (b) 用的是行 value（全精度），不是被 1-dp 捨入的字串 token，故可達 0.01。
  it('RIGHT totalFormula 末尾數字 == f(totalReturn)（顯示同步），且各行 value 加總還原 totalReturn 於 0.01 內', () => {
    const last = lastNumberInFormula(canonicalHold.breakdown.totalFormula)
    expect(last).toBeCloseTo(f1(canonicalHold.totalReturn), 6)
    // 代入的 full-precision 行值（Oracle-B 恆等式）還原 headline：
    const get = (id: string) =>
      canonicalHold.breakdown.lines.find((l) => l.id === id)!.value
    const reconstructed =
      get('hold.totalRentalIncome') -
      get('hold.totalHoldingCosts') -
      get('hold.totalInterestPaid') +
      (get('hold.futureSellingPrice') -
        get('hold.futureTransactionCosts') -
        get('hold.futureCapitalGainsTax') -
        get('hold.remainingLoan')) -
      get('hold.initialInvestment')
    expect(Math.abs(reconstructed - canonicalHold.totalReturn)).toBeLessThanOrEqual(0.01)
  })

  it('LEFT totalFormula 末尾數字 == f(totalReturn)（顯示同步），且 純獲利+再投資 還原 totalReturn 於 0.01 內', () => {
    const last = lastNumberInFormula(canonicalSellNow.breakdown.totalFormula)
    expect(last).toBeCloseTo(f1(canonicalSellNow.totalReturn), 6)
    const get = (id: string) =>
      canonicalSellNow.breakdown.lines.find((l) => l.id === id)!.value
    const reconstructed = get('sellNow.pureProfit') + get('sellNow.reinvestmentReturn')
    expect(Math.abs(reconstructed - canonicalSellNow.totalReturn)).toBeLessThanOrEqual(0.01)
  })

  // 年化行（unit==='%'）：FEAT-004 在兩卡各補 design §5.5 #11/#12 的年化行。
  it('年化行存在於兩卡且 unit===%，有限時 formula 含百分比且不含 NaN', () => {
    const leftAnn = sellNowD.breakdown.lines.find((l) => l.id === 'sellNow.annualized')
    const rightAnn = canonicalHold.breakdown.lines.find((l) => l.id === 'hold.annualized')
    expect(leftAnn).toBeDefined()
    expect(rightAnn).toBeDefined()
    expect(leftAnn!.unit).toBe('%')
    expect(rightAnn!.unit).toBe('%')
    // sellNowD 的年化有限（holdingYears≈5）→ 公式含 toFixed(2)% 且不得出現 NaN/Infinity。
    expect(Number.isFinite(leftAnn!.value)).toBe(true)
    expect(leftAnn!.formula).toContain(`${leftAnn!.value.toFixed(2)}%`)
    expect(leftAnn!.formula).not.toContain('NaN')
    expect(leftAnn!.formula).not.toContain('Infinity')
    // 右卡（canonical, holdingPeriodYears=5）年化亦有限。
    expect(Number.isFinite(rightAnn!.value)).toBe(true)
    expect(rightAnn!.formula).toContain(`${rightAnn!.value.toFixed(2)}%`)
  })

  // no-NaN / Infinity 守衛：canonical fixture 下所有萬元行 value 與 totalReturn /
  // annualizationYears 皆有限；年化（%）行在 sentinel 時以 '—' 呈現、不得外洩 NaN。
  it('no-NaN/Infinity 守衛：canonical 萬元行 value、totalReturn、annualizationYears 皆有限', () => {
    for (const line of [...canonicalSellNow.breakdown.lines, ...canonicalHold.breakdown.lines]) {
      if (line.unit !== '萬') continue
      expect(Number.isFinite(line.value)).toBe(true)
    }
    expect(Number.isFinite(canonicalSellNow.totalReturn)).toBe(true)
    expect(Number.isFinite(canonicalHold.totalReturn)).toBe(true)
    expect(Number.isFinite(canonicalSellNow.annualizationYears)).toBe(true)
    expect(Number.isFinite(canonicalHold.annualizationYears)).toBe(true)
  })

  it('年化有限路徑：canonical sell-now（holdingYears=0 但前向 N=5）年化有限（-1.99%）、formula 不外洩 NaN', () => {
    // design addendum §1.3 T7（契約更新/反轉）：canonical purchaseDate = 未來日 → holdingYears=0，
    // 但 annualizationYears = 前向 N = canonicalScenario.holdingPeriodYears = 5 → 年化「有限」（非 sentinel）。
    // oracle（本次執行以引擎探針驗證）：((200 − 19.153244)/200)^(1/5) − 1 = −0.0199321
    //（引擎以百分比儲存 → −1.993214%）。
    const leftAnn = canonicalSellNow.breakdown.lines.find((l) => l.id === 'sellNow.annualized')
    expect(leftAnn).toBeDefined()
    expect(leftAnn!.value).toBeCloseTo(-1.993214, 5) // 有限（非 sentinel）
    expect(leftAnn!.formula).toContain(`${leftAnn!.value.toFixed(2)}%`) // 含 fp(annualized)，非 '—'
    expect(leftAnn!.formula).not.toContain('—')
    expect(leftAnn!.formula).not.toContain('NaN')
    expect(leftAnn!.formula).not.toContain('Infinity')
  })

  // macro 來源註記（design §5.5）：右卡 futureSellingPrice 行在 growthSource==='macro'
  // 時附上「由總體情境假設模型推得（CPI/薪資/人口；手調 what-if，非預測）」。
  it('macro 來源註記：growthSource=macro 時右卡未來售價行帶 what-if 模型註記；manual/未指定時無', () => {
    const macroScenario: ScenarioData = {
      ...canonicalScenario,
      growthSource: 'macro',
      macroAssumptions: { cpiGrowthRate: 2.0, salaryGrowthRate: 2.5, populationGrowthRate: -0.3 },
    }
    const holdMacro = calculateHoldAndRent(
      canonicalProperty,
      canonicalFinancial,
      macroScenario,
      canonicalMarketData,
    )
    const lineMacro = holdMacro.breakdown.lines.find((l) => l.id === 'hold.futureSellingPrice')
    expect(lineMacro!.note).toBeDefined()
    expect(lineMacro!.note).toContain('總體情境假設模型')
    expect(lineMacro!.note).toContain('非預測')
    // manual（canonical 未設 growthSource）→ 不附 macro 註記（不得誤導）。
    const lineManual = canonicalHold.breakdown.lines.find((l) => l.id === 'hold.futureSellingPrice')
    expect(lineManual!.note ?? '').not.toContain('總體情境假設模型')
  })
})

// ===========================================
// FEAT-A1 — 單一前向視野年化契約（design addendum §0 / §1 / §5.1）
// ===========================================
//
// 契約：現在出售與持有出租「均」以未來 N 年（= scenario.holdingPeriodYears）年化。
// 「購入至今」是沉沒期間，不作為決策年化基準。此 describe 鎖定修正後的誠實年化，
// 並以純數學手驗 investigation worked example（init 321 / total 182.6）。

describe('FEAT-A1 — 單一前向視野年化（design addendum §0/§1）', () => {
  it('純公式手驗：investigation worked example 以未來 N=5 年化 = 9.42%（非 backward 1/3.6 的 13.33%）', () => {
    // 誠實基準（前向 N=5）：((321.0 + 182.6) / 321.0)^(1/5) − 1 = 0.094249…（9.42% @2dp）
    const honest = ((321.0 + 182.6) / 321.0) ** (1 / 5) - 1
    expect(honest).toBeCloseTo(0.094249, 5)
    // 被消滅的 bug（backward 1/3.6 購入至今）：((321.0+182.6)/321.0)^(1/3.6) − 1
    //   = 0.133256…（13.33%）。forward-N 複利再以較小 backward 指數年化會「膨脹」利率。
    const buggy = ((321.0 + 182.6) / 321.0) ** (1 / 3.6) - 1
    expect(buggy).toBeCloseTo(0.133256, 5)
    expect(honest).toBeLessThan(buggy) // 修正後數字變小（不再虛高）
  })

  it('同前向視野不變量（B1/C5）：左右卡年化基準皆 === scenario.holdingPeriodYears', () => {
    // 一般有限 fixture（canonical N=5）：兩卡 annualizationYears 必須相等且 = N。
    const sell = calculateSellNow(
      canonicalProperty,
      canonicalFinancial,
      canonicalScenario,
      canonicalMarketData,
    )
    const hold = calculateHoldAndRent(
      canonicalProperty,
      canonicalFinancial,
      canonicalScenario,
      canonicalMarketData,
    )
    expect(sell.annualizationYears).toBe(canonicalScenario.holdingPeriodYears)
    expect(hold.annualizationYears).toBe(canonicalScenario.holdingPeriodYears)
    expect(sell.annualizationYears).toBe(hold.annualizationYears)
  })

  it('前向視野 N=0 哨兵（引擎專用；UI min=1）：sell-now 年化 sentinel、annualizationYears=0', () => {
    // 與 T1 不同：T1 是 holdingYears=0 但 N=5（有限）。此處強制 N=0 → forward 守衛
    //（years<=0 → NaN）觸發，年化 sentinel，但其餘欄位仍有限。
    const sell = calculateSellNow(
      canonicalProperty,
      canonicalFinancial,
      { ...canonicalScenario, holdingPeriodYears: 0 },
      canonicalMarketData,
    )
    expect(Number.isNaN(sell.annualizedReturn)).toBe(true)
    expect(sell.annualizationYears).toBe(0)
    expect(Number.isFinite(sell.totalReturn)).toBe(true)
    expect(Number.isFinite(sell.netProceeds)).toBe(true)
  })
})

// ===========================================
// FEAT-001 — END-WEALTH identity + reconciliation（design §1.1/§1.3/§1.4/§2）
// ===========================================
//
// 核心修正：headline 從 totalReturn 升級為「期末總財富（end-wealth）」。
//   SELL 期末財富 = netProceeds × (1 + 股市報酬率/100)^N       （design §1.3）
//   HOLD 期末財富(V1) = initialInvestment + holdAndRent.totalReturn（design §1.4）
// 關鍵恆等式（design §1.1，design-review 已驗證）：
//   SELL 期末財富 === initialInvestment + sellNow.totalReturn
//   HOLD 期末財富(V1) === initialInvestment + holdAndRent.totalReturn
//
// Oracle fixture = design §2 worked example：購入 1321 / 貸款 1000 →
//   initialInvestment 321；N=5；股市報酬率 5%；房價年增率 −2%；租金年增率 0%；
//   流動性折價 0.5882352941176472%；holdingYears ≈ 3.6（purchaseDate 固定負偏移）。
//
// 恆等式為「全精度」主 oracle（6 dp，無條件成立）；design §2 的 503.5 / 437.7 /
// 9.4% / 6.4% 為「逐項四捨五入後手算」的螢幕值（msg-8），與引擎全精度複算相差
// 約 ≤ 1 萬（display-rounding drift，design §2.2 已說明以引擎全精度為準、顯示層容
// 差）。故絕對值以 design 值 ±1.5 萬的方向性區間鎖定（不假裝 1-dp 精度），
// 恆等式與 CAGR 方向則嚴格鎖定。

/** design §2 fixture：使 holdingYears ≈ 3.6（固定負偏移，與執行時刻無關）。 */
const DESIGN2_PURCHASE_DATE = new Date(Date.now() - 3.6 * 365 * 24 * 60 * 60 * 1000)
  .toISOString()
  .slice(0, 10)

const design2Property: PropertyData = {
  propertyType: 'existing',
  city: '台北市',
  district: '大安區',
  area: 30,
  purchasePrice: 1321,
  purchaseDate: DESIGN2_PURCHASE_DATE,
}

const design2Financial: FinancialData = {
  loanAmount: 1000,
  loanInterestRate: 3.0,
  loanTerm: 20,
  monthlyManagementFee: 2250, // → 27,000 元/年 = 2.7 萬/年（design §2.2 持有成本）
  annualPropertyTax: 0,
  annualLandTax: 0,
  annualInsurance: 0,
  expectedMonthlyRent: 15000, // → 有效年租 15000×12×0.8/10000 = 14.4 萬/年 → 5 年 72.0（design §2.2）
  vacancyRate: 20,
}

/** design §2 流動性折價 0.5882352941176472%（毛價先折、成本與稅之前）。 */
const DESIGN2_DISCOUNT_PCT = 0.5882352941176472
const design2Liquidity: LiquidityResolved = {
  score: 0,
  discountPct: DESIGN2_DISCOUNT_PCT,
  discountFactor: 1 - DESIGN2_DISCOUNT_PCT / 100,
  transactionCount: 100,
  cityDistrictN: 12,
  transactionYear: 114,
  applied: true,
  noSignal: false, // FEAT-002：score 有值、非 uniform → 有信號
}

const design2Scenario: ScenarioData = {
  holdingPeriodYears: 5,
  priceGrowthRate: -2,
  rentGrowthRate: 0,
  // FEAT-002（決策 #8）：inflationRate 欄位已移除。
  alternativeInvestmentReturn: 5,
  liquidity: design2Liquidity,
}

describe('END-WEALTH identity + reconciliation（design §1.1/§2）', () => {
  const sellNow = calculateSellNow(
    design2Property,
    design2Financial,
    design2Scenario,
    null,
  )
  const holdAndRent = calculateHoldAndRent(
    design2Property,
    design2Financial,
    design2Scenario,
    null,
  )
  const initialInvestment = design2Property.purchasePrice - design2Financial.loanAmount // 321

  it('initialInvestment === 頭期款 321', () => {
    expect(initialInvestment).toBe(321)
    expect(sellNow.initialInvestment).toBe(321)
  })

  it('SELL 恆等式：sellEndWealth.endWealth === initialInvestment + sellNow.totalReturn（6 dp）', () => {
    const ew = sellEndWealth(sellNow, design2Scenario.alternativeInvestmentReturn, 5)
    expect(ew.endWealth).toBeCloseTo(initialInvestment + sellNow.totalReturn, 6)
    expect(ew.initialInvestment).toBe(initialInvestment)
  })

  it('SELL endWealth ≈ 503.5（design §2，±1.5 萬 display-rounding 容差）', () => {
    const ew = sellEndWealth(sellNow, design2Scenario.alternativeInvestmentReturn, 5)
    // design §2 手算螢幕值 503.5；引擎全精度複算 ≈ 504.4（≤1 萬 display drift，§2.2）。
    expect(ew.endWealth).toBeGreaterThan(503.5 - 1.5)
    expect(ew.endWealth).toBeLessThan(503.5 + 1.5)
  })

  it('SELL endWealth === netProceeds × (1+股市報酬率/100)^N（design §1.3，6 dp）', () => {
    const ew = sellEndWealth(sellNow, 5, 5)
    expect(ew.endWealth).toBeCloseTo(sellNow.netProceeds * Math.pow(1.05, 5), 6)
  })

  it('SELL CAGR ≈ 9.4%（design §2，±0.2 容差）', () => {
    const ew = sellEndWealth(sellNow, 5, 5)
    expect(ew.cagr).toBeGreaterThan(9.4 - 0.2)
    expect(ew.cagr).toBeLessThan(9.4 + 0.2)
  })

  it('HOLD V1 恆等式：holdEndWealth.endWealth === initialInvestment + holdAndRent.totalReturn（6 dp）', () => {
    const ew = holdEndWealth(holdAndRent, 'nominal', 5, 5)
    expect(ew.endWealth).toBeCloseTo(initialInvestment + holdAndRent.totalReturn, 6)
    expect(ew.initialInvestment).toBe(initialInvestment)
  })

  it('HOLD V1 endWealth ≈ 437.7（design §2，±1.5 萬 display-rounding 容差）', () => {
    const ew = holdEndWealth(holdAndRent, 'nominal', 5, 5)
    expect(ew.endWealth).toBeGreaterThan(437.7 - 1.5)
    expect(ew.endWealth).toBeLessThan(437.7 + 1.5)
  })

  it('HOLD V1 CAGR ≈ 6.4%（design §2，±0.2 容差）', () => {
    const ew = holdEndWealth(holdAndRent, 'nominal', 5, 5)
    expect(ew.cagr).toBeGreaterThan(6.4 - 0.2)
    expect(ew.cagr).toBeLessThan(6.4 + 0.2)
  })
})

// ===========================================
// FEAT-001 — D1 V2（淨租金再投資）+ 退化一致性 + no-NaN（design §1.5/§1.6）
// ===========================================
//
// V2：持有期間每一年的淨租金現金流各自以股市報酬率複利到第 N 年末：
//   reinvestedRentalCF = Σ_{y=1..N} CF_y × (1 + r/100)^(N−y)
//   HOLD_endWealth_V2 = propertyNetAtN + reinvestedRentalCF
//     （propertyNetAtN = futureSellingPrice − futureTransactionCosts
//        − futureCapitalGainsTax − remainingLoan）
// 退化：r=0 → V2 === V1（複利因子全 1，Σ CF_y === netRentalCF_total）。
// 符號：負 CF_y 亦以同率複利（對稱待遇）。

describe('D1 — V2 淨租金再投資（design §1.5/§1.6）', () => {
  const holdAndRent = calculateHoldAndRent(
    design2Property,
    design2Financial,
    design2Scenario,
    null,
  )

  it('calculateHoldAndRent 回傳長度 N 的 yearlyNetRentalCF[]', () => {
    expect(Array.isArray(holdAndRent.yearlyNetRentalCF)).toBe(true)
    expect(holdAndRent.yearlyNetRentalCF).toHaveLength(5)
    for (const cf of holdAndRent.yearlyNetRentalCF) {
      expect(Number.isFinite(cf)).toBe(true)
    }
  })

  it('退化一致性：stockReturnRate=0 → V2 === V1（design §1.6 #2，6 dp）', () => {
    const v1 = holdEndWealth(holdAndRent, 'nominal', 0, 5)
    const v2 = holdEndWealth(holdAndRent, 'reinvest', 0, 5, holdAndRent.yearlyNetRentalCF)
    expect(v2.endWealth).toBeCloseTo(v1.endWealth, 6)
  })

  it('V2 逐年複利：手造含負年現金流 → endWealth == propertyNetAtN + Σ CF_y×(1+r)^(N−y)（design §1.5）', () => {
    // 手造 yearlyNetRentalCF（含至少一個負年），r=5%、N=5。
    const cf = [10, -5, 8, -2, 6]
    const r = 5
    const N = 5
    const ew = holdEndWealth(holdAndRent, 'reinvest', r, N, cf)
    const propertyNetAtN =
      holdAndRent.futureSellingPrice -
      holdAndRent.futureTransactionCosts -
      holdAndRent.futureCapitalGainsTax -
      holdAndRent.remainingLoan
    let reinvested = 0
    for (let y = 1; y <= N; y++) {
      reinvested += cf[y - 1] * Math.pow(1 + r / 100, N - y)
    }
    expect(ew.endWealth).toBeCloseTo(propertyNetAtN + reinvested, 6)
  })

  it('no-NaN：N=0 → cagr 為 sentinel(NaN)、endWealth 有限（SELL + HOLD）', () => {
    const sell0 = calculateSellNow(
      design2Property,
      design2Financial,
      { ...design2Scenario, holdingPeriodYears: 0 },
      null,
    )
    const hold0 = calculateHoldAndRent(
      design2Property,
      design2Financial,
      { ...design2Scenario, holdingPeriodYears: 0 },
      null,
    )
    const sellEW0 = sellEndWealth(sell0, 5, 0)
    const holdEW0 = holdEndWealth(hold0, 'nominal', 5, 0)
    expect(Number.isNaN(sellEW0.cagr)).toBe(true)
    expect(Number.isNaN(holdEW0.cagr)).toBe(true)
    expect(Number.isFinite(sellEW0.endWealth)).toBe(true)
    expect(Number.isFinite(holdEW0.endWealth)).toBe(true)
  })

  it('no-NaN：initialInvestment<=0（貸款≥購入價）→ cagr sentinel、endWealth 有限', () => {
    const fin = { ...design2Financial, loanAmount: 1321 } // 初始投入 0
    const sell = calculateSellNow(design2Property, fin, design2Scenario, null)
    const hold = calculateHoldAndRent(design2Property, fin, design2Scenario, null)
    const sellEW = sellEndWealth(sell, 5, 5)
    const holdEW = holdEndWealth(hold, 'nominal', 5, 5)
    expect(Number.isNaN(sellEW.cagr)).toBe(true)
    expect(Number.isNaN(holdEW.cagr)).toBe(true)
    expect(Number.isFinite(sellEW.endWealth)).toBe(true)
    expect(Number.isFinite(holdEW.endWealth)).toBe(true)
  })
})

// ===========================================
// FEAT-001 — RECOMMENDATION 絕對門檻、無不公平翻轉（design §1.7/§4.4/§2.4）
// ===========================================
//
// 以對稱期末財富 + 絕對金額具名常數 NEUTRAL_BAND_WAN（10 萬）決定建議：
//   diff = holdEW.endWealth − sellEW.endWealth
//   diff >  +10 → 'hold'；diff < −10 → 'sell'；|diff| ≤ 10 → 'neutral'
//   任一 endWealth 非有限 → 'neutral'
// 取代舊的 `holdAndRent.totalReturn − sellNow.totalReturn` + 相對 5% 偏誤邏輯。

/** 以指定 endWealth 建立最小 EndWealthResult（供 decideRecommendation 邊界掃描）。 */
function ew(endWealth: number): import('../types').EndWealthResult {
  return { endWealth, initialInvestment: 321, cagr: 0 }
}

describe('RECOMMENDATION — absolute threshold, no unfair flip（design §1.7/§4.4）', () => {
  it('NEUTRAL_BAND_WAN === 10（具名、single source of truth）', () => {
    expect(NEUTRAL_BAND_WAN).toBe(10)
  })

  it('邊界掃描：diff 跨越 +10/−10 → hold/neutral/sell 正確切換', () => {
    // sellEW 固定 500，holdEW = 500 + diff（decideRecommendation(sellEW, holdEW, band)）。
    const sellEW = ew(500)
    expect(decideRecommendation(sellEW, ew(511), NEUTRAL_BAND_WAN)).toBe('hold') // diff +11
    expect(decideRecommendation(sellEW, ew(510), NEUTRAL_BAND_WAN)).toBe('neutral') // diff +10（含邊界）
    expect(decideRecommendation(sellEW, ew(490), NEUTRAL_BAND_WAN)).toBe('neutral') // diff −10（含邊界）
    expect(decideRecommendation(sellEW, ew(489), NEUTRAL_BAND_WAN)).toBe('sell') // diff −11
    expect(decideRecommendation(sellEW, ew(500), NEUTRAL_BAND_WAN)).toBe('neutral') // diff 0
  })

  it('非有限 endWealth → neutral', () => {
    expect(decideRecommendation(ew(NaN), ew(500), NEUTRAL_BAND_WAN)).toBe('neutral')
    expect(decideRecommendation(ew(500), ew(Infinity), NEUTRAL_BAND_WAN)).toBe('neutral')
  })

  it('無不公平翻轉掃描：房價年增率 {−2,0,1,2,3,5}% → 建議方向 == sign-of-diff（超出中性區間）', () => {
    for (const pg of [-2, 0, 1, 2, 3, 5]) {
      const scen = { ...design2Scenario, priceGrowthRate: pg, rentGrowthRate: pg >= 3 ? 1 : 0 }
      const sell = calculateSellNow(design2Property, design2Financial, scen, null)
      const hold = calculateHoldAndRent(design2Property, design2Financial, scen, null)
      const sellEW = sellEndWealth(sell, scen.alternativeInvestmentReturn, 5)
      const holdEW = holdEndWealth(hold, 'nominal', scen.alternativeInvestmentReturn, 5)
      const diff = holdEW.endWealth - sellEW.endWealth
      const rec = decideRecommendation(sellEW, holdEW, NEUTRAL_BAND_WAN)
      if (diff > NEUTRAL_BAND_WAN) expect(rec).toBe('hold')
      else if (diff < -NEUTRAL_BAND_WAN) expect(rec).toBe('sell')
      else expect(rec).toBe('neutral')
    }
  })

  it('design §2.3：−2% 房價 → 建議「賣」（SELL 期末財富 ≫ HOLD）', () => {
    const sell = calculateSellNow(design2Property, design2Financial, design2Scenario, null)
    const hold = calculateHoldAndRent(design2Property, design2Financial, design2Scenario, null)
    const sellEW = sellEndWealth(sell, 5, 5)
    const holdEW = holdEndWealth(hold, 'nominal', 5, 5)
    expect(decideRecommendation(sellEW, holdEW, NEUTRAL_BAND_WAN)).toBe('sell')
  })

  it('design §2.4：+3% 房價 / +1% 租金 → 建議「持有」（HOLD 期末財富 ≫ SELL）', () => {
    const scen = { ...design2Scenario, priceGrowthRate: 3, rentGrowthRate: 1 }
    const sell = calculateSellNow(design2Property, design2Financial, scen, null)
    const hold = calculateHoldAndRent(design2Property, design2Financial, scen, null)
    const sellEW = sellEndWealth(sell, 5, 5)
    const holdEW = holdEndWealth(hold, 'nominal', 5, 5)
    expect(decideRecommendation(sellEW, holdEW, NEUTRAL_BAND_WAN)).toBe('hold')
  })

  it('calculateAnalysis 暴露 sellEndWealth / holdEndWealth 並以 decideRecommendation 決定建議', () => {
    const result = calculateAnalysis(design2Property, design2Financial, design2Scenario, null)
    expect(result.sellEndWealth).toBeDefined()
    expect(result.holdEndWealth).toBeDefined()
    // design §2.3：此 fixture（−2% 房價）→ 'sell'
    expect(result.recommendation).toBe('sell')
    // headline 恆等式仍成立
    expect(result.sellEndWealth!.endWealth).toBeCloseTo(
      result.sellNow.initialInvestment + result.sellNow.totalReturn,
      6,
    )
    expect(result.holdEndWealth!.endWealth).toBeCloseTo(
      result.holdEndWealth!.initialInvestment + result.holdAndRent.totalReturn,
      6,
    )
  })
})

// ===========================================
// FEAT-004 — 期末財富 / 房屋類型 / 貸款方案 FormulaLines anti-drift（design §5）
// ===========================================
//
// FEAT-004 把 headline 升級為「期末總財富」，並新增一批 engine-sourced FormulaLines：
//   SELL：sellNow.endWealth / sellNow.endWealthCagr
//   HOLD：hold.endWealth / hold.endWealthCagr（含 V1/V2 慣例註記）
//   房屋類型：property.houseType（type + definition + beta tag）
//   貸款方案：financial.loanProgram（program/source/LTV/rate/cap + 待確認佔位值）
//   貸款混合：financial.loanBlend（混合貸款時）
//   稅基註記（D6/AC-008.5）：capitalGainsTax 行 note 擴充「未扣可抵減…保守（偏高）」
//
// 這些行由 calculateAnalysis 從引擎自身 local（sellEW/holdEW、houseTypeProfile、
// resolvedLoan 等）內插（f()/fp() 同源），ResultsPanel 純 render（anti-drift）。
// 本 describe 以 design §2 的 msg-8 fixture（design2*）為 oracle，鎖定：
//   (1) 新行存在於 calculateAnalysis 的 breakdown（以 id 取得）。
//   (2) 萬元行 anti-drift：formula 末尾數字 == f(line.value)。
//   (3) 可見行加總對帳到 headline 期末財富（V1 與 V2，顯示容差 ≤ 0.1）。
//   (4) D6 稅基註記出現在兩卡 capitalGainsTax 行 note。

/** 從 formula 字串取「最後一個數字」（FEAT-004 區域本地副本，去千分位、支援負號/小數）。 */
function lastNumF004(formula: string): number {
  const matches = formula.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/g)
  if (!matches || matches.length === 0) return NaN
  return parseFloat(matches[matches.length - 1])
}
/** 萬元 1-dp 格式化後 parse 回數字（對齊引擎 f()）。 */
function f1F004(value: number): number {
  return parseFloat(
    value
      .toLocaleString('zh-TW', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
      .replace(/,/g, ''),
  )
}

describe('FEAT-004 — 期末財富/房屋類型/貸款方案 FormulaLines（design §5 anti-drift）', () => {
  // 以 design §2 fixture（msg-8）為 oracle。房屋類型用「商業用」（非自用，isBeta=false）、
  // 貸款方案選「新青安」（selfUseOnly=true）→ 適用性回退一般貸款（demonstrates loanBlend/notice）。
  // 但為先鎖定「一般」路徑的 loanProgram 行，這裡用「住家用」+「新青安」（自用、不回退）。
  const houseTypeProfile = HOUSE_TYPE_PROFILES['住家用']
  const program = '新青安' as const
  const resolvedLoan = resolveLoan(
    design2Property.purchasePrice,
    program,
    undefined,
    houseTypeProfile,
  )
  const loanProfile = LOAN_PROGRAM_PROFILES[program]

  // 以 resolvedLoan 餵進 financial（loanAmount + blendedRate），並把房屋類型/方案資訊
  // thread 進 scenario（供 calculateAnalysis 建構新 FormulaLines）。
  const financialWithLoan: FinancialData = {
    ...design2Financial,
    loanAmount: resolvedLoan.loanAmount,
    loanInterestRate: resolvedLoan.blendedRate,
  }
  const scenarioV1: ScenarioData = {
    ...design2Scenario,
    idleCashConvention: 'nominal',
    houseTypeProfile,
    loanProfile,
    resolvedLoan,
  }
  const scenarioV2: ScenarioData = { ...scenarioV1, idleCashConvention: 'reinvest' }

  const resultV1 = calculateAnalysis(design2Property, financialWithLoan, scenarioV1, null)
  const resultV2 = calculateAnalysis(design2Property, financialWithLoan, scenarioV2, null)

  const sellLine = (id: string) =>
    resultV1.sellNow.breakdown.lines.find((l) => l.id === id)
  const holdLine = (id: string) =>
    resultV1.holdAndRent.breakdown.lines.find((l) => l.id === id)

  // --- (1) 新行存在 ---
  it('SELL breakdown 含 sellNow.endWealth / sellNow.endWealthCagr 行', () => {
    expect(sellLine('sellNow.endWealth')).toBeDefined()
    expect(sellLine('sellNow.endWealthCagr')).toBeDefined()
  })

  it('HOLD breakdown 含 hold.endWealth / hold.endWealthCagr 行（endWealth 行帶 V1/V2 慣例註記）', () => {
    const ew = holdLine('hold.endWealth')
    expect(ew).toBeDefined()
    expect(holdLine('hold.endWealthCagr')).toBeDefined()
    expect(ew!.note ?? '').toMatch(/V1|V2|名目|再投資/)
  })

  it('含 property.houseType 行（type + definition + beta 標示）', () => {
    const line = sellLine('property.houseType') ?? holdLine('property.houseType')
    expect(line).toBeDefined()
    expect(line!.formula).toContain('住家用')
    expect(line!.formula).toContain(houseTypeProfile.definition)
  })

  it('含 financial.loanProgram 行（program/source/LTV/rate/cap）', () => {
    const line = sellLine('financial.loanProgram') ?? holdLine('financial.loanProgram')
    expect(line).toBeDefined()
    expect(line!.formula).toContain('新青安')
    expect(line!.formula).toContain('財政部')
  })

  // --- (2) 萬元行 anti-drift：末尾數字 == f(line.value) ---
  it('anti-drift：sellNow.endWealth 萬元行 formula 末尾數字 == f(value) == sellEndWealth', () => {
    const line = sellLine('sellNow.endWealth')!
    expect(line.unit).toBe('萬')
    expect(lastNumF004(line.formula)).toBeCloseTo(f1F004(line.value), 6)
    expect(line.value).toBeCloseTo(resultV1.sellEndWealth!.endWealth, 6)
  })

  it('anti-drift：hold.endWealth 萬元行 formula 末尾數字 == f(value) == holdEndWealth(V1)', () => {
    const line = holdLine('hold.endWealth')!
    expect(line.unit).toBe('萬')
    expect(lastNumF004(line.formula)).toBeCloseTo(f1F004(line.value), 6)
    expect(line.value).toBeCloseTo(resultV1.holdEndWealth!.endWealth, 6)
  })

  it('anti-drift：CAGR 行（unit %）formula 末尾為 fp(value)，不外洩 NaN/Infinity', () => {
    const sc = sellLine('sellNow.endWealthCagr')!
    const hc = holdLine('hold.endWealthCagr')!
    expect(sc.unit).toBe('%')
    expect(hc.unit).toBe('%')
    expect(sc.formula).toContain(`${sc.value.toFixed(2)}%`)
    expect(hc.formula).toContain(`${hc.value.toFixed(2)}%`)
    expect(sc.formula).not.toContain('NaN')
    expect(hc.formula).not.toContain('Infinity')
  })

  // --- (3) 可見行對帳到 headline（V1 / V2）---
  it('V1 reconcile：淨變現×(1+r)^N == SELL endWealth；propertyNetAtN + 名目淨租金 == HOLD endWealth（≤0.1）', () => {
    // SELL：netProceeds × (1+alt/100)^N == sellEndWealth（引擎全精度）
    const expectedSell =
      resultV1.sellNow.netProceeds * Math.pow(1 + 5 / 100, 5)
    expect(resultV1.sellEndWealth!.endWealth).toBeCloseTo(expectedSell, 1)
    // HOLD V1：propertyNetAtN + netRentalCF == holdEndWealth
    const h = resultV1.holdAndRent
    const propertyNetAtN =
      h.futureSellingPrice - h.futureTransactionCosts - h.futureCapitalGainsTax - h.remainingLoan
    const netRentalCF = h.totalRentalIncome - h.totalHoldingCosts - h.totalInterestPaid
    expect(resultV1.holdEndWealth!.endWealth).toBeCloseTo(propertyNetAtN + netRentalCF, 1)
  })

  it('V2 reconcile：propertyNetAtN + Σ CF_y×(1+r)^(N−y) == HOLD endWealth（≤0.1）', () => {
    const h = resultV2.holdAndRent
    const propertyNetAtN =
      h.futureSellingPrice - h.futureTransactionCosts - h.futureCapitalGainsTax - h.remainingLoan
    let reinvested = 0
    const cf = h.yearlyNetRentalCF
    const N = cf.length
    for (let y = 1; y <= N; y++) {
      reinvested += cf[y - 1] * Math.pow(1 + 5 / 100, N - y)
    }
    expect(resultV2.holdEndWealth!.endWealth).toBeCloseTo(propertyNetAtN + reinvested, 1)
  })

  // --- (4) D6 稅基註記（AC-008.5）---
  it('D6 稅基註記：兩卡 capitalGainsTax 行 note 含「未扣可抵減」與「保守」', () => {
    const sellTax = sellLine('sellNow.capitalGainsTax')!
    const holdTax = holdLine('hold.futureCapitalGainsTax')!
    expect(sellTax.note ?? '').toContain('未扣可抵減')
    expect(sellTax.note ?? '').toContain('保守')
    expect(holdTax.note ?? '').toContain('未扣可抵減')
    expect(holdTax.note ?? '').toContain('保守')
  })

  // --- 適用性回退：selfUseOnly 方案 + 非自用類型 → loanProgram 行回退一般貸款 + loanBlend/notice ---
  it('適用性回退：新青安 + 商業用 → applicabilityReverted；loanProgram 行顯示一般貸款', () => {
    const commercial = HOUSE_TYPE_PROFILES['商業用']
    const reverted = resolveLoan(design2Property.purchasePrice, '新青安', undefined, commercial)
    expect(reverted.applicabilityReverted).toBe(true)
    const finRev: FinancialData = {
      ...design2Financial,
      loanAmount: reverted.loanAmount,
      loanInterestRate: reverted.blendedRate,
    }
    const scenRev: ScenarioData = {
      ...design2Scenario,
      idleCashConvention: 'nominal',
      houseTypeProfile: commercial,
      loanProfile: LOAN_PROGRAM_PROFILES['新青安'],
      resolvedLoan: reverted,
    }
    const res = calculateAnalysis(design2Property, finRev, scenRev, null)
    const line = res.sellNow.breakdown.lines.find((l) => l.id === 'financial.loanProgram')!
    expect(line).toBeDefined()
    // 回退後顯示實際採用方案「一般貸款」
    expect(line.formula).toContain('一般貸款')
  })
})

// ===========================================
// PRESALE FUNDING line（design §7.3）：預售屋 → push financial.presaleFunding；否則 ABSENT。
// ===========================================
// 註：此 block 取代舊的 DOWN-PAYMENT CAP 測試（舊模型 loan=min(買價−頭期款, 買價×LTV) 已廢止；
//     見 summary「被取代的測試」）。Oracle A：買價 1321、頭期款 321、母數 1000、銀行貸款 700、
//     自備款 300、總現金 621（= initialInvestment = 買價 − 700）。
describe('PRESALE — financial.presaleFunding breakdown line（design §7.3 anti-drift）', () => {
  // Oracle A 的資金結構（呼叫端由 resolveLoan(買價−頭期款,…) 推得 bankLoan=700）。
  const presaleA: PresaleFunding = {
    loanBasis: 1000,
    bankLoan: 700,
    downPayment: 321,
    selfPayRemainder: 300,
    totalCashNow: 621,
  }

  function analyzeWithPresale(pf: PresaleFunding | undefined) {
    const financial: FinancialData = {
      ...design2Financial,
      // 預售屋：餵引擎的 loanAmount = bankLoan（母數 × 成數）。
      loanAmount: pf ? pf.bankLoan : design2Financial.loanAmount,
    }
    const scenario: ScenarioData = {
      ...design2Scenario,
      presaleFunding: pf,
      loanBasisPrice: pf ? pf.loanBasis : undefined,
    }
    return calculateAnalysis(design2Property, financial, scenario, null)
  }

  it('預售屋 → financial.presaleFunding 行存在，value == totalCashNow、末尾數字 == f(value)', () => {
    const res = analyzeWithPresale(presaleA)
    const line = res.sellNow.breakdown.lines.find((l) => l.id === 'financial.presaleFunding')
    expect(line).toBeDefined()
    expect(line!.value).toBe(621)
    expect(line!.unit).toBe('萬')
    // anti-drift：formula 末尾數字 == f(value)（= f(totalCashNow)）。
    expect(lastNumF004(line!.formula)).toBeCloseTo(f1F004(line!.value), 6)
    expect(line!.formula).toContain(`= ${formatMoneyBreakdown(621)}`)
    // 恆等：totalCashNow == initialInvestment == 買價 − bankLoan == 1321 − 700。
    expect(res.sellNow.initialInvestment).toBeCloseTo(621, 6)
    // 兩卡皆附相同 meta 行。
    expect(
      res.holdAndRent.breakdown.lines.find((l) => l.id === 'financial.presaleFunding'),
    ).toBeDefined()
  })

  it('presaleFunding=undefined（成屋/manual 模式）→ 行 ABSENT（DOM 不回歸）', () => {
    const res = analyzeWithPresale(undefined)
    expect(
      res.sellNow.breakdown.lines.find((l) => l.id === 'financial.presaleFunding'),
    ).toBeUndefined()
  })
})

// ===========================================
// RESALE / DEFAULT — 嚴格到分回歸（design §14 / NFR-1 / AC-1）
// ===========================================
//
// 成屋（resale，DEFAULT）basis = 買價 → resolveLoan(買價,…) 是今日 program 模式的「同一個呼叫」，
// 故 loanAmount / 利率 / initialInvestment / 兩路徑期末財富與加入 presale 功能前「到分一致」。
// 以 toBe（嚴格）釘死：成屋 calculateAnalysis 的 loanAmount 與 initialInvestment 等於
// resolveLoan(買價) 的輸出；presaleFunding 行 ABSENT；loanBasisPrice 預設 = 買價 → 鑑價行不回歸。
describe('RESALE/DEFAULT — strict to-the-cent regression（design §14 / NFR-1 / AC-1）', () => {
  // 以 App 成屋 compute path 建構：resolveLoan(買價, program, {…overrides, appraisalRatioPct:100})。
  const effectiveOverrides = { appraisalRatioPct: 100 }
  const resaleResolved = resolveLoan(
    design2Property.purchasePrice, // 1321（basis = 買價，成屋）
    '一般貸款',
    effectiveOverrides,
  )
  const financialForEngine: FinancialData = {
    ...design2Financial,
    loanAmount: resaleResolved.loanAmount,
    loanInterestRate: resaleResolved.blendedRate,
  }
  const scenarioResale: ScenarioData = {
    ...design2Scenario,
    resolvedLoan: resaleResolved,
    loanOverrides: effectiveOverrides,
    // 成屋：presaleFunding undefined；loanBasisPrice 預設 = 買價。
  }

  it('成屋 loanAmount === resolveLoan(買價,…).loanAmount === 924.7（toBe 嚴格）', () => {
    expect(resaleResolved.loanAmount).toBe(924.7) // 1321 × 0.7
    const res = calculateAnalysis(design2Property, financialForEngine, scenarioResale, null)
    // initialInvestment = 買價 − loanAmount，成屋 = 自備款（= 1321 − 924.7）。
    expect(res.sellNow.initialInvestment).toBe(design2Property.purchasePrice - 924.7)
    // SELL / HOLD 以同一 initialInvestment 起算（identity，兩路徑同源）。
    expect(res.holdAndRent.remainingLoan).toBeDefined()
  })

  it('成屋：財務欄位 toBe 嚴格等於 resolveLoan 輸出（loanAmount / blendedRate）', () => {
    expect(financialForEngine.loanAmount).toBe(resaleResolved.loanAmount)
    expect(financialForEngine.loanInterestRate).toBe(resaleResolved.blendedRate)
    // 成屋 blendedRate === 一般貸款方案利率 2.2（cap=Infinity，無混合）。
    expect(resaleResolved.blendedRate).toBe(2.2)
  })

  it('成屋：presaleFunding 行 ABSENT、鑑價基準行 ABSENT（鑑價 100 → 不 binding）→ DOM 不回歸', () => {
    const res = calculateAnalysis(design2Property, financialForEngine, scenarioResale, null)
    expect(
      res.sellNow.breakdown.lines.find((l) => l.id === 'financial.presaleFunding'),
    ).toBeUndefined()
    expect(
      res.sellNow.breakdown.lines.find((l) => l.id === 'financial.appraisalBasis'),
    ).toBeUndefined()
  })

  it('成屋 ≡ 直接 program 路徑：loanBasisPrice 預設 === 買價（initialInvestment 到分不漂移）', () => {
    // 成屋 loanBasisPrice 只用於鑑價基準行的字串內插；鑑價 100 → 該行 ABSENT → 從不被消費。
    // initialInvestment = 買價 − loanAmount（純減法，無複利），故不傳/傳 買價 到分嚴格相等。
    // 引擎以 new Date() 推算已持有年數：兩次呼叫間時間流逝會造成 ~1e-7 漂移 → 固定系統時間。
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const resDefault = calculateAnalysis(design2Property, financialForEngine, scenarioResale, null)
    const resExplicit = calculateAnalysis(
      design2Property,
      financialForEngine,
      { ...scenarioResale, loanBasisPrice: design2Property.purchasePrice },
      null,
    )
    expect(resExplicit.sellNow.initialInvestment).toBe(resDefault.sellNow.initialInvestment)
    // 兩者皆不含鑑價基準行（loanBasisPrice 的唯一消費點）→ loanBasisPrice 對成屋 DOM 無影響。
    expect(
      resDefault.sellNow.breakdown.lines.find((l) => l.id === 'financial.appraisalBasis'),
    ).toBeUndefined()
    expect(
      resExplicit.sellNow.breakdown.lines.find((l) => l.id === 'financial.appraisalBasis'),
    ).toBeUndefined()
    // 期末財富到 6 dp 相等（同一前向複利路徑；浮點複算噪音 < 1e-6）。
    expect(resExplicit.sellEndWealth.endWealth).toBeCloseTo(resDefault.sellEndWealth.endWealth, 6)
    expect(resExplicit.holdEndWealth.endWealth).toBeCloseTo(resDefault.holdEndWealth.endWealth, 6)
    vi.useRealTimers()
  })
})

// ===========================================
// FEAT-002 — 貨幣化 KEEP 因子：維修費 + 出租所得稅（design §3.1 / FR-F4 / FR-F8）
// ===========================================
//
// 引擎 absent 慣例（與 FEAT-001 elapsedYearsOverride 一致）：FinancialData 的新欄位
// annualMaintenanceRatePct / rentalIncomeTaxEnabled 未提供 → 引擎視為中性
// （維修 0%、稅關閉）；「預設 1%/預設開啟」為 UI 預帶語意（App 初始 state），
// 不在引擎 absent 行為裡，故既有 oracle（未設此欄位）逐字不變。

describe('FEAT-002 — 維修費（calculateAnnualHoldingCosts，design §3.1 / FR-F4）', () => {
  it('AC1 現值 1300 × 維修 1% == 13.0 萬/年（toBeCloseTo）', () => {
    const fin: FinancialData = { ...canonicalFinancial, annualMaintenanceRatePct: 1 }
    // 第二參數 currentValue = 今日現值（萬元）。
    expect(calculateAnnualHoldingCosts(fin, 1300)).toBeCloseTo(
      // base（canonicalFinancial：管理費 3500 元/月 = 4.2 萬/年，其餘 0）+ 維修 13.0
      4.2 + 13.0,
      6,
    )
  })

  it('AC1 維修%↑ → calculateAnnualHoldingCosts 單調上升（13.0 → 26.0）', () => {
    const base = calculateAnnualHoldingCosts(
      { ...canonicalFinancial, annualMaintenanceRatePct: 1 },
      1300,
    )
    const higher = calculateAnnualHoldingCosts(
      { ...canonicalFinancial, annualMaintenanceRatePct: 2 },
      1300,
    )
    expect(higher).toBeGreaterThan(base)
    expect(higher - base).toBeCloseTo(13.0, 6) // 每 +1% → +13.0（現值 1300）
  })

  it('absent annualMaintenanceRatePct → 維修 0（中性；既有行為）', () => {
    // 未提供欄位（既有 oracle 路徑）→ 僅 base 4.2，與 currentValue 無關。
    expect(calculateAnnualHoldingCosts(canonicalFinancial, 1300)).toBeCloseTo(4.2, 6)
    expect(calculateAnnualHoldingCosts(canonicalFinancial)).toBeCloseTo(4.2, 6)
  })

  it('AC1 維修%↑ → KEEP annualHoldingCosts↑ 且 holdEndWealth↓（整機連動）', () => {
    // canonical marketData=null → 今日現值 basis = purchasePrice = 1000。
    const scen0 = { ...canonicalScenario, annualMaintenanceRatePct: undefined } as ScenarioData
    void scen0
    const finNoMaint: FinancialData = { ...canonicalFinancial }
    const finMaint1: FinancialData = { ...canonicalFinancial, annualMaintenanceRatePct: 1 }
    const holdNo = calculateHoldAndRent(canonicalProperty, finNoMaint, canonicalScenario, null)
    const holdMaint = calculateHoldAndRent(canonicalProperty, finMaint1, canonicalScenario, null)
    // 維修 1% × 現值 1000 = 10 萬/年 → 5 年 50 萬，全進 totalHoldingCosts。
    expect(holdMaint.totalHoldingCosts - holdNo.totalHoldingCosts).toBeCloseTo(50.0, 4)
    const ewNo = holdEndWealth(holdNo, 'nominal', canonicalScenario.alternativeInvestmentReturn, 5)
    const ewMaint = holdEndWealth(holdMaint, 'nominal', canonicalScenario.alternativeInvestmentReturn, 5)
    expect(ewMaint.endWealth).toBeLessThan(ewNo.endWealth)
  })

  it('AC anti-drift：維修行 keep.maintenance 存在、末尾數字 == f(value)（維修開啟時）', () => {
    const fin: FinancialData = { ...canonicalFinancial, annualMaintenanceRatePct: 1 }
    const hold = calculateHoldAndRent(canonicalProperty, fin, canonicalScenario, null)
    const line = hold.breakdown.lines.find((l) => l.id === 'keep.maintenance')
    expect(line).toBeDefined()
    expect(line!.unit).toBe('萬')
    // 現值 1000 × 1% = 10.0 萬/年（per-year 因子行）
    expect(line!.value).toBeCloseTo(10.0, 6)
    const matches = line!.formula.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/g)!
    expect(parseFloat(matches[matches.length - 1])).toBeCloseTo(
      parseFloat(line!.value.toLocaleString('zh-TW', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).replace(/,/g, '')),
      6,
    )
  })

  it('維修 absent → keep.maintenance 行不存在（既有 DOM 不回歸）', () => {
    const hold = calculateHoldAndRent(canonicalProperty, canonicalFinancial, canonicalScenario, null)
    expect(hold.breakdown.lines.find((l) => l.id === 'keep.maintenance')).toBeUndefined()
  })
})

describe('FEAT-002 — 出租所得稅（design §3.1 / FR-F8）', () => {
  // 有效首年年租（canonical：月租 30000、空置 5%）= 30000×12×0.95/1e4 = 34.2 萬。
  const EFFECTIVE_FIRST_YEAR_RENT = 34.2

  it('AC2 enabled → KEEP totalReturn↓（相對未開啟）', () => {
    const finOff: FinancialData = { ...canonicalFinancial }
    const finOn: FinancialData = {
      ...canonicalFinancial,
      rentalIncomeTaxEnabled: true,
      rentalIncomeTaxRatePct: 5,
      rentalIncomeTaxableRatio: 1,
    }
    const holdOff = calculateHoldAndRent(canonicalProperty, finOff, canonicalScenario, null)
    const holdOn = calculateHoldAndRent(canonicalProperty, finOn, canonicalScenario, null)
    expect(holdOn.totalReturn).toBeLessThan(holdOff.totalReturn)
  })

  it('AC2 首年出租所得稅 ≈ 34.2 × 5% × 1 = 1.71 萬（keep.rentalIncomeTax per-year 行）', () => {
    const finOn: FinancialData = {
      ...canonicalFinancial,
      rentalIncomeTaxEnabled: true,
      rentalIncomeTaxRatePct: 5,
      rentalIncomeTaxableRatio: 1,
    }
    const hold = calculateHoldAndRent(canonicalProperty, finOn, canonicalScenario, null)
    const line = hold.breakdown.lines.find((l) => l.id === 'keep.rentalIncomeTax')
    expect(line).toBeDefined()
    expect(line!.unit).toBe('萬')
    expect(line!.value).toBeCloseTo(EFFECTIVE_FIRST_YEAR_RENT * 0.05 * 1, 4) // 1.71
    // anti-drift：formula 末尾數字 == f(value)
    const matches = line!.formula.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/g)!
    expect(parseFloat(matches[matches.length - 1])).toBeCloseTo(
      parseFloat(line!.value.toLocaleString('zh-TW', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).replace(/,/g, '')),
      6,
    )
  })

  it('AC2 disabled → keep.rentalIncomeTax 行不存在、KEEP 回到稅前值（到分相等）', () => {
    const finOff: FinancialData = { ...canonicalFinancial, rentalIncomeTaxEnabled: false }
    const finAbsent: FinancialData = { ...canonicalFinancial }
    const holdOff = calculateHoldAndRent(canonicalProperty, finOff, canonicalScenario, null)
    const holdAbsent = calculateHoldAndRent(canonicalProperty, finAbsent, canonicalScenario, null)
    expect(holdOff.breakdown.lines.find((l) => l.id === 'keep.rentalIncomeTax')).toBeUndefined()
    // disabled 與 absent 皆無稅 → totalReturn 與既有稅前基準（255.93）一致。
    expect(holdOff.totalReturn).toBeCloseTo(holdAbsent.totalReturn, 6)
    expect(holdOff.totalReturn).toBeCloseTo(255.93, 1)
  })

  it('出租所得稅 reconcile：enabled 時 totalHoldingCosts 含稅、headline 恆等式仍成立', () => {
    const finOn: FinancialData = {
      ...canonicalFinancial,
      rentalIncomeTaxEnabled: true,
      rentalIncomeTaxRatePct: 5,
      rentalIncomeTaxableRatio: 1,
    }
    const r = calculateHoldAndRent(canonicalProperty, finOn, canonicalScenario, null)
    const initialInvestment = canonicalProperty.purchasePrice - canonicalFinancial.loanAmount
    const reconstructed =
      r.totalRentalIncome -
      r.totalHoldingCosts -
      r.totalInterestPaid +
      (r.futureSellingPrice - r.futureTransactionCosts - r.remainingLoan - r.futureCapitalGainsTax) -
      initialInvestment
    expect(reconstructed).toBeCloseTo(r.totalReturn, 6)
  })
})

// ===========================================
// FEAT-002 — 通膨（CPI）真正接線（決策 #8；design §3.3 / §5）
// ===========================================
//
// 單一 CPI 來源 = macro.cpiGrowthRate（ScenarioData.inflationRate 已移除）。
// (b) macro 模式：改 cpiGrowthRate → resolveGrowthRates 推得的房價/租金年增率嚴格變動，
//     進而 SELL/KEEP 期末財富嚴格變動（非 inert）。
// (c) manual 模式：改 cpiGrowthRate → 手填 price/rent 年增率不變（誠實不生效）。

describe('FEAT-002 — 通膨 CPI 接線（決策 #8）', () => {
  const baseMacro = getScenarioAssumptions('baseline') // cpi 2.0
  const higherCpi = { ...baseMacro, cpiGrowthRate: 5.0 }

  it('(b) macro：cpiGrowthRate↑ → resolveGrowthRates 推得房價/租金年增率嚴格上升', () => {
    const gLow = resolveGrowthRates('macro', { priceGrowthRate: 0, rentGrowthRate: 0 }, baseMacro)
    const gHigh = resolveGrowthRates('macro', { priceGrowthRate: 0, rentGrowthRate: 0 }, higherCpi)
    expect(gHigh.priceGrowthRate).toBeGreaterThan(gLow.priceGrowthRate)
    expect(gHigh.rentGrowthRate).toBeGreaterThan(gLow.rentGrowthRate)
  })

  it('(b) macro：cpiGrowthRate↑ → SELL/KEEP 期末財富嚴格變動（透過成長率）', () => {
    const mk = (macro: typeof baseMacro) => {
      const g = resolveGrowthRates('macro', { priceGrowthRate: 0, rentGrowthRate: 0 }, macro)
      const scenario: ScenarioData = {
        ...oracleScenario,
        priceGrowthRate: g.priceGrowthRate,
        rentGrowthRate: g.rentGrowthRate,
      }
      const sellNow = calculateSellNow(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
      const hold = calculateHoldAndRent(canonicalProperty, oracleFinancial, scenario, canonicalMarketData)
      const sellEW = sellEndWealth(sellNow, scenario.alternativeInvestmentReturn, scenario.holdingPeriodYears)
      const holdEW = holdEndWealth(hold, 'nominal', scenario.alternativeInvestmentReturn, scenario.holdingPeriodYears)
      return { sellEW: sellEW.endWealth, holdEW: holdEW.endWealth }
    }
    const low = mk(baseMacro)
    const high = mk(higherCpi)
    // KEEP 未來售價/租金隨 CPI→成長率↑ → holdEW 嚴格變大。
    expect(high.holdEW).toBeGreaterThan(low.holdEW)
    // SELL 今日售價不含成長（§5.1），但 CPI 僅透過成長率影響 KEEP；SELL endWealth
    // 在本情境（marketData null、售價 basis = purchasePrice）不隨 CPI 變 → 嚴格相等。
    // 這恰好誠實呈現「通膨只透過成長率進入 KEEP 未來價值」的連通邊界。
    expect(high.sellEW).toBeCloseTo(low.sellEW, 6)
  })

  it('(c) manual：cpiGrowthRate↑ → 手填 price/rent 年增率不變（誠實不生效）', () => {
    const manual = { priceGrowthRate: 3, rentGrowthRate: 2 }
    const gLow = resolveGrowthRates('manual', manual, baseMacro)
    const gHigh = resolveGrowthRates('manual', manual, higherCpi)
    expect(gHigh.priceGrowthRate).toBe(gLow.priceGrowthRate)
    expect(gHigh.rentGrowthRate).toBe(gLow.rentGrowthRate)
    expect(gHigh.priceGrowthRate).toBe(3)
    expect(gHigh.rentGrowthRate).toBe(2)
  })
})

// ===========================================
// FEAT-003 — OUTPUT layer 1：N 年期末財富 SELL vs KEEP 對帳（單一貸款情境）
// ===========================================
//
// 單一貸款情境（甲案）：直接以原始購屋結構 L0 餵引擎 financial.loanAmount，
//   equityBasis = 買價 − L0 = 1000 − 800 = 200（兩卡初始投入唯一來源）。
// 本層鎖定 FEAT-003 step-1 的對帳契約（以引擎恆等式而非 doc 的 1329.4 illustration）：
//   (a) sellEW.endWealth ≈ sellEW.initialInvestment + sellNow.totalReturn（6 dp）
//   (b) holdEW.endWealth(V1) ≈ holdEW.initialInvestment + holdAndRent.totalReturn（6 dp）
//   (c) 兩側 initialInvestment === equityBasis（買價 − L0）
//   (d) 可見分解行加總 == headline 期末財富（to the cent：恆等式 6 dp + 顯示層對帳）
//   (e) 差額 = holdEW − sellEW；winner === decideRecommendation(sellEW, holdEW, band)
//   (f) N 預設 5、range 1–30 可編輯（此處驗 N=1 與 N=30 邊界引擎皆有限、winner 一致可判）

describe('FEAT-003 layer-1 — 期末財富 SELL vs KEEP 對帳（單一貸款情境，equityBasis=200）', () => {
  // 單一貸款情境：canonical（買價1000 / L0=800 / 2.1% / 30y / 持有5 / N=5）。
  const N = 5
  const scenarioN: ScenarioData = { ...canonicalScenario, holdingPeriodYears: N }
  const sellNow = calculateSellNow(canonicalProperty, canonicalFinancial, scenarioN, null)
  const holdAndRent = calculateHoldAndRent(canonicalProperty, canonicalFinancial, scenarioN, null)
  const sellEW = sellEndWealth(sellNow, scenarioN.alternativeInvestmentReturn, N)
  const holdEW = holdEndWealth(holdAndRent, 'nominal', scenarioN.alternativeInvestmentReturn, N)
  const equityBasis = canonicalProperty.purchasePrice - canonicalFinancial.loanAmount // 200

  it('(c) 兩側 initialInvestment === equityBasis（買價 − L0 = 200）', () => {
    expect(equityBasis).toBe(200)
    expect(sellEW.initialInvestment).toBeCloseTo(200, 6)
    expect(holdEW.initialInvestment).toBeCloseTo(200, 6)
    // sellNow 的 initialInvestment 亦 === equityBasis（甲案：loanAmount = L0）
    expect(sellNow.initialInvestment).toBeCloseTo(equityBasis, 6)
  })

  it('(a) SELL 恆等式：sellEW.endWealth ≈ initialInvestment + sellNow.totalReturn（6 dp）', () => {
    expect(sellEW.endWealth).toBeCloseTo(sellEW.initialInvestment + sellNow.totalReturn, 6)
  })

  it('(b) HOLD V1 恆等式：holdEW.endWealth ≈ initialInvestment + holdAndRent.totalReturn（6 dp）', () => {
    expect(holdEW.endWealth).toBeCloseTo(holdEW.initialInvestment + holdAndRent.totalReturn, 6)
  })

  it('(d) SELL 可見分解行加總 == headline 期末財富（引擎自我恆等式 6 dp）', () => {
    // SELL headline = netProceeds × (1+alt/100)^N（引擎本質複利）
    expect(sellEW.endWealth).toBeCloseTo(
      sellNow.netProceeds * Math.pow(1 + scenarioN.alternativeInvestmentReturn / 100, N),
      6,
    )
    // 可見卡片分解：淨收入拆項加總 == netProceeds（to the cent）
    const reconstructedNetProceeds =
      sellNow.estimatedSellingPrice -
      sellNow.transactionCosts -
      sellNow.remainingLoan -
      sellNow.capitalGainsTax
    expect(reconstructedNetProceeds).toBeCloseTo(sellNow.netProceeds, 6)
    // 期末財富 breakdown 行（engine-sourced）value === sellEW.endWealth（6 dp）
    const result = calculateAnalysis(canonicalProperty, canonicalFinancial, scenarioN, null)
    const sellEwLine = result.sellNow.breakdown.lines.find((l) => l.id === 'sellNow.endWealth')!
    expect(sellEwLine.value).toBeCloseTo(sellEW.endWealth, 6)
  })

  it('(d) HOLD 可見分解行加總 == headline 期末財富（propertyNetAtN + 名目淨租金，6 dp）', () => {
    const propertyNetAtN =
      holdAndRent.futureSellingPrice -
      holdAndRent.futureTransactionCosts -
      holdAndRent.futureCapitalGainsTax -
      holdAndRent.remainingLoan
    const netRentalCF =
      holdAndRent.totalRentalIncome - holdAndRent.totalHoldingCosts - holdAndRent.totalInterestPaid
    expect(holdEW.endWealth).toBeCloseTo(propertyNetAtN + netRentalCF, 6)
    const result = calculateAnalysis(canonicalProperty, canonicalFinancial, scenarioN, null)
    const holdEwLine = result.holdAndRent.breakdown.lines.find((l) => l.id === 'hold.endWealth')!
    expect(holdEwLine.value).toBeCloseTo(holdEW.endWealth, 6)
  })

  it('(e) 差額 = holdEW − sellEW；winner === decideRecommendation(sellEW, holdEW, band)', () => {
    const diff = holdEW.endWealth - sellEW.endWealth
    const winner = decideRecommendation(sellEW, holdEW, NEUTRAL_BAND_WAN)
    if (diff > NEUTRAL_BAND_WAN) expect(winner).toBe('hold')
    else if (diff < -NEUTRAL_BAND_WAN) expect(winner).toBe('sell')
    else expect(winner).toBe('neutral')
    // calculateAnalysis 的 recommendation 與此 winner 一致。
    const result = calculateAnalysis(canonicalProperty, canonicalFinancial, scenarioN, null)
    expect(result.recommendation).toBe(winner)
  })

  it('(f) N 預設 5、range 1–30 邊界：N=1 與 N=30 引擎皆有限、winner 可判', () => {
    for (const n of [1, 30]) {
      const scen = { ...canonicalScenario, holdingPeriodYears: n }
      const s = calculateSellNow(canonicalProperty, canonicalFinancial, scen, null)
      const h = calculateHoldAndRent(canonicalProperty, canonicalFinancial, scen, null)
      const sEW = sellEndWealth(s, scen.alternativeInvestmentReturn, n)
      const hEW = holdEndWealth(h, 'nominal', scen.alternativeInvestmentReturn, n)
      expect(Number.isFinite(sEW.endWealth)).toBe(true)
      expect(Number.isFinite(hEW.endWealth)).toBe(true)
      // 恆等式在任一 N 皆成立（6 dp）
      expect(sEW.endWealth).toBeCloseTo(sEW.initialInvestment + s.totalReturn, 6)
      expect(hEW.endWealth).toBeCloseTo(hEW.initialInvestment + h.totalReturn, 6)
      const rec = decideRecommendation(sEW, hEW, NEUTRAL_BAND_WAN)
      expect(['sell', 'hold', 'neutral']).toContain(rec)
    }
  })
})

// ===========================================
// FEAT-003 — OUTPUT layer 3：綜合建議 = 財務贏家 + 紅燈非翻轉 WARNING（決策 #7）
// ===========================================
//
// buildRecommendationWithCaveat(sellEW, holdEW, light, band)：
//   - recommendation = decideRecommendation(sellEW, holdEW, band)（財務贏家；中性區間保留；非有限→neutral）
//   - 紅燈 + recommendation==='sell' → 附明確 WARNING（含「脫手不易」/「變現時間」/「折價風險」），
//     但**不翻轉** recommendation（仍 'sell'）。
//   - 黃燈 → 可選輕提醒 caveat（非 WARNING）。
//   - 中性 → 可柔性引用燈號。
//   - reason 同時引用財務差額與燈號。

describe('FEAT-003 layer-3 — 綜合建議 + 非翻轉紅燈 WARNING（決策 #7）', () => {
  const sell = (v: number) => ({ endWealth: v, initialInvestment: 200, cagr: 0 })

  it('財務贏家：diff > +band → hold；diff < −band → sell；|diff| ≤ band → neutral', () => {
    expect(buildRecommendationWithCaveat(sell(500), sell(520), 'green', NEUTRAL_BAND_WAN).recommendation).toBe('hold')
    expect(buildRecommendationWithCaveat(sell(500), sell(480), 'green', NEUTRAL_BAND_WAN).recommendation).toBe('sell')
    expect(buildRecommendationWithCaveat(sell(500), sell(505), 'green', NEUTRAL_BAND_WAN).recommendation).toBe('neutral')
  })

  it('非有限 endWealth → neutral（fail toward 不下強烈建議）', () => {
    expect(buildRecommendationWithCaveat(sell(NaN), sell(500), 'red', NEUTRAL_BAND_WAN).recommendation).toBe('neutral')
    expect(buildRecommendationWithCaveat(sell(500), sell(Infinity), 'red', NEUTRAL_BAND_WAN).recommendation).toBe('neutral')
  })

  it('recommendation==="sell" + 紅燈 → main 仍 "sell"（不翻轉）且 WARNING 存在', () => {
    // diff = 480 − 500 = −20 < −10 → sell。
    const out = buildRecommendationWithCaveat(sell(500), sell(480), 'red', NEUTRAL_BAND_WAN)
    expect(out.recommendation).toBe('sell') // 絕不翻轉
    expect(out.warning).not.toBeNull()
    expect(out.warning!).toMatch(/脫手不易|變現時間|折價風險/)
  })

  it('recommendation==="sell" + 綠燈 → 無 WARNING', () => {
    const out = buildRecommendationWithCaveat(sell(500), sell(480), 'green', NEUTRAL_BAND_WAN)
    expect(out.recommendation).toBe('sell')
    expect(out.warning).toBeNull()
  })

  it('紅燈但 recommendation==="hold" → 無 sell-WARNING（紅燈只在建議賣時加變現警語）', () => {
    // diff = 520 − 500 = +20 > +10 → hold。紅燈不該對 hold 加「脫手不易」WARNING。
    const out = buildRecommendationWithCaveat(sell(500), sell(520), 'red', NEUTRAL_BAND_WAN)
    expect(out.recommendation).toBe('hold')
    expect(out.warning).toBeNull()
  })

  it('黃燈 + sell → 無硬 WARNING，但有輕提醒 caveat', () => {
    const out = buildRecommendationWithCaveat(sell(500), sell(480), 'yellow', NEUTRAL_BAND_WAN)
    expect(out.recommendation).toBe('sell')
    expect(out.warning).toBeNull()
    expect(out.caveat).not.toBeNull()
  })

  it('reason 同時引用財務差額與燈號（決策 #7）', () => {
    const out = buildRecommendationWithCaveat(sell(500), sell(480), 'red', NEUTRAL_BAND_WAN)
    // 差額（金額）與燈號文字都在 reason 中。
    expect(out.reason).toMatch(/差額|萬/)
    expect(out.reason).toMatch(/流動性|燈號|紅|脫手/)
  })

  it('紅燈 never flips winner：掃描 sell/hold/neutral 三種財務結果，紅燈皆不改 recommendation', () => {
    const cases: Array<[number, 'sell' | 'hold' | 'neutral']> = [
      [480, 'sell'],
      [520, 'hold'],
      [505, 'neutral'],
    ]
    for (const [holdVal, expected] of cases) {
      const out = buildRecommendationWithCaveat(sell(500), sell(holdVal), 'red', NEUTRAL_BAND_WAN)
      expect(out.recommendation).toBe(expected)
    }
  })
})

// ===========================================================================
// 甲案（display-only 拆解）：純獲利 → 房價損益 + 收回已繳出去的房貸
//   - 誠實標籤，不改任何計算結果；
//   - 嚴格恆等式：priceGainLoss + equityRecovery === pureProfit（to the cent）；
//   - headline（totalReturn / 年化 / 期末財富）與拆解前 byte-identical；
//   - elapsedInterestPaid 由既有攤還純函數導出（memo），非杜撰。
// ===========================================================================
describe('甲案：現在出售「純獲利」誠實拆解（display-only，嚴格對帳）', () => {
  // 帶真實已持有年數（elapsedYearsOverride=5）的 fixture：剩餘貸款會攤還、
  // 故 equityRecovery（本金回收）與 elapsedInterestPaid 皆為正。
  const elapsedProperty: PropertyData = { ...canonicalProperty, purchasePrice: 1321 }
  const elapsedFinancial: FinancialData = {
    ...canonicalFinancial,
    loanAmount: 1000,
    loanInterestRate: 2.1,
    loanTerm: 21,
  }
  const elapsedScenario: ScenarioData = {
    ...canonicalScenario,
    holdingPeriodYears: 5,
    alternativeInvestmentReturn: 5,
    elapsedYearsOverride: 5,
    userExpectedSellingPrice: 1317.1 / 0.997, // 毛價，使折價後 ≈ 1317.1（對齊調查報告數字）
    liquidity: {
      discountPct: 0.3,
      discountFactor: 0.997,
      signalCount: 10,
      basisLabel: '測試',
    } as unknown as LiquidityResolved,
  }

  it('恆等式：房價損益 + 收回已繳出去的房貸 === 純獲利（canonical，到分）', () => {
    const r = calculateSellNow(canonicalProperty, canonicalFinancial, canonicalScenario, null)
    expect(r.priceGainLoss + r.equityRecovery).toBeCloseTo(r.pureProfit, 10)
  })

  it('恆等式：房價損益 + 收回已繳出去的房貸 === 純獲利（真實已持有 5 年，到分）', () => {
    const r = calculateSellNow(elapsedProperty, elapsedFinancial, elapsedScenario, null)
    expect(r.priceGainLoss + r.equityRecovery).toBeCloseTo(r.pureProfit, 10)
  })

  it('房價損益 = 預估售價 − 購入價（房子本身小虧的情境為負值）', () => {
    const r = calculateSellNow(elapsedProperty, elapsedFinancial, elapsedScenario, null)
    expect(r.priceGainLoss).toBeCloseTo(r.estimatedSellingPrice - elapsedProperty.purchasePrice, 10)
    // 售價 ≈ 1317.1 < 買價 1321 → 房價損益為負（小虧），與使用者直覺一致。
    expect(r.priceGainLoss).toBeLessThan(0)
  })

  it('收回已繳出去的房貸（equityRecovery）在有攤還時為正，且幾乎等於已還本金淨回收', () => {
    const r = calculateSellNow(elapsedProperty, elapsedFinancial, elapsedScenario, null)
    expect(r.equityRecovery).toBeGreaterThan(0)
    // 定義殘差：equityRecovery === pureProfit − priceGainLoss。
    expect(r.equityRecovery).toBeCloseTo(r.pureProfit - r.priceGainLoss, 10)
  })

  it('elapsedInterestPaid 由攤還導出（memo）：月付×已持有月數 − 已還本金；持有 5 年時 > 0', () => {
    const r = calculateSellNow(elapsedProperty, elapsedFinancial, elapsedScenario, null)
    const monthly = calculateMonthlyPayment(
      elapsedFinancial.loanAmount,
      elapsedFinancial.loanInterestRate,
      elapsedFinancial.loanTerm,
    )
    const principalRepaid = elapsedFinancial.loanAmount - r.remainingLoan
    const expectedInterest = monthly * 5 * 12 - principalRepaid
    expect(r.elapsedInterestPaid).toBeCloseTo(expectedInterest, 6)
    expect(r.elapsedInterestPaid).toBeGreaterThan(0)
  })

  it('canonical（holdingYears=0，無過去繳款）：elapsedInterestPaid === 0（不杜撰數字）', () => {
    const r = calculateSellNow(canonicalProperty, canonicalFinancial, canonicalScenario, null)
    expect(r.elapsedInterestPaid).toBe(0)
  })

  it('breakdown 含 priceGainLoss / equityRecovery 兩行，且 value == 結果欄位（anti-drift）', () => {
    const r = calculateSellNow(elapsedProperty, elapsedFinancial, elapsedScenario, null)
    const get = (id: string) => r.breakdown.lines.find((l) => l.id === id)!
    expect(get('sellNow.priceGainLoss').label).toBe('房價損益')
    expect(get('sellNow.priceGainLoss').value).toBeCloseTo(r.priceGainLoss, 10)
    expect(get('sellNow.equityRecovery').label).toBe('收回已繳出去的房貸')
    expect(get('sellNow.equityRecovery').value).toBeCloseTo(r.equityRecovery, 10)
    // memo：含「僅本金部分可回收；已繳利息…不會回收」誠實註記。
    expect(get('sellNow.equityRecovery').note).toMatch(/僅本金部分可回收/)
    expect(get('sellNow.equityRecovery').note).toMatch(/已繳利息/)
    // 兩行 value 加總 === 純獲利行 value（引擎層對帳）。
    expect(get('sellNow.priceGainLoss').value + get('sellNow.equityRecovery').value).toBeCloseTo(
      get('sellNow.pureProfit').value,
      10,
    )
  })

  it('REGRESSION：加入拆解後 headline 不變（totalReturn / 年化 / pureProfit / reinvestment byte-identical）', () => {
    // 以「拆解前的等價計算」重建 pureProfit（淨收入 − 初始投入），確認引擎 pureProfit 未被動到；
    // 並確認 totalReturn === pureProfit + reinvestmentReturn（原恆等式）。
    const r = calculateSellNow(elapsedProperty, elapsedFinancial, elapsedScenario, null)
    expect(r.pureProfit).toBeCloseTo(r.netProceeds - r.initialInvestment, 10)
    expect(r.totalReturn).toBeCloseTo(r.pureProfit + r.reinvestmentReturn, 10)
    // sellEndWealth 恆等式（初始投入 + 總報酬）不受拆解影響。
    const ew = sellEndWealth(r, elapsedScenario.alternativeInvestmentReturn, elapsedScenario.holdingPeriodYears)
    expect(ew.endWealth).toBeCloseTo(r.initialInvestment + r.totalReturn, 6)
  })
})
