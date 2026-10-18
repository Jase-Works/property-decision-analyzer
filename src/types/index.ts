/**
 * 房產持有決策分析器 - TypeScript 類型定義
 */

import type { MacroAssumptions } from './prediction';

// ===========================================
// 房產資料
// ===========================================

/** 房產類型 */
export type PropertyType = 'presale' | 'new' | 'existing' | 'old';

/**
 * 房屋使用類型（對應 FUNRAISE `main_use`；D3，design §4.1）。
 *
 * 與 `PropertyType`（屋齡/新舊）併存，語意不同：`HouseUseType` 是使用用途。
 * 6 個 enum 值即送往 MCP 工具的 `main_use` 字串，逐字相同、不做任何轉換。
 */
export type HouseUseType =
  | '住家用'
  | '一般事務所'
  | '辦公用'
  | '商業用'
  | '工業用'
  | '停車空間';

/** 房屋類型 profile（UI 定義 + beta/自用旗標；design §4.1） */
export interface HouseTypeProfile {
  type: HouseUseType;
  definition: string;        // UI 顯示的定義／說明（requirements AC-004.1）
  isBeta: boolean;           // D3：停車空間 / 工業用 = true（「資料較少，僅供參考」）
  isSelfUseOnly: boolean;    // 一般視為自用住宅（供 D2 方案適用性判定）；住家用/一般事務所=true
}

// ===========================================
// 貸款方案（D2，design §4.5/§4.6）
// ===========================================

/**
 * 貸款方案（D2）。4 種：一般商業房貸 + 3 種政策優惠。
 * 政策優惠一般限自用住宅（selfUseOnly），且各有額度上限 / LTV / 利率預設。
 */
export type LoanProgram =
  | '一般貸款'
  | '新青安'
  | '軍公教築巢'
  | '自購住宅利息補貼';

/**
 * 貸款方案 profile（single source of truth；非魔術數字；design §4.5）。
 *
 * 誠實標示（AC-005.6）：`verified=false` 之值為「待確認佔位值」，`note` 必掛該旗標，
 * 不得虛構精確數字；`verified=true` 之值附官方來源（如新青安引用財政部）。
 * 所有值使用者可覆寫（resolveLoan 的 overrides）。
 */
export interface LoanProgramProfile {
  program: LoanProgram;        // 方案名（= Record key）
  source: string;              // 來源機關（誠實標示）
  defaultLtvPct: number;       // 貸款成數預設（%，可編輯）
  defaultRatePct: number;      // 利率預設（%，可編輯）
  loanCapWan: number;          // 額度上限（萬元；可編輯；Infinity → 無上限）
  verified: boolean;           // true=可由官方來源查證；false=「待確認佔位值」
  selfUseOnly: boolean;        // 是否一般限自用住宅（適用性限制 AC-005.7）
  note: string;                // UI 誠實標籤
}

/**
 * 貸款輸入模式（design §3）。兩種：
 *   - 'program'（依方案 LTV 推算，DEFAULT）：由 LTV/利率/額度上限推得 loanAmount。
 *   - 'manual'（自訂貸款金額）：使用者直接輸入 loanAmount。
 * 房屋狀態（成屋/預售屋）與此正交，見 HouseStatus。
 */
export type LoanInputMode = 'program' | 'manual';

/**
 * 房屋狀態（design §3）。決定貸款母數基準（成屋 = 買價；預售屋 = 買價 − 頭期款）。
 *   - 'resale'（成屋，中古/新成屋；DEFAULT）：無頭期款，銀行貸款 = 買價 × LTV。
 *   - 'presale'（預售屋）：先付頭期款，貸款母數 = 買價 − 頭期款，銀行貸款 = (買價 − 頭期款) × LTV。
 * 僅在 loanInputMode==='program' 時有意義；manual 模式忽略此狀態與頭期款。
 */
export type HouseStatus = 'resale' | 'presale';

