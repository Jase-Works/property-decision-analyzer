/**
 * loanProgram.test.ts — 貸款方案模型（D2，design §4.5/§4.6）TDD 測試
 *
 * 驗證：
 *   1. LOAN_PROGRAM_PROFILES 4 方案的 §4.5 預設值 + 誠實標示
 *      （verified:false → 「待確認佔位值」；新青安 verified:true 引用財政部）。
 *   2. resolveLoan 的 LTV/利率/額度上限「真正驅動」兩路徑期末財富（FEAT-001 引擎）。
 *   3. 混合貸款（超出額度上限以一般貸款補足、本金加權利率）。
 *   4. 適用性回退（selfUseOnly 方案 + 非自用類型 → 回退一般貸款並示旗標）。
 *
 * 所有數值皆純邏輯推導；無 live underwriting API（design §5.1）。
 */
import { describe, it, expect } from 'vitest'
import {
  LOAN_PROGRAM_PROFILES,
  resolveLoan,
  resolveDownPaymentLoan,
} from './loanProgram'
import type { LoanProgram } from '../types'
import { HOUSE_TYPE_PROFILES } from './houseType'
import {
  calculateSellNow,
  calculateHoldAndRent,
  sellEndWealth,
  holdEndWealth,
} from './calculator'
import type {
  PropertyData,
  FinancialData,
  ScenarioData,
} from '../types'

// ===========================================
// 共用 fixture（對齊 design §2：purchasePrice 1321；N=5；股市 5%；房價 -2%）
// ===========================================

/** 使 calculateHoldingYears() === 0 的購入日（未來兩天 → clamp 0；與執行時刻無關）。 */
const ZERO_HOLDING_PURCHASE_DATE = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
  .toISOString()
  .slice(0, 10)

const PURCHASE_PRICE = 1321

const baseProperty: PropertyData = {
  propertyType: 'existing',
  city: '台北市',
  district: '大安區',
  area: 30,
  purchasePrice: PURCHASE_PRICE,
  purchaseDate: ZERO_HOLDING_PURCHASE_DATE,
}

const baseScenario: ScenarioData = {
  holdingPeriodYears: 5,
  priceGrowthRate: -2,
  rentGrowthRate: 0,
  inflationRate: 2,
  alternativeInvestmentReturn: 5,
}

/** 以 resolveLoan 推得的 loanAmount/blendedRate 組出 FinancialData。 */
function financialFromLoan(loanAmount: number, rate: number): FinancialData {
  return {
    loanAmount,
    loanInterestRate: rate,
    loanTerm: 20,
    monthlyManagementFee: 2250,
    annualPropertyTax: 0,
    annualLandTax: 0,
    annualInsurance: 0,
    expectedMonthlyRent: 15000,
    vacancyRate: 20,
  }
}

/** 以一組貸款參數跑完整引擎，回傳兩路徑期末財富。 */
function endWealthsFromLoan(loanAmount: number, rate: number) {
  const financial = financialFromLoan(loanAmount, rate)
  const sellNow = calculateSellNow(baseProperty, financial, baseScenario, null)
  const holdAndRent = calculateHoldAndRent(baseProperty, financial, baseScenario, null)
  const sellEW = sellEndWealth(
    sellNow,
    baseScenario.alternativeInvestmentReturn,
    baseScenario.holdingPeriodYears,
  )
  const holdEW = holdEndWealth(
    holdAndRent,
    'nominal',
    baseScenario.alternativeInvestmentReturn,
    baseScenario.holdingPeriodYears,
  )
  return { sellNow, holdAndRent, sellEW, holdEW }
}

// ===========================================
// RED-1：方案 profile 表 + 誠實標示
// ===========================================

