// @vitest-environment jsdom
/**
 * PredictionPanel.b4.test.tsx — B4 連通修正（design addendum §4 / §5.2 C3 macro-slider）
 *
 * Bug（修正前）：總體經濟假設 CPI/薪資/人口 slider 寫入 usePrediction 的 hook-local
 *   `assumptions`，只餵圖表，從不更新 App.macroAssumptions（卡片 macro 模式實際採用者）。
 *   → 移動 slider 不影響卡片 headline（無聲斷線）。
 *
 * 修正（§4）：PredictionPanel 新增受控 props macroAssumptions / onMacroAssumptionsChange，
 *   usePrediction 對 macro 轉為受控；slider 透過 onMacroAssumptionsChange 寫回擁有者（App）。
 *
 * 本檔 deterministic 證明「wiring 這一半」：移動 CPI slider → onMacroAssumptionsChange
 * 以更新後的 cpiGrowthRate 被呼叫（受控回寫擁有者）。另半「寫回後卡片 headline 會變」由
 * 引擎單元測試（calculator.test.ts：resolveGrowthRates macro + futureSellingPrice/totalReturn
 * 隨 CPI 嚴格變大）證明。兩者合計即 design C3 macro-slider 連通。
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { PredictionPanel } from './PredictionPanel'
import { getScenarioAssumptions } from '../../utils/predictor'
import type { MarketData } from '../../types'
import type { MacroAssumptions } from '../../types/prediction'

afterEach(() => cleanup())

// 固定市場資料（避免依賴 App 的隨機 fallback）：讓 PredictionPanel 有足夠資料渲染 slider。
const marketData: MarketData = {
  city: '宜蘭縣',
  district: '冬山鄉',
  averagePrice: 30,
  priceYoYChange: 2.5,
  averageRent: 24000,
  rentYoYChange: 1.5,
  transactionVolume: 50,
  volumeYoYChange: 5,
  grossYield: 2.5,
  lastUpdated: '2026-01-01',
  dataSource: 'test',
}

describe('PredictionPanel B4 連通（design addendum §4）：macro slider 寫回擁有者', () => {
  it('macro 模式移動 CPI slider → onMacroAssumptionsChange 以更新後 cpiGrowthRate 被呼叫（受控回寫）', () => {
    const macro: MacroAssumptions = getScenarioAssumptions('baseline')
    const onMacroChange = vi.fn()

    render(
      <PredictionPanel
        city="宜蘭縣"
        district="冬山鄉"
        marketData={marketData}
        purchasePrice={1000}
        propertyArea={30}
        expectedMonthlyRent={30000}
        growthContext={{
          mode: 'macro',
          manual: { priceGrowthRate: 3, rentGrowthRate: 2 },
          macro,
        }}
        macroAssumptions={macro}
        onMacroAssumptionsChange={onMacroChange}
      />,
    )

    // 展開「總體經濟假設」slider 區（按鈕文案含「總體經濟假設」）。
    const expander = screen.getByRole('button', { name: /總體經濟假設/ })
    fireEvent.click(expander)

    // CPI slider：label「通膨率 (年均)」對應的 range input。改變其值。
    const cpiLabel = screen.getByText('通膨率 (年均)')
    const sliderContainer = cpiLabel.closest('div')!.parentElement!
    const cpiSlider = sliderContainer.querySelector('input[type="range"]') as HTMLInputElement
    expect(cpiSlider).toBeTruthy()

    const newCpi = Math.min(parseFloat(cpiSlider.max), macro.cpiGrowthRate + 2)
    fireEvent.change(cpiSlider, { target: { value: String(newCpi) } })

    // 受控回寫：onMacroAssumptionsChange 被呼叫，且帶更新後的 cpiGrowthRate。
    expect(onMacroChange).toHaveBeenCalled()
    const lastArg = onMacroChange.mock.calls.at(-1)![0] as MacroAssumptions
    expect(lastArg.cpiGrowthRate).toBeCloseTo(newCpi, 5)
  })

  it('未提供受控 props（向後相容）：移動 slider 不會丟錯（hook-local 行為保留）', () => {
    const macro: MacroAssumptions = getScenarioAssumptions('baseline')
    render(
      <PredictionPanel
        city="宜蘭縣"
        district="冬山鄉"
        marketData={marketData}
        purchasePrice={1000}
        propertyArea={30}
        expectedMonthlyRent={30000}
        growthContext={{
          mode: 'macro',
          manual: { priceGrowthRate: 3, rentGrowthRate: 2 },
          macro,
        }}
      />,
    )
    const expander = screen.getByRole('button', { name: /總體經濟假設/ })
    fireEvent.click(expander)
    const cpiLabel = screen.getByText('通膨率 (年均)')
    const sliderContainer = cpiLabel.closest('div')!.parentElement!
    const cpiSlider = sliderContainer.querySelector('input[type="range"]') as HTMLInputElement
    // 不丟錯即可（hook-local 更新）。
    expect(() => fireEvent.change(cpiSlider, { target: { value: '4' } })).not.toThrow()
  })
})