/**
 * 預售屋資金結構解析結果（design §4.1）。純由 resolvePresaleFunding 建構（NFR-5）。
 * bankLoan 為呼叫端以貸款母數（買價 − 頭期款）為基準呼叫 resolveLoan 的 loanAmount；
 * 本型別不做任何天花板運算，只做減法（§4.2）。
 */
export interface PresaleFunding {
  loanBasis: number;        // 貸款母數 = max(0, 買價 − 頭期款)（萬元）
  bankLoan: number;         // 銀行貸款 = resolveLoan(買價−頭期款,…).loanAmount（已 clamp ≥0 且 ≤ loanBasis）
  downPayment: number;      // 採用的頭期款（clamp 後；0 ≤ · ≤ 買價）
  selfPayRemainder: number; // 自備款 = loanBasis − bankLoan（= (買價−頭期款)×(1−LTV)，鑑價100/無cap時）
  totalCashNow: number;     // 今日總現金 = 頭期款 + 自備款 = 買價 − bankLoan
}

/** resolveLoan 的可選覆寫（三參數皆可編輯；design §4.6）。 */
export interface LoanOverrides {
  ltvPct?: number;             // 覆寫貸款成數（%）
  ratePct?: number;            // 覆寫方案利率（%）
  cap?: number;                // 覆寫額度上限（萬元；Infinity → 無上限）
  /**
   * 鑑價比例（%）。預設視為 100（鑑價=成交價）。USER ASSUMPTION，非抓取值（design §5.2）。
   * <100 時貸款可貸基準 = min(成交價×比例/100, 成交價) × LTV（鑑價 floor 在 LTV 前）。
   * 語意域閉區間 [0,100]（0 = 全額自付、不貸款；FR-A1/FR-A7）。
   */
  appraisalRatioPct?: number;
}

/**
 * resolveLoan 的解析結果（design §4.6）。
 *   loanAmount           實際貸款額（含混合貸款補足；萬元）
 *   blendedRate          供月供/利息計算的（本金加權）利率（%）
 *   initialInvestment    頭期款 = purchasePrice − loanAmount（萬元）
 *   appliedProgram       實際採用的方案（適用性回退後可能 != 使用者選的方案）
 *   applicabilityReverted 是否因適用性限制自動回退為「一般貸款」
 */
export interface ResolvedLoan {
  loanAmount: number;
  blendedRate: number;
  initialInvestment: number;
  appliedProgram: LoanProgram;
  applicabilityReverted: boolean;
  /**
   * 鑑價比例（%，解析後；未提供/NaN → 100）。供 breakdown 顯示與 anti-drift（design §5.2）。
   * 下列 4 個欄位為 REQUIRED telemetry：`resolveLoan` 是 src/ 內 ResolvedLoan 的
   * 唯一建構點（NIT-2），任何未來建構路徑都必須經過 resolveLoan 並由此提供這些欄位，
   * 以 `tsc` 0-error 為守衛。
   */
  appraisalRatioPct: number;
  /** 鑑價值（萬元）= purchasePrice × appraisalRatioPct/100。 */
  appraisalValue: number;
  /** 實際乘 LTV 的可貸基準 loanBase = min(appraisalValue, purchasePrice)（萬元）。 */
  loanBase: number;
  /** 鑑價 floor 是否實際綁定（appraisalRatioPct<100 且 appraisalValue<purchasePrice）。 */
  appraisalBinding: boolean;
}

/**
 * 既有房屋原始購屋貸款情境輸入（甲案；design §2）。
 *
 * 使用者記錄「當初怎麼買」：買價、原始銀行貸款 L0、當時利率、貸款年限、至今已持有年數；
 * N 為決策前瞻年數（持有/未來年數）。此為 sell-vs-keep 的唯一貸款情境輸入。
 */
