/**
 * loanProgram.ts — 貸款方案模型（D2，design §4.5/§4.6）純邏輯 + 具名常數
 *
 * single source of truth：4 種貸款方案的 LTV / 利率 / 額度上限預設（非魔術數字）。
 * resolveLoan 讓這三個參數「真正驅動」兩路徑期末財富（透過 loanAmount / blendedRate →
 * FEAT-001 的 calculateSellNow / calculateHoldAndRent / sellEndWealth / holdEndWealth）。
 *
 * 誠實標示（AC-005.6）：`verified=false` 之值為「待確認佔位值」，note 逐字取自 design §4.5；
 * 不得虛構精確數字。無 live underwriting API（design §5.1）——此檔為純推導。
 */

import type {
  LoanProgram,
  LoanProgramProfile,
  LoanOverrides,
  ResolvedLoan,
  HouseTypeProfile,
  PresaleFunding,
} from '../types'

/**
 * 提案預設值表（D2 鎖定；查證於 2026-10，見 requirements §5.2）。
 *
 * note 文案逐字對應 design §4.5：
 *   - 新青安 verified:true，引用「財政部（自112/8/1）」，不掛「待確認佔位值」。
 *   - 軍公教築巢 defaultRatePct 2.185 = 台灣銀行公告區間「2.06%~2.185% 起」之上緣「起」值，
 *     非確認之當期利率；verified:false，note 掛「待確認佔位值」。
 *   - 自購住宅利息補貼 全部數字為待確認佔位值（verified:false）。
 *   - 一般貸款 市場經驗值（verified:false；以實際銀行核貸為準）。
 */
export const LOAN_PROGRAM_PROFILES: Record<LoanProgram, LoanProgramProfile> = {
  一般貸款: {
    program: '一般貸款',
    source: '市場經驗值',
    defaultLtvPct: 70,
    defaultRatePct: 2.2,
    loanCapWan: Infinity,
    verified: false,
    selfUseOnly: false,
    note: '一般商業房貸，市場經驗值，以實際銀行核貸為準（LTV/利率為市場經驗值之待確認佔位值）',
  },
  新青安: {
    program: '新青安',
    source: '財政部（自112/8/1）',
    defaultLtvPct: 80,
    defaultRatePct: 1.775,
    loanCapWan: 1000,
    verified: true,
    selfUseOnly: true,
    note: '財政部新青安：額度上限1,000萬、年限40年、寬限5年、補貼後最低約1.775%（補貼至115/7/31）；1,000萬為優惠適用上限非保證核貸，以實際銀行核貸為準',
  },
  軍公教築巢: {
    program: '軍公教築巢',
    source: '銓敘部／台灣銀行承辦',
    defaultLtvPct: 85,
    // defaultRatePct 2.185 = 台灣銀行公告區間「2.06%~2.185% 起」之上緣「起」值，非確認之當期利率；
    // verified:false 即因當期確切利率/額度未經官方逐項查證（NIT-1）。
    defaultRatePct: 2.185,
    loanCapWan: 500,
    verified: false,
    selfUseOnly: true,
    note: '全國公教員工房屋貸款（築巢優利貸）台灣銀行承辦、成數最高約8.5成、利率約2.06%~2.185%起（預設值 2.185% 取區間「起」上緣，非確認當期值）；最新一期確切額度上限/年限/加碼為【待確認佔位值，以實際銀行/官方公告為準】',
  },
  自購住宅利息補貼: {
    program: '自購住宅利息補貼',
    source: '內政部住宅補貼',
    defaultLtvPct: 80,
    defaultRatePct: 1.9,
    loanCapWan: 250,
    verified: false,
    selfUseOnly: true,
    note: '內政部自購住宅貸款利息補貼：依郵政儲金二年期定儲機動利率計息、政府補貼減碼；確切額度上限/補貼減碼/地區級距為【待確認佔位值，以實際公告為準】',
  },
}