describe('LOAN-PROGRAM — profiles & honest sourcing（design §4.5）', () => {
  const PROGRAMS: LoanProgram[] = ['一般貸款', '新青安', '軍公教築巢', '自購住宅利息補貼']

  it('LOAN_PROGRAM_PROFILES 含 4 個方案（key 逐字相符）', () => {
    expect(Object.keys(LOAN_PROGRAM_PROFILES).sort()).toEqual([...PROGRAMS].sort())
  })

  it('一般貸款：LTV70 / 2.2% / cap Infinity / verified false / selfUseOnly false', () => {
    const p = LOAN_PROGRAM_PROFILES['一般貸款']
    expect(p.program).toBe('一般貸款')
    expect(p.defaultLtvPct).toBe(70)
    expect(p.defaultRatePct).toBe(2.2)
    expect(p.loanCapWan).toBe(Infinity)
    expect(p.verified).toBe(false)
    expect(p.selfUseOnly).toBe(false)
  })

  it('新青安：LTV80 / 1.775% / cap1000 / verified true / selfUseOnly true，note 引用財政部', () => {
    const p = LOAN_PROGRAM_PROFILES['新青安']
    expect(p.defaultLtvPct).toBe(80)
    expect(p.defaultRatePct).toBe(1.775)
    expect(p.loanCapWan).toBe(1000)
    expect(p.verified).toBe(true)
    expect(p.selfUseOnly).toBe(true)
    expect(p.source).toContain('財政部')
    expect(p.note).toContain('財政部')
  })

  it('軍公教築巢：LTV85 / 2.185% / cap500 / verified false / selfUseOnly true', () => {
    const p = LOAN_PROGRAM_PROFILES['軍公教築巢']
    expect(p.defaultLtvPct).toBe(85)
    expect(p.defaultRatePct).toBe(2.185)
    expect(p.loanCapWan).toBe(500)
    expect(p.verified).toBe(false)
    expect(p.selfUseOnly).toBe(true)
  })

  it('自購住宅利息補貼：LTV80 / 1.9% / cap250 / verified false / selfUseOnly true', () => {
    const p = LOAN_PROGRAM_PROFILES['自購住宅利息補貼']
    expect(p.defaultLtvPct).toBe(80)
    expect(p.defaultRatePct).toBe(1.9)
    expect(p.loanCapWan).toBe(250)
    expect(p.verified).toBe(false)
    expect(p.selfUseOnly).toBe(true)
  })

  it('verified:false 的方案 note 皆含「待確認佔位值」；verified:true 的新青安不需掛該旗標', () => {
    for (const key of PROGRAMS) {
      const p = LOAN_PROGRAM_PROFILES[key]
      if (!p.verified) {
        expect(p.note).toContain('待確認佔位值')
      }
    }
    // 新青安 verified:true，note 不應掛「待確認佔位值」（可查證）
    expect(LOAN_PROGRAM_PROFILES['新青安'].note).not.toContain('待確認佔位值')
  })

  it('每個方案 note / source 皆非空（誠實標示必備）', () => {
    for (const key of PROGRAMS) {
      const p = LOAN_PROGRAM_PROFILES[key]
      expect(p.note.length).toBeGreaterThan(0)
      expect(p.source.length).toBeGreaterThan(0)
    }
  })
})

// ===========================================
// RED-2：LTV / 利率 真正驅動兩路徑期末財富
// ===========================================