export interface ExistingHomeLoanInput {
  purchasePrice: number;    // 買價（萬元）
  originalBankLoan: number; // 原始銀行貸款 L0（萬元）
  ratePct: number;          // 原始年利率（%，例如 2.1）
  termYears: number;        // 原始貸款年限（年）
  elapsedYears: number;     // 至今已持有年數（年）
  N: number;                // 決策前瞻年數（持有/未來年數）
}

/**
 * 既有房屋原始購屋貸款情境解析結果（甲案；design §2）。
 *
 *   remainingToday  = 攤還到 elapsedYears 後的剩餘本金（今日剩餘貸款；驅 SELL 清償貸款）
 *   remainingAtN    = 攤還到 elapsedYears + N 後的剩餘本金（N 年後剩餘貸款；驅 KEEP 剩餘貸款）
 *   equityBasis     = 買價 − L0（兩卡「初始投入/已投入權益」的唯一來源；可為負）
 *   monthlyPayment  = 本息攤還月供（萬元）
 */
export interface ExistingHomeLoanResolved {
  remainingToday: number;
  remainingAtN: number;
  equityBasis: number;
  monthlyPayment: number;
}

/** 房產基本資料 */
export interface PropertyData {
  propertyType: PropertyType;
  city: string;
  district: string;
  address?: string;                  // 地址（可選，用於路段行情）
  area: number;                      // 建坪（坪）
  purchasePrice: number;             // 購入總價（萬元）
  purchaseDate: string;              // 購入日期 (YYYY-MM-DD)
  expectedDeliveryDate?: string;     // 預計交屋日期（預售屋適用）
  buildingAge?: number;              // 屋齡（年）
}

// ===========================================
// 財務資料
// ===========================================

/** 財務資料 */
export interface FinancialData {
  // 貸款資訊
  loanAmount: number;                // 貸款金額（萬元）
  loanInterestRate: number;          // 貸款利率（%，例如 2.1）
  loanTerm: number;                  // 貸款年限（年）
  
  // 持有成本
  monthlyManagementFee: number;      // 每月管理費（元）
  annualPropertyTax: number;         // 年房屋稅（元）
  annualLandTax: number;             // 年地價稅（元）
  annualInsurance: number;           // 年保險費（元）
  
  // 租金收入
  expectedMonthlyRent: number;       // 預期月租金（元）
  vacancyRate: number;               // 預估空置率（%，例如 5）

  /**
   * 其他購屋雜費（萬元；仲介費/代書費/契稅等）。預設 0（design §7.2）。
   * DISPLAY-ONLY 沉沒成本：僅用於呈現「自備款 = 頭期款 + 雜費」，
   * 不進前瞻 end-wealth / initialInvestment / 建議 / 年化 / 損益兩平（design §7.1/FR-B4）。
   */
  otherPurchaseCostsWan?: number;

  // ── FEAT-002 新增 KEEP 貨幣化因子（design §3.1 / FR-F4 / FR-F8） ──
  //
  // 引擎慣例（與 FEAT-001 elapsedYearsOverride 一致）：**欄位未提供（undefined）→ 引擎視為中性
  // （維修 0%、出租所得稅關閉）**，使既有未設此欄位的 oracle 測試逐字不變（無聲漂移保護）。
  // 「預設 1%/年、預設開啟」屬 **UI 預帶語意**（App 初始 state / FinancialForm 預帶），非引擎
  // absent 行為；system suggests / user-editable（requirements FR-F4/FR-F8、§257/§258）。

