/**
 * FinancialForm - 財務資料輸入表單
 * 讓使用者輸入貸款、成本、租金等財務相關資訊
 * 支援智慧預設值與進階設定摺疊功能
 */

import { useState, useEffect } from 'react';
import { ChevronDown, ChevronRight, Sparkles } from 'lucide-react';
import type {
  FinancialData,
  PropertyData,
  MarketData,
  HouseUseType,
  LoanProgram,
  LoanOverrides,
  LoanInputMode,
  HouseStatus,
} from '../../types';
import { HOUSE_TYPE_PROFILES } from '../../utils/houseType';
import { LOAN_PROGRAM_PROFILES, resolveLoan } from '../../utils/loanProgram';

interface FinancialFormProps {
  data: FinancialData;
  onChange: (data: FinancialData) => void;
  propertyData?: PropertyData;
  marketData?: MarketData | null;
  // D2 貸款方案（design §4.5/§4.6）：方案 + 可編輯 LTV/利率/額度上限 + 輸入模式切換。
  houseType: HouseUseType;
  loanProgram: LoanProgram;
  onLoanProgramChange: (p: LoanProgram) => void;
  loanOverrides: LoanOverrides;
  onLoanOverridesChange: (o: LoanOverrides) => void;
  loanInputMode: LoanInputMode;
  onLoanInputModeChange: (m: LoanInputMode) => void;
  // 房屋狀態（design §3/§6.1）：成屋（DEFAULT）/ 預售屋。
  houseStatus: HouseStatus;
  onHouseStatusChange: (s: HouseStatus) => void;
  // 頭期款（record-only；design §2/§4/§6.2）：預售屋原始購屋先付的現金（萬元）。不進攤還母數。
  downPaymentWan: number;
  onDownPaymentChange: (n: number) => void;
  // 自備款（record-only；design §2/§5）：原始購屋的自備款（萬元）。不進攤還母數、不改寫 equityBasis。
  selfPayWan?: number;
  onSelfPayChange: (n: number) => void;
  // 原始銀行貸款 L0（design §2）：既有房屋當初的銀行貸款（萬元）。undefined → 採系統預帶（成數×鑑價(買價)）。
  // 此為唯一驅動兩卡清償貸款 / equityBasis 的貸款量（可編輯）。
  originalBankLoanWan?: number;
  onOriginalBankLoanChange: (n: number | undefined) => void;
  // 已持有年數（design §2）：既有房屋 elapsedYears 的明確來源（clock-independent，優先於 purchaseDate）。
  elapsedYearsWan: number;
  onElapsedYearsChange: (n: number) => void;
  // Part A（design §5.4）：鑑價比例（%，USER ASSUMPTION）；預設 100。program 模式顯示（成屋/預售屋皆是）。
  appraisalRatioPct: number;
  onAppraisalRatioChange: (pct: number) => void;
}

/** 4 種貸款方案的下拉順序（single source of truth = LOAN_PROGRAM_PROFILES keys）。 */
const LOAN_PROGRAMS: LoanProgram[] = ['一般貸款', '新青安', '軍公教築巢', '自購住宅利息補貼'];

/**
 * 計算智慧預設值
 */
function getSmartDefaults(propertyData?: PropertyData, marketData?: MarketData | null): Partial<FinancialData> {
  const defaults: Partial<FinancialData> = {
    loanInterestRate: 2.1,      // 央行基準利率參考
    loanTerm: 30,                // 主流房貸年限
    vacancyRate: 5,              // 市場統計常見值
    annualInsurance: 3000,       // 住宅火險地震險
  };

  // 根據房產資料計算進階預設值
  if (propertyData) {
    // 管理費：每坪 100 元/月
    if (propertyData.area > 0) {
      defaults.monthlyManagementFee = Math.round(propertyData.area * 100);
    }

    // 房屋稅：約總價 0.1%（萬元轉元）
    if (propertyData.purchasePrice > 0) {
      defaults.annualPropertyTax = Math.round(propertyData.purchasePrice * 100); // 萬元 × 100 = 0.1% 轉元
    }

    // 地價稅：約總價 0.05%（萬元轉元）
    if (propertyData.purchasePrice > 0) {
      defaults.annualLandTax = Math.round(propertyData.purchasePrice * 50); // 萬元 × 50 = 0.05% 轉元
    }
  }

  // 從市場資料帶入預期月租金
  if (marketData?.averageRent && marketData.averageRent > 0) {
    defaults.expectedMonthlyRent = marketData.averageRent;
  }

  return defaults;
}

