// @vitest-environment jsdom
/**
 * ScenarioForm.growthsource.test.tsx — FR-FIX-3 房價年增率顯示實際採用的成長來源（FEAT-004 D-FIXES）
 *
 * 純元件層（render ScenarioForm with props；無 MCP）。
 *
 * 問題（FR-FIX-3）：growthMode==='macro' 時，引擎實際採用 resolveGrowthRates(macro) 推得的房價/租金
 *   年增率（例如 +7%），但「房價年增率」輸入框仍顯示使用者先前手調的 data.priceGrowthRate（例如 −2%）
 *   → 畫面顯示 −2% 卻用 7% 計算的矛盾。修正：macro 模式下「房價年增率」「租金年增率」欄位顯示模型推得值
 *   並 disabled，附「由模型推導」徽章；切回 manual 則恢復可編輯並顯示 data 手調值。
 *
 * 斷言：
 *   T-GS1 macro 模式：房價年增率欄 value == resolveGrowthRates(macro).priceGrowthRate（非 data 的 −2），
 *          欄位 disabled，且出現「由模型推導」徽章（price + rent）。
 *   T-GS2 manual 模式：房價年增率欄顯示 data.priceGrowthRate（−2），可編輯（非 disabled），無徽章。
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ScenarioForm } from './ScenarioForm'
import { resolveGrowthRates, getScenarioAssumptions } from '../../utils/predictor'
import type { ScenarioData } from '../../types'

afterEach(() => cleanup())

const baseScenario: ScenarioData = {
  holdingPeriodYears: 5,
  // 故意設成負值手調，製造「畫面 −2 卻用 macro 正值計算」的矛盾情境。
  priceGrowthRate: -2,
  rentGrowthRate: 0,
  alternativeInvestmentReturn: 5,
}

const macro = getScenarioAssumptions('baseline')

/** 以欄位 <label> 元素（而非任意文字）找到相鄰 input（label 與 input 同容器 div）。
 * 只取真正的 LABEL 標籤且其文字以 labelText 開頭，避免誤中說明文字（如「房價/租金年增率將由…」）。 */
function inputByLabel(labelText: string): HTMLInputElement {
  const label = Array.from(document.querySelectorAll('label')).find((el) =>
    (el.textContent ?? '').trim().startsWith(labelText),
  )
  if (!label) throw new Error(`no label for ${labelText}`)
  const container = label.closest('div')
  if (!container) throw new Error(`no container for ${labelText}`)
  const input = container.querySelector('input')
  if (!input) throw new Error(`no input for ${labelText}`)
  return input as HTMLInputElement
}

function renderForm(growthMode: 'macro' | 'manual') {
  render(
    <ScenarioForm
      data={baseScenario}
      onChange={vi.fn()}
      marketData={null}
      liquiditySettings={{ enabled: false, maxDiscountPct: 5 }}
      onLiquidityChange={vi.fn()}
      resolvedLiquidity={{
        score: null,
        discountPct: 0,
        discountFactor: 1,
        transactionCount: null,
        transactionYear: 113,
        cityDistrictN: 0,
        applied: false,
        noSignal: true,
      }}
      userExpectedSellingPrice={undefined}
      onUserPriceChange={vi.fn()}
      resolvedPriceSource="growth"
      mcpDerivedPrice={null}
      growthMode={growthMode}
      onGrowthModeChange={vi.fn()}
      macroAssumptions={macro}
      onMacroAssumptionsChange={vi.fn()}
      idleCashConvention="nominal"
      onIdleCashConventionChange={vi.fn()}
    />,
  )
}

describe('ScenarioForm 房價年增率顯示成長來源（FR-FIX-3）', () => {
  it('T-GS1 macro 模式：房價/租金年增率欄顯示模型推得值且 disabled + 「由模型推導」徽章', () => {
    renderForm('macro')
    const resolved = resolveGrowthRates(
      'macro',
      { priceGrowthRate: baseScenario.priceGrowthRate, rentGrowthRate: baseScenario.rentGrowthRate },
      macro,
    )
    // 模型推得值在 baseline 下應為正（CPI/薪資/人口 what-if），確定與手調 −2 不同。
    expect(resolved.priceGrowthRate).not.toBeCloseTo(-2, 3)

    const priceInput = inputByLabel('房價年增率')
    // 顯示值 == 模型推得（非 data 的 −2）。
    expect(parseFloat(priceInput.value)).toBeCloseTo(resolved.priceGrowthRate, 1)
    expect(priceInput.disabled).toBe(true)

    const rentInput = inputByLabel('租金年增率')
    expect(parseFloat(rentInput.value)).toBeCloseTo(resolved.rentGrowthRate, 1)
    expect(rentInput.disabled).toBe(true)

    // 「由模型推導」徽章出現（price + rent 各一）。
    expect(screen.getAllByTestId('growth-source-badge-price').length).toBe(1)
    expect(screen.getAllByTestId('growth-source-badge-rent').length).toBe(1)
    expect(screen.getByTestId('growth-source-badge-price').textContent ?? '').toContain('由模型推導')
  })

  it('T-GS2 manual 模式：房價年增率欄顯示 data 手調值（−2）、可編輯、無徽章', () => {
    renderForm('manual')
    const priceInput = inputByLabel('房價年增率')
    expect(parseFloat(priceInput.value)).toBeCloseTo(-2, 3)
    expect(priceInput.disabled).toBe(false)
    expect(screen.queryByTestId('growth-source-badge-price')).toBeNull()
    expect(screen.queryByTestId('growth-source-badge-rent')).toBeNull()
  })
})
