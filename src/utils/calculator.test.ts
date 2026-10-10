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

import { describe, it, expect } from 'vitest'
import {
  calculateMonthlyPayment,
  calculateRemainingPrincipal,
  calculateHoldAndRent,
  calculateSellNow,
  calculateBreakEvenYears,
  generateYearlyProjections,
  sellNowTrajectory,
} from './calculator'
import type {
  PropertyData,
  FinancialData,
  ScenarioData,
  MarketData,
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
  inflationRate: 2, // %（本情境未直接使用）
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
  it('holdingYears=0（canonical 購入日為未來 → 實際持有 0 年）：annualizedReturn sentinel', () => {
    // canonicalProperty.purchaseDate 設為未來，calculateHoldingYears clamp 到 0，
    // 年化以實際持有年數為基準 → years=0 → sentinel。
    const r = calculateSellNow(
      canonicalProperty,
      canonicalFinancial,
      canonicalScenario,
      canonicalMarketData,
    )
    expect(Number.isNaN(r.annualizedReturn)).toBe(true)
    expect(r.annualizedReturn).not.toBe(Infinity)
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