/**
 * 解析貸款方案 → 實際貸款參數（design §4.6；三參數真正驅動模型）。
 *
 * 連動鏈：
 *   1. 適用性回退（AC-005.7）：若 program.selfUseOnly 且提供了 houseTypeProfile 且該類型
 *      !isSelfUseOnly（例：新青安 + 商業用/工業用/停車空間）→ 改用「一般貸款」profile，
 *      並設 applicabilityReverted=true（UI 顯示提示）。住家用/一般事務所視為自用、不回退。
 *   2. LTV + 額度上限 → loanAmount（含混合貸款）：
 *        baseLoanable = purchasePrice × LTV%/100
 *        若 ≤ cap → loanAmount = baseLoanable、blendedRate = 方案利率
 *        否則 → cap 以方案利率、超出部分以「一般貸款」LTV/利率補足（clamp），
 *              loanAmount = capPart + excessPart、blendedRate = 本金加權。
 *   3. initialInvestment = purchasePrice − loanAmount（→ 兩路徑期末財富連動）。
 *
 * overrides（ltv/rate/cap）在計算前覆寫對應預設。
 *
 * @param purchasePrice 購入總價（萬元）
 * @param program 使用者選擇的方案
 * @param overrides 可選的三參數覆寫
 * @param houseTypeProfile 可選的房屋類型 profile（供適用性判定）
 */
export function resolveLoan(
  purchasePrice: number,
  program: LoanProgram,
  overrides?: LoanOverrides,
  houseTypeProfile?: HouseTypeProfile,
): ResolvedLoan {
  const selected = LOAN_PROGRAM_PROFILES[program]
  const general = LOAN_PROGRAM_PROFILES['一般貸款']

  // 1. 適用性回退：selfUseOnly 方案 + 非自用類型 → 回退一般貸款
  const applicabilityReverted =
    selected.selfUseOnly &&
    houseTypeProfile !== undefined &&
    !houseTypeProfile.isSelfUseOnly
  const effective: LoanProgramProfile = applicabilityReverted ? general : selected
  const appliedProgram: LoanProgram = effective.program

  // overrides（可編輯）在計算前覆寫對應預設
  const ltvPct = overrides?.ltvPct ?? effective.defaultLtvPct
  const ratePct = overrides?.ratePct ?? effective.defaultRatePct
  const cap = overrides?.cap ?? effective.loanCapWan

  const price = Math.max(0, purchasePrice)

  // 鑑價比例（USER ASSUMPTION；design §5.3）。未提供→100（等同鑑價=成交價 → 完全重現現況）。
  // 守衛（FR-A7 / NFR-2），語意域閉區間 [0,100]：
  //   - undefined / NaN / 非有限 → 100（no-op，回安全現況）
  //   - 其餘 → clamp 到 [0,100]（負值/≤0 → 0 → 借 0、頭期款=成交價；>100 → 100）
  // 兩類無效值刻意不對稱（NaN→100 vs 負→0），見 FR-A7。
  const rawRatio = overrides?.appraisalRatioPct
  const appraisalRatioPct =
    rawRatio === undefined || !Number.isFinite(rawRatio)
      ? 100
      : Math.min(100, Math.max(0, rawRatio))
  const appraisalValue = (price * appraisalRatioPct) / 100
  const loanBase = Math.min(appraisalValue, price) // 鑑價 floor 在 LTV 之前
  const appraisalBinding = appraisalRatioPct < 100 && appraisalValue < price

  const baseLoanable = (loanBase * ltvPct) / 100

  let loanAmount: number
  let blendedRate: number

  if (baseLoanable <= cap) {
    // 額度上限不綁定 → 全額以方案利率
    loanAmount = baseLoanable
    blendedRate = ratePct
  } else {
    // 超出額度上限 → 超出部分以「一般貸款」LTV/利率補足（混合貸款）
    const capPart = cap // 以方案利率
    const excessWanted = baseLoanable - cap
    // 一般貸款可補足的上限（以一般 LTV 計、扣掉已貸的 cap 部分）。
    // 以 loanBase（非 price）為底，使鑑價 floor 一致套用於補足段（design §5.3）。
    const generalLoanable = (loanBase * general.defaultLtvPct) / 100 - cap
    const excessPart = Math.max(0, Math.min(excessWanted, generalLoanable))
    loanAmount = capPart + excessPart
    // 本金加權利率（供月供/利息計算）
    blendedRate =
      loanAmount > 0
        ? (capPart * ratePct + excessPart * general.defaultRatePct) / loanAmount
        : ratePct
  }

  const initialInvestment = price - loanAmount

  return {
    loanAmount,
    blendedRate,
    initialInvestment,
    appliedProgram,
    applicabilityReverted,
    appraisalRatioPct,
    appraisalValue,
    loanBase,
    appraisalBinding,
  }
}