  /**
   * 維修／修繕費率（%/年，基數為「今日現值」；design §3.1 / FR-F4）。
   * 年維修費 = 今日現值 × annualMaintenanceRatePct/100，併入 KEEP 年持有成本
   * （calculateAnnualHoldingCosts）。UI 預帶 1；引擎 absent → 0（中性）。使用者可編輯。
   */
  annualMaintenanceRatePct?: number;
  /**
   * 出租所得稅是否開啟（design §3.1 / FR-F8）。UI 預帶 true（預設開啟）；引擎 absent → 關閉（中性）。
   * 開啟時 KEEP 逐年扣 出租所得稅 = 有效年租_y × 邊際稅率 × 課稅比例，使用者可關閉／改率。
   */
  rentalIncomeTaxEnabled?: boolean;
  /** 綜所稅邊際稅率（%；design §3.1）。UI 預帶 5；引擎讀取，absent → 0。 */
  rentalIncomeTaxRatePct?: number;
  /** 課稅比例（0..1；租金收入計入課稅所得的比例；design §3.1）。UI 預帶 1；引擎讀取，absent → 0。 */
  rentalIncomeTaxableRatio?: number;
}

// ===========================================
// 情境假設
// ===========================================

/** 情境假設資料 */
export interface ScenarioData {
  holdingPeriodYears: number;        // 持有年數
  priceGrowthRate: number;           // 房價年增率（%）
  rentGrowthRate: number;            // 租金年增率（%）
  // 通膨率（CPI）單一來源為 MacroAssumptions.cpiGrowthRate（決策 #8；舊 inflationRate 欄位已移除）。
  // macro 成長模式下 CPI 透過 resolveGrowthRates 進入房價/租金年增率；manual 模式不覆寫手填值。
  alternativeInvestmentReturn: number; // 替代投資報酬率（%）
  /**
   * 流動性折價解析結果（可選）。由 marketData + LiquiditySettings 透過
   * resolveLiquidity 解出，threaded 進計算引擎。未提供時引擎以 discountFactor=1
   * 運作（＝整合前行為），確保既有測試與行為不變。見 design §3。
   */
  liquidity?: LiquidityResolved;
  /**
   * 使用者輸入的「預估目前售價」（萬元，可選）。這是一個「今天的售價」基準
   * （current-price basis，見 design §5.1）：現在出售照用、持有情境會成長。
   * 未提供（undefined / <=0）時，引擎依 §5.1 precedence（MCP → 成長率公式）回退。
   */
  userExpectedSellingPrice?: number;
  /**
   * 成長率來源（design §5.5；可選）。由 App.handleCalculate 依 growthMode 設定：
   *   - 'macro'：房價/租金年增率由總體情境假設 what-if 模型推得（手調，非預測）。
   *     引擎會在「預估未來售價」行附上誠實註記（含 CPI/薪資/人口；見 macroAssumptions）。
   *   - 'manual' / undefined：使用者手調，不附 macro 註記（預設；避免誤導）。
   * 僅影響 breakdown 的「說明文案」，不改變任何計算數值（既有 oracle 不受影響）。
   */
  growthSource?: 'manual' | 'macro';
  /**
   * macro 來源的總體假設（可選，供 growthSource==='macro' 時在未來售價行揭露
   * CPI/薪資/人口 數值）。不參與計算，只用於誠實標示（§1.5）。
   */
  macroAssumptions?: MacroAssumptions;
  /**
   * HOLD 側閒置現金流慣例（D1；design §1.4/§1.5）。未提供 → 'nominal'（V1，預設，
   * 重現既有基準）。'reinvest'（V2）時 holdEndWealth 以逐年淨租金各自複利。
   * 僅影響 HOLD 期末財富與其 breakdown 行；SELL 不受影響。
   */
  idleCashConvention?: IdleCashConvention;
  /**
   * 選定的房屋使用類型 profile（D3；可選）。供 calculateAnalysis 建構
   * `property.houseType` breakdown 行（type + definition + beta 標示）。
   * 不參與任何算術（型別化件數/價格由 MCP 層於 App 解析後 thread 進 marketData/liquidity）。
   */
  houseTypeProfile?: HouseTypeProfile;
  /**
   * 使用者選擇的貸款方案 profile（D2；可選，供 breakdown 顯示 program/source/
   * verified 旗標）。實際驅動模型的 loanAmount/利率由 App 以 resolveLoan 推得後，
   * 寫入 FinancialData.loanAmount / loanInterestRate；此處僅供誠實標示。
   */
  loanProfile?: LoanProgramProfile;
  /**
   * resolveLoan 的解析結果（D2；可選，供 breakdown 顯示 LTV/利率/額度上限、
   * 混合貸款（loanBlend）與適用性回退（applicabilityReverted）狀態）。
   */
  resolvedLoan?: ResolvedLoan;
  /** resolveLoan 使用的有效覆寫（可選，供 breakdown 顯示實際 LTV/利率/cap）。 */
  loanOverrides?: LoanOverrides;
  /**
   * 預售屋資金結構解析結果（design §4.1；可選，僅 houseStatus==='presale'（且 program 模式）時設定）。
   * 供 breakdown 的 financial.presaleFunding 資金結構行顯示；不被任何算術讀取。
   */
  presaleFunding?: PresaleFunding;
  /**
   * 貸款母數基準（萬元；design §7.3）。成屋/manual = 買價；預售屋 = 買價 − 頭期款。
   * 僅供 calculator 鑑價基準行（financial.appraisalBasis）在預售屋以母數內插「成交價/基準」槽，
   * 使該行與母-基準的 loanBase 一致（成屋時 === purchasePrice → 不回歸）。不參與任何算術。
   */
  loanBasisPrice?: number;
  /**
   * 已持有年數覆寫（年；FEAT-001 / design §2）。既有房屋「甲案」貸款模型的 elapsedYears 來源：
   * 當提供有限值時，calculateSellNow / calculateHoldAndRent 的攤還與稅率級距以此為準，
   * 優先於 calculateHoldingYears(property.purchaseDate)。
   *
   * 目的（design §2、loan-contamination-investigation §9）：讓分析「與執行時刻無關」——
   * 使用者明確輸入「已持有年數」，而非由 purchaseDate 與 now 之差浮動（避免 clock-dependent
   * 的稅率級距跳動）。未提供（undefined / 非有限）→ 回退 calculateHoldingYears(purchaseDate)。
   * 不改變任何既有 oracle（既有測試未設此欄位 → 走 purchaseDate 路徑）。
   */
  elapsedYearsOverride?: number;
}

