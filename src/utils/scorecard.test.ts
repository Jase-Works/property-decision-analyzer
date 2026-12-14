/**
 * scorecard.test.ts — FEAT-003 OUTPUT layer 2「最小風險評分卡」純解析器測試
 *
 * 評分卡只有「流動性燈號」一項（決策 #5：資金彈性/房東心力已移除、不出現）。
 * 燈號依「同城各區成交件數百分位」三等分（決策 #4）：
 *   pctl = rank / max(cityDistrictN − 1, 1)（＝ resolveLiquidity 的 score）
 *   red  ⟸ resolved.noSignal || pctl < 1/3
 *   yellow ⟸ 1/3 ≤ pctl < 2/3
 *   green  ⟸ pctl ≥ 2/3
 *
 * 關鍵（決策 #4 / design-review F-1）：燈號端**只讀** resolved.noSignal + pctl，
 * **不得**從 score 的數值反推 uniform（uniform 與「選定區為真·最高百分位」皆回 score=1.0，
 * 二義不可分 → 必須靠 noSignal 旗標歸紅）。評分卡輸出**不含任何貨幣數字**（決策 #5）。
 *
 * MCP 不介入（純函數測試）；門檻為具名、單一來源的匯出常數。
 */

import { describe, it, expect } from 'vitest'
import {
  LIQUIDITY_LIGHT_GREEN_MIN,
  LIQUIDITY_LIGHT_YELLOW_MIN,
  computeLiquidityLight,
  resolveLiquidityScorecard,
} from './scorecard'
import type { LiquidityResolved } from '../types'

/** 以指定欄位建立最小 LiquidityResolved（其餘欄位填中性值）。 */
function liq(partial: Partial<LiquidityResolved>): LiquidityResolved {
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

describe('FEAT-003 scorecard — 門檻具名常數（single source of truth）', () => {
  it('green 門檻 === 2/3、yellow 門檻 === 1/3', () => {
    expect(LIQUIDITY_LIGHT_GREEN_MIN).toBeCloseTo(2 / 3, 12)
    expect(LIQUIDITY_LIGHT_YELLOW_MIN).toBeCloseTo(1 / 3, 12)
  })
})

describe('FEAT-003 scorecard — computeLiquidityLight（三等分 + noSignal 歸紅）', () => {
  it('pctl 0.9 → green', () => {
    expect(computeLiquidityLight(0.9, false)).toBe('green')
  })

  it('pctl 0.5 → yellow', () => {
    expect(computeLiquidityLight(0.5, false)).toBe('yellow')
  })

  it('pctl 0.1 → red', () => {
    expect(computeLiquidityLight(0.1, false)).toBe('red')
  })

  it('邊界：pctl === 2/3 → green（含下界）', () => {
    expect(computeLiquidityLight(2 / 3, false)).toBe('green')
  })

  it('邊界：pctl === 1/3 → yellow（含下界）', () => {
    expect(computeLiquidityLight(1 / 3, false)).toBe('yellow')
  })

  it('邊界：pctl 略低於 1/3 → red', () => {
    expect(computeLiquidityLight(1 / 3 - 1e-9, false)).toBe('red')
  })

  it('noSignal=true → red，無論 pctl（即使 pctl=1.0，uniform 二義歸紅）', () => {
    expect(computeLiquidityLight(1.0, true)).toBe('red')
    expect(computeLiquidityLight(0.9, true)).toBe('red')
  })

  it('pctl=null（score 無法算）→ red', () => {
    expect(computeLiquidityLight(null, true)).toBe('red')
    expect(computeLiquidityLight(null, false)).toBe('red')
  })
})

describe('FEAT-003 scorecard — resolveLiquidityScorecard（讀 resolved.noSignal + score 當 pctl）', () => {
  it('noSignal=true → red + 「資料不足」標籤，無論 score（即使 score=1.0）', () => {
    const sc = resolveLiquidityScorecard(liq({ score: 1.0, noSignal: true, cityDistrictN: 3 }))
    expect(sc.light).toBe('red')
    expect(sc.label).toContain('資料不足')
    expect(sc.noSignal).toBe(true)
  })

  it('score 0.9（有信號）→ green', () => {
    const sc = resolveLiquidityScorecard(
      liq({ score: 0.9, noSignal: false, cityDistrictN: 12 }),
    )
    expect(sc.light).toBe('green')
    expect(sc.pctl).toBeCloseTo(0.9, 12)
  })

  it('score 0.5（有信號）→ yellow', () => {
    const sc = resolveLiquidityScorecard(
      liq({ score: 0.5, noSignal: false, cityDistrictN: 12 }),
    )
    expect(sc.light).toBe('yellow')
  })

  it('score 0.1（有信號）→ red', () => {
    const sc = resolveLiquidityScorecard(
      liq({ score: 0.1, noSignal: false, cityDistrictN: 12 }),
    )
    expect(sc.light).toBe('red')
  })

  it('輸出不含任何貨幣數字（決策 #5：評分卡無金額）', () => {
    // 燈號物件的所有字串欄位不得出現「萬」「元」或帶小數的金額樣式。
    const sc = resolveLiquidityScorecard(
      liq({ score: 0.9, noSignal: false, cityDistrictN: 12 }),
    )
    const blob = JSON.stringify(sc)
    expect(blob).not.toMatch(/萬|元/)
    // pctl 是百分位（0..1），不是金額；label 為文字描述，不含金額。
    expect(typeof sc.label).toBe('string')
  })

  it('純函數：相同輸入 → 相同輸出（確定性）', () => {
    const input = liq({ score: 0.72, noSignal: false, cityDistrictN: 10 })
    const a = resolveLiquidityScorecard(input)
    const b = resolveLiquidityScorecard(input)
    expect(a).toEqual(b)
  })
})