describe('LOAN-PROGRAM — LTV/rate/cap drive the model（design §4.6）', () => {
  it('resolveLoan 回傳 {loanAmount, blendedRate, initialInvestment, appliedProgram, applicabilityReverted}', () => {
    const r = resolveLoan(PURCHASE_PRICE, '一般貸款')
    expect(r).toHaveProperty('loanAmount')
    expect(r).toHaveProperty('blendedRate')
    expect(r).toHaveProperty('initialInvestment')
    expect(r).toHaveProperty('appliedProgram')
    expect(r).toHaveProperty('applicabilityReverted')
    // 一般貸款 cap=Infinity → loanAmount = 1321 × 70% = 924.7；initial = 1321 − 924.7
    expect(r.loanAmount).toBeCloseTo(PURCHASE_PRICE * 0.7, 6)
    expect(r.blendedRate).toBeCloseTo(2.2, 6)
    expect(r.initialInvestment).toBeCloseTo(PURCHASE_PRICE - PURCHASE_PRICE * 0.7, 6)
    expect(r.appliedProgram).toBe('一般貸款')
    expect(r.applicabilityReverted).toBe(false)
  })

  it('LTV 70→80（cap 不綁定）→ loanAmount 上升、initialInvestment 下降，且兩路徑期末財富都連動', () => {
    // cap 設為 Infinity 使 LTV 單獨驅動（排除混合貸款影響）
    const low = resolveLoan(PURCHASE_PRICE, '一般貸款', { ltvPct: 70, cap: Infinity })
    const high = resolveLoan(PURCHASE_PRICE, '一般貸款', { ltvPct: 80, cap: Infinity })

    expect(high.loanAmount).toBeGreaterThan(low.loanAmount)
    expect(high.initialInvestment).toBeLessThan(low.initialInvestment)
    expect(high.initialInvestment).toBeCloseTo(PURCHASE_PRICE - high.loanAmount, 6)

    const ewLow = endWealthsFromLoan(low.loanAmount, low.blendedRate)
    const ewHigh = endWealthsFromLoan(high.loanAmount, high.blendedRate)

    // 兩路徑期末財富都必須因 LTV 改變而「動」（連動證明）
    expect(ewHigh.sellEW.endWealth).not.toBeCloseTo(ewLow.sellEW.endWealth, 2)
    expect(ewHigh.holdEW.endWealth).not.toBeCloseTo(ewLow.holdEW.endWealth, 2)
  })

  it('利率改變 → 月供/剩餘本金/累計利息 → HOLD 期末財富動、SELL 未來清償貸款動', () => {
    // 固定 loanAmount（同一 LTV），只改利率
    const loanAmount = PURCHASE_PRICE * 0.7
    const lowRate = endWealthsFromLoan(loanAmount, 1.5)
    const highRate = endWealthsFromLoan(loanAmount, 3.5)

    // HOLD：利率↑ → 累計利息↑ → 期末財富應改變
    expect(highRate.holdEW.endWealth).not.toBeCloseTo(lowRate.holdEW.endWealth, 2)
    expect(highRate.holdAndRent.totalInterestPaid).toBeGreaterThan(
      lowRate.holdAndRent.totalInterestPaid,
    )
    // 利率↑ → 攤還後 N 年剩餘本金（清償貸款）↑（SELL 清償貸款同一攤還公式驅動）。
    // 註：本 fixture currentHoldingYears=0，故「現在出售」的 sellNow.remainingLoan
    // （elapsedYears=0）本就等於全額 loanAmount、不隨利率變；利率對「清償貸款」的
    // 連動體現在有攤還時間的剩餘本金上，故以 HOLD 的 N 年後 remainingLoan 驗證。
    expect(highRate.holdAndRent.remainingLoan).toBeGreaterThan(
      lowRate.holdAndRent.remainingLoan,
    )
  })

  it('overrides（ltv/rate/cap）可覆寫預設並驅動模型', () => {
    const def = resolveLoan(PURCHASE_PRICE, '新青安') // LTV80/1.775/cap1000
    const overridden = resolveLoan(PURCHASE_PRICE, '新青安', {
      ltvPct: 60,
      ratePct: 2.5,
      cap: Infinity,
    })
    expect(overridden.loanAmount).toBeCloseTo(PURCHASE_PRICE * 0.6, 6)
    expect(overridden.blendedRate).toBeCloseTo(2.5, 6)
    expect(overridden.loanAmount).not.toBeCloseTo(def.loanAmount, 2)
  })
})

// ===========================================
// RED-3：額度上限 / 混合貸款 + 適用性回退
// ===========================================