// ===========================================
// 流動性折價 / 預估售價參數（design §7.1）
// ===========================================

/** 流動性折價使用者設定（可調、可關）。 */
export interface LiquiditySettings {
  enabled: boolean;          // 總開關；false → 折價 0%
  maxDiscountPct: number;    // 最低流動性時的折價上限（%）；0 → 等同關閉
}

/**
 * 由 marketData + LiquiditySettings 解析出的、餵進計算引擎的流動性結果。
 * 單一真實來源（single source of truth）：calculateAnalysis 解析一次後，
 * 將同一物件 thread 進 sell-now / hold / break-even / projections，
 * 保證四處用同一個折價值（card = chart = break-even）。
 */
export interface LiquidityResolved {
  score: number | null;        // 0..1 流動性百分位，或 null（資料不足）
  discountPct: number;         // 實際套用的折價 %（score=null → 0）
  discountFactor: number;      // 1 - discountPct/100
  transactionCount: number | null;   // 該區成交件數（原始，供顯示與 CI 寬度）
  cityDistrictN: number;       // 參與排名的區數（供 UI 揭露）
  transactionYear: number;     // ROC 年
  applied: boolean;            // 是否真的套用了折價（enabled && score!=null && discountPct>0）
  /**
   * no-signal（資料不足／無信號）旗標（決策 #4 / design-review F-1；FEAT-002）。
   * true ⟺ score===null || cityDistrictN<=1 || uniform(max===min over counts)。
   *
   * 設定點必須在「counts 仍在 scope」之處（唯一能判 max===min 的地方）：resolveLiquidity 的
   * 主回傳與 city-miss early-return、resolveLiquidityByType.fromCounts 與 noSignal() 基底。
   * 評分卡燈號端一律據此歸紅（「資料不足」），**不得**從 score 的數值反推 uniform
   * （因 uniform 與「選定區為真·最高百分位」皆回 score=1.0，二義不可分）。
   * 折價算術完全不受影響（仍 fail-toward-no-penalty：uniform→score 1.0→折價 0%）。
   */
  noSignal: boolean;
  /**
   * 件數來源基準（D5，design §4.3；可選，未提供＝沿用整合前的不分類型行為）：
   *   - 'byType'：以選定 main_use 的 per-district 件數排名（型別化成功）。
   *   - 'cityWide'：型別化不可得，回退不分類型全城件數。
   */
  countsBasis?: 'byType' | 'cityWide';
  /** 誠實標示（AC-006.6）：型別化回退時供 UI 顯示「流動性以不分類型件數估算」。 */
  basisLabel?: string;
}