export function FinancialForm({
  data,
  onChange,
  propertyData,
  marketData,
  houseType,
  loanProgram,
  onLoanProgramChange,
  loanOverrides,
  onLoanOverridesChange,
  loanInputMode,
  onLoanInputModeChange,
  houseStatus,
  onHouseStatusChange,
  downPaymentWan,
  onDownPaymentChange,
  selfPayWan,
  onSelfPayChange,
  originalBankLoanWan,
  onOriginalBankLoanChange,
  elapsedYearsWan,
  onElapsedYearsChange,
  appraisalRatioPct,
  onAppraisalRatioChange,
}: FinancialFormProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [defaultsApplied, setDefaultsApplied] = useState(false);

  // D2：以 resolveLoan 即時解析方案 → 顯示實際採用 LTV/利率/額度上限、混合貸款、適用性回退，
  // 並在 program 模式下即時推算 loanAmount（與 handleCalculate 用同一函數 → readout 與結果一致）。
  const houseTypeProfile = HOUSE_TYPE_PROFILES[houseType];
  const selectedProfile = LOAN_PROGRAM_PROFILES[loanProgram];
  const purchasePrice = propertyData?.purchasePrice ?? 0;
  // 併入鑑價比例（Part A）使 readout 與 handleCalculate 用同一 overrides → readout == 分析結果。
  const resolved = resolveLoan(
    purchasePrice,
    loanProgram,
    { ...loanOverrides, appraisalRatioPct },
    houseTypeProfile,
  );
  // 有效（顯示用）LTV/利率/額度上限：覆寫優先，否則採用方案（回退後為一般貸款）預設。
  const effLtv = loanOverrides.ltvPct ?? selectedProfile.defaultLtvPct;
  const effRate = loanOverrides.ratePct ?? selectedProfile.defaultRatePct;
  const effCap = loanOverrides.cap ?? selectedProfile.loanCapWan;
  const isPresale = houseStatus === 'presale';

  // 甲案（design §2/§5）：原始銀行貸款 L0 — 既有房屋唯一驅動兩卡清償貸款 / equityBasis 的貸款量。
  // 系統預帶 = 成數×鑑價（買價）（resolved.loanAmount，全價基準，NOT 買價 − 頭期款），可編輯。
  const suggestedL0 = resolved.loanAmount;
  const effectiveL0 =
    originalBankLoanWan !== undefined && Number.isFinite(originalBankLoanWan)
      ? originalBankLoanWan
      : suggestedL0;
  // program 模式顯示用的貸款額/利率（與 handleCalculate 同源）：貸款額 = effectiveL0（原始銀行貸款），
  // 加權利率 = 全價基準 resolved.blendedRate；頭期款/自備款行顯示 = 買價 − L0（equityBasis）。
  const displayResolved = {
    loanAmount: effectiveL0,
    blendedRate: resolved.blendedRate,
    initialInvestment: purchasePrice - effectiveL0,
  };
  // equityBasis = 買價 − L0（single source；design §2.1）。供一致性提示對帳（不改寫計算）。
  const equityBasis = purchasePrice - effectiveL0;
  // 一致性檢查（誠實提示，不覆寫 equityBasis；design §2.1 ε=0.5 萬）：
  //   成屋：|買價 −(自備款 + L0)| > ε；預售屋：|買價 −(頭期款 + 自備款 + L0)| > ε。
  const EPS_WAN = 0.5;
  const selfPayNum = Number.isFinite(selfPayWan as number) ? (selfPayWan as number) : 0;
  const dpNum = Number.isFinite(downPaymentWan) ? downPaymentWan : 0;
  const recordedCash = isPresale ? dpNum + selfPayNum : selfPayNum;
  const consistencyMismatch =
    (selfPayWan !== undefined || (isPresale && downPaymentWan > 0)) &&
    Math.abs(purchasePrice - (recordedCash + effectiveL0)) > EPS_WAN;

  // 當房產資料或市場資料變更時，自動填入智慧預設值
  useEffect(() => {
    const smartDefaults = getSmartDefaults(propertyData, marketData);
    let hasChanges = false;
    const newData = { ...data };

    // 只填入尚未設定的欄位
    Object.entries(smartDefaults).forEach(([key, value]) => {
      const field = key as keyof FinancialData;
      // 如果欄位是 0 或未設定，自動填入預設值
      if (value !== undefined && (!data[field] || data[field] === 0)) {
        // getSmartDefaults 僅回傳數值欄位（不含 FEAT-002 的 boolean rentalIncomeTaxEnabled），
        // 故透過 unknown 轉成 numeric view 安全賦值（TS2352：FinancialData 已含 boolean 欄位）。
        (newData as unknown as Record<string, number>)[field] = value as number;
        hasChanges = true;
      }
    });

    if (hasChanges && !defaultsApplied) {
      onChange(newData);
      setDefaultsApplied(true);
    }
  }, [propertyData?.area, propertyData?.purchasePrice, marketData?.averageRent]);

  const handleChange = (field: keyof FinancialData, value: number) => {
    onChange({ ...data, [field]: value });
  };

  // 取得智慧預設值用於提示
  const smartDefaults = getSmartDefaults(propertyData, marketData);

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
      <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
        <span className="w-8 h-8 bg-green-100 text-green-600 rounded-lg flex items-center justify-center text-sm font-bold">2</span>
        財務資料
      </h2>
      
      {/* 智慧預設值提示 */}
      <div className="mb-4 p-3 bg-amber-50 rounded-lg border border-amber-100">
        <div className="flex items-center gap-2 text-sm text-amber-800">
          <Sparkles className="w-4 h-4" />
          <span className="font-medium">已自動填入市場合理預設值，您可依需求調整</span>
        </div>
      </div>
      
      <div className="space-y-6">
        {/* 貸款資訊區塊 */}
        <div>
          <h3 className="text-sm font-medium text-gray-600 mb-3 pb-2 border-b">貸款資訊</h3>

          {/* 房屋狀態（design §3/§6.1）：成屋（DEFAULT）/ 預售屋。房屋狀態先於貸款條件——它決定
              是否有頭期款。成屋 = 買價 × LTV；預售屋 = (買價 − 頭期款) × LTV。僅 program 模式有意義。 */}
          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-800 mb-2">房屋狀態</label>
            <div className="inline-flex rounded-lg border border-blue-300 overflow-hidden" role="group" aria-label="房屋狀態">
              <button
                type="button"
                data-testid="house-status-resale"
                aria-pressed={houseStatus === 'resale'}
                onClick={() => onHouseStatusChange('resale')}
                className={`px-3 py-1.5 text-sm transition-colors ${
                  houseStatus === 'resale' ? 'bg-blue-600 text-white' : 'bg-white text-blue-700 hover:bg-blue-100'
                }`}
              >
                成屋（中古/新成屋）
              </button>
              <button
                type="button"
                data-testid="house-status-presale"
                aria-pressed={houseStatus === 'presale'}
                onClick={() => onHouseStatusChange('presale')}
                className={`px-3 py-1.5 text-sm transition-colors border-l border-blue-300 ${
                  houseStatus === 'presale' ? 'bg-blue-600 text-white' : 'bg-white text-blue-700 hover:bg-blue-100'
                }`}
              >
                預售屋
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-1">
              成屋：買價 × 成數為銀行貸款；預售屋：先付頭期款，貸款母數 = 買價 − 頭期款，再乘成數。
            </p>
          </div>

          {/* D2 貸款方案（design §4.5/§4.6）：方案 → 可編輯 LTV/利率/額度上限 → resolveLoan →
              兩路徑期末財富。誠實標示 verified=false 的「待確認佔位值」；適用性回退提示。 */}
          <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
            <label className="block text-sm font-medium text-gray-800 mb-2" htmlFor="loan-program">
              貸款方案
            </label>
            <select
              id="loan-program"
              data-testid="loan-program-select"
              value={loanProgram}
              onChange={(e) => {
                // 切換方案時清空覆寫，回到新方案的預設值（避免舊方案的覆寫殘留誤導）。
                onLoanProgramChange(e.target.value as LoanProgram);
                onLoanOverridesChange({});
              }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            >
              {LOAN_PROGRAMS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
            <p className="text-xs text-gray-500 mt-1" data-testid="loan-program-source">
              來源：{selectedProfile.source}
              {!selectedProfile.verified && (
                <span className="text-amber-600"> ·（部分為待確認佔位值，以實際核貸為準）</span>
              )}
            </p>

            {/* 輸入模式切換（Q6「兩個都做成可切換」）：方案推算 vs 自訂金額 */}
            <div className="mt-3 inline-flex rounded-lg border border-emerald-300 overflow-hidden" role="group" aria-label="貸款輸入模式">
              <button
                type="button"
                data-testid="loan-mode-program"
                aria-pressed={loanInputMode === 'program'}
                onClick={() => onLoanInputModeChange('program')}
                className={`px-3 py-1.5 text-sm transition-colors ${
                  loanInputMode === 'program' ? 'bg-emerald-600 text-white' : 'bg-white text-emerald-700 hover:bg-emerald-100'
                }`}
              >
                依方案 LTV 推算
              </button>
              <button
                type="button"
                data-testid="loan-mode-manual"
                aria-pressed={loanInputMode === 'manual'}
                onClick={() => onLoanInputModeChange('manual')}
                className={`px-3 py-1.5 text-sm transition-colors border-l border-emerald-300 ${
                  loanInputMode === 'manual' ? 'bg-emerald-600 text-white' : 'bg-white text-emerald-700 hover:bg-emerald-100'
                }`}
              >
                自訂貸款金額
              </button>
            </div>

            {/* 可編輯 LTV / 利率 / 額度上限（三者皆驅動 resolveLoan；design §4.6）。
                僅在「依方案 LTV 推算」模式顯示——此模式下三者真正驅動 loanAmount→兩路徑期末財富；
                自訂金額模式請直接編輯下方「貸款金額」，不另顯示 LTV/利率/額度上限（避免 inert 控制）。 */}
            {loanInputMode === 'program' && (
            <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">貸款成數 LTV（%）</label>
                <input
                  type="number"
                  data-testid="loan-ltv-input"
                  value={effLtv}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    onLoanOverridesChange({ ...loanOverrides, ltvPct: Number.isFinite(v) ? v : undefined });
                  }}
                  min="0"
                  max="100"
                  step="1"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">方案利率（%）</label>
                <input
                  type="number"
                  data-testid="loan-rate-input"
                  value={effRate}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    onLoanOverridesChange({ ...loanOverrides, ratePct: Number.isFinite(v) ? v : undefined });
                  }}
                  min="0"
                  step="0.01"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">額度上限（萬，空=無上限）</label>
                <input
                  type="number"
                  data-testid="loan-cap-input"
                  value={Number.isFinite(effCap) ? effCap : ''}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    onLoanOverridesChange({ ...loanOverrides, cap: Number.isFinite(v) ? v : Infinity });
                  }}
                  placeholder="無上限"
                  min="0"
                  step="10"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
            </div>
            )}

            {/* 甲案（design §2/§5）：既有房屋原始購屋結構記錄。program 模式顯示（成屋/預售屋皆是）。
                原始銀行貸款 L0（唯一驅動兩卡清償貸款 / equityBasis）+ 已持有年數（elapsedYears 明確來源，
                clock-independent）。L0 預帶 成數×鑑價（買價），可編輯。 */}
            {loanInputMode === 'program' && (
              <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="loan-original-bank-loan-input">
                    原始銀行貸款（當初）L0（萬元）
                    <span className="ml-1 text-gray-400">（預帶 成數×鑑價，可改）</span>
                  </label>
                  <input
                    id="loan-original-bank-loan-input"
                    type="number"
                    data-testid="loan-original-bank-loan-input"
                    value={parseFloat(effectiveL0.toFixed(1))}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      onOriginalBankLoanChange(Number.isFinite(v) ? v : undefined);
                    }}
                    min="0"
                    step="1"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="loan-elapsed-years-input">
                    已持有年數（年）
                  </label>
                  <input
                    id="loan-elapsed-years-input"
                    type="number"
                    data-testid="loan-elapsed-years-input"
                    value={Number.isFinite(elapsedYearsWan) ? elapsedYearsWan : 0}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      onElapsedYearsChange(Number.isFinite(v) ? Math.max(0, v) : 0);
                    }}
                    min="0"
                    step="1"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                </div>
              </div>
            )}

            {/* 自備款（record-only；design §2/§5）：原始購屋自備款。呈現/對帳用，不進攤還母數、不改寫
                equityBasis（= 買價 − L0）。program 模式顯示（成屋/預售屋皆是）。 */}
            {loanInputMode === 'program' && (
              <div className="mt-3">
                <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="loan-selfpay-input">
                  自備款（當初，萬元）
                  <span className="ml-1 text-gray-400">（記錄用；不影響試算，equityBasis 固定 = 買價 − 銀行貸款）</span>
                </label>
                <input
                  id="loan-selfpay-input"
                  type="number"
                  data-testid="loan-selfpay-input"
                  value={selfPayWan === undefined ? '' : selfPayWan}
                  onChange={(e) => onSelfPayChange(parseFloat(e.target.value) || 0)}
                  placeholder={`例如：${equityBasis.toFixed(0)}（= 買價 − 銀行貸款）`}
                  min="0"
                  step="1"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
            )}

            {/* 一致性提示（誠實，不覆寫；design §2.1）：輸入的自備款/頭期款與（買價 − L0）不符（>ε）→ 顯示。
                試算仍以 equityBasis = 買價 − L0 為準（single source）；提示只標示、不改計算。 */}
            {loanInputMode === 'program' && consistencyMismatch && (
              <p className="text-xs text-amber-700 mt-2" data-testid="loan-consistency-note">
                輸入的{isPresale ? '頭期款＋自備款' : '自備款'}（{recordedCash.toFixed(1)} 萬）與
                （買價 {purchasePrice.toFixed(1)} − 銀行貸款 {effectiveL0.toFixed(1)}）= {equityBasis.toFixed(1)} 萬 不符；
                試算以「買價 − 銀行貸款」為權益基礎（equityBasis），不受此輸入影響。
              </p>
            )}

            {/* 預售屋頭期款區塊（record-only；design §2/§6.2）：記錄原始購屋先付現金（訂金＋簽約金＋開工款）。
                僅 program 模式 + 預售屋顯示。不進攤還母數、不改寫 equityBasis（污染已移除）。 */}
            {loanInputMode === 'program' && houseStatus === 'presale' && (
              <div className="mt-3">
                <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="loan-downpayment-input">
                  頭期款（萬元；交屋前已付現金：訂金＋簽約金＋各期開工款）
                </label>
                <input
                  id="loan-downpayment-input"
                  type="number"
                  data-testid="loan-downpayment-input"
                  value={downPaymentWan || ''}
                  onChange={(e) => onDownPaymentChange(parseFloat(e.target.value) || 0)}
                  placeholder="例如：321（訂金＋簽約金＋各期開工款）"
                  min="0"
                  step="1"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />

                {/* 原始資金結構 readout（record-only；design §2）：頭期款＋自備款＋原始銀行貸款 = 買價（理想）。
                    此為「記錄當初怎麼買」，不驅動攤還（污染已移除）；試算以 equityBasis = 買價 − L0 為準。 */}
                {purchasePrice > 0 && (
                  <p className="text-xs text-emerald-800 mt-2" data-testid="loan-presale-readout">
                    原始資金結構（記錄用）：頭期款 {dpNum.toFixed(1)} 萬 +
                    自備款 {selfPayNum.toFixed(1)} 萬 +
                    原始銀行貸款 {effectiveL0.toFixed(1)} 萬 ·
                    已投入權益（equityBasis = 買價 − 銀行貸款）= {equityBasis.toFixed(1)} 萬
                  </p>
                )}

                {/* 誠實 caption（§8）：個人信用/償債能力未納入模型。 */}
                <p
                  className="text-[11px] text-gray-500 mt-1"
                  data-testid="loan-presale-credit-note"
                >
                  銀行實際可貸金額亦受個人信用、收入與償債能力、銀行政策影響；本工具以方案／成數／鑑價上限為估算基準，未納入個人信用評分。
                </p>
              </div>
            )}

            {/* 鑑價比例（Part A；design §5.4/§8/§6.3）：USER ASSUMPTION。program 模式顯示（成屋/預售屋皆是）。
                <100 時貸款可貸基準 = min(鑑價, 基準) × LTV → 自備款升高 → 連動兩路徑期末財富。 */}
            {loanInputMode === 'program' && (
              <div className="mt-3">
                {/* L1 誠實標籤 + L2 使用者假設 caption（逐字；design §8） */}
                <div
                  className="mb-2 p-2 bg-amber-50 border border-amber-200 rounded text-[11px] text-amber-800"
                  data-testid="loan-appraisal-note"
                >
                  貸款金額以成交價估算；實務上銀行多以鑑價（常低於成交價）與成交價取低者核貸，實際頭期款可能更高。可調整下方鑑價比例反映此情況。
                  <span className="block text-gray-500 mt-1">
                    鑑價比例為<strong>使用者假設</strong>（非抓取值）；100% = 鑑價等於成交價
                  </span>
                </div>
                <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="loan-appraisal-input">
                  鑑價比例（%，100 = 鑑價=成交價）
                </label>
                <input
                  id="loan-appraisal-input"
                  type="number"
                  data-testid="loan-appraisal-input"
                  value={appraisalRatioPct}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    onAppraisalRatioChange(Number.isFinite(v) ? v : 100);
                  }}
                  min="1"
                  max="100"
                  step="1"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
            )}

            {/* 甲案 readout（design §2）：原始銀行貸款 L0（驅動兩卡）+ 加權利率 + 已投入權益 equityBasis。
                貸款額 = effectiveL0；equityBasis = 買價 − L0（兩卡初始投入，與分析結果同源）。 */}
            {loanInputMode === 'program' && purchasePrice > 0 && (
              <p className="text-xs text-emerald-800 mt-2" data-testid="loan-resolved-readout">
                原始銀行貸款 {displayResolved.loanAmount.toFixed(1)} 萬 · 加權利率 {displayResolved.blendedRate.toFixed(3)}% ·
                已投入權益 {displayResolved.initialInvestment.toFixed(1)} 萬（＝買價 − 銀行貸款）
              </p>
            )}

            {/* 適用性回退提示（AC-005.7）：selfUseOnly 方案 + 非自用類型 → 回退一般貸款 */}
            {resolved.applicabilityReverted && (
              <p className="text-xs text-red-600 mt-1" data-testid="loan-applicability-notice">
                ⚠️ 此優惠一般限自用住宅，「{houseType}」通常不適用，已自動回退「一般貸款」參數計算
              </p>
            )}

            {/* 誠實標示（AC-005.6）：verified=false → note 掛「待確認佔位值」 */}
            <p className="text-[11px] text-gray-400 mt-1" data-testid="loan-program-note">
              {selectedProfile.note}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* 貸款金額 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                貸款金額（萬元） <span className="text-red-500">*</span>
                {loanInputMode === 'program' && (
                  <span className="ml-1 text-xs font-normal text-gray-400">（＝原始銀行貸款 L0；於上方「原始銀行貸款（當初）」編輯，此欄僅供顯示）</span>
                )}
              </label>
              <input
                type="number"
                value={
                  loanInputMode === 'program'
                    ? parseFloat(displayResolved.loanAmount.toFixed(1))
                    : (data.loanAmount || '')
                }
                onChange={(e) => handleChange('loanAmount', parseFloat(e.target.value) || 0)}
                disabled={loanInputMode === 'program'}
                placeholder="例如：1000"
                min="0"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
              />
            </div>

            {/* 貸款利率 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                貸款利率（%）
                {loanInputMode === 'program' && (
                  <span className="ml-1 text-xs font-normal text-gray-400">（方案模式：採方案/加權利率，此欄僅供顯示，不影響計算）</span>
                )}
              </label>
              <input
                type="number"
                value={
                  loanInputMode === 'program'
                    ? parseFloat(displayResolved.blendedRate.toFixed(3))
                    : (data.loanInterestRate || '')
                }
                onChange={(e) => handleChange('loanInterestRate', parseFloat(e.target.value) || 0)}
                disabled={loanInputMode === 'program'}
                placeholder={`預設 ${smartDefaults.loanInterestRate}%`}
                min="0"
                step="0.01"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
              />
              <p className="text-xs text-gray-500 mt-1">
                央行基準利率參考
              </p>
            </div>

            {/* 貸款年限 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                貸款年限（年）
              </label>
              <input
                type="number"
                value={data.loanTerm || ''}
                onChange={(e) => handleChange('loanTerm', parseInt(e.target.value) || 0)}
                placeholder={`預設 ${smartDefaults.loanTerm} 年`}
                min="1"
                max="40"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
          </div>
          
          {/* 月供試算（FR-FIX-4 單一來源）：program 模式一律由 displayResolved.loanAmount(=L0) /
              blendedRate 計算，與上方「貸款金額」「貸款利率」兩欄同源；manual 模式讀使用者直接輸入的
              data.loanAmount / loanInterestRate。避免 program 模式顯示 L0=700 卻以 data 的 0/2.1 算月供的矛盾。 */}
          {(() => {
            const mpLoanAmount =
              loanInputMode === 'program' ? displayResolved.loanAmount : data.loanAmount;
            const mpRate =
              loanInputMode === 'program' ? displayResolved.blendedRate : data.loanInterestRate;
            return mpLoanAmount > 0 && mpRate > 0 && data.loanTerm > 0 ? (
              <div className="mt-2 p-3 bg-gray-50 rounded-lg">
                <p className="text-sm text-gray-600">
                  預估月供：
                  <span
                    className="font-semibold text-gray-900 ml-1"
                    data-testid="estimated-monthly-payment"
                  >
                    {calculateMonthlyPayment(mpLoanAmount, mpRate, data.loanTerm).toLocaleString()} 元
                  </span>
                </p>
              </div>
            ) : null;
          })()}

          {/* 其他購屋雜費（Part B；design §7.4）：仲介費/代書費/契稅等。預設 0。
              DISPLAY-ONLY 沉沒成本——僅用於呈現「自備款 = 頭期款 + 雜費」，不進前瞻比較。 */}
          <div className="mt-4">
            <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="other-purchase-costs-input">
              其他購屋雜費（萬元）
              <span className="ml-1 text-xs font-normal text-gray-400">（仲介費/代書費/契稅等；沉沒成本，僅供顯示自備款）</span>
            </label>
            <input
              id="other-purchase-costs-input"
              type="number"
              data-testid="other-purchase-costs-input"
              value={data.otherPurchaseCostsWan || ''}
              onChange={(e) => handleChange('otherPurchaseCostsWan', parseFloat(e.target.value) || 0)}
              placeholder="例如：50（0 = 不計）"
              min="0"
              step="1"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
        </div>

        {/* 持有成本區塊（精簡版） */}
        <div>
          <h3 className="text-sm font-medium text-gray-600 mb-3 pb-2 border-b">持有成本</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* 管理費 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                每月管理費（元）
              </label>
              <input
                type="number"
                value={data.monthlyManagementFee || ''}
                onChange={(e) => handleChange('monthlyManagementFee', parseInt(e.target.value) || 0)}
                placeholder={smartDefaults.monthlyManagementFee ? `預設 ${smartDefaults.monthlyManagementFee.toLocaleString()}` : '例如：3000'}
                min="0"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
              <p className="text-xs text-gray-500 mt-1">
                依坪數×100 元估算
              </p>
            </div>

            {/* 房屋稅 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                年房屋稅（元）
              </label>
              <input
                type="number"
                value={data.annualPropertyTax || ''}
                onChange={(e) => handleChange('annualPropertyTax', parseInt(e.target.value) || 0)}
                placeholder={smartDefaults.annualPropertyTax ? `預設 ${smartDefaults.annualPropertyTax.toLocaleString()}` : '例如：12000'}
                min="0"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
              <p className="text-xs text-gray-500 mt-1">
                約總價 0.1%
              </p>
            </div>

            {/* 地價稅 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                年地價稅（元）
              </label>
              <input
                type="number"
                value={data.annualLandTax || ''}
                onChange={(e) => handleChange('annualLandTax', parseInt(e.target.value) || 0)}
                placeholder={smartDefaults.annualLandTax ? `預設 ${smartDefaults.annualLandTax.toLocaleString()}` : '例如：5000'}
                min="0"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
              <p className="text-xs text-gray-500 mt-1">
                約總價 0.05%
              </p>
            </div>
          </div>
        </div>

        {/* 租金收入區塊 */}
        <div>
          <h3 className="text-sm font-medium text-gray-600 mb-3 pb-2 border-b">租金收入</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 預期月租金 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                預期月租金（元）
              </label>
              <input
                type="number"
                value={data.expectedMonthlyRent || ''}
                onChange={(e) => handleChange('expectedMonthlyRent', parseInt(e.target.value) || 0)}
                placeholder={smartDefaults.expectedMonthlyRent ? `預設 ${smartDefaults.expectedMonthlyRent.toLocaleString()}` : '例如：25000'}
                min="0"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
              {marketData?.averageRent && (
                <p className="text-xs text-blue-600 mt-1">
                  📊 市場行情：{marketData.averageRent.toLocaleString()} 元/月
                </p>
              )}
            </div>

            {/* 空置率 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                預估空置率（%）
              </label>
              <input
                type="number"
                value={data.vacancyRate || ''}
                onChange={(e) => handleChange('vacancyRate', parseFloat(e.target.value) || 0)}
                placeholder={`預設 ${smartDefaults.vacancyRate}%`}
                min="0"
                max="100"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
              <p className="text-xs text-gray-500 mt-1">
                一般住宅建議 5-10%
              </p>
            </div>
          </div>

          {/* 年租金收入試算 */}
          {data.expectedMonthlyRent > 0 && (
            <div className="mt-2 p-3 bg-green-50 rounded-lg">
              <p className="text-sm text-gray-600">
                預估年租金收入：
                <span className="font-semibold text-green-700 ml-1">
                  {Math.round(data.expectedMonthlyRent * 12 * (1 - (data.vacancyRate || 0) / 100)).toLocaleString()} 元
                </span>
                <span className="text-gray-500 ml-1">（扣除空置）</span>
              </p>
            </div>
          )}
        </div>

        {/* 進階設定（可摺疊） */}
        <div className="border-t pt-4">
          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="flex items-center gap-2 text-sm font-medium text-gray-600 hover:text-gray-900 transition-colors"
          >
            {showAdvanced ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
            進階設定
          </button>

          {showAdvanced && (
            <div className="mt-4 p-4 bg-gray-50 rounded-lg">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 保險費 */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    年保險費（元）
                  </label>
                  <input
                    type="number"
                    value={data.annualInsurance || ''}
                    onChange={(e) => handleChange('annualInsurance', parseInt(e.target.value) || 0)}
                    placeholder={`預設 ${smartDefaults.annualInsurance?.toLocaleString()}`}
                    min="0"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    住宅火險地震險參考
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * 計算月供金額（本息均攤）
 */
function calculateMonthlyPayment(loanAmount: number, interestRate: number, years: number): number {
  const principal = loanAmount * 10000; // 轉換為元
  const monthlyRate = interestRate / 100 / 12;
  const months = years * 12;
  
  if (monthlyRate === 0) {
    return Math.round(principal / months);
  }
  
  const payment = principal * monthlyRate * Math.pow(1 + monthlyRate, months) / 
                  (Math.pow(1 + monthlyRate, months) - 1);
  
  return Math.round(payment);
}
