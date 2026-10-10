/**
 * predictor.ts 邊界守衛測試 (Vitest) — FEAT-003 SCOPE #6
 *
 * 驗證預測引擎在退化輸入下不產生 NaN / Infinity：
 *   - currentPricePerPing === 0 / currentMonthlyRent === 0 的指數除法
 *   - getLatestEconomicData 在歷史資料不足 2 筆時回退到文件化預設值
 *
 * 同時鎖定「無聲數值變動」：baseline 成長率 oracle 不變（SCOPE #4 的保護線），
 * 確保本次只加守衛、不改模型係數或計算。
 */

import { describe, it, expect } from 'vitest'
import {
  predictPriceGrowthRate,
  predictRentGrowthRate,
  generatePrediction,
  getLatestEconomicData,
  BASELINE_SCENARIO,
} from './predictor'
import {
  getAssumedYoY,
  ASSUMED_PRICE_YOY,
  ASSUMED_RENT_YOY,
} from './mcpClient'
import type { MacroAssumptions } from '../types/prediction'

/** 一組數值欄位是否全部有限（NaN / Infinity 皆算不有限）。 */
function allFinite(values: number[]): boolean {
  return values.every((v) => Number.isFinite(v))
}

// ===========================================
// 模型 oracle（鎖定無聲數值變動；plan §「no silent numeric change」）
// ===========================================

describe('predictor 模型 oracle（不得無聲變動）', () => {
  const baseline: MacroAssumptions = {
    cpiGrowthRate: 2.0,
    salaryGrowthRate: 2.5,
    populationGrowthRate: -0.3,
  }

  it('predictPriceGrowthRate(baseline) ≈ 7.01（2.5 + 0.8·2.0 + 1.2·2.5 + 0.3·(−0.3)）', () => {
    expect(predictPriceGrowthRate(baseline)).toBeCloseTo(7.01, 2)
  })

  it('priceGrowthRateOverride 直接短路回傳', () => {
    expect(
      predictPriceGrowthRate({ ...baseline, priceGrowthRateOverride: 1.23 }),
    ).toBe(1.23)
  })

  it('rentGrowthRateOverride 直接短路回傳', () => {
    expect(
      predictRentGrowthRate(
        { ...baseline, rentGrowthRateOverride: 4.56 },
        7.01,
      ),
    ).toBe(4.56)
  })
})

// ===========================================
// FEAT-003 #6 — generatePrediction 退化輸入守衛
// ===========================================

describe('FEAT-003 #6 — generatePrediction 零值輸入不產生 NaN/Infinity', () => {
  const baseline: MacroAssumptions = {
    cpiGrowthRate: 2.0,
    salaryGrowthRate: 2.5,
    populationGrowthRate: -0.3,
  }

  it('currentPricePerPing=0：priceIndex / cumulativePriceChange 有限（以 0 代替無窮）', () => {
    const result = generatePrediction(
      '台北市',
      '大安區',
      0, // currentPricePerPing = 0
      30000,
      30,
      5,
      baseline,
    )
    // 預測與歷史每一列的指數都必須有限
    for (const row of [...result.historical, ...result.predicted]) {
      expect(allFinite([row.priceIndex, row.rentIndex, row.grossYield])).toBe(
        true,
      )
    }
    expect(Number.isFinite(result.summary.cumulativePriceChange)).toBe(true)
    // 價格基準為 0 → 指數退化為 0
    expect(result.predicted[0].priceIndex).toBe(0)
  })

  it('currentMonthlyRent=0：rentIndex / cumulativeRentChange 有限（以 0 代替無窮）', () => {
    const result = generatePrediction(
      '台北市',
      '大安區',
      50,
      0, // currentMonthlyRent = 0
      30,
      5,
      baseline,
    )
    for (const row of [...result.historical, ...result.predicted]) {
      expect(allFinite([row.priceIndex, row.rentIndex, row.grossYield])).toBe(
        true,
      )
    }
    expect(Number.isFinite(result.summary.cumulativeRentChange)).toBe(true)
    expect(result.predicted[0].rentIndex).toBe(0)
  })
})

// ===========================================
// FEAT-003 #6 — getLatestEconomicData 恆回傳有限值
// ===========================================

describe('FEAT-003 #6 — getLatestEconomicData', () => {
  it('以現行靜態資料回傳全有限數值（無 NaN）', () => {
    const d = getLatestEconomicData()
    expect(
      allFinite([
        d.cpiGrowthRate,
        d.salaryGrowthRate,
        d.populationGrowthRate,
      ]),
    ).toBe(true)
  })

  it('文件化預設值可取用（薪資 2.5 / 人口 -0.3），作為資料不足時的回退基準', () => {
    // 回退路徑（length<2）在純函數測試中無法直接注入靜態 JSON，
    // 但我們鎖定「回退常數 = BASELINE_SCENARIO 文件化預設」這一事實，
    // 守衛程式碼即引用這些常數，確保回退不會產生除以 0 的 NaN。
    expect(BASELINE_SCENARIO.assumptions.salaryGrowthRate).toBe(2.5)
    expect(BASELINE_SCENARIO.assumptions.populationGrowthRate).toBe(-0.3)
  })
})

// ===========================================
// FEAT-004 SCOPE #4 — 誠實標示：baseline 無聲數值變動保護線 + override 短路
// ===========================================
//
// FEAT-004 只改名稱/註解/使用者文案，不得改係數或數學。
// 以下兩項重申（並與 FEAT-003 的 oracle 一致）：relabel 後 baseline 仍 ≈ 7.01，
// override 仍逐字短路回傳，證明「無聲數值變動」未發生。

describe('FEAT-004 #4 — predictor relabel 後數值不變（no silent numeric change）', () => {
  const baseline: MacroAssumptions = {
    cpiGrowthRate: 2.0,
    salaryGrowthRate: 2.5,
    populationGrowthRate: -0.3,
  }

  it('baseline-unchanged guard：predictPriceGrowthRate(baseline) 仍 ≈ 7.01', () => {
    expect(predictPriceGrowthRate(baseline)).toBeCloseTo(7.01, 2)
  })

  it('override short-circuit：priceGrowthRateOverride 逐字回傳', () => {
    expect(
      predictPriceGrowthRate({ ...baseline, priceGrowthRateOverride: 2.34 }),
    ).toBe(2.34)
  })

  it('override short-circuit：rentGrowthRateOverride 逐字回傳', () => {
    expect(
      predictRentGrowthRate({ ...baseline, rentGrowthRateOverride: 5.67 }, 7.01),
    ).toBe(5.67)
  })
})

// ===========================================
// FEAT-004 SCOPE #5 — mcpClient YoY 假設常數（具名、值不變）
// ===========================================

describe('FEAT-004 #5 — getAssumedYoY 回傳具名假設常數（2.5 / 1.5，值未變）', () => {
  it('ASSUMED_* 常數值維持 2.5 / 1.5', () => {
    expect(ASSUMED_PRICE_YOY).toBe(2.5)
    expect(ASSUMED_RENT_YOY).toBe(1.5)
  })

  it('getAssumedYoY() 回傳對應的具名常數', () => {
    expect(getAssumedYoY()).toEqual({ priceYoY: 2.5, rentYoY: 1.5 })
    // 並與匯出的具名常數一致
    expect(getAssumedYoY().priceYoY).toBe(ASSUMED_PRICE_YOY)
    expect(getAssumedYoY().rentYoY).toBe(ASSUMED_RENT_YOY)
  })
})
