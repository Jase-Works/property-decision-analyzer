// @vitest-environment jsdom
/**
 * FinancialForm.downpayment.test.tsx — 房屋狀態（成屋/預售屋）貸款模型表單（design §6；AC-11/AC-12）
 *
 * 純元件層（render FinancialForm with props；無 MCP）。取代舊的「頭期款第三輸入模式」測試
 * （舊模型 loan=min(買價−頭期款, 買價×LTV) 已廢止；見 summary「被取代的測試」）。斷言：
 *   - 房屋狀態 2-button toggle 渲染（house-status-resale / house-status-presale）。
 *   - 選 house-status-presale → 觸發 onHouseStatusChange('presale')。
 *   - 預售屋（program 模式）：loan-downpayment-input 可見；loan-presale-readout 顯示
 *     貸款母數/銀行貸款/自備款/總現金（由表單自己的 LIVE resolveLoan(母數,…) 推得 → NFR-3）。
 *   - 成屋：loan-downpayment-input / loan-presale-readout ABSENT。
 *   - 鑑價比例 input（loan-appraisal-input）在成屋與預售屋皆顯示（§6.3）。
 *   - 誠實 caption（loan-presale-credit-note）在預售屋顯示。
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { FinancialForm } from './FinancialForm'
import { resolveLoan } from '../../utils/loanProgram'
import type {
  FinancialData,
  PropertyData,
  LoanInputMode,
  LoanOverrides,
  HouseStatus,
} from '../../types'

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

/** 以指定 props 渲染 FinancialForm（可覆寫 mode / houseStatus / 頭期款 / overrides / spy）。 */
function renderForm(opts: {
  loanInputMode?: LoanInputMode
  houseStatus?: HouseStatus
  downPaymentWan?: number
  loanOverrides?: LoanOverrides
  onLoanInputModeChange?: (m: LoanInputMode) => void
  onHouseStatusChange?: (s: HouseStatus) => void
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
    loanInputMode: opts.loanInputMode ?? ('program' as LoanInputMode),
    onLoanInputModeChange: opts.onLoanInputModeChange ?? vi.fn(),
    houseStatus: opts.houseStatus ?? ('resale' as HouseStatus),
    onHouseStatusChange: opts.onHouseStatusChange ?? vi.fn(),
    downPaymentWan: opts.downPaymentWan ?? 0,
    onDownPaymentChange: opts.onDownPaymentChange ?? vi.fn(),
    appraisalRatioPct: 100,
    onAppraisalRatioChange: vi.fn(),
  }
  render(<FinancialForm {...props} />)
}

describe('FinancialForm 房屋狀態（成屋/預售屋）模型（design §6；AC-11/AC-12）', () => {
  it('T-P-FF1 房屋狀態 toggle 渲染 2 個按鈕（成屋/預售屋）', () => {
    renderForm({})
    expect(screen.getByTestId('house-status-resale')).toBeTruthy()
    expect(screen.getByTestId('house-status-presale')).toBeTruthy()
    // 舊的第三輸入模式按鈕已移除。
    expect(screen.queryByTestId('loan-mode-downpayment')).toBeNull()
  })

  it('T-P-FF2 選 house-status-presale → 觸發 onHouseStatusChange("presale")', () => {
    const onStatus = vi.fn()
    renderForm({ houseStatus: 'resale', onHouseStatusChange: onStatus })
    fireEvent.click(screen.getByTestId('house-status-presale'))
    expect(onStatus).toHaveBeenCalledWith('presale')
  })

  it('T-P-FF3 成屋：loan-downpayment-input / loan-presale-readout ABSENT；鑑價 input 仍顯示', () => {
    renderForm({ houseStatus: 'resale' })
    expect(screen.queryByTestId('loan-downpayment-input')).toBeNull()
    expect(screen.queryByTestId('loan-presale-readout')).toBeNull()
    // 鑑價比例在成屋亦顯示（§6.3）。
    expect(screen.getByTestId('loan-appraisal-input')).toBeTruthy()
  })

  it('T-P-FF4 預售屋：input 可見、readout 顯示 LIVE 貸款母數/銀行貸款/自備款/總現金', () => {
    // 頭期款 321、LTV 70、鑑價 100 → 母數 1000、銀行貸款 700、自備款 300、總現金 621。
    renderForm({ houseStatus: 'presale', downPaymentWan: 321 })
    expect(screen.getByTestId('loan-downpayment-input')).toBeTruthy()

    // 銀行貸款由表單自己的 LIVE resolveLoan(母數,…) 推得（NFR-3 end-to-end）。
    const bankLoan = resolveLoan(1000, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount
    expect(bankLoan).toBe(700)

    const readout = screen.getByTestId('loan-presale-readout').textContent ?? ''
    expect(readout).toContain('1000.0') // 貸款母數
    expect(readout).toContain('700.0') // 銀行貸款
    expect(readout).toContain('300.0') // 自備款
    expect(readout).toContain('621.0') // 總現金
    expect(readout).not.toMatch(/NaN|Infinity/)

    // 鑑價 input 在預售屋亦顯示（§6.3）。
    expect(screen.getByTestId('loan-appraisal-input')).toBeTruthy()
  })

  it('T-P-FF5 預售屋：誠實 caption（loan-presale-credit-note）顯示、未納入個人信用', () => {
    renderForm({ houseStatus: 'presale', downPaymentWan: 321 })
    const note = screen.getByTestId('loan-presale-credit-note')
    expect(note).toBeTruthy()
    expect(note.textContent ?? '').toContain('個人信用')
  })
})
