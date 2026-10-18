/**
 * 房產財務試算引擎
 * 計算「現在出售」vs「持有出租」的投資報酬
 */

import type {
  PropertyData,
  FinancialData,
  ScenarioData,
  MarketData,
  AnalysisResult,
  SellNowResult,
  HoldAndRentResult,
  YearlyProjection,
  FormulaLine,
  CardBreakdown,
  EndWealthResult,
  IdleCashConvention,
  ExistingHomeLoanInput,
  ExistingHomeLoanResolved,
} from '../types';
import { resolveExpectedSellingPrice } from './liquidity';
import type { LiquidityLight } from './scorecard';

/**
 * 共用金額格式化（萬元，預設 1 dp），與 ResultsPanel.formatMoney 的捨入一致。
 *
 * 透明度分解（design §5.2）要求：公式字串中代入的數字字面，必須與卡片上
 * 顯示的數字「位數一致」，才能讓使用者手算對得起來、且說明不會與計算漂移。
 * 因此這裡用與 ResultsPanel 相同的 toLocaleString('zh-TW', 1dp) 規則。
 */
export function formatMoneyBreakdown(value: number, decimals: number = 1): string {
  return value.toLocaleString('zh-TW', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}
/** 內部簡寫：萬元 1 dp 格式化（供引擎建構 breakdown 公式字串）。 */
const f = (v: number): string => formatMoneyBreakdown(v);

/**
 * 共用百分比格式化（供年化行等 % 數值），與 ResultsPanel.formatPercent 完全一致：
 * 有限 → `${value.toFixed(2)}%`；非有限（NaN / Infinity，即年化 sentinel）→ '—'。
 *
 * 透明度分解（design §5.5 #11/#12）要求：年化行公式字串裡的百分比，必須用與卡片
 * 相同的格式化規則，才不會出現 'NaN%' / 'Infinity%'；sentinel 時字串直接呈現 '—'
 * （元件逐字 render，不另行判斷），確保說明與卡片一致、且不外洩哨兵值。
 */
export function formatPercentBreakdown(value: number): string {
  return Number.isFinite(value) ? `${value.toFixed(2)}%` : '—';
}
/** 內部簡寫：百分比格式化（供引擎建構年化行公式字串）。 */
const fp = (v: number): string => formatPercentBreakdown(v);

/**
 * 流動性折價 note（含 D5 型別化件數來源的誠實標示；design §5）。
 *
 *   - 未套用折價 → 「未套用流動性折價」。
 *   - 有套用：
 *       型別化成功（countsBasis==='byType' 且有房屋類型）→ 「依{type}成交件數…」；
 *       回退不分類型（basisLabel 存在，例「流動性以不分類型件數估算」）→ 併入該標示；
 *       其餘 → 既有通則「高流動性區折價小…」。
 *
 * 僅組字串、不做任何算術（折價值已由 liquidity.ts 解出並 thread 進 scenario.liquidity）。
 */
function liquidityNote(scenario: ScenarioData, appliedPct: number): string {
  if (!(appliedPct > 0)) return '未套用流動性折價';
  const base = '高流動性區折價小（成交件數多→百分位高→折價%低）';
  const typeName = scenario.houseTypeProfile?.type;
  const basis = scenario.liquidity?.countsBasis;
  const basisLabel = scenario.liquidity?.basisLabel;
  if (basis === 'byType' && typeName) {
    return `${base}；依「${typeName}」成交件數估算流動性`;
  }
  if (basisLabel) {
    // 型別化回退：併入 AC-006.6 誠實標示。
    return `${base}；${basisLabel}`;
  }
  return base;
}

// ===========================================
// 常數設定
// ===========================================

/** 交易成本常數 */
const TRANSACTION_COSTS = {
  agentFeeRate: 0.04,      // 仲介費 4%（買賣雙方各 2%，此處算賣方）
  notaryFee: 3,            // 代書費（萬元）
  stampTaxRate: 0.001,     // 契稅印花稅等（0.1%）
};

/** 房地合一稅率（依持有年限） */
const CAPITAL_GAINS_TAX_RATES = {
  withinOneYear: 0.45,     // 持有 1 年內：45%
  withinTwoYears: 0.35,    // 持有 2 年內：35%
  withinFiveYears: 0.20,   // 持有 2-5 年：20%
  withinTenYears: 0.15,    // 持有 5-10 年：15%
  overTenYears: 0.10,      // 持有 10 年以上：10%
};

// ===========================================
// 輔助函數
// ===========================================

/**
 * 計算月供金額（本息攤還）
 * @param principal 貸款本金（萬元）
 * @param annualRate 年利率（%，例如 2.1）
 * @param years 貸款年限
 * @returns 月供金額（萬元）
 */
export function calculateMonthlyPayment(
  principal: number,
  annualRate: number,
  years: number
): number {
  if (principal <= 0 || years <= 0) return 0;
  
  const monthlyRate = annualRate / 100 / 12;
  const numPayments = years * 12;
  
  if (monthlyRate === 0) {
    return principal / numPayments;
  }
  
  const payment = (
    (principal * monthlyRate * Math.pow(1 + monthlyRate, numPayments)) /
    (Math.pow(1 + monthlyRate, numPayments) - 1)
  );
  
  return payment;
}

/**
 * 計算指定年數後的剩餘本金
 */
export function calculateRemainingPrincipal(
  principal: number,
  annualRate: number,
  loanYears: number,
  elapsedYears: number
): number {
  if (principal <= 0 || loanYears <= 0) return 0;
  if (elapsedYears >= loanYears) return 0;
  
  const monthlyRate = annualRate / 100 / 12;
  const totalMonths = loanYears * 12;
  const elapsedMonths = elapsedYears * 12;
  
  if (monthlyRate === 0) {
    return principal * (1 - elapsedMonths / totalMonths);
  }
  
  // 剩餘本金 = P * [(1+r)^n - (1+r)^k] / [(1+r)^n - 1]
  const remaining = principal * (
    (Math.pow(1 + monthlyRate, totalMonths) - Math.pow(1 + monthlyRate, elapsedMonths)) /
    (Math.pow(1 + monthlyRate, totalMonths) - 1)
  );
  
  return Math.max(0, remaining);
}

/**
 * 既有房屋原始購屋貸款情境核心解析（甲案；design §2 / FEAT-001）。
 *
 * sell-vs-keep 的唯一貸款情境：由「當初怎麼買」（買價、原始銀行貸款 L0、利率、年限、
 * 已持有年數）攤還出今日剩餘本金與 N 年後剩餘本金，同驅兩卡；equityBasis = 買價 − L0
 * 為兩卡初始投入的唯一來源。新購頭期款（成屋自備款 / 預售頭期款）為 record-only，
 * 絕不進入本函數的攤還母數（污染路徑在結構上消失）。
 *
 * 計算：
 *   remainingToday = calculateRemainingPrincipal(L0, ratePct, termYears, elapsedYears)
 *   remainingAtN   = calculateRemainingPrincipal(L0, ratePct, termYears, elapsedYears + N)
 *   equityBasis    = purchasePrice − L0
 *   monthlyPayment = calculateMonthlyPayment(L0, ratePct, termYears)
 *
 * 邊界守衛（design §2.4；皆委派既有純函數，保證有限、無 NaN/Infinity）：
 *   - L0 <= 0 或 termYears <= 0 → remaining* = 0、monthlyPayment = 0。
 *   - elapsedYears >= termYears → remaining* = 0（已清償）。
 *   - ratePct = 0（m=0）→ 線性攤還。
 *   - equityBasis 可為負（L0 > 買價）；不 clamp（design §5 單一來源，誠實呈現）。
 *   - N 非有限 → 視為 0（remainingAtN 退回 remainingToday）。
 */
export function resolveExistingHomeLoan(
  input: ExistingHomeLoanInput
): ExistingHomeLoanResolved {
  const { purchasePrice, originalBankLoan, ratePct, termYears, elapsedYears, N } = input;
  const e = Number.isFinite(elapsedYears) ? Math.max(0, elapsedYears) : 0;
  const n = Number.isFinite(N) ? Math.max(0, N) : 0;
  const remainingToday = calculateRemainingPrincipal(originalBankLoan, ratePct, termYears, e);
  const remainingAtN = calculateRemainingPrincipal(originalBankLoan, ratePct, termYears, e + n);
  const equityBasis = purchasePrice - originalBankLoan;
  const monthlyPayment = calculateMonthlyPayment(originalBankLoan, ratePct, termYears);
  return { remainingToday, remainingAtN, equityBasis, monthlyPayment };
}

/**
 * 計算持有年數（從購入日到現在）
 */
export function calculateHoldingYears(purchaseDate: string): number {
  if (!purchaseDate) return 0;
  
  const purchase = new Date(purchaseDate);
  const now = new Date();
  const diffYears = (now.getTime() - purchase.getTime()) / (1000 * 60 * 60 * 24 * 365);
  
  return Math.max(0, diffYears);
}

/**
 * 解析「已持有年數」（elapsedYears）的單一來源（FEAT-001 / design §2）。
 *
 * 優先序：scenario.elapsedYearsOverride（有限 → clamp ≥0）> calculateHoldingYears(purchaseDate)。
 * 讓既有房屋攤還與稅率級距可由使用者明確輸入的「已持有年數」驅動、與執行時刻無關；
 * 未提供覆寫時完全退回既有 purchaseDate 行為（既有 oracle 不受影響）。
 */
function resolveElapsedYears(property: PropertyData, scenario: ScenarioData): number {
  const override = scenario.elapsedYearsOverride;
  if (override !== undefined && Number.isFinite(override)) {
    return Math.max(0, override);
  }
  return calculateHoldingYears(property.purchaseDate);
}

/**
 * 計算房地合一稅率
 */
export function getCapitalGainsTaxRate(holdingYears: number): number {
  if (holdingYears <= 1) return CAPITAL_GAINS_TAX_RATES.withinOneYear;
  if (holdingYears <= 2) return CAPITAL_GAINS_TAX_RATES.withinTwoYears;
  if (holdingYears <= 5) return CAPITAL_GAINS_TAX_RATES.withinFiveYears;
  if (holdingYears <= 10) return CAPITAL_GAINS_TAX_RATES.withinTenYears;
  return CAPITAL_GAINS_TAX_RATES.overTenYears;
}

/**
 * 計算交易成本
 */
export function calculateTransactionCosts(sellingPrice: number): number {
  const agentFee = sellingPrice * TRANSACTION_COSTS.agentFeeRate;
  const stampTax = sellingPrice * TRANSACTION_COSTS.stampTaxRate;
  return agentFee + TRANSACTION_COSTS.notaryFee + stampTax;
}

/**
 * 計算年度持有成本（含維修費；FEAT-002 / design §3.1 / FR-F4）。
 *
 * `annualHoldingCosts = 管理費×12/1e4 + 房屋稅/1e4 + 地價稅/1e4 + 保險/1e4 + 維修費`，
 * 其中 `維修費 = 今日現值 × annualMaintenanceRatePct/100`。維修費為「以今日現值為基數」
 * 的固定年成本（不隨房價成長逐年變），與出租所得稅（rent-dependent，於 calculateHoldAndRent
 * 逐年計）分離——故本函數不含出租所得稅。
 *
 * **引擎 absent 慣例**：`financial.annualMaintenanceRatePct` 未提供（undefined）→ 維修 0
 *（中性，重現既有行為）；「預設 1%」為 UI 預帶（App 初始 state），非引擎 absent 行為，
 * 使既有未設此欄位的 oracle 測試逐字不變（無聲漂移保護，與 FEAT-001 一致）。
 *
 * @param financial 財務資料（讀取既有成本 + annualMaintenanceRatePct）
 * @param currentValue 今日現值（萬元；維修費基數）。未提供 → 0（維修 0，退回純基本成本）。
 */
export function calculateAnnualHoldingCosts(
  financial: FinancialData,
  currentValue: number = 0
): number {
  const managementFee = financial.monthlyManagementFee * 12 / 10000; // 轉萬元
  const propertyTax = financial.annualPropertyTax / 10000;
  const landTax = financial.annualLandTax / 10000;
  const insurance = financial.annualInsurance / 10000;
  const maintenanceRatePct = financial.annualMaintenanceRatePct ?? 0;
  const maintenance = currentValue * maintenanceRatePct / 100;

  return managementFee + propertyTax + landTax + insurance + maintenance;
}

/**
 * 單年維修費（萬元；design §3.1 / FR-F4）= 今日現值 × 維修%/100。
 * 供 breakdown 的 keep.maintenance per-year 因子行（absent rate → 0）。
 */
export function calculateAnnualMaintenance(
  financial: FinancialData,
  currentValue: number
): number {
  const maintenanceRatePct = financial.annualMaintenanceRatePct ?? 0;
  return currentValue * maintenanceRatePct / 100;
}

/**
 * 單年出租所得稅（萬元；design §3.1 / FR-F8）= 有效年租 × 邊際稅率 × 課稅比例。
 *
 * **引擎 absent 慣例**：`rentalIncomeTaxEnabled` 未提供或 false → 稅 0（中性）。
 * 開啟時以 rentalIncomeTaxRatePct（%）與 rentalIncomeTaxableRatio（0..1）計；兩者 absent → 0。
 * 「預設開啟 + 預帶 5% / 100%」為 UI 預帶語意，非引擎 absent 行為。
 */
export function calculateAnnualRentalIncomeTax(
  financial: FinancialData,
  effectiveAnnualRent: number
): number {
  if (financial.rentalIncomeTaxEnabled !== true) return 0;
  const ratePct = financial.rentalIncomeTaxRatePct ?? 0;
  const taxableRatio = financial.rentalIncomeTaxableRatio ?? 0;
  return effectiveAnnualRent * (ratePct / 100) * taxableRatio;
}

/**
 * 計算有效年租金收入（扣除空置率）
 */
export function calculateEffectiveAnnualRent(
  monthlyRent: number,
  vacancyRate: number
): number {
  const grossAnnualRent = monthlyRent * 12 / 10000; // 轉萬元
  const effectiveRent = grossAnnualRent * (1 - vacancyRate / 100);
  return effectiveRent;
}

/**
 * 「現在出售」在第 year 年的累積報酬（唯一定義）
 *
 * 把「今天賣房拿到的淨收入」投入替代投資（alternativeInvestmentReturn）後，
 * 到第 year 年的總報酬。這是整個 app 中「現在出售線」的單一來源：
 * 卡片（calculateSellNow）、圖表（generateYearlyProjections / ComparisonChart
 * 兩個分支）、損益兩平（calculateBreakEvenYears）都必須走這個函數，
 * 才能在 alternativeInvestmentReturn 改變時一起連動。
 *
 * 公式：pureProfit + netProceeds × ((1 + alt/100)^year − 1)
 *   - year = 0 → pureProfit（還沒有時間再投資）
 *   - 使用 alternativeInvestmentReturn（替代投資報酬率），
 *     絕不使用 sellNow.annualizedReturn（那是房產本身的年化，語意不同）。
 *
 * @param sellNow calculateSellNow 的結果（提供 pureProfit / netProceeds）
 * @param year 再投資的年數
 * @param alternativeInvestmentReturn 替代投資報酬率（%）
 * @returns 第 year 年的「現在出售」累積總報酬（萬元）
 */
export function sellNowTrajectory(
  // 只讀 pureProfit / netProceeds；以 Pick 放寬型別，讓內部可餵「尚未補齊
  // breakdown/annualizationYears」的中間物件（完整 SellNowResult 仍可指派，行為不變）。
  sellNow: Pick<SellNowResult, 'pureProfit' | 'netProceeds'>,
  year: number,
  alternativeInvestmentReturn: number
): number {
  return (
    sellNow.pureProfit +
    sellNow.netProceeds *
      (Math.pow(1 + alternativeInvestmentReturn / 100, year) - 1)
  );
}

/**
 * 年化報酬率的 sentinel（哨兵值）
 *
 * 當年化報酬率在數學上無法定義時回傳此值，而非 Infinity / NaN 的隨機污染：
 *   - years = 0：指數 1/years = 1/0 → Infinity（複利期數為 0 無意義）
 *   - initialInvestment <= 0：分母 ≤ 0（貸款 ≥ 購入價，無頭期款基準）
 *   - 複利底數為負：(1 + totalReturn/initialInvestment) < 0 時取分數次方 → NaN
 *     （負權益／虧損超過本金，年化無實數解）
 *
 * 慣例：全專案統一用 NaN 當 sentinel；UI 以 Number.isFinite 判斷，
 * 非有限值一律顯示 '—'。calculateSellNow 與 calculateHoldAndRent 兩邊
 * 必須套用「完全相同」的守衛邏輯（見 annualizedReturnOrSentinel）。
 */
const ANNUALIZED_RETURN_SENTINEL = NaN;

/**
 * 計算年化報酬率，無法定義時回傳 ANNUALIZED_RETURN_SENTINEL（NaN）。
 *
 * 公式：((initialInvestment + totalReturn) / initialInvestment)^(1/years) − 1，再 ×100。
 *
 * 守衛（任一成立即回 sentinel）：
 *   1. years <= 0            → 期數無意義（避免 ^(1/0) = Infinity）
 *   2. initialInvestment <= 0 → 無正的投入基準（避免除以 0 或負數）
 *   3. base < 0              → 負底數取分數次方 → NaN（負權益）
 *
 * base = (initialInvestment + totalReturn) / initialInvestment。
 */
function annualizedReturnOrSentinel(
  initialInvestment: number,
  totalReturn: number,
  years: number
): number {
  if (years <= 0 || initialInvestment <= 0) {
    return ANNUALIZED_RETURN_SENTINEL;
  }
  const base = (initialInvestment + totalReturn) / initialInvestment;
  if (base < 0) {
    return ANNUALIZED_RETURN_SENTINEL;
  }
  return (Math.pow(base, 1 / years) - 1) * 100;
}

// ===========================================
// 主要計算函數
// ===========================================

/**
 * 計算「現在出售」情境
 *
 * 語意：「現在出售」= 今天立刻賣，再把淨收入投入替代投資
 * - 預估售價 = 當前市價（basePrice），不套用成長率
 * - 純獲利（pureProfit）= 淨收入 − 初始投入（今天賣的即時損益）
 * - 再投資報酬 = 淨收入投入 alternativeInvestmentReturn 到持有期末的複利成長
 * - 總報酬 = 純獲利 + 再投資報酬（與圖表、損益兩平共用 sellNowTrajectory）
 *
 * 這樣「現在出售」才能和「持有出租」在同一個時間視野（holdingPeriodYears）
 * 下公平比較；再投資一律使用 scenario.alternativeInvestmentReturn。
 */
export function calculateSellNow(
  property: PropertyData,
  financial: FinancialData,
  scenario: ScenarioData,
  marketData: MarketData | null
): SellNowResult {
  // 預估「目前售價」= current-price basis（design §5.1 precedence：user > mcp > growth）。
  // 「現在出售」= 今天賣，照用這個當前市價、不套用成長率。
  //   - source 'user'：使用者輸入覆寫
  //   - source 'mcp' ：區域均價（averagePrice × area），＝既有 basePrice 行為
  //   - source 'growth'：無市場/使用者資料 → 退回 purchasePrice（＝整合前行為）
  const resolved = resolveExpectedSellingPrice(
    scenario.userExpectedSellingPrice,
    marketData,
    property
  );
  const grossSellingPrice = resolved.price !== null
    ? resolved.price
    : property.purchasePrice; // growth fallback：沿用整合前的 basePrice（purchasePrice）

  // 流動性折價（design §2.3）：套用在「毛售價」上，於交易成本與稅之前。
  // 未提供 liquidity 時 discountFactor=1 → 完全等於整合前行為。
  const discountFactor = scenario.liquidity?.discountFactor ?? 1;
  const estimatedSellingPrice = grossSellingPrice * discountFactor;
  
  // 交易成本
  const transactionCosts = calculateTransactionCosts(estimatedSellingPrice);
  
  // 剩餘貸款（基於「已持有年數」；FEAT-001：優先 scenario.elapsedYearsOverride，否則由 purchaseDate 推得）
  const holdingYears = resolveElapsedYears(property, scenario);
  const remainingLoan = calculateRemainingPrincipal(
    financial.loanAmount,
    financial.loanInterestRate,
    financial.loanTerm,
    holdingYears
  );
  
  // 房地合一稅
  // 注意：capitalGain = 售價 − 購入價，未扣除可抵減的「取得成本 / 改良費用」
  // （如仲介費、契稅、代書費、裝修等）。真實房地合一稅基應再扣除這些成本，
  // 因此此處的 capitalGain 偏高、算出的稅額偏高（保守 / overstates 房地合一稅）。
  const capitalGain = estimatedSellingPrice - property.purchasePrice;
  const taxRate = getCapitalGainsTaxRate(holdingYears);
  const capitalGainsTax = capitalGain > 0 ? capitalGain * taxRate : 0;
  
  // 淨收入（賣房後拿到的現金）
  const netProceeds = estimatedSellingPrice - transactionCosts - remainingLoan - capitalGainsTax;
  
  // 初始投入（頭期款）= 購入總價 - 貸款金額
  const initialInvestment = property.purchasePrice - financial.loanAmount;
  
  // 純獲利 = 淨收入 - 初始投入（引擎沿用；為 headline/年化/圖表的唯一來源，絕不改動）。
  const pureProfit = netProceeds - initialInvestment;

  // 誠實拆解（display-only；甲案）：把「純獲利」拆成兩條使用者看得懂的誠實項目——
  //   1) 房價損益 = 預估售價 − 購入價（房子本身的漲跌；多半是小額，甚至小虧）。
  //   2) 收回已繳出去的房貸 = pureProfit − 房價損益（＝過去已還本金以「剩餘貸款變少」
  //      形式回到口袋的淨值回收殘差）。
  // 兩者相加「恆等於」pureProfit（priceGainLoss + equityRecovery === pureProfit，to the cent），
  // 故 headline（總報酬/期末財富/年化/建議）byte-identical 不變。此處無任何新財務邏輯，
  // 僅對既有 pureProfit 做可逆的加減拆分（anti-drift：equityRecovery 由殘差定義，保證對帳）。
  const priceGainLoss = estimatedSellingPrice - property.purchasePrice;
  const equityRecovery = pureProfit - priceGainLoss;

  // 購入至今累計已繳「利息」（memo 用；沉沒成本）。由既有攤還純函數導出，非杜撰：
  //   已還本金(過去) = 原始貸款 − 今日剩餘本金
  //   累計已繳房貸(過去) = 月付 × 已持有月數
  //   已繳利息(過去) = 累計已繳房貸 − 已還本金
  // 守衛：holdingYears<=0（尚未持有/未來購入日）→ 無過去繳款 → 0（不杜撰數字）。
  const elapsedMonthlyPayment = calculateMonthlyPayment(
    financial.loanAmount,
    financial.loanInterestRate,
    financial.loanTerm
  );
  const principalRepaidOverElapsed = financial.loanAmount - remainingLoan;
  const elapsedInterestPaid = holdingYears > 0
    ? Math.max(0, elapsedMonthlyPayment * holdingYears * 12 - principalRepaidOverElapsed)
    : 0;
  
  // 再投資報酬 + 總報酬：透過共用的 sellNowTrajectory 計算，
  // 在設定的持有期末（scenario.holdingPeriodYears）用 alternativeInvestmentReturn 複利。
  // 先組一個 partial result 餵給 helper（它只讀 pureProfit / netProceeds）。
  // 流動性折價 telemetry（誠實顯示用）：折價前毛價 + 實際套用的折價 %
  const appliedLiquidityDiscountPct = scenario.liquidity?.discountPct ?? 0;

  const totalReturn = sellNowTrajectory(
    { pureProfit, netProceeds },
    scenario.holdingPeriodYears,
    scenario.alternativeInvestmentReturn
  );
  const reinvestmentReturn = totalReturn - pureProfit;
  
  // 年化報酬率：單一前向視野（design addendum §0/§1）——以未來 N 年年化（與右卡同基準）。
  // 透過共用 sentinel 守衛（years<=0 / initialInvestment<=0 / 負底數 → NaN），
  // 與 calculateHoldAndRent 同一套邏輯。
  const annualizedReturn = annualizedReturnOrSentinel(
    initialInvestment,
    totalReturn,
    scenario.holdingPeriodYears
  );

  // 單一前向視野（design addendum §0）：現在出售與持有出租均以未來 N 年年化。
  const annualizationYears = scenario.holdingPeriodYears;

  // 透明度分解（design §5；FEAT-001 建立核心行與總公式，字串數字取自上方 local，
  // 與計算同源、不另行重算 → 不漂移。完整逐行文案與 UI expander 於 FEAT-004 擴充）。
  const lines: FormulaLine[] = [
    {
      id: 'sellNow.estimatedSellingPrice',
      label: '預估售價',
      value: estimatedSellingPrice,
      unit: '萬',
      formula: `毛價 ${f(grossSellingPrice)} × (1 − 流動性折價 ${appliedLiquidityDiscountPct}%) = ${f(estimatedSellingPrice)}`,
      // 流動性折價 note + D5 型別化件數來源（design §5）：型別化成功 → 「依{type}件數」；
      // 回退不分類型 → 「以不分類型件數估算」（scenario.liquidity.basisLabel）。
      note: liquidityNote(scenario, appliedLiquidityDiscountPct),
    },
    {
      id: 'sellNow.transactionCosts',
      label: '交易成本',
      value: transactionCosts,
      unit: '萬',
      formula: `售價 ${f(estimatedSellingPrice)} × (4% 仲介 + 0.1% 印花) + 3 代書 = ${f(transactionCosts)}`,
    },
    {
      id: 'sellNow.remainingLoan',
      label: '清償貸款',
      value: remainingLoan,
      unit: '萬',
      formula: `購入貸款依已持有 ${f(holdingYears)} 年攤還後之剩餘本金 = ${f(remainingLoan)}`,
    },
    {
      id: 'sellNow.capitalGainsTax',
      label: '房地合一稅',
      value: capitalGainsTax,
      unit: '萬',
      formula: `max(售價 ${f(estimatedSellingPrice)} − 購入價 ${f(property.purchasePrice)}, 0) × 稅率 ${getCapitalGainsTaxRate(holdingYears) * 100}% = ${f(capitalGainsTax)}`,
      // D6 稅基註記（AC-008.5）：稅基 = 售價 − 購入價，未扣可抵減的取得成本/改良費用
      // （仲介費、契稅、代書費、裝修等），為保守估計（偏高）；精確稅基屬 Phase 2。
      note: `持有 ${f(holdingYears)} 年；稅基 = 售價 − 購入價，未扣可抵減取得成本/改良費用，為保守估計（偏高），精確稅基屬 Phase 2`,
    },
    {
      id: 'sellNow.netProceeds',
      label: '淨收入（賣房後現金）',
      value: netProceeds,
      unit: '萬',
      formula: `售價 ${f(estimatedSellingPrice)} − 交易 ${f(transactionCosts)} − 清償 ${f(remainingLoan)} − 稅 ${f(capitalGainsTax)} = ${f(netProceeds)}`,
    },
    {
      id: 'sellNow.initialInvestment',
      label: '初始投入（頭期款）',
      value: initialInvestment,
      unit: '萬',
      formula: `購入價 ${f(property.purchasePrice)} − 貸款 ${f(financial.loanAmount)} = ${f(initialInvestment)}`,
    },
    // 純獲利（引擎內部對帳行；保留供恆等式 pureProfit + reinvestment = totalReturn 與既有測試）。
    {
      id: 'sellNow.pureProfit',
      label: '純獲利',
      value: pureProfit,
      unit: '萬',
      formula: `淨收入 ${f(netProceeds)} − 初始投入 ${f(initialInvestment)} = ${f(pureProfit)}`,
    },
    // 誠實拆解行（甲案；display-only）：房價損益 ＋ 收回已繳出去的房貸 = 純獲利（to the cent）。
    {
      id: 'sellNow.priceGainLoss',
      label: '房價損益',
      value: priceGainLoss,
      unit: '萬',
      formula: `預估售價 ${f(estimatedSellingPrice)} − 購入價 ${f(property.purchasePrice)} = ${f(priceGainLoss)}`,
      note: '房子本身的漲跌（買賣價差）；多半為小額，甚至小虧。',
    },
    {
      id: 'sellNow.equityRecovery',
      label: '收回已繳出去的房貸',
      value: equityRecovery,
      unit: '萬',
      formula: `純獲利 ${f(pureProfit)} − 房價損益 ${f(priceGainLoss)} = ${f(equityRecovery)}`,
      // 誠實 memo：只有本金部分可回收；已繳利息（資金成本）不會回收。
      // holdingYears>0 且可導出利息 → 補上利息數字；否則維持質性描述（不杜撰）。
      note: elapsedInterestPaid > 0
        ? `僅本金部分可回收；已繳利息（資金成本）不會回收。購入至今已繳利息 ≈ ${f(elapsedInterestPaid)} 萬（沉沒成本，不計入）。`
        : '僅本金部分可回收；已繳利息（資金成本，沉沒成本）不會回收。',
    },
    {
      id: 'sellNow.reinvestmentReturn',
      label: '變現投入股市',
      value: reinvestmentReturn,
      unit: '萬',
      formula: `淨收入 ${f(netProceeds)} × ((1 + 股市報酬率 ${scenario.alternativeInvestmentReturn}%)^${scenario.holdingPeriodYears} − 1) = ${f(reinvestmentReturn)}`,
      // design addendum §0/§2.2：左卡單一前向視野註記（總報酬與年化均以未來 N 年計）。
      note: `總報酬與年化均以未來 ${scenario.holdingPeriodYears} 年計（與右卡同視野）；購入至今為沉沒期間，不計入決策年化。`,
    },
    // design §5.5 #11（年化，unit '%'）：公式字串用與卡片相同的 fp()（非有限→'—'），
    // 代入的 initialInvestment/totalReturn/annualizationYears 皆為本函數自身 local（不漂移）。
    {
      id: 'sellNow.annualized',
      label: '年化報酬率',
      value: annualizedReturn,
      unit: '%',
      formula: `((初始 ${f(initialInvestment)} + 總報酬 ${f(totalReturn)}) / 初始 ${f(initialInvestment)})^(1/${annualizationYears}) − 1 = ${fp(annualizedReturn)}（以持有/未來 ${annualizationYears} 年計）`,
      // design addendum §0/§2.2：年化指數 1/N 與再投資指數 ^N 同為未來 N 年（單一前向視野）。
      // 購入至今為沉沒期間，不計入年化。sentinel（前向 N=0 等）時年化顯示 '—'。
      note: `年化指數 1/${scenario.holdingPeriodYears} 與再投資指數 ^${scenario.holdingPeriodYears} 同為未來 N 年；購入至今不計入年化（沉沒期間）。`,
    },
  ];
  const breakdown: CardBreakdown = {
    lines,
    totalFormula: `純獲利 ${f(pureProfit)} + 變現投入股市 ${f(reinvestmentReturn)} = ${f(totalReturn)}`,
  };

  return {
    estimatedSellingPrice,
    transactionCosts,
    remainingLoan,
    capitalGainsTax,
    netProceeds,
    initialInvestment,
    pureProfit,
    priceGainLoss,
    equityRecovery,
    elapsedInterestPaid,
    reinvestmentReturn,
    totalReturn,
    annualizedReturn,
    annualizationYears,
    breakdown,
    appliedLiquidityDiscountPct,
    grossSellingPriceBeforeDiscount: grossSellingPrice,
  };
}

/**
 * 計算「持有出租」情境
 */
export function calculateHoldAndRent(
  property: PropertyData,
  financial: FinancialData,
  scenario: ScenarioData,
  marketData: MarketData | null
): HoldAndRentResult {
  const years = scenario.holdingPeriodYears;

  // 今日現值 basis（design §5.1 precedence：user > mcp > growth）——先解析，供維修費基數
  // （FEAT-002：維修費 = 今日現值 × 維修%/100）與下方未來售價成長共用同一 current-price basis。
  const resolved = resolveExpectedSellingPrice(
    scenario.userExpectedSellingPrice,
    marketData,
    property
  );
  const currentPrice = resolved.price !== null ? resolved.price : property.purchasePrice;

  // 年持有成本（含維修費；FEAT-002）：維修費 = 今日現值 × 維修%/100（absent rate → 0，中性）。
  // 出租所得稅（rent-dependent）於下方逐年計、累加進 totalHoldingCosts（故 headline 恆等式
  // 的「− totalHoldingCosts」自動涵蓋維修與出租所得稅；稅 absent → 0 → 既有 oracle 不變）。
  const annualHoldingCosts = calculateAnnualHoldingCosts(financial, currentPrice);
  const annualMaintenance = calculateAnnualMaintenance(financial, currentPrice);

  // 持有至今年數（供逐年利息的攤還表基準；FEAT-001：優先 scenario.elapsedYearsOverride）
  const currentHoldingYears = resolveElapsedYears(property, scenario);

  // 計算累計租金收入（考慮年增率）＋逐年淨租金現金流（design §1.5；供 holdEndWealth V2）。
  //   逐年淨租金 CF_y = 有效年租_y − 年持有成本(含維修) − 出租所得稅_y − 第 y 年利息。
  //   第 y 年利息 = 第 y 年房貸付款(= monthlyPayment×12) − 第 y 年本金償還，
  //   本金償還由攤還表 calculateRemainingPrincipal(currentHoldingYears+y−1 → +y) 的差推得
  //   （攤還表導出，非等額年金近似；NIT-2）。
  //   出租所得稅_y = 有效年租_y × 邊際稅率 × 課稅比例（enabled 時；FEAT-002 / FR-F8）。
  const monthlyPayment = calculateMonthlyPayment(
    financial.loanAmount,
    financial.loanInterestRate,
    financial.loanTerm
  );
  const annualMortgagePayment = monthlyPayment * 12;
  let totalRentalIncome = 0;
  let totalRentalIncomeTax = 0; // FEAT-002：累計出租所得稅（併入 totalHoldingCosts）
  let firstYearRentalIncomeTax = 0; // 供 keep.rentalIncomeTax per-year 因子行（有效首年年租基準）
  let currentMonthlyRent = financial.expectedMonthlyRent;
  const yearlyNetRentalCF: number[] = [];
  for (let year = 1; year <= years; year++) {
    const annualRent = calculateEffectiveAnnualRent(currentMonthlyRent, financial.vacancyRate);
    totalRentalIncome += annualRent;
    // 出租所得稅_y（FEAT-002 / FR-F8）：有效年租_y × 邊際稅率 × 課稅比例（absent/off → 0）。
    const yearRentalIncomeTax = calculateAnnualRentalIncomeTax(financial, annualRent);
    totalRentalIncomeTax += yearRentalIncomeTax;
    if (year === 1) firstYearRentalIncomeTax = yearRentalIncomeTax;
    // 第 year 年利息（攤還表導出的逐年本金差）
    const principalStart = calculateRemainingPrincipal(
      financial.loanAmount,
      financial.loanInterestRate,
      financial.loanTerm,
      currentHoldingYears + year - 1
    );
    const principalEnd = calculateRemainingPrincipal(
      financial.loanAmount,
      financial.loanInterestRate,
      financial.loanTerm,
      currentHoldingYears + year
    );
    const yearPrincipalRepaid = principalStart - principalEnd;
    const yearInterest = annualMortgagePayment - yearPrincipalRepaid;
    yearlyNetRentalCF.push(annualRent - annualHoldingCosts - yearRentalIncomeTax - yearInterest);
    currentMonthlyRent *= (1 + scenario.rentGrowthRate / 100);
  }

  // 累計持有成本（design §3.1）：年持有成本(含維修) × 年數 + 累計出租所得稅。
  // 出租所得稅 absent/off → totalRentalIncomeTax=0 → 退回 annualHoldingCosts × years（既有基準）。
  const totalHoldingCosts = annualHoldingCosts * years + totalRentalIncomeTax;

  // 累計房貸支出（monthlyPayment 已於上方逐年淨租金計算時求得）
  const totalMortgagePayments = annualMortgagePayment * years;
  
  // 已還本金（currentHoldingYears 已於上方求得）
  const remainingNow = calculateRemainingPrincipal(
    financial.loanAmount,
    financial.loanInterestRate,
    financial.loanTerm,
    currentHoldingYears
  );
  const remainingFuture = calculateRemainingPrincipal(
    financial.loanAmount,
    financial.loanInterestRate,
    financial.loanTerm,
    currentHoldingYears + years
  );
  const principalRepaid = remainingNow - remainingFuture;
  
  // 未來售價：以上方已解析的「今日售價」basis（currentPrice，§5.1 precedence：user > mcp >
  // growth）為基準，以房價年增率成長到持有期末（§5.5：成長只套用一次、依情境套用）。
  //   - source 'user'/'mcp'：以解析出的當前售價為基準成長
  //   - source 'growth'   ：currentPrice 已退回 purchasePrice（＝整合前行為）
  // 成長後的「毛」未來售價（折價前）
  const grossFutureSellingPrice =
    currentPrice * Math.pow(1 + scenario.priceGrowthRate / 100, years);

  // 流動性折價（design §2.3/§5.5）：套用在成長後的未來毛售價上，於成本與稅之前。
  // 未提供 liquidity 時 discountFactor=1 → 完全等於整合前行為。
  const discountFactor = scenario.liquidity?.discountFactor ?? 1;
  const appliedLiquidityDiscountPct = scenario.liquidity?.discountPct ?? 0;
  const futureSellingPrice = grossFutureSellingPrice * discountFactor;
  
  // 未來交易成本
  const futureTransactionCosts = calculateTransactionCosts(futureSellingPrice);
  
  // 未來房地合一稅
  // 注意：futureCapitalGain = 未來售價 − 購入價，同樣未扣除可抵減的
  // 取得成本 / 改良費用，故稅基偏高、算出的稅額偏高（保守 / overstates 房地合一稅）。
  const futureCapitalGain = futureSellingPrice - property.purchasePrice;
  const futureTaxRate = getCapitalGainsTaxRate(currentHoldingYears + years);
  const futureCapitalGainsTax = futureCapitalGain > 0 ? futureCapitalGain * futureTaxRate : 0;
  
  // 計算利息支出（房貸付款 - 本金攤還 = 利息）
  const totalInterestPaid = totalMortgagePayments - principalRepaid;
  
  // 總報酬（從今天決策基準：只扣利息，本金已計入剩餘貸款）
  const totalReturn = 
    totalRentalIncome - 
    totalHoldingCosts - 
    totalInterestPaid +  // 修正：只扣利息，不扣本金
    (futureSellingPrice - futureTransactionCosts - remainingFuture - futureCapitalGainsTax) -
    (property.purchasePrice - financial.loanAmount); // 減去初始投入
  
  // 年化報酬率：與 calculateSellNow 共用同一套 sentinel 守衛
  // （years=0 / initialInvestment<=0 / 負底數 → NaN）。
  // 其餘欄位在 years=0 時本就有限（租金迴圈 0 次 → 0、本金差 0、
  // futureSellingPrice = currentPrice × (1)^0 = currentPrice），不會產生 Infinity。
  const initialInvestment = property.purchasePrice - financial.loanAmount;
  const annualizedReturn = annualizedReturnOrSentinel(
    initialInvestment,
    totalReturn,
    years
  );

  // 年化基準年數（design §4）：持有出租以「情境持有年數」為基準。
  const annualizationYears = years;

  // macro 來源註記（design §5.5）：growthSource==='macro' 時，在未來售價行誠實揭露
  // 房價年增率由總體情境假設 what-if 模型推得（含 CPI/薪資/人口；手調 what-if，非預測）。
  // manual / 未指定 → undefined（不附註記，避免誤導）。只影響文案、不改任何數值。
  const macroGrowthNote: string | undefined =
    scenario.growthSource === 'macro'
      ? (() => {
          const m = scenario.macroAssumptions;
          const macroPart = m
            ? `（CPI ${m.cpiGrowthRate}%、薪資 ${m.salaryGrowthRate}%、人口 ${m.populationGrowthRate}%；手調 what-if，非預測）`
            : '（手調 what-if，非預測）';
          return `房價年增率 ${scenario.priceGrowthRate}% 由總體情境假設模型推得${macroPart}`;
        })()
      : undefined;

  // 透明度分解（design §5；FEAT-001 建立核心行與總公式，字串數字取自上方 local，
  // 與計算同源、不另行重算 → 不漂移。P2 利息/本金拆行、FEAT-004 年化行與 macro 註記）。
  const lines: FormulaLine[] = [
    {
      id: 'hold.totalRentalIncome',
      label: '累計租金收入',
      value: totalRentalIncome,
      unit: '萬',
      formula: `Σ 第1..${years}年 有效年租（含 ${scenario.rentGrowthRate}%/年成長、${financial.vacancyRate}% 空置）= ${f(totalRentalIncome)}`,
    },
    {
      id: 'hold.totalHoldingCosts',
      label: '累計持有成本',
      value: totalHoldingCosts,
      unit: '萬',
      // FEAT-002：含維修（併入年持有成本）與累計出租所得稅。稅=0（absent/off）→ 退回
      // 「年持有成本 X × Y 年 = Z」既有字串（維持既有 anti-drift 末尾數字 == f(Z)）。
      formula:
        totalRentalIncomeTax > 0
          ? `年持有成本(含維修) ${f(annualHoldingCosts)} × ${years} 年 + 累計出租所得稅 ${f(totalRentalIncomeTax)} = ${f(totalHoldingCosts)}`
          : `年持有成本 ${f(annualHoldingCosts)} × ${years} 年 = ${f(totalHoldingCosts)}`,
    },
    {
      id: 'hold.totalInterestPaid',
      label: '累計利息支出',
      value: totalInterestPaid,
      unit: '萬',
      formula: `累計房貸 ${f(totalMortgagePayments)} − 已還本金 ${f(principalRepaid)} = ${f(totalInterestPaid)}`,
      note: '計入報酬',
    },
    {
      id: 'hold.principalRepaid',
      label: '累計本金償還',
      value: principalRepaid,
      unit: '萬',
      formula: `${f(principalRepaid)}（轉為資產：售屋時從剩餘貸款扣除，非損失）`,
      note: '不計入報酬（本金償還轉為資產）',
    },
    {
      id: 'hold.futureSellingPrice',
      label: '預估未來售價',
      value: futureSellingPrice,
      unit: '萬',
      formula: `今日售價 ${f(currentPrice)} × (1 + 房價年增率 ${scenario.priceGrowthRate}%)^${years} × (1 − 流動性折價 ${appliedLiquidityDiscountPct}%) = ${f(futureSellingPrice)}`,
      // design §5.5：growthSource==='macro' 時誠實標示房價年增率由總體情境假設 what-if
      // 模型推得（含 CPI/薪資/人口；手調 what-if，非預測）。manual/未指定 → 不附註記。
      note: macroGrowthNote,
    },
    {
      id: 'hold.futureTransactionCosts',
      label: '未來交易成本',
      value: futureTransactionCosts,
      unit: '萬',
      formula: `未來售價 ${f(futureSellingPrice)} × (4% + 0.1%) + 3 = ${f(futureTransactionCosts)}`,
    },
    {
      id: 'hold.futureCapitalGainsTax',
      label: `房地合一稅（${years}年後）`,
      value: futureCapitalGainsTax,
      unit: '萬',
      formula: `max(未來售價 ${f(futureSellingPrice)} − 購入價 ${f(property.purchasePrice)}, 0) × ${futureTaxRate * 100}% = ${f(futureCapitalGainsTax)}`,
      // D6 稅基註記（AC-008.5）：同 SELL，稅基未扣可抵減取得成本/改良費用，為保守估計（偏高）。
      note: '稅基 = 未來售價 − 購入價，未扣可抵減取得成本/改良費用，為保守估計（偏高），精確稅基屬 Phase 2',
    },
    {
      id: 'hold.remainingLoan',
      label: '清償剩餘貸款',
      value: remainingFuture,
      unit: '萬',
      formula: `攤還 ${f(currentHoldingYears)}+${years} 年後之剩餘本金 = ${f(remainingFuture)}`,
    },
    {
      id: 'hold.initialInvestment',
      label: '初始投入（頭期款）',
      value: initialInvestment,
      unit: '萬',
      formula: `購入價 ${f(property.purchasePrice)} − 貸款 ${f(financial.loanAmount)} = ${f(initialInvestment)}`,
    },
    // design §5.5 #12（年化，unit '%'）：公式字串用與卡片相同的 fp()（非有限→'—'），
    // 代入的 initialInvestment/totalReturn/years 皆為本函數自身 local（不漂移）。
    {
      id: 'hold.annualized',
      label: '年化報酬率',
      value: annualizedReturn,
      unit: '%',
      formula: `((初始 ${f(initialInvestment)} + 總報酬 ${f(totalReturn)}) / 初始 ${f(initialInvestment)})^(1/${years}) − 1 = ${fp(annualizedReturn)}（以持有 ${years} 年計）`,
    },
  ];

  // FEAT-002 貨幣化 KEEP 因子的 per-year 因子行（design §6）：engine-sourced、anti-drift
  //（末尾數字 == f(value)）。僅在「開啟/有值」時 push → absent/off 時 DOM 不回歸（既有測試不變）。
  // 維修行：維修 rate>0 時 push（維修費 = 今日現值 × 維修%/100，per-year 因子）。
  if ((financial.annualMaintenanceRatePct ?? 0) > 0) {
    lines.push({
      id: 'keep.maintenance',
      label: '維修／修繕費（年）',
      value: annualMaintenance,
      unit: '萬',
      formula: `今日現值 ${f(currentPrice)} × 維修 ${financial.annualMaintenanceRatePct}% = ${f(annualMaintenance)}`,
      note: '以今日現值為基數的固定年成本（維修%為使用者假設，可編輯）；已併入累計持有成本',
    });
  }
  // 出租所得稅行：開啟且有值時 push（有效首年年租 × 邊際稅率 × 課稅比例，per-year 因子）。
  if (financial.rentalIncomeTaxEnabled === true && firstYearRentalIncomeTax > 0) {
    const ratePct = financial.rentalIncomeTaxRatePct ?? 0;
    const ratio = financial.rentalIncomeTaxableRatio ?? 0;
    const firstYearEffectiveRent = firstYearRentalIncomeTax / ((ratePct / 100) * ratio);
    lines.push({
      id: 'keep.rentalIncomeTax',
      label: '出租所得稅（年）',
      value: firstYearRentalIncomeTax,
      unit: '萬',
      formula: `有效年租 ${f(firstYearEffectiveRent)} × 邊際稅率 ${ratePct}% × 課稅比例 ${ratio} = ${f(firstYearRentalIncomeTax)}`,
      note: '出租所得稅預設開啟，可關閉／改率；逐年以該年有效年租計、累計已併入持有成本',
    });
  }

  const breakdown: CardBreakdown = {
    lines,
    totalFormula:
      `租金 ${f(totalRentalIncome)} − 持有 ${f(totalHoldingCosts)} − 利息 ${f(totalInterestPaid)} + ` +
      `(未來售價 ${f(futureSellingPrice)} − 交易 ${f(futureTransactionCosts)} − 稅 ${f(futureCapitalGainsTax)} − 剩餘貸款 ${f(remainingFuture)}) − ` +
      `初始投入 ${f(initialInvestment)} = ${f(totalReturn)}`,
  };

  return {
    totalRentalIncome,
    totalHoldingCosts,
    totalMortgagePayments,
    totalInterestPaid,
    principalRepaid,
    remainingLoan: remainingFuture,
    futureSellingPrice,
    futureTransactionCosts,
    futureCapitalGainsTax,
    totalReturn,
    annualizedReturn,
    annualizationYears,
    yearlyNetRentalCF,
    breakdown,
    appliedLiquidityDiscountPct,
    grossSellingPriceBeforeDiscount: grossFutureSellingPrice,
  };
}

// ===========================================
// 期末總財富引擎（end-wealth；design §1.2–§1.7）
// ===========================================

/**
 * CAGR（期末財富對初始的 N 年年化），與既有 sentinel 守衛共用邏輯：
 *   cagr = (endWealth / initialInvestment)^(1/N) − 1，再 ×100。
 * endWealth 非有限 / years<=0 / initialInvestment<=0 / 負底數 → NaN sentinel。
 * 等價於 annualizedReturnOrSentinel(initial, endWealth − initial, years)。
 */
function endWealthCagrOrSentinel(
  initialInvestment: number,
  endWealth: number,
  years: number
): number {
  if (!Number.isFinite(endWealth)) {
    return ANNUALIZED_RETURN_SENTINEL;
  }
  return annualizedReturnOrSentinel(initialInvestment, endWealth - initialInvestment, years);
}

/**
 * SELL 路徑期末財富（design §1.3）。
 *
 *   netProceeds 已含流動性折價（毛價先折）、交易成本、清償貸款、房地合一稅。
 *   SELL_endWealth = netProceeds × (1 + stockReturnRate/100)^N
 *   （賣掉的錢必然去某處；股市複利是 SELL 路徑的本質，不是外加項。）
 *
 * 恆等式（design §1.1）：endWealth === initialInvestment + sellNow.totalReturn。
 *
 * @param sellNow calculateSellNow 的結果（提供 netProceeds / initialInvestment）
 * @param stockReturnRate 替代投資報酬率（%，= scenario.alternativeInvestmentReturn）
 * @param years 持有/未來年數 N
 */
export function sellEndWealth(
  sellNow: SellNowResult,
  stockReturnRate: number,
  years: number
): EndWealthResult {
  const initialInvestment = sellNow.initialInvestment;
  const endWealth = sellNow.netProceeds * Math.pow(1 + stockReturnRate / 100, years);
  const cagr = endWealthCagrOrSentinel(initialInvestment, endWealth, years);
  return { endWealth, initialInvestment, cagr };
}

/**
 * HOLD 路徑期末財富（design §1.4 V1 / §1.5 V2）。
 *
 * propertyNetAtN = futureSellingPrice − futureTransactionCosts
 *                  − futureCapitalGainsTax − remainingLoan（期末剩餘貸款）
 *
 *   V1（'nominal'，預設）：endWealth = initialInvestment + holdAndRent.totalReturn
 *     （恆等式 design §1.1；等價於 propertyNetAtN + 名目加總淨租金）。
 *   V2（'reinvest'）：endWealth = propertyNetAtN + Σ_{y=1..N} CF_y × (1+r/100)^(N−y)
 *     （逐年淨租金各自複利；負 CF_y 亦以同率複利，對稱待遇）。
 *
 * @param holdAndRent calculateHoldAndRent 的結果
 * @param idleCashConvention D1 慣例（'nominal' 預設 / 'reinvest'）
 * @param stockReturnRate 股市報酬率（%）；V2 的逐年複利率
 * @param years 持有年數 N
 * @param yearlyNetRentalCF V2 需要的逐年淨租金現金流（預設取 holdAndRent.yearlyNetRentalCF）
 */
export function holdEndWealth(
  holdAndRent: HoldAndRentResult,
  idleCashConvention: IdleCashConvention,
  stockReturnRate: number,
  years: number,
  yearlyNetRentalCF?: number[]
): EndWealthResult {
  // 初始投入由恆等式反推（headline 恆等式與 sellNow 共用同一 initialInvestment 定義）：
  //   HOLD_endWealth_V1 = initialInvestment + totalReturn
  //   而 totalReturn = propertyNetAtN + netRentalCF_total − initialInvestment
  //   → initialInvestment = propertyNetAtN + netRentalCF_total − totalReturn。
  // 直接以 propertyNetAtN 與 totalReturn 推回 initialInvestment（避免重算頭期款）。
  const propertyNetAtN =
    holdAndRent.futureSellingPrice -
    holdAndRent.futureTransactionCosts -
    holdAndRent.futureCapitalGainsTax -
    holdAndRent.remainingLoan;
  const netRentalCFTotal =
    holdAndRent.totalRentalIncome -
    holdAndRent.totalHoldingCosts -
    holdAndRent.totalInterestPaid;
  // initialInvestment = (propertyNetAtN + netRentalCFTotal) − totalReturn
  const initialInvestment = propertyNetAtN + netRentalCFTotal - holdAndRent.totalReturn;

  let endWealth: number;
  if (idleCashConvention === 'reinvest') {
    const cf = yearlyNetRentalCF ?? holdAndRent.yearlyNetRentalCF;
    let reinvested = 0;
    const n = cf.length;
    for (let y = 1; y <= n; y++) {
      reinvested += cf[y - 1] * Math.pow(1 + stockReturnRate / 100, n - y);
    }
    endWealth = propertyNetAtN + reinvested;
  } else {
    // V1：名目加總（＝恆等式 initialInvestment + totalReturn，全精度）
    endWealth = initialInvestment + holdAndRent.totalReturn;
  }

  const cagr = endWealthCagrOrSentinel(initialInvestment, endWealth, years);
  return { endWealth, initialInvestment, cagr };
}

/**
 * 建議中性區間（萬元；design §1.7/§4.4）。
 * |HOLD期末財富 − SELL期末財富| ≤ 此值 → 中性。預設 10（NT$10 萬）：
 * 低於此金額的差異落在模型假設誤差內，視為無顯著差別。
 * single source of truth；UI 顯示「中性區間 ±10 萬」。
 */
export const NEUTRAL_BAND_WAN = 10;

/**
 * 建議（design §1.7/§4.4）：以對稱期末財富 + 絕對金額門檻決定。
 *
 *   diff = holdEW.endWealth − sellEW.endWealth（萬元）
 *   diff >  neutralBandWan → 'hold'
 *   diff < −neutralBandWan → 'sell'
 *   |diff| ≤ neutralBandWan → 'neutral'
 *   任一 endWealth 非有限 → 'neutral'（fail toward 不下強烈建議）
 *
 * 取代舊的 `holdAndRent.totalReturn − sellNow.totalReturn` + 相對 5% 偏誤邏輯
 *（舊邏輯把含股市加分的 SELL totalReturn 與純房產 HOLD totalReturn 直接相減，
 * 比較基準不對稱；期末財富讓兩邊皆「initialInvestment + 自身 totalReturn」）。
 */
export function decideRecommendation(
  sellEW: EndWealthResult,
  holdEW: EndWealthResult,
  neutralBandWan: number
): 'sell' | 'hold' | 'neutral' {
  if (!Number.isFinite(sellEW.endWealth) || !Number.isFinite(holdEW.endWealth)) {
    return 'neutral';
  }
  const diff = holdEW.endWealth - sellEW.endWealth;
  if (diff > neutralBandWan) return 'hold';
  if (diff < -neutralBandWan) return 'sell';
  return 'neutral';
}

/**
 * 綜合建議 + 流動性燈號 caveat（FEAT-003 OUTPUT layer 3；決策 #7）。
 *
 * 主結論 = decideRecommendation(sellEW, holdEW, band)（財務期末財富贏家；中性區間保留；
 * 任一 endWealth 非有限 → neutral）。**流動性燈號絕不翻轉主結論**，只附加說明：
 *
 *   - recommendation==='sell' + light==='red'
 *       → 附明確 WARNING「脫手不易…變現時間/折價風險高」（建議賣但提醒變現不易）。
 *   - recommendation==='sell' + light==='yellow'
 *       → 附輕提醒 caveat（非硬 WARNING）。
 *   - light==='red' 但 recommendation!=='sell'（hold/neutral）
 *       → 不附 sell-WARNING（紅燈「脫手不易」只在建議賣時才有決策意義）。
 *   - recommendation==='neutral'
 *       → 可柔性引用燈號（caveat）。
 *
 * reason 同時引用「財務差額」與「燈號」，使使用者理解建議來自財務、而風險提醒來自流動性。
 * 純函數、確定性；不做任何算術決定主結論以外的事（anti-override 契約）。
 */
export interface RecommendationWithCaveat {
  recommendation: 'sell' | 'hold' | 'neutral';
  /** 硬警告（僅 sell + 紅燈時非 null）：明確提醒變現不易，但不翻轉建議。 */
  warning: string | null;
  /** 輕提醒（黃燈 sell、或中性引用燈號時非 null）；非 WARNING 等級。 */
  caveat: string | null;
  /** 建議理由：同時引用財務差額與燈號（決策 #7）。 */
  reason: string;
}

export function buildRecommendationWithCaveat(
  sellEW: EndWealthResult,
  holdEW: EndWealthResult,
  light: LiquidityLight,
  neutralBandWan: number
): RecommendationWithCaveat {
  const recommendation = decideRecommendation(sellEW, holdEW, neutralBandWan);
  const diff = holdEW.endWealth - sellEW.endWealth; // >0 偏持有、<0 偏賣
  const diffAbsStr = Number.isFinite(diff) ? `${f(Math.abs(diff))} 萬` : '—';

  // 燈號文字（供 reason 引用；不含金額）。
  const lightText =
    light === 'red' ? '流動性紅燈（脫手不易）'
      : light === 'yellow' ? '流動性黃燈（脫手速度普通）'
        : '流動性綠燈（相對易脫手）';

  let warning: string | null = null;
  let caveat: string | null = null;

  if (recommendation === 'sell') {
    if (light === 'red') {
      // 非翻轉 WARNING（決策 #7）：建議仍為「賣」，但明確提醒變現風險。
      warning =
        '⚠️ 財務上傾向現在賣出，但此區流動性為紅燈：脫手不易，變現時間／折價風險高。' +
        '建議保留彈性、預留較長銷售期，或評估降價求現的成本後再決定出售時點。';
    } else if (light === 'yellow') {
      caveat = '此區流動性為黃燈，脫手速度普通；建議預留合理銷售期。';
    }
  } else if (recommendation === 'neutral') {
    // 中性可柔性引用燈號（非硬 WARNING）。
    if (light === 'red') {
      caveat = '財務上兩案接近（落在中性區間）；若考慮出售，提醒此區流動性為紅燈、脫手不易。';
    } else if (light === 'yellow') {
      caveat = '財務上兩案接近（落在中性區間）；此區流動性為黃燈，脫手速度普通。';
    }
  }

  // 理由：同時引用財務差額與燈號（決策 #7）。
  const financialReason =
    recommendation === 'hold'
      ? `財務期末財富：持有較高（差額 ${diffAbsStr}）`
      : recommendation === 'sell'
        ? `財務期末財富：現在賣出較高（差額 ${diffAbsStr}）`
        : `財務期末財富：兩案差額 ${diffAbsStr}，落在中性區間 ±${neutralBandWan} 萬`;
  const reason = `${financialReason}；${lightText}。`;

  return { recommendation, warning, caveat, reason };
}

/**
 * 損益兩平時間價值處理：是否把「持有 vs 現在出售」折現後再比較。
 *
 * 設為 false（預設，低風險）：採名目（nominal）比較——
 *   直接比第 year 年的名目報酬，不折現。優點是數字與卡片/圖表完全一致、
 *   不引入隱藏假設；缺點是忽略「持有要等 year 年、現在出售當下就能處分」
 *   的時間遞延差異（此遞延差異已在註解與 UI 標註中明確揭露）。
 *
 * 設為 true：採 NPV 折現比較——
 *   兩邊都用 DISCOUNT_RATE 折回現值再比。折現率是「機會成本率」，
 *   明確等於 scenario.alternativeInvestmentReturn（具名、非魔術數字）。
 *   折現會懲罰較晚才實現的現金流，因此折現後的損益兩平年數
 *   通常 ≥ 名目基準。
 */
const DISCOUNT_BREAK_EVEN = false;

/**
 * 計算損益兩平年數
 *
 * 作法：對 year = 1→30 做「線性掃描」（linear scan，逐年遞增比較），
 * 找出「持有出租」首次不劣於「現在出售（含再投資）」的年份。
 * 現在出售一律走共用的 sellNowTrajectory（再投資 inclusive，
 * 用 scenario.alternativeInvestmentReturn），確保與卡片、圖表同一定義。
 *
 * 時間價值：預設採名目比較（見 DISCOUNT_BREAK_EVEN 註解）。若開啟折現，
 * 折現率 = scenario.alternativeInvestmentReturn（機會成本，具名常數）。
 */
export function calculateBreakEvenYears(
  property: PropertyData,
  financial: FinancialData,
  scenario: ScenarioData,
  marketData: MarketData | null
): number | null {
  // 折現率（機會成本）：具名來源，非魔術數字。
  const DISCOUNT_RATE = scenario.alternativeInvestmentReturn;

  // 線性掃描 year 1 → 30，找損益兩平點
  for (let year = 1; year <= 30; year++) {
    const testScenario = { ...scenario, holdingPeriodYears: year };
    const sellNow = calculateSellNow(property, financial, testScenario, marketData);
    const holdAndRent = calculateHoldAndRent(property, financial, testScenario, marketData);

    // 現在出售（含再投資）在第 year 年的累積報酬——與卡片/圖表同一條線
    const sellNowLine = sellNowTrajectory(
      sellNow,
      year,
      scenario.alternativeInvestmentReturn
    );

    let holdValue = holdAndRent.totalReturn;
    let sellValue = sellNowLine;
    if (DISCOUNT_BREAK_EVEN) {
      // NPV 折現：兩邊同用機會成本率折回現值再比較
      const discountFactor = Math.pow(1 + DISCOUNT_RATE / 100, year);
      holdValue = holdValue / discountFactor;
      sellValue = sellValue / discountFactor;
    }

    // 找到持有開始不劣於出售的年份
    if (holdValue >= sellValue) {
      return year;
    }
  }

  return null; // 30 年內無法達到損益兩平
}

/**
 * 生成年度預測數據
 */
export function generateYearlyProjections(
  property: PropertyData,
  financial: FinancialData,
  scenario: ScenarioData,
  marketData: MarketData | null
): YearlyProjection[] {
  const projections: YearlyProjection[] = [];
  const sellNowBase = calculateSellNow(property, financial, { ...scenario, holdingPeriodYears: 0 }, marketData);
  
  for (let year = 0; year <= scenario.holdingPeriodYears; year++) {
    const testScenario = { ...scenario, holdingPeriodYears: year };
    
    if (year === 0) {
      // Year 0: 純獲利（不含再投資，因為還沒有時間再投資）
      projections.push({
        year: 0,
        sellNowCumulative: sellNowBase.pureProfit, // 用純獲利，不是淨收入
        holdAndRentCumulative: 0,
        avgRentalIncome: 0,
        avgHoldingCosts: 0,
        propertyValue: property.purchasePrice,
      });
    } else {
      const holdResult = calculateHoldAndRent(property, financial, testScenario, marketData);
      // 現在出售累積報酬：走共用的 sellNowTrajectory（與卡片、損益兩平同一定義）
      const sellNowTotalReturn = sellNowTrajectory(
        sellNowBase,
        year,
        scenario.alternativeInvestmentReturn
      );
      
      projections.push({
        year,
        sellNowCumulative: sellNowTotalReturn, // helper 導出，與卡片一致
        holdAndRentCumulative: holdResult.totalReturn, // 純報酬（已扣初始投入）
        // 累計平均（總額 ÷ year），非當年實際值；欄名已改為 avg* 以免語意誤導。
        avgRentalIncome: holdResult.totalRentalIncome / year,
        avgHoldingCosts: holdResult.totalHoldingCosts / year,
        propertyValue: holdResult.futureSellingPrice,
      });
    }
  }
  
  return projections;
}

/**
 * 完整分析計算
 */
export function calculateAnalysis(
  property: PropertyData,
  financial: FinancialData,
  scenario: ScenarioData,
  marketData: MarketData | null
): AnalysisResult {
  const sellNow = calculateSellNow(property, financial, scenario, marketData);
  const holdAndRent = calculateHoldAndRent(property, financial, scenario, marketData);
  const breakEvenYears = calculateBreakEvenYears(property, financial, scenario, marketData);
  const yearlyProjections = generateYearlyProjections(property, financial, scenario, marketData);

  // 期末總財富（design §1）：headline 與建議的對稱比較基準。
  //   SELL：淨變現投入股市複利；HOLD：D1 慣例預設 V1（名目淨租金）。
  //   兩路徑共用同一前向視野 N = scenario.holdingPeriodYears。
  const N = scenario.holdingPeriodYears;
  const sellEW = sellEndWealth(sellNow, scenario.alternativeInvestmentReturn, N);
  // D1：HOLD 慣例由 scenario.idleCashConvention 決定（預設 'nominal' V1，重現既有基準）。
  const holdEW = holdEndWealth(
    holdAndRent,
    scenario.idleCashConvention ?? 'nominal',
    scenario.alternativeInvestmentReturn,
    N,
    holdAndRent.yearlyNetRentalCF
  );

  // 建議（design §1.7/§4.4）：對稱期末財富 + 絕對金額具名門檻 NEUTRAL_BAND_WAN。
  // 取代舊的「holdAndRent.totalReturn − sellNow.totalReturn」+ 相對 5% 偏誤邏輯。
  const recommendation = decideRecommendation(sellEW, holdEW, NEUTRAL_BAND_WAN);

  // 期末財富 / 房屋類型 / 貸款方案 FormulaLines（design §5）：engine-sourced，於此附加到
  // 兩卡 breakdown。數字一律以本函數自身 local（sellEW/holdEW、resolvedLoan 等）透過
  // f()/fp() 內插 → 與計算同源、不漂移；ResultsPanel 純 render（不做算術）。
  // HIGH-1 + Part B：傳入 purchasePrice（鑑價基準公式內插 min(鑑價, 成交價)）、
  // initialInvestment（頭期款 = sellNow.initialInvestment，NOT holdEW.initialInvestment；NIT-1）、
  // otherCosts（其他購屋雜費，display-only）。
  appendEndWealthAndMetaLines(
    sellNow,
    holdAndRent,
    sellEW,
    holdEW,
    scenario,
    N,
    property.purchasePrice,
    sellNow.initialInvestment,
    financial.otherPurchaseCostsWan ?? 0,
    // 貸款母數基準（§7.3）：預售屋 = 買價 − 頭期款；成屋/manual 預設 = 買價（不回歸）。
    scenario.loanBasisPrice ?? property.purchasePrice,
  );

  return {
    sellNow,
    holdAndRent,
    sellEndWealth: sellEW,
    holdEndWealth: holdEW,
    recommendation,
    breakEvenYears,
    yearlyProjections,
  };
}

/**
 * 附加「期末財富 + 房屋類型 + 貸款方案」FormulaLines 到兩卡 breakdown（design §5）。
 *
 * anti-drift 契約：每行 formula 字串「最後一個數字」= f(line.value)（萬元行）或 fp(value)
 *（%行）；代入的數字全部來自引擎已算出的 local（sellEW/holdEW/scenario.resolvedLoan…），
 * 不另行重算。ResultsPanel 以 id 讀取並純 render。
 *
 * 冪等性：以 id 去重，避免同一結果物件被重複 calculateAnalysis 時堆疊重複行。
 */
function appendEndWealthAndMetaLines(
  sellNow: SellNowResult,
  holdAndRent: HoldAndRentResult,
  sellEW: EndWealthResult,
  holdEW: EndWealthResult,
  scenario: ScenarioData,
  years: number,
  purchasePrice: number, // HIGH-1：成交價，供鑑價基準公式內插 min(鑑價, 成交價)
  initialInvestment: number, // 頭期款（= sellNow.initialInvestment；NIT-1），供自備款公式
  otherCosts: number, // 其他購屋雜費（= financial.otherPurchaseCostsWan ?? 0），display-only
  loanBasisPrice: number = purchasePrice, // 貸款母數基準（§7.3）；成屋 = 買價（預設，不回歸）；預售屋 = 買價 − 頭期款
): void {
  const alt = scenario.alternativeInvestmentReturn;
  const convention: IdleCashConvention = scenario.idleCashConvention ?? 'nominal';

  // --- SELL：期末財富 + CAGR ---
  const sellNetProceeds = sellNow.netProceeds;
  const sellLines: FormulaLine[] = [
    {
      id: 'sellNow.endWealth',
      label: '期末總財富',
      value: sellEW.endWealth,
      unit: '萬',
      formula: `淨變現 ${f(sellNetProceeds)} × (1 + 股市報酬率 ${alt}%)^${years} = ${f(sellEW.endWealth)}`,
      note: '賣掉的錢投入股市複利，是 SELL 路徑的本質（不是外加項）',
    },
    {
      id: 'sellNow.endWealthCagr',
      label: '期末財富年化 (CAGR)',
      value: sellEW.cagr,
      unit: '%',
      formula: `(期末財富 ${f(sellEW.endWealth)} / 初始 ${f(sellEW.initialInvestment)})^(1/${years}) − 1 = ${fp(sellEW.cagr)}（以未來 ${years} 年計）`,
      note: `以未來 ${years} 年計（次要資訊；headline 為期末總財富）`,
    },
  ];

  // --- HOLD：期末財富（V1/V2 慣例）+ CAGR ---
  const propertyNetAtN =
    holdAndRent.futureSellingPrice -
    holdAndRent.futureTransactionCosts -
    holdAndRent.futureCapitalGainsTax -
    holdAndRent.remainingLoan;
  const holdLines: FormulaLine[] = [];
  if (convention === 'reinvest') {
    const reinvested = holdEW.endWealth - propertyNetAtN; // = Σ CF_y×(1+r)^(N−y)（引擎同源）
    holdLines.push({
      id: 'hold.endWealth',
      label: '期末總財富',
      value: holdEW.endWealth,
      unit: '萬',
      formula: `房產期末淨值 ${f(propertyNetAtN)} + 再投資淨租金 ${f(reinvested)} = ${f(holdEW.endWealth)}`,
      note: '慣例 V2（再投資）：持有期間每年淨租金各自以股市報酬率複利 → 與 SELL 閒置現金嚴格對稱（代價：多一層假設、較難手算）',
    });
  } else {
    const netRentalCF = holdEW.endWealth - propertyNetAtN; // = 名目加總淨租金（引擎同源）
    holdLines.push({
      id: 'hold.endWealth',
      label: '期末總財富',
      value: holdEW.endWealth,
      unit: '萬',
      formula: `房產期末淨值 ${f(propertyNetAtN)} + 淨租金 ${f(netRentalCF)} = ${f(holdEW.endWealth)}`,
      note: '慣例 V1（名目，預設）：持有期間淨租金以名目加總、未假設再投資；若要與 SELL 閒置現金對稱，見設定「淨租金再投資 (V2)」',
    });
  }
  holdLines.push({
    id: 'hold.endWealthCagr',
    label: '期末財富年化 (CAGR)',
    value: holdEW.cagr,
    unit: '%',
    formula: `(期末財富 ${f(holdEW.endWealth)} / 初始 ${f(holdEW.initialInvestment)})^(1/${years}) − 1 = ${fp(holdEW.cagr)}（以持有 ${years} 年計）`,
    note: `以持有 ${years} 年計（次要資訊；headline 為期末總財富）`,
  });

  // --- 房屋類型（D3）：type + definition + beta 標示 ---
  const htp = scenario.houseTypeProfile;
  const metaLines: FormulaLine[] = [];
  if (htp) {
    metaLines.push({
      id: 'property.houseType',
      label: '房屋類型',
      value: 0,
      unit: '',
      formula: `類型 ${htp.type}（${htp.definition}）${htp.isBeta ? '；beta：資料較少，僅供參考' : ''}`,
      note: htp.isBeta ? '此類型資料較少，數據僅供參考' : undefined,
    });
  }

  // --- 貸款方案（D2）：program/source/LTV/rate/cap + 待確認佔位值；混合貸款 loanBlend ---
  const loanProfile = scenario.loanProfile;
  const resolved = scenario.resolvedLoan;
  if (loanProfile && resolved) {
    const general = { defaultLtvPct: 70, defaultRatePct: 2.2 }; // 一般貸款補足參數（§4.6；僅供 blend 文案）
    // 實際採用方案（適用性回退後可能為「一般貸款」）
    const appliedProgram = resolved.appliedProgram;
    const overrides = scenario.loanOverrides;
    // 顯示的 LTV/利率/額度上限：覆寫優先，否則取採用方案的預設。
    const ltvPct = overrides?.ltvPct ?? loanProfile.defaultLtvPct;
    const ratePct = overrides?.ratePct ?? loanProfile.defaultRatePct;
    const capWan = overrides?.cap ?? loanProfile.loanCapWan;
    const capStr = Number.isFinite(capWan) ? `${f(capWan)}` : '無上限';
    const verifiedTag = loanProfile.verified ? '' : '（待確認佔位值，以實際核貸為準）';
    const revertNote = resolved.applicabilityReverted
      ? `此優惠一般限自用住宅，${htp ? htp.type : '所選類型'} 通常不適用，已自動回退「一般貸款」參數`
      : undefined;
    metaLines.push({
      id: 'financial.loanProgram',
      label: '貸款方案',
      value: 0,
      unit: '',
      // 顯示實際採用方案（回退後為一般貸款）；若回退，另於 note 說明原因。
      formula: `方案 ${appliedProgram}（${loanProfile.source}）；LTV ${ltvPct}% / 利率 ${ratePct}% / 額度上限 ${capStr} 萬${verifiedTag}`,
      note: revertNote,
    });
    // 混合貸款行（design §5）：loanAmount 超過方案額度上限、以一般貸款補足時顯示。
    // 偵測：blendedRate 與方案利率不同（且未回退）→ 混合。
    const isBlended =
      !resolved.applicabilityReverted &&
      Number.isFinite(capWan) &&
      resolved.loanAmount > capWan + 1e-9;
    if (isBlended) {
      const capPart = capWan;
      const excessPart = resolved.loanAmount - capWan;
      metaLines.push({
        id: 'financial.loanBlend',
        label: '混合貸款',
        value: resolved.blendedRate,
        unit: '%',
        formula: `方案額度 ${f(capPart)} 萬@${ratePct}% + 一般補足 ${f(excessPart)} 萬@${general.defaultRatePct}% → 加權利率 ${fp(resolved.blendedRate)}`,
        note: '超過方案額度上限部分以一般貸款補足，利率為本金加權',
      });
    }
  }

  // --- 鑑價基準行（Part A；design §5.5）：engine-sourced，anti-drift。 ---
  // 僅 appraisalBinding===true（ratio<100 且鑑價<成交價）時 push（§9 單一規則）；
  // 預設 ratio=100 → 不 push → DOM 不回歸（AC-2）。成交價由顯式參數 purchasePrice 內插。
  // 成交價/基準 slot 用 loanBasisPrice（§7.3）：成屋 = 買價（預設，不回歸）；預售屋 = 買價 − 頭期款
  // （母-基準），使此行與母-基準的 loanBase/鑑價一致。
  const resolvedForAppraisal = scenario.resolvedLoan;
  if (resolvedForAppraisal?.appraisalBinding === true) {
    metaLines.push({
      id: 'financial.appraisalBasis',
      label: '鑑價基準',
      value: resolvedForAppraisal.loanBase,
      unit: '萬',
      formula: `鑑價比例 ${resolvedForAppraisal.appraisalRatioPct}% → 鑑價 ${f(resolvedForAppraisal.appraisalValue)}；可貸基準 = min(鑑價 ${f(resolvedForAppraisal.appraisalValue)}, 基準 ${f(loanBasisPrice)}) = ${f(resolvedForAppraisal.loanBase)}`,
      note: '鑑價＜基準：銀行以兩者取低核貸，自備款較「基準估算」更高（鑑價比例為使用者假設，非抓取值）',
    });
  }

  // --- 自備款行（Part B；design §7.3）：display-only 沉沒成本，engine-sourced（anti-drift）。 ---
  // 僅 otherCosts>0 時 push（§9 單一規則）；預設 0 → 不 push → DOM 不回歸（AC-2）。
  // 不被任何 end-wealth / 建議 / 年化 / 損益兩平讀取（FR-B4）。
  const selfPay = initialInvestment + otherCosts;
  if (otherCosts > 0) {
    metaLines.push({
      id: 'financial.selfPay',
      label: '自備款（購屋當時總現金投入）',
      value: selfPay,
      unit: '萬',
      formula: `頭期款 ${f(initialInvestment)} + 其他購屋雜費 ${f(otherCosts)} = ${f(selfPay)}`,
      note: '購屋雜費屬已發生成本(沉沒成本)，不影響「現在賣 vs 續抱」的前瞻比較',
    });
  }

  // --- 預售屋資金結構行（design §7.3）：engine-sourced，anti-drift。 ---
  // 僅預售屋（scenario.presaleFunding 存在）時 push；成屋/manual presaleFunding===undefined
  // → 不 push → DOM 不回歸（default-mode 到分保留）。value = totalCashNow，formula 末尾數字
  // == f(totalCashNow)（anti-drift）。恆等：totalCashNow = 買價 − bankLoan = initialInvestment。無算術變更。
  const pf = scenario.presaleFunding;
  if (pf) {
    metaLines.push({
      id: 'financial.presaleFunding',
      label: '預售屋資金結構',
      value: pf.totalCashNow,
      unit: '萬',
      formula: `貸款母數 = 買價 ${f(purchasePrice)} − 頭期款 ${f(pf.downPayment)} = ${f(pf.loanBasis)}；銀行貸款 = 母數 × 成數 = ${f(pf.bankLoan)}；自備款 = ${f(pf.loanBasis)} − ${f(pf.bankLoan)} = ${f(pf.selfPayRemainder)}；今日總現金 = 頭期款 ${f(pf.downPayment)} + 自備款 ${f(pf.selfPayRemainder)} = ${f(pf.totalCashNow)}`,
      note: '預售屋：頭期款與自備款皆視為今日投入（未做分期時間折現）；銀行可貸亦受個人信用等影響，此為方案/成數/鑑價估算',
    });
  }

  // 冪等附加（以 id 去重）。
  pushUniqueLines(sellNow.breakdown.lines, [...sellLines, ...metaLines]);
  pushUniqueLines(holdAndRent.breakdown.lines, [...holdLines, ...metaLines]);
}

/** 將 lines 以 id 去重後附加到 target（已存在的 id 不重複加）。 */
function pushUniqueLines(target: FormulaLine[], lines: FormulaLine[]): void {
  const seen = new Set(target.map((l) => l.id));
  for (const line of lines) {
    if (!seen.has(line.id)) {
      target.push(line);
      seen.add(line.id);
    }
  }
}