describe('LOAN-PROGRAM — cap overflow blends at 一般貸款（design §4.6）', () => {
  it('需求貸款 ≤ 額度上限 → cap 不綁定、blendedRate = 方案利率', () => {
    // 新青安 LTV80 → 需求 = 1321×80% = 1056.8 > cap1000 → 綁定；
    // 用較低 LTV 使需求 ≤ cap：LTV70 → 924.7 ≤ 1000
    const r = resolveLoan(PURCHASE_PRICE, '新青安', { ltvPct: 70 })
    expect(r.loanAmount).toBeCloseTo(PURCHASE_PRICE * 0.7, 6)
    expect(r.blendedRate).toBeCloseTo(1.775, 6)
  })

  it('需求貸款 > 額度上限 → 超出以一般貸款補足，blendedRate 為本金加權', () => {
    // 新青安 LTV80：baseLoanable = 1321×80% = 1056.8 > cap 1000
    const r = resolveLoan(PURCHASE_PRICE, '新青安') // LTV80/1.775/cap1000, selfUseOnly 但不帶房型 → 不回退
    const general = LOAN_PROGRAM_PROFILES['一般貸款']
    const baseLoanable = PURCHASE_PRICE * 0.8 // 1056.8
    const cap = 1000
    const excessWanted = baseLoanable - cap // 56.8
    const excessCapByGeneral = PURCHASE_PRICE * (general.defaultLtvPct / 100) - cap // 924.7 - 1000 < 0 → clamp 0

    const expectedExcess = Math.max(0, Math.min(excessWanted, excessCapByGeneral))
    const expectedLoan = cap + expectedExcess
    const expectedBlended =
      (cap * 1.775 + expectedExcess * general.defaultRatePct) / expectedLoan

    expect(r.loanAmount).toBeCloseTo(expectedLoan, 6)
    expect(r.blendedRate).toBeCloseTo(expectedBlended, 6)
    expect(r.initialInvestment).toBeCloseTo(PURCHASE_PRICE - expectedLoan, 6)
  })

  it('混合貸款（一般 LTV 高於 cap/price 比例時真有超額）→ 加權利率介於兩利率之間', () => {
    // 用 override 製造真實混合：方案 LTV90 / rate1.0 / cap500，一般 LTV70/2.2
    // baseLoanable = 1321×90% = 1188.9 > cap500；一般可補足上限 = 1321×70% = 924.7 > 500
    // excessWanted = 688.9；excessCapByGeneral = 924.7 − 500 = 424.7 → excess = 424.7
    const r = resolveLoan(PURCHASE_PRICE, '一般貸款', {
      ltvPct: 90,
      ratePct: 1.0,
      cap: 500,
    })
    const cap = 500
    const excessWanted = PURCHASE_PRICE * 0.9 - cap
    const excessByGeneral = PURCHASE_PRICE * 0.7 - cap
    const excess = Math.max(0, Math.min(excessWanted, excessByGeneral))
    const loan = cap + excess
    const blended = (cap * 1.0 + excess * 2.2) / loan
    expect(r.loanAmount).toBeCloseTo(loan, 6)
    expect(r.blendedRate).toBeCloseTo(blended, 6)
    // 加權利率必介於方案利率(1.0)與一般利率(2.2)之間
    expect(r.blendedRate).toBeGreaterThan(1.0)
    expect(r.blendedRate).toBeLessThan(2.2)
  })
})

