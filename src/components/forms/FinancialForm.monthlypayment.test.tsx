// @vitest-environment jsdom
/**
 * FinancialForm.monthlypayment.test.tsx — FR-FIX-4 單一來源「預估月供」（design D-FIXES / FEAT-004）
 *
 * 純元件層（render FinancialForm with props；無 MCP）。
 *
 * 問題（FR-FIX-4）：program（方案）模式下，「貸款金額」欄顯示 displayResolved.loanAmount（= 原始銀行
 *   貸款 L0），「貸款利率」欄顯示 displayResolved.blendedRate（方案/加權利率），但「預估月供」區塊卻
 *   讀原始 data.loanAmount / data.loanInterestRate（預設 0 / 2.1）→ 與上方兩欄不一致（甚至因 L0=0
 *   gate 而不顯示）。修正：預估月供在 program 模式一律由 displayResolved.loanAmount / blendedRate 計算，
 *   manual 模式則維持讀使用者直接輸入的 data.loanAmount / loanInterestRate，兩模式皆與「貸款金額」欄一致。
 *
 * 斷言：
 *   T-MP1 program 模式：預估月供 = calculateMonthlyPayment(L0=700, blendedRate=2.2, 30)，與「貸款金額」欄
 *         顯示的 700、「貸款利率」欄顯示的 2.2 同源（非 data 的 0/2.1）。
 *   T-MP2 manual 模式：預估月供 = calculateMonthlyPayment(data.loanAmount, data.loanInterestRate, term)。
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { FinancialForm } from './FinancialForm'
import { resolveLoan } from '../../utils/loanProgram'
import type { FinancialData, PropertyData, LoanInputMode, LoanOverrides } from '../../types'

afterEach(() => cleanup())

const PRICE = 1000

const baseFinancial: FinancialData = {
  loanAmount: 800,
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

/** 與 FinancialForm 內部同一公式（本息均攤），用來獨立算 oracle。 */
function monthlyPayment(loanWan: number, ratePct: number, years: number): number {
  const principal = loanWan * 10000
  const monthlyRate = ratePct / 100 / 12
  const months = years * 12
  if (monthlyRate === 0) return Math.round(principal / months)
  const payment =
    (principal * monthlyRate * Math.pow(1 + monthlyRate, months)) /
    (Math.pow(1 + monthlyRate, months) - 1)
  return Math.round(payment)
}

function renderForm(opts: { loanInputMode: LoanInputMode; loanOverrides?: LoanOverrides }) {
  const props = {
    data: baseFinancial,
    onChange: vi.fn(),
    propertyData: baseProperty,
    marketData: null,
    houseType: '住家用' as const,
    loanProgram: '一般貸款' as const,
    onLoanProgramChange: vi.fn(),
    loanOverrides: opts.loanOverrides ?? ({} as LoanOverrides),
    onLoanOverridesChange: vi.fn(),
    loanInputMode: opts.loanInputMode,
    onLoanInputModeChange: vi.fn(),
    houseStatus: 'resale' as const,
    onHouseStatusChange: vi.fn(),
    downPaymentWan: 0,
    onDownPaymentChange: vi.fn(),
    selfPayWan: undefined,
    onSelfPayChange: vi.fn(),
    originalBankLoanWan: undefined,
    onOriginalBankLoanChange: vi.fn(),
    elapsedYearsWan: 5,
    onElapsedYearsChange: vi.fn(),
    appraisalRatioPct: 100,
    onAppraisalRatioChange: vi.fn(),
  }
  render(<FinancialForm {...props} />)
}

describe('FinancialForm 單一來源預估月供（FR-FIX-4）', () => {
  it('T-MP1 program 模式：預估月供由 displayResolved(L0=700, blendedRate=2.2) 計算（非 data 0/2.1）', () => {
    // 買價 1000、一般貸款 LTV 70、鑑價 100 → L0 = 700、blendedRate = 2.2。
    renderForm({ loanInputMode: 'program' })
    const resolved = resolveLoan(PRICE, '一般貸款', { appraisalRatioPct: 100 })
    expect(resolved.loanAmount).toBeCloseTo(700, 1)
    expect(resolved.blendedRate).toBeCloseTo(2.2, 3)

    const expected = monthlyPayment(700, 2.2, 30)
    const node = screen.getByTestId('estimated-monthly-payment')
    const shown = parseInt((node.textContent ?? '').replace(/[^\d]/g, ''), 10)
    expect(shown).toBe(expected)
    // 不得等於以 data.loanAmount(800)/data.loanInterestRate(2.1) 計的舊值。
    expect(shown).not.toBe(monthlyPayment(800, 2.1, 30))
  })

  it('T-MP2 manual 模式：預估月供由 data.loanAmount(800)/data.loanInterestRate(2.1) 計算', () => {
    renderForm({ loanInputMode: 'manual' })
    const expected = monthlyPayment(800, 2.1, 30)
    const node = screen.getByTestId('estimated-monthly-payment')
    const shown = parseInt((node.textContent ?? '').replace(/[^\d]/g, ''), 10)
    expect(shown).toBe(expected)
  })
})