/** 預估售價來源：使用者輸入 / MCP 區域均價推估 / 成長率公式。 */
export type ExpectedPriceSource = 'user' | 'mcp' | 'growth';

// ===========================================
// 市場資料
// ===========================================

/** 市場資料（來自 FUNRAISE MCP） */
export interface MarketData {
  city: string;
  district: string;
  averagePrice: number;              // 區域或路段均價（萬/坪）
  priceYoYChange: number;            // 房價年增率（%）
  averageRent: number;               // 區域平均月租金（元）
  rentYoYChange?: number;            // 租金年增率（%）
  /**
   * 成交件數（流動性指標）。
   *
   * ⚠️ 誠實標示（D-SEMANTICS）：此欄位承載該區的「實價登錄買賣成交件數」，
   * 作為市場熱度／流動性 proxy，非官方「移轉棟數」、非預測。歷史上此欄位
   * 名為 transactionVolume 並被誤標為「筆/月」（audit 確認其實收 districtData
   * .transactionCount，為該 ROC 年度的件數）。依 design §7.1 N3 採「就地改標」：
   * 保留單一儲存欄位、僅更新語意為「成交件數（流動性指標）」，不新增平行欄位
   * 以免 drift。單位是「件（該年度）」，不是「筆/月」。
   */
  transactionVolume: number;
  volumeYoYChange?: number;          // 成交量年增率（%）
  grossYield: number;                // 毛租金報酬率（%）
  lastUpdated: string;               // 資料更新時間 (ISO string)
  dataSource: string;                // 資料來源
  /**
   * 流動性百分位（0..1）或 null（資料不足）。由 resolveLiquidity 計算後附上，
   * 供 MarketDataPanel 顯示「流動性 PRx」。只讀顯示用，不參與引擎計算
   * （引擎用的是 scenario.liquidity）。
   */
  liquidityScore?: number | null;
  // 路段級別資料（如有）
  streetName?: string;               // 路段名稱
  priceRange?: {                     // 價格範圍
    min: number;
    max: number;
  };
  dataLevel?: 'street' | 'district'; // 資料粒度
}

// ===========================================
// 透明度分解（transparency breakdown；design §5.2）
// ===========================================

/**
 * 單一計算明細行。value 與 formula 字串中代入的數字，皆直接取自引擎自身
 * 已算出的 local 變數（不另行重算），確保「說明」與「計算」永遠一致、不漂移。
 */
export interface FormulaLine {
  id: string;                        // 穩定鍵，如 'sellNow.estimatedSellingPrice'
  label: string;                     // 顯示名稱，如 '預估售價'
  value: number;                     // 引擎實際數值（依 unit 為 萬 / % / 元）
  unit: '萬' | '%' | '元' | '';      // 數值單位
  formula: string;                   // 已代入實際數值的人類可讀公式
  note?: string;                     // 易誤讀規則提示（如「本金償還轉為資產，不計入報酬」）
}

