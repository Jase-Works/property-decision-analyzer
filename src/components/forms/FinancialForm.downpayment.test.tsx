// @vitest-environment jsdom
/**
 * FinancialForm.downpayment.test.tsx — 頭期款模式表單（design §6；AC-9）
 *
 * 純元件層（render FinancialForm with props；無 MCP）。斷言：
 *   - 選 loan-mode-downpayment → 觸發 onLoanInputModeChange('downPayment')。
 *   - downPayment 模式：loan-downpayment-input 可見；loan-downpayment-readout 顯示
 *     bankMax/貸款額/實際頭期款（bankMax 由表單自己的 LIVE resolveLoan 推得 → NFR-3）。
 *   - 小頭期款 → loan-downpayment-notice 出現，含 X（bankMax.toFixed(1)）、Y（minDownPayment.toFixed(1)）。
 *   - 大頭期款 → notice 隱藏。
 *   - unrounded 不變量 minDownPayment === price − bankMax（MEDIUM-2），與顯示的 rounded 字串並存。
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { FinancialForm } from './FinancialForm'
import { resolveLoan } from '../../utils/loanProgram'
import type { FinancialData, PropertyData, LoanInputMode, LoanOverrides } from '../../types'

afterEach(() => cleanup())

const PRICE = 1321

const baseFinancial: FinancialData = {
  loanAmount: 0,
  loanInterestRate: 2.1,
  loanTerm: 30,
  monthlyManagementFee: 0,
  annualPropertyTax: 0,
  annualLandTax: 0,
  annualInsurance: 0,
  expectedMonthlyRent: 0,
  vacancyRate: 5,
}

const baseProperty: PropertyData = {
  propertyType: 'existing',
  city: '台北市',
  district: '大安區',
  area: 30,
  purchasePrice: PRICE,
  purchaseDate: '2020-01-01',
}

/** 以指定 props 渲染 FinancialForm（可覆寫 mode / 頭期款 / overrides / spy）。 */
function renderForm(opts: {
  loanInputMode?: LoanInputMode
  downPaymentWan?: number
  loanOverrides?: LoanOverrides
  onLoanInputModeChange?: (m: LoanInputMode) => void
  onDownPaymentChange?: (n: number) => void
}) {
  const props = {
    data: baseFinancial,
    onChange: vi.fn(),
    propertyData: baseProperty,
    marketData: null,
    houseType: '住家用' as const,
    loanProgram: '一般貸款' as const,
    onLoanProgramChange: vi.fn(),
    loanOverrides: opts.loanOverrides ?? ({ ltvPct: 70 } as LoanOverrides),
    onLoanOverridesChange: vi.fn(),
    loanInputMode: opts.loanInputMode ?? ('downPayment' as LoanInputMode),
    onLoanInputModeChange: opts.onLoanInputModeChange ?? vi.fn(),
    downPaymentWan: opts.downPaymentWan ?? 0,
    onDownPaymentChange: opts.onDownPaymentChange ?? vi.fn(),
    appraisalRatioPct: 100,
    onAppraisalRatioChange: vi.fn(),
  }
  render(<FinancialForm {...props} />)
}

describe('FinancialForm 頭期款模式（design §6；AC-9）', () => {
  it('T-DP9a 選 loan-mode-downpayment → 觸發 onLoanInputModeChange("downPayment")', () => {
    const onMode = vi.fn()
    renderForm({ loanInputMode: 'program', onLoanInputModeChange: onMode })
    fireEvent.click(screen.getByTestId('loan-mode-downpayment'))
    expect(onMode).toHaveBeenCalledWith('downPayment')
  })

  it('T-DP9b downPayment 模式：input 可見、readout 顯示 LIVE bankMax/貸款額/實際頭期款', () => {
    renderForm({ loanInputMode: 'downPayment', downPaymentWan: 500 })
    expect(screen.getByTestId('loan-downpayment-input')).toBeTruthy()

    // bankMax 由表單自己的 LIVE resolveLoan 推得（NFR-3）。
    const bankMax = resolveLoan(PRICE, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount
    expect(bankMax).toBe(924.7)

    const readout = screen.getByTestId('loan-downpayment-readout').textContent ?? ''
    // 頭期款 500 ≤ 924.7 → 貸款額 821、實際頭期款 500（readout rounded 顯示）。
    expect(readout).toContain(bankMax.toFixed(1)) // 924.7
    expect(readout).toContain('821.0') // 1321 − 500
    expect(readout).toContain('500.0')
    expect(readout).not.toMatch(/NaN|Infinity/)
  })

  it('T-DP9c 小頭期款（200 < 最低下限）→ notice 出現，含 X（bankMax）與 Y（minDownPayment）', () => {
    renderForm({ loanInputMode: 'downPayment', downPaymentWan: 200 })
    const notice = screen.getByTestId('loan-downpayment-notice')
    expect(notice).toBeTruthy()
    const text = notice.textContent ?? ''

    const bankMax = resolveLoan(PRICE, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount
    const minDown = PRICE - bankMax // unrounded
    // X = bankMax.toFixed(1)、Y = minDownPayment.toFixed(1)（display-only rounding）。
    expect(text).toContain(bankMax.toFixed(1)) // X = 924.7
    expect(text).toContain(minDown.toFixed(1)) // Y = 396.3
    expect(text).toContain('個人信用') // §8 誠實 caption

    // unrounded 不變量（MEDIUM-2）：minDownPayment === price − bankMax。
    expect(minDown).toBeCloseTo(396.3, 6)
  })

  it('T-DP9d 大頭期款（600 ≥ 最低下限）→ notice 隱藏', () => {
    renderForm({ loanInputMode: 'downPayment', downPaymentWan: 600 })
    expect(screen.queryByTestId('loan-downpayment-notice')).toBeNull()
  })
})