describe('LOAN-PROGRAM — applicability revert（design §4.6 AC-005.7）', () => {
  it('selfUseOnly 方案（新青安）+ 非自用類型（商業用）→ 回退一般貸款參數並示旗標', () => {
    const commercial = HOUSE_TYPE_PROFILES['商業用'] // isSelfUseOnly false
    const r = resolveLoan(PURCHASE_PRICE, '新青安', undefined, commercial)
    const general = LOAN_PROGRAM_PROFILES['一般貸款']

    expect(r.applicabilityReverted).toBe(true)
    expect(r.appliedProgram).toBe('一般貸款')
    // 回退後用一般貸款 LTV70/2.2/cap∞ → loanAmount = 1321×70%
    expect(r.loanAmount).toBeCloseTo(PURCHASE_PRICE * (general.defaultLtvPct / 100), 6)
    expect(r.blendedRate).toBeCloseTo(general.defaultRatePct, 6)
  })

  it('selfUseOnly 方案（新青安）+ 自用類型（住家用）→ 不回退，沿用方案參數', () => {
    const residential = HOUSE_TYPE_PROFILES['住家用'] // isSelfUseOnly true
    const r = resolveLoan(PURCHASE_PRICE, '新青安', undefined, residential)
    expect(r.applicabilityReverted).toBe(false)
    expect(r.appliedProgram).toBe('新青安')
  })

  it('非 selfUseOnly 方案（一般貸款）+ 任何類型 → 不回退', () => {
    const commercial = HOUSE_TYPE_PROFILES['商業用']
    const r = resolveLoan(PURCHASE_PRICE, '一般貸款', undefined, commercial)
    expect(r.applicabilityReverted).toBe(false)
    expect(r.appliedProgram).toBe('一般貸款')
  })

  it('適用性回退後，兩路徑期末財富 == 直接用一般貸款的結果（連動一致性）', () => {
    const commercial = HOUSE_TYPE_PROFILES['商業用']
    const reverted = resolveLoan(PURCHASE_PRICE, '新青安', undefined, commercial)
    const direct = resolveLoan(PURCHASE_PRICE, '一般貸款', undefined, commercial)

    const ewReverted = endWealthsFromLoan(reverted.loanAmount, reverted.blendedRate)
    const ewDirect = endWealthsFromLoan(direct.loanAmount, direct.blendedRate)
    expect(ewReverted.sellEW.endWealth).toBeCloseTo(ewDirect.sellEW.endWealth, 6)
    expect(ewReverted.holdEW.endWealth).toBeCloseTo(ewDirect.holdEW.endWealth, 6)
  })
})

// ===========================================
// Part A — 鑑價基準誠實化（design §5 / §12.1 T-A1..T-A5）
// ===========================================

