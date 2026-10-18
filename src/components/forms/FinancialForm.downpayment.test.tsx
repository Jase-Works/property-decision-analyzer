// @vitest-environment jsdom
/**
 * FinancialForm.downpayment.test.tsx — 既有房屋「甲案」貸款模型表單（record-only 結構；design §2/§5/§6）
 *
 * 純元件層（render FinancialForm with props；無 MCP）。
 *
 * JUSTIFICATION（行為合法變更 — FEAT-001 污染移除）：
 *   舊測試驗證「預售屋頭期款 → 貸款母數 = 買價 − 頭期款 → 銀行貸款/自備款/總現金 readout」，
 *   其語意正是 FEAT-001 要消滅的污染（新購頭期款改寫貸款母數）。甲案定案（design §2.1）：
 *   既有房屋的唯一貸款情境由「原始銀行貸款 L0」驅動，L0 由 成數×鑑價（買價）預帶、可編輯；
 *   成屋/預售屋的 自備款/頭期款 僅為「記錄原始購屋結構」（record-only），**不**進攤還母數、
 *   **不**改寫 equityBasis = 買價 − L0。故本檔改為驗證 record-only 語意：
 *     - 原始銀行貸款 input（loan-original-bank-loan-input）預帶 成數×鑑價（買價），可編輯。
 *     - 已持有年數 input（loan-elapsed-years-input）存在（elapsedYears 的明確來源）。
 *     - 成屋記錄 {自備款, 銀行貸款}；預售屋記錄 {頭期款, 自備款, 銀行貸款}；toggle 僅切記錄結構。
 *     - 一致性提示（loan-consistency-note）：輸入自備款/頭期款與（買價 − L0）不符（>ε 0.5萬）→ 顯示。
 *     - 誠實 caption（loan-presale-credit-note）在預售屋顯示。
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

const PRICE = 1000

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

/** 以指定 props 渲染 FinancialForm（record-only 貸款模型）。 */
function renderForm(opts: {
  loanInputMode?: LoanInputMode
  houseStatus?: HouseStatus
  downPaymentWan?: number
  selfPayWan?: number
  originalBankLoanWan?: number
  elapsedYearsWan?: number
  loanOverrides?: LoanOverrides
  onLoanInputModeChange?: (m: LoanInputMode) => void
  onHouseStatusChange?: (s: HouseStatus) => void
  onDownPaymentChange?: (n: number) => void
  onSelfPayChange?: (n: number) => void
  onOriginalBankLoanChange?: (n: number | undefined) => void
  onElapsedYearsChange?: (n: number) => void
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
    selfPayWan: opts.selfPayWan,
    onSelfPayChange: opts.onSelfPayChange ?? vi.fn(),
    originalBankLoanWan: opts.originalBankLoanWan,
    onOriginalBankLoanChange: opts.onOriginalBankLoanChange ?? vi.fn(),
    elapsedYearsWan: opts.elapsedYearsWan ?? 5,
    onElapsedYearsChange: opts.onElapsedYearsChange ?? vi.fn(),
    appraisalRatioPct: 100,
    onAppraisalRatioChange: vi.fn(),
  }
  render(<FinancialForm {...props} />)
}

describe('FinancialForm 甲案貸款模型（record-only；design §2/§5/§6）', () => {
  it('T-P-FF1 房屋狀態 toggle 渲染 2 個按鈕（成屋/預售屋）；舊第三輸入模式按鈕不存在', () => {
    renderForm({})
    expect(screen.getByTestId('house-status-resale')).toBeTruthy()
    expect(screen.getByTestId('house-status-presale')).toBeTruthy()
    expect(screen.queryByTestId('loan-mode-downpayment')).toBeNull()
  })

  it('T-P-FF2 選 house-status-presale → 觸發 onHouseStatusChange("presale")', () => {
    const onStatus = vi.fn()
    renderForm({ houseStatus: 'resale', onHouseStatusChange: onStatus })
    fireEvent.click(screen.getByTestId('house-status-presale'))
    expect(onStatus).toHaveBeenCalledWith('presale')
  })

  it('T-P-FF3 原始銀行貸款 input 預帶 成數×鑑價（買價）；已持有年數 input 存在', () => {
    // 買價 1000、LTV 70、鑑價 100 → 預帶 L0 = 700。
    renderForm({ houseStatus: 'resale' })
    const suggestedL0 = resolveLoan(PRICE, '一般貸款', { ltvPct: 70, appraisalRatioPct: 100 }).loanAmount
    expect(suggestedL0).toBe(700)

    const l0Input = screen.getByTestId('loan-original-bank-loan-input') as HTMLInputElement
    expect(l0Input).toBeTruthy()
    expect(parseFloat(l0Input.value)).toBeCloseTo(700, 1)

    // 已持有年數明確輸入（elapsedYears 來源，clock-independent）。
    expect(screen.getByTestId('loan-elapsed-years-input')).toBeTruthy()
  })

  it('T-P-FF4 成屋記錄 {自備款, 銀行貸款}；自備款 input 可見、頭期款 input ABSENT', () => {
    renderForm({ houseStatus: 'resale' })
    expect(screen.getByTestId('loan-selfpay-input')).toBeTruthy()
    expect(screen.getByTestId('loan-original-bank-loan-input')).toBeTruthy()
    // 成屋無頭期款（預售專屬）。
    expect(screen.queryByTestId('loan-downpayment-input')).toBeNull()
    // 鑑價比例在成屋亦顯示（§6.3）。
    expect(screen.getByTestId('loan-appraisal-input')).toBeTruthy()
  })

  it('T-P-FF5 預售屋記錄 {頭期款, 自備款, 銀行貸款}：三個 input 皆可見', () => {
    renderForm({ houseStatus: 'presale', downPaymentWan: 200 })
    expect(screen.getByTestId('loan-downpayment-input')).toBeTruthy()
    expect(screen.getByTestId('loan-selfpay-input')).toBeTruthy()
    expect(screen.getByTestId('loan-original-bank-loan-input')).toBeTruthy()
    expect(screen.getByTestId('loan-appraisal-input')).toBeTruthy()
  })

  it('T-P-FF6 一致性提示：成屋輸入自備款 ≠ 買價 − L0（>ε）→ loan-consistency-note 顯示', () => {
    // 買價 1000、預帶 L0 = 700 → 權益 = 300；輸入自備款 = 250（差 50 > ε 0.5）→ 顯示提示。
    renderForm({ houseStatus: 'resale', selfPayWan: 250 })
    const note = screen.getByTestId('loan-consistency-note')
    expect(note).toBeTruthy()
    expect(note.textContent ?? '').toMatch(/不符|買價|銀行貸款/)
  })

  it('T-P-FF7 一致性提示：成屋輸入自備款 = 買價 − L0（≤ε）→ 不顯示提示', () => {
    // 自備款 = 300 = 買價 1000 − L0 700 → 一致 → 無提示。
    renderForm({ houseStatus: 'resale', selfPayWan: 300 })
    expect(screen.queryByTestId('loan-consistency-note')).toBeNull()
  })

  it('T-P-FF8 預售屋：誠實 caption（loan-presale-credit-note）顯示、未納入個人信用', () => {
    renderForm({ houseStatus: 'presale', downPaymentWan: 200 })
    const note = screen.getByTestId('loan-presale-credit-note')
    expect(note).toBeTruthy()
    expect(note.textContent ?? '').toContain('個人信用')
  })
})