/** 一張卡片的完整計算分解：逐行明細 + headline 總公式。 */
export interface CardBreakdown {
  lines: FormulaLine[];              // 依顯示順序排列的逐行明細
  totalFormula: string;             // headline 總報酬公式（已代入實際數值）
}

// ===========================================
// 期末總財富（end-wealth；design §1.1/§1.2）
// ===========================================

/**
 * 期末總財富結果（兩路徑共用結構；design §1.2）。
 *
 * headline 從「報酬額（totalReturn）」升級為「期末總財富（end-wealth）」：
 * 兩條路都從同一筆起始資金（頭期款 = initialInvestment）出發，問「N 年後各自
 * 擁有多少錢」。恆等式（design §1.1，design-review 已驗證）：
 *   SELL endWealth === initialInvestment + sellNow.totalReturn
 *   HOLD endWealth(V1) === initialInvestment + holdAndRent.totalReturn
 */
export interface EndWealthResult {
  endWealth: number;          // N 年後總財富（萬元）
  initialInvestment: number;  // 共同起始資金（頭期款）
  cagr: number;               // 期末財富對初始的 N 年 CAGR（%）；無法定義 → NaN sentinel
  breakdown?: CardBreakdown;  // 逐行明細（engine-sourced；FEAT-004 UI 擴充用，可選）
}

/**
 * HOLD 側閒置現金流慣例（D1；design §1.4/§1.5）。
 *   - 'nominal'（V1，預設）：持有期間淨租金以名目加總，未假設再投資。
 *   - 'reinvest'（V2）：持有期間每一年的淨租金現金流各自以股市報酬率複利到
 *     第 N 年末（逐年現金流各自複利；需 yearlyNetRentalCF[]）。
 */
export type IdleCashConvention = 'nominal' | 'reinvest';

// ===========================================
// 分析結果
// ===========================================

/** 現在出售情境結果 */
export interface SellNowResult {
  estimatedSellingPrice: number;     // 預估售價（萬元）
  transactionCosts: number;          // 交易成本（萬元）：仲介費、代書費等
  remainingLoan: number;             // 剩餘貸款（萬元）
  capitalGainsTax: number;           // 房地合一稅（萬元）
  netProceeds: number;               // 淨收入（萬元）= 賣房後拿到的現金
  initialInvestment: number;         // 初始投入（萬元）= 購入總價 - 貸款金額（即頭期款）
  pureProfit: number;                // 純獲利（萬元）= 淨收入 - 初始投入（引擎沿用；UI 以下列兩項誠實拆解呈現）
  // 誠實拆解（display-only；甲案）：把 pureProfit 拆成「房價損益」+「收回已繳出去的房貸」，
  // 兩者相加恆等於 pureProfit（to the cent）。純屬呈現層拆解，無任何新財務邏輯、不影響任何
  // headline（總報酬 / 期末財富 / 年化 / 建議）。
  priceGainLoss: number;             // 房價損益（萬元）= 預估售價 − 購入價（房子本身的漲跌；多為小額）
  equityRecovery: number;            // 收回已繳出去的房貸（萬元）= pureProfit − priceGainLoss（本金淨值回收殘差）
  elapsedInterestPaid: number;       // 購入至今累計已繳「利息」（萬元；沉沒成本，memo 用）= 月付×已持有月數 − 已還本金；無法取得時為 0
  reinvestmentReturn: number;        // 再投資報酬（萬元）
  totalReturn: number;               // 總報酬（萬元）= 純獲利 + 再投資報酬
  annualizedReturn: number;          // 年化報酬率（%）
  annualizationYears: number;        // 年化基準年數（現在出售與持有出租均以未來 N 年（holdingPeriodYears）年化；單一前向視野；design §1.7）
  breakdown: CardBreakdown;          // 透明度分解：逐行明細 + 總公式（engine-sourced；design §5）
  // 流動性折價 telemetry（誠實顯示用；未套用時可為 undefined）
  appliedLiquidityDiscountPct?: number;        // 實際套用的流動性折價 %（0 → 未折價）
  grossSellingPriceBeforeDiscount?: number;    // 折價前的毛售價（萬元）
}