describe('LOAN-PROGRAM — 鑑價比例 floor（Part A；design §5/§12.1）', () => {
  // --- T-A1：引擎層嚴格 no-op（to-the-cent 權威證明；AC-0 / MEDIUM-2） ---
  it('T-A1 exact no-op：appraisalRatioPct=100 ≡ 未傳（嚴格相等 toBe）', () => {
    const a = resolveLoan(1500, '一般貸款', {})
    const b = resolveLoan(1500, '一般貸款', { appraisalRatioPct: 100 })
    expect(b.loanAmount).toBe(a.loanAmount) // 嚴格，非 toBeCloseTo
    expect(b.initialInvestment).toBe(a.initialInvestment)
    expect(b.blendedRate).toBe(a.blendedRate)
  })

  it('T-A1 exact no-op（blend 路徑）：新青安高價觸發混合貸款時仍嚴格 no-op', () => {
    // 新青安 LTV80 / cap1000；高價 1600 → baseLoanable 1280 > cap → blend 路徑
    const a = resolveLoan(1600, '新青安', {})
    const b = resolveLoan(1600, '新青安', { appraisalRatioPct: 100 })
    expect(b.loanAmount).toBe(a.loanAmount)
    expect(b.initialInvestment).toBe(a.initialInvestment)
    expect(b.blendedRate).toBe(a.blendedRate)
  })

  // --- T-A2：floor 生效（AC-A2） ---
  it('T-A2 floor：appraisalRatioPct=80、一般貸款 LTV70 → loanBase=price×0.8、loanAmount=loanBase×0.7、頭期款上升', () => {
    const r100 = resolveLoan(PURCHASE_PRICE, '一般貸款', { appraisalRatioPct: 100 })
    const r80 = resolveLoan(PURCHASE_PRICE, '一般貸款', { appraisalRatioPct: 80 })
    const expectedBase = PURCHASE_PRICE * 0.8
    expect(r80.loanBase).toBeCloseTo(expectedBase, 6)
    expect(r80.appraisalValue).toBeCloseTo(expectedBase, 6)
    expect(r80.loanAmount).toBeCloseTo(expectedBase * 0.7, 6)
    expect(r80.appraisalBinding).toBe(true)
    expect(r80.appraisalRatioPct).toBe(80)
    // 頭期款 = price − loanAmount 上升（因 loanAmount 下降）
    expect(r80.initialInvestment).toBeGreaterThan(r100.initialInvestment)
    expect(r80.initialInvestment).toBeCloseTo(PURCHASE_PRICE - r80.loanAmount, 6)
  })

  // --- T-A3：cap/blend 仍套用於 floor 後基準（AC-A2） ---
  it('T-A3 cap/blend：新青安 cap1000 + 高價 + ratio<100 → cap 綁定於 floored baseLoanable、general 補足用 loanBase', () => {
    const price = 1600
    const ratio = 90
    const r = resolveLoan(price, '新青安', { appraisalRatioPct: ratio })
    const loanBase = Math.min((price * ratio) / 100, price) // 1440
    const baseLoanable = (loanBase * 80) / 100 // 1152 > cap1000 → blend
    expect(r.appraisalBinding).toBe(true)
    expect(r.loanBase).toBeCloseTo(loanBase, 6)
    expect(baseLoanable).toBeGreaterThan(1000) // 確認此 fixture 真的觸發 cap
    // general 補足以 loanBase（非 price）：excessCapByGeneral = loanBase×70% − cap
    const general = LOAN_PROGRAM_PROFILES['一般貸款']
    const cap = 1000
    const excessWanted = baseLoanable - cap
    const excessCapByGeneral = (loanBase * general.defaultLtvPct) / 100 - cap
    const excess = Math.max(0, Math.min(excessWanted, excessCapByGeneral))
    const expectedLoan = cap + excess
    expect(r.loanAmount).toBeCloseTo(expectedLoan, 6)
  })

  // --- T-A4：適用性回退不受鑑價影響，floor 套在回退後一般貸款基準上 ---
  it('T-A4 revert：selfUseOnly 方案 + 非自用類型 + ratio<100 → 仍回退，floor 套在一般貸款基準', () => {
    const commercial = HOUSE_TYPE_PROFILES['商業用']
    const r = resolveLoan(PURCHASE_PRICE, '新青安', { appraisalRatioPct: 80 }, commercial)
    expect(r.applicabilityReverted).toBe(true)
    expect(r.appliedProgram).toBe('一般貸款')
    // 回退後一般貸款 LTV70；floor 80% → loanBase = price×0.8
    const loanBase = PURCHASE_PRICE * 0.8
    expect(r.loanBase).toBeCloseTo(loanBase, 6)
    expect(r.loanAmount).toBeCloseTo(loanBase * 0.7, 6)
    expect(r.appraisalBinding).toBe(true)
  })

  // --- T-A5：守衛（明確值映射；AC-A4） ---
  it('T-A5 guard：NaN / undefined → 視為 100（嚴格等於未傳）', () => {
    const base = resolveLoan(PURCHASE_PRICE, '一般貸款', {})
    const nan = resolveLoan(PURCHASE_PRICE, '一般貸款', { appraisalRatioPct: NaN })
    const undef = resolveLoan(PURCHASE_PRICE, '一般貸款', { appraisalRatioPct: undefined })
    for (const r of [nan, undef]) {
      expect(r.loanAmount).toBe(base.loanAmount)
      expect(r.initialInvestment).toBe(base.initialInvestment)
      expect(r.blendedRate).toBe(base.blendedRate)
      expect(r.appraisalRatioPct).toBe(100)
      expect(r.appraisalBinding).toBe(false)
    }
  })

  it('T-A5 guard：≤0（含負）→ clamp 0 → 借 0、頭期款嚴格等於成交價、利率有限', () => {
    for (const ratio of [-5, 0]) {
      const r = resolveLoan(PURCHASE_PRICE, '一般貸款', { appraisalRatioPct: ratio })
      expect(r.loanAmount).toBe(0)
      expect(r.initialInvestment).toBe(PURCHASE_PRICE) // 嚴格等於
      expect(Number.isFinite(r.blendedRate)).toBe(true)
      expect(r.appraisalRatioPct).toBe(0)
    }
  })

  it('T-A5 guard：極小比例 0.0001 → 無 NaN/Infinity、loanAmount≥0、頭期款≤成交價', () => {
    const r = resolveLoan(PURCHASE_PRICE, '一般貸款', { appraisalRatioPct: 0.0001 })
    expect(Number.isFinite(r.loanAmount)).toBe(true)
    expect(Number.isFinite(r.initialInvestment)).toBe(true)
    expect(Number.isFinite(r.blendedRate)).toBe(true)
    expect(r.loanAmount).toBeGreaterThanOrEqual(0)
    expect(r.initialInvestment).toBeLessThanOrEqual(PURCHASE_PRICE)
  })

  it('T-A5 guard：>100 → clamp 100（等同 no-op）', () => {
    const base = resolveLoan(PURCHASE_PRICE, '一般貸款', {})
    const over = resolveLoan(PURCHASE_PRICE, '一般貸款', { appraisalRatioPct: 150 })
    expect(over.loanAmount).toBe(base.loanAmount)
    expect(over.appraisalRatioPct).toBe(100)
    expect(over.appraisalBinding).toBe(false)
  })
})