/**
 * 預售屋資金結構解析（design §4.1/§4.2；成屋/預售屋貸款模型）。
 *
 * 使用者確認的心智模型（原始需求 messages 4, 11）：買價 XXXX 萬，預售屋先付頭期款
 * （訂金＋簽約金＋各期開工款），剩餘的「貸款母數」= 買價 − 頭期款，再去跟銀行貸款；
 * 銀行能貸的成數受鑑價/方案/成數（/個人信用）影響。關鍵修正：**LTV 乘的是貸款母數
 * （買價 − 頭期款），不是買價**。例：買價 1321、頭期款 321、LTV 70% → 母數 1000、
 * 銀行貸款 1000×0.7 = 700、自備款 1000 − 700 = 300、今日總現金 = 321 + 300 = 621。
 *
 * 本函數為純減法——**不做任何天花板運算**。bankLoan 由呼叫端以貸款母數
 * （買價 − 頭期款）為基準呼叫 resolveLoan(買價−頭期款,…).loanAmount 提供（§2：鑑價 floor
 * / LTV / 額度上限 / 混合 / 適用性回退皆已套用於母數基準），本函數只消費該值並相減。
 *
 * 誠實標示（§8）：bankLoan 為「方案/成數/鑑價上限」的估算基準，非核貸保證；不建模個人信用。
 *
 * 守衛（§4.2；無除法 → 任何輸入皆有限、無 NaN/Infinity）：
 *   - 買價：非有限 → 0；負 → 0。
 *   - 頭期款：空白/NaN/非有限 → 0（= 0-down，退化成成屋等效）；負 → clamp 0；≥ 買價 → clamp 買價。
 *   - bankLoan：非有限 → 0；負 → 0（resolveLoan 已 ≥ 0，此為雙重保險）。
 *
 * ⚠️ bankLoan = min(bankLoan, loanBasis) 的 min 為 load-bearing：resolveLoan 不 clamp
 *    ltvPct ≤ 100，故 bankLoan 可能 > loanBasis（LTV override >100 + 一般貸款 cap Infinity）。
 *    此 min 保證貸款 ≤ 貸款母數、自備款 ≥ 0；不得移除（AC-P7 釘死）。
 *
 * @param purchasePrice 買價（萬元；呼叫端已保證 Number.isFinite）
 * @param downPaymentInput 頭期款（萬元；可能 NaN/負/空/≥買價）
 * @param bankLoan resolveLoan(買價−頭期款,…).loanAmount（已含鑑價 floor / LTV / cap / 混合 / 回退）
 */
export function resolvePresaleFunding(
  purchasePrice: number,
  downPaymentInput: number,
  bankLoan: number,
): PresaleFunding {
  const price = Number.isFinite(purchasePrice) ? Math.max(0, purchasePrice) : 0
  // 頭期款守衛：空白/NaN/非有限 → 0；負 → 0；≥ 買價 → clamp 買價。
  const dpRaw = Number.isFinite(downPaymentInput) ? downPaymentInput : 0
  const dp = Math.min(Math.max(0, dpRaw), price)

  const loanBasis = Math.max(0, price - dp) // 貸款母數 ∈ [0, price]
  // clamp ≥0 AND ≤ loanBasis（load-bearing min；見上方 ⚠️）
  const loan = Number.isFinite(bankLoan) ? Math.max(0, Math.min(bankLoan, loanBasis)) : 0
  const selfPayRemainder = loanBasis - loan // 自備款 ∈ [0, loanBasis]
  const totalCashNow = price - loan // 今日總現金 = 頭期款 + 自備款 ∈ [0, price]

  return {
    loanBasis,
    bankLoan: loan,
    downPayment: dp,
    selfPayRemainder,
    totalCashNow,
  }
}
