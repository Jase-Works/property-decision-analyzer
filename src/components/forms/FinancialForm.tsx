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
import { LOAN_PROGRAM_PROFILES, resolveLoan, resolvePresaleFunding } from '../../utils/loanProgram';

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
  // 頭期款（design §4/§6.2）：預售屋先付的現金（萬元）。
  downPaymentWan: number;
  onDownPaymentChange: (n: number) => void;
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
  // 預售屋 readout 用的解析（design §7.5）：以貸款母數（買價 − 頭期款）為基準呼叫 resolveLoan
  //（與 handleCalculate 相同構造 → readout == 分析結果），再用純減法 resolvePresaleFunding 拆解。
  const dpGuard = Number.isFinite(downPaymentWan) ? Math.max(0, downPaymentWan) : 0;
  const presaleBasisPrice = Math.max(0, purchasePrice - dpGuard);
  const presaleResolved = resolveLoan(
    presaleBasisPrice,
    loanProgram,
    { ...loanOverrides, appraisalRatioPct },
    houseTypeProfile,
  );
  const presaleFunding = resolvePresaleFunding(
    purchasePrice,
    downPaymentWan,
    presaleResolved.loanAmount,
  );
  // program 模式下顯示用的貸款額/利率：預售屋採母數-基準 presaleResolved，成屋採全價 resolved。
  const isPresale = houseStatus === 'presale';
  const displayResolved = loanInputMode === 'program' && isPresale ? presaleResolved : resolved;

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
        (newData as Record<string, number>)[field] = value as number;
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

            {/* 預售屋頭期款區塊（design §6.2）：貸款母數 = 買價 − 頭期款；銀行貸款 = 母數 × 成數。
                僅 program 模式 + 預售屋顯示。輸入頭期款 → readout 顯示 貸款母數/銀行貸款/自備款/總現金。 */}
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

                {/* 資金結構 readout（與 handleCalculate 同源 → readout == 分析結果）。 */}
                {purchasePrice > 0 && (
                  <p className="text-xs text-emerald-800 mt-2" data-testid="loan-presale-readout">
                    貸款母數 = 買價 − 頭期款 = {presaleFunding.loanBasis.toFixed(1)} 萬 ·
                    銀行貸款（母數 × 成數）= {presaleFunding.bankLoan.toFixed(1)} 萬 ·
                    自備款 = {presaleFunding.selfPayRemainder.toFixed(1)} 萬 ·
                    今日總現金（頭期款＋自備款）= {presaleFunding.totalCashNow.toFixed(1)} 萬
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

            {/* resolveLoan readout：實際採用方案 + 推算貸款額 + 自備款/頭期款（與分析結果同源）。
                成屋採全價 resolved；預售屋採母數-基準 presaleResolved（displayResolved）。 */}
            {loanInputMode === 'program' && purchasePrice > 0 && (
              <p className="text-xs text-emerald-800 mt-2" data-testid="loan-resolved-readout">
                推算貸款額 {displayResolved.loanAmount.toFixed(1)} 萬 · 加權利率 {displayResolved.blendedRate.toFixed(3)}% ·
                {isPresale ? '自備款' : '頭期款'} {displayResolved.initialInvestment.toFixed(1)} 萬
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
                {loanInputMode === 'program' && !isPresale && (
                  <span className="ml-1 text-xs font-normal text-gray-400">（成屋：買價 × 成數；此欄僅供顯示）</span>
                )}
                {loanInputMode === 'program' && isPresale && (
                  <span className="ml-1 text-xs font-normal text-gray-400">（預售屋：貸款母數 = 買價 − 頭期款，再乘成數；此欄僅供顯示）</span>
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
          
          {/* 月供試算 */}
          {data.loanAmount > 0 && data.loanInterestRate > 0 && data.loanTerm > 0 && (
            <div className="mt-2 p-3 bg-gray-50 rounded-lg">
              <p className="text-sm text-gray-600">
                預估月供：
                <span className="font-semibold text-gray-900 ml-1">
                  {calculateMonthlyPayment(data.loanAmount, data.loanInterestRate, data.loanTerm).toLocaleString()} 元
                </span>
              </p>
            </div>
          )}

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