// ===========================================
// DOWN-PAYMENT — resolveDownPaymentLoan（design §4；頭期款第三輸入模式）
// ===========================================
//
// 核心：loan = 買價 − 頭期款，cap 於銀行上限 bankMax（= resolveLoan(...).loanAmount，
// 重用既有 baseLoanable/cap/回退邏輯，不重算天花板）。oracle 取自 design §12/§13。
// 多數 bankMax 由 LIVE resolveLoan 呼叫推得（NFR-3：單一真實來源 end-to-end）。
describe('DOWN-PAYMENT — resolveDownPaymentLoan（design §4）', () => {
  // T-DP1（AC-1，嚴格 default-mode 回歸）：加入新 helper 不得擾動 resolveLoan 到分。
  it('T-DP1 嚴格回歸：resolveLoan(1321,一般貸款,{ltv70,鑑價100}).loanAmount toBe 924.7（不受新 helper 影響）', () => {
    expect(
      resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount,
    ).toBe(924.7)
  })

  // T-DP2（AC-2，cap path，LIVE resolveLoan）：頭期款 200 < 最低下限 → cap + 提示。
  it('T-DP2 cap path（LIVE bankMax）：頭期款 200 → loan 924.7、頭期款 396.3、capped、wantLoan 1121、minDown 396.3', () => {
    const bankMax = resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount
    expect(bankMax).toBe(924.7)
    const r = resolveDownPaymentLoan(1321, 200, bankMax)
    expect(r.loanAmount).toBe(924.7)
    // downPayment / minDownPayment 由 price − loanAmount / price − max 相減得出，
    // IEEE754 相減有尾差（1321 − 924.7 = 396.29999…）；沿用檔內既有「相減值用 toBeCloseTo(…,6)」慣例
    // （見 T-* initialInvestment）。helper 回傳 unrounded 值（design §4.2：rounding 僅 display）。
    expect(r.downPayment).toBeCloseTo(396.3, 6)
    expect(r.capped).toBe(true)
    expect(r.wantLoan).toBe(1121)
    expect(r.minDownPayment).toBeCloseTo(396.3, 6)
  })

  // T-DP3（AC-3，at/below max）：頭期款 500 → wantLoan 821 ≤ 924.7 → 不 cap。
  it('T-DP3 at/below max（LIVE bankMax）：頭期款 500 → loan 821、頭期款 500、!capped、minDown 396.3', () => {
    const bankMax = resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount
    const r = resolveDownPaymentLoan(1321, 500, bankMax)
    expect(r.loanAmount).toBe(821)
    expect(r.downPayment).toBe(500)
    expect(r.capped).toBe(false)
    expect(r.minDownPayment).toBeCloseTo(396.3, 6) // 相減尾差；見 T-DP2 註解
  })

  // T-DP4（AC-4，≥ 買價）：頭期款 ≥ 買價 → loan 0、頭期款 = 買價、!capped。
  it('T-DP4 頭期款 ≥ 買價 → loan 0、頭期款 1321、!capped（= 與 > 兩種）', () => {
    for (const dp of [1321, 2000]) {
      const r = resolveDownPaymentLoan(1321, dp, 924.7)
      expect(r.loanAmount).toBe(0)
      expect(r.downPayment).toBe(1321)
      expect(r.capped).toBe(false)
    }
  })

  // T-DP5（AC-5，0/neg/NaN，bankMax ≤ price）：皆視為 0-down → 借 bankMax、capped、全欄有限。
  it('T-DP5 0/負/NaN（bankMax ≤ price）→ loan 924.7（借滿上限）、capped、頭期款 396.3、minDown 396.3、全欄有限', () => {
    for (const dp of [0, -5, NaN]) {
      const r = resolveDownPaymentLoan(1321, dp, 924.7)
      expect(r.loanAmount).toBe(924.7)
      expect(r.capped).toBe(true)
      expect(r.downPayment).toBeCloseTo(396.3, 6) // 相減尾差；見 T-DP2 註解
      expect(r.minDownPayment).toBeCloseTo(396.3, 6)
      for (const v of [r.loanAmount, r.downPayment, r.bankMax, r.wantLoan, r.minDownPayment]) {
        expect(Number.isFinite(v)).toBe(true)
      }
    }
  })

  // T-DP5b（AC-5b，HIGH-1 guard，bankMax > price）：min(wantLoan, max) 必須 clamp 到 price，非化簡為 max。
  it('T-DP5b bankMax > price（LTV override >100）：resolveDownPaymentLoan(1000,0,1200) → loan 1000（非 1200）、頭期款 0、!capped、minDown 0', () => {
    const r = resolveDownPaymentLoan(1000, 0, 1200)
    expect(r.loanAmount).toBe(1000)
    expect(r.downPayment).toBe(0)
    expect(r.capped).toBe(false)
    expect(r.minDownPayment).toBe(0)
  })

  // T-DP6（AC-6，bankMax 0）：鑑價比例 0 → bankMax 0 → loan 0、minDown = 買價。
  it('T-DP6 bankMax = 0：任何頭期款 → loan 0、minDown 1321、全欄有限', () => {
    const r = resolveDownPaymentLoan(1321, 500, 0)
    expect(r.loanAmount).toBe(0)
    expect(r.minDownPayment).toBe(1321)
    for (const v of [r.loanAmount, r.downPayment, r.bankMax, r.wantLoan, r.minDownPayment]) {
      expect(Number.isFinite(v)).toBe(true)
    }
  })

  // T-DP7（AC-7，鑑價 interaction，LIVE resolveLoan）：降低鑑價 → bankMax 降 → 同一頭期款 capped 由 false→true、minDown 上升。
  it('T-DP7 鑑價 interaction（LIVE）：鑑價 100 vs 80 → 同頭期款 450 的 capped flip、minDown 上升', () => {
    const bmHi = resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount
    const bmLo = resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 80 }).loanAmount
    expect(bmLo).toBeLessThan(bmHi)
    const rHi = resolveDownPaymentLoan(1321, 450, bmHi)
    const rLo = resolveDownPaymentLoan(1321, 450, bmLo)
    expect(rHi.capped).toBe(false)
    expect(rLo.capped).toBe(true)
    expect(rLo.minDownPayment).toBeGreaterThan(rHi.minDownPayment)
  })

  // T-DP8（AC-8，兩路徑期末財富皆連動）：不同頭期款 → 不同 loanAmount → 兩路徑 end-wealth 皆不同。
  it('T-DP8 兩路徑期末財富皆連動：頭期款 200 vs 600 → sellEW/holdEW 皆不同', () => {
    const bankMax = resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount
    const rate = resolveLoan(1321, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).blendedRate
    const loanA = resolveDownPaymentLoan(1321, 200, bankMax).loanAmount
    const loanB = resolveDownPaymentLoan(1321, 600, bankMax).loanAmount
    expect(loanA).not.toBeCloseTo(loanB, 1)
    const a = endWealthsFromLoan(loanA, rate)
    const b = endWealthsFromLoan(loanB, rate)
    expect(a.sellEW.endWealth).not.toBeCloseTo(b.sellEW.endWealth, 1)
    expect(a.holdEW.endWealth).not.toBeCloseTo(b.holdEW.endWealth, 1)
  })
})
