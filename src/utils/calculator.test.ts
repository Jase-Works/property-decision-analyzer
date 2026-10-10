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