/** 持有出租情境結果 */
export interface HoldAndRentResult {
  totalRentalIncome: number;         // 累計租金收入（萬元）
  totalHoldingCosts: number;         // 累計持有成本（萬元）
  totalMortgagePayments: number;     // 累計房貸支出（萬元）
  totalInterestPaid: number;         // 累計利息支出（萬元）= 房貸支出 − 已還本金
  principalRepaid: number;           // 已還本金（萬元）
  remainingLoan: number;             // X年後剩餘貸款本金（萬元）
  futureSellingPrice: number;        // 未來售價（萬元）
  futureTransactionCosts: number;    // 未來交易成本（萬元）
  futureCapitalGainsTax: number;     // 未來房地合一稅（萬元）
  totalReturn: number;               // 總報酬（萬元）
  annualizedReturn: number;          // 年化報酬率（%）
  annualizationYears: number;        // 年化基準年數（持有出租＝scenario.holdingPeriodYears；design §4）
  /**
   * 逐年淨租金現金流（第 1..N 年；萬元；design §1.5）。
   * 第 y 年 = 有效年租 − 年持有成本 − 第 y 年利息（利息由攤還表逐年本金差推得，
   * 非等額年金近似）。供 holdEndWealth 的 V2（'reinvest'）慣例逐年複利使用。
   * 可含負值（某年利息大於租金）。
   */
  yearlyNetRentalCF: number[];
  breakdown: CardBreakdown;          // 透明度分解：逐行明細 + 總公式（engine-sourced；design §5）
  // 流動性折價 telemetry（誠實顯示用；未套用時可為 undefined）
  appliedLiquidityDiscountPct?: number;        // 實際套用的流動性折價 %（0 → 未折價）
  grossSellingPriceBeforeDiscount?: number;    // 折價前的毛（未來）售價（萬元）
}

/** 年度預測數據（用於圖表） */
export interface YearlyProjection {
  year: number;
  sellNowCumulative: number;         // 現在出售累積報酬
  holdAndRentCumulative: number;     // 持有出租累積報酬
  // 以下兩欄是「累計平均」（截至第 year 年的 總額 ÷ year），
  // 不是「該年當年的實際值」。因此第 N 年的值 = 累計總額 / N。
  avgRentalIncome: number;           // 截至當年的年均租金收入（累計總額 / year）
  avgHoldingCosts: number;           // 截至當年的年均持有成本（累計總額 / year）
  propertyValue: number;             // 當年房產價值
}

/** 完整分析結果 */
export interface AnalysisResult {
  sellNow: SellNowResult;
  holdAndRent: HoldAndRentResult;
  /** 期末總財富（design §1）：headline 與建議的對稱比較基準。 */
  sellEndWealth: EndWealthResult;
  holdEndWealth: EndWealthResult;
  recommendation: 'sell' | 'hold' | 'neutral';
  breakEvenYears: number | null;     // 損益兩平年數
  yearlyProjections: YearlyProjection[];
}

// ===========================================
// 應用程式狀態
// ===========================================

/** MCP 設定 */
export interface McpConfig {
  configId: string;
  isConfigured: boolean;
}

/** 縣市行政區資料 */
export interface CityData {
  name: string;
  districts: string[];
}

/** 應用程式完整狀態 */
export interface AppState {
  property: PropertyData;
  financial: FinancialData;
  scenario: ScenarioData;
  market: MarketData | null;
  result: AnalysisResult | null;
  mcpConfig: McpConfig;
  isLoading: boolean;
  error: string | null;
}
