/**
 * ScenarioForm - 情境假設輸入表單
 * 讓使用者設定市場預測參數和分析期間
 */

import type {
  ScenarioData,
  MarketData,
  LiquiditySettings,
  LiquidityResolved,
  ExpectedPriceSource,
  IdleCashConvention,
} from '../../types';
import type { MacroAssumptions } from '../../types/prediction';
import { LIQUIDITY_DISCOUNT } from '../../utils/liquidity';
import { resolveGrowthRates } from '../../utils/predictor';

/**
 * 股市報酬率（%）輸入上限（D2 驗證）。
 * 非負且設一個「寬鬆但合理」的上限，避免使用者輸入 Infinity/荒謬值造成
 * 複利再投資爆量外洩。30% 已遠高於長期股市年化（約 7–10%），足夠 what-if。
 */
const STOCK_RETURN_MAX_PCT = 30;

interface ScenarioFormProps {
  data: ScenarioData;
  onChange: (data: ScenarioData) => void;
  marketData?: MarketData | null;
  // 流動性折價（A）
  liquiditySettings: LiquiditySettings;
  onLiquidityChange: (settings: LiquiditySettings) => void;
  resolvedLiquidity: LiquidityResolved;
  // 預估目前售價（D）
  userExpectedSellingPrice?: number;
  onUserPriceChange: (price: number | undefined) => void;
  resolvedPriceSource: ExpectedPriceSource;
  mcpDerivedPrice: number | null;
  // 成長率來源（SSOT；design §1.2）。toggle UI 於 FEAT-004 實作，
  // 此處先接上 props + setters，使 App 能下傳 macro 假設與模式（可選以利漸進導入）。
  growthMode?: 'macro' | 'manual';
  onGrowthModeChange?: (mode: 'macro' | 'manual') => void;
  macroAssumptions?: MacroAssumptions;
  onMacroAssumptionsChange?: (macro: MacroAssumptions) => void;
  // D1 HOLD 閒置現金慣例（V1 名目 / V2 再投資）；live-update HOLD 期末財富。
  idleCashConvention?: IdleCashConvention;
  onIdleCashConventionChange?: (c: IdleCashConvention) => void;
  /** CONCERN-1：型別化流動性解析進行中（供 readout 顯示「解析中」，不 block；可選）。 */
  liquidityLoading?: boolean;
}

/** 預估售價來源 → 中文 caption。 */
function priceSourceLabel(source: ExpectedPriceSource): string {
  switch (source) {
    case 'user':
      return '使用者輸入';
    case 'mcp':
      return '區域均價推估';
    case 'growth':
      return '成長率公式推估';
  }
}

export function ScenarioForm({
  data,
  onChange,
  marketData,
  liquiditySettings,
  onLiquidityChange,
  resolvedLiquidity,
  userExpectedSellingPrice,
  onUserPriceChange,
  resolvedPriceSource,
  mcpDerivedPrice,
  growthMode = 'manual',
  onGrowthModeChange,
  macroAssumptions,
  idleCashConvention = 'nominal',
  onIdleCashConventionChange,
  liquidityLoading = false,
}: ScenarioFormProps) {
  const handleChange = (field: keyof ScenarioData, value: number) => {
    onChange({ ...data, [field]: value });
  };

  // 成長率來源 readout（design §1.4 / §5.5）：切到 macro 時，用與引擎相同的
  // resolveGrowthRates（SSOT）推得實際採用的 房價/租金 年增率，顯示回使用者，
  // 讓「切換後 headline 會變」透明可見（手調 what-if，非預測）。macro 假設缺省時不顯示。
  const resolvedGrowth =
    growthMode === 'macro' && macroAssumptions
      ? resolveGrowthRates(
          'macro',
          { priceGrowthRate: data.priceGrowthRate, rentGrowthRate: data.rentGrowthRate },
          macroAssumptions,
        )
      : null;

  // 格式化市場 YoY 顯示
  const formatYoY = (value: number | undefined) => {
    if (value === undefined) return null;
    const sign = value >= 0 ? '+' : '';
    return `${sign}${value.toFixed(1)}%`;
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
      <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
        <span className="w-8 h-8 bg-purple-100 text-purple-600 rounded-lg flex items-center justify-center text-sm font-bold">3</span>
        情境假設
      </h2>
      
      <div className="space-y-6">
        {/* 分析期間 */}
        <div>
          <h3 className="text-sm font-medium text-gray-600 mb-3 pb-2 border-b">分析期間</h3>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              持有年數（年）
            </label>
            <input
              type="number"
              value={data.holdingPeriodYears || ''}
              onChange={(e) => handleChange('holdingPeriodYears', parseInt(e.target.value) || 0)}
              placeholder="例如：5"
              min="1"
              max="30"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
            <p className="text-xs text-gray-500 mt-1">
              系統將計算持有至第 N 年後出售的投資報酬
            </p>
          </div>

          {/* D1 HOLD 閒置現金慣例（design §1.6）：V1 名目（預設）/ V2 淨租金再投資。
              切換即改變右卡「期末總財富」（alt=0 時兩者相等）。 */}
          {onIdleCashConventionChange && (
            <div className="mt-4 p-3 bg-sky-50 border border-sky-200 rounded-lg">
              <label className="block text-sm font-medium text-gray-800 mb-2">
                持有期間淨租金處理（影響「持有」期末財富）
              </label>
              <div className="inline-flex rounded-lg border border-sky-300 overflow-hidden" role="group" aria-label="淨租金慣例">
                <button
                  type="button"
                  data-testid="idlecash-v1"
                  aria-pressed={idleCashConvention === 'nominal'}
                  onClick={() => onIdleCashConventionChange('nominal')}
                  className={`px-3 py-1.5 text-sm transition-colors ${
                    idleCashConvention === 'nominal' ? 'bg-sky-600 text-white' : 'bg-white text-sky-700 hover:bg-sky-100'
                  }`}
                >
                  名目加總 (V1，預設)
                </button>
                <button
                  type="button"
                  data-testid="idlecash-v2"
                  aria-pressed={idleCashConvention === 'reinvest'}
                  onClick={() => onIdleCashConventionChange('reinvest')}
                  className={`px-3 py-1.5 text-sm transition-colors border-l border-sky-300 ${
                    idleCashConvention === 'reinvest' ? 'bg-sky-600 text-white' : 'bg-white text-sky-700 hover:bg-sky-100'
                  }`}
                >
                  淨租金再投資 (V2)
                </button>
              </div>
              <p className="text-xs text-gray-500 mt-2">
                {idleCashConvention === 'nominal'
                  ? 'V1：持有期間淨租金以名目加總、未假設再投資；最可手算、假設最少（預設）。SELL 全額變現投股市、HOLD 淨租金不投，兩邊房產本體仍對稱。'
                  : 'V2：持有期間每年淨租金各自以股市報酬率複利 → 與 SELL 閒置現金嚴格對稱；代價是多一層假設、較難逐步手算。'}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                無論 V1/V2，比較基準都是「同一筆頭期款走這條路、{data.holdingPeriodYears || 'N'} 年後有多少錢」。股市報酬率 = 0 時 V1 與 V2 相等。
              </p>
            </div>
          )}
        </div>

        {/* 市場預測 */}
        <div>
          <h3 className="text-sm font-medium text-gray-600 mb-3 pb-2 border-b">市場預測</h3>

          {/* 成長率來源切換（design §1.4 / §5.5 / 連通矩陣 #15）：manual vs macro。
              onGrowthModeChange 存在才顯示（App 已下傳）。預設 manual → 重現既有基準。 */}
          {onGrowthModeChange && (
            <div className="mb-4 p-3 bg-indigo-50 border border-indigo-200 rounded-lg">
              <label className="block text-sm font-medium text-gray-800 mb-2">成長率來源</label>
              <div className="inline-flex rounded-lg border border-indigo-300 overflow-hidden" role="group" aria-label="成長率來源">
                <button
                  type="button"
                  aria-pressed={growthMode === 'manual'}
                  onClick={() => onGrowthModeChange('manual')}
                  className={`px-3 py-1.5 text-sm transition-colors ${
                    growthMode === 'manual'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white text-indigo-700 hover:bg-indigo-100'
                  }`}
                >
                  我自己輸入
                </button>
                <button
                  type="button"
                  aria-pressed={growthMode === 'macro'}
                  onClick={() => onGrowthModeChange('macro')}
                  className={`px-3 py-1.5 text-sm transition-colors border-l border-indigo-300 ${
                    growthMode === 'macro'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white text-indigo-700 hover:bg-indigo-100'
                  }`}
                >
                  用總體情境假設模型 (CPI/薪資/人口)
                </button>
              </div>
              <p className="text-xs text-gray-500 mt-2">
                切換到情境假設模型後，房價/租金年增率將由總體假設推算（手調 what-if，非預測）
              </p>
              {resolvedGrowth && (
                <p className="text-xs text-indigo-700 mt-1 font-medium">
                  模型推得 房價 {resolvedGrowth.priceGrowthRate.toFixed(1)}%/年、租金 {resolvedGrowth.rentGrowthRate.toFixed(1)}%/年
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 房價年增率（FR-FIX-3）：macro 模式顯示 resolveGrowthRates(macro) 推得值並 disabled，附
                「由模型推導」徽章——消除「畫面顯示手調 −2% 卻以模型 7% 計算」的矛盾；manual 模式恢復
                顯示 data 手調值且可編輯。顯示值為 single source（與引擎 resolveGrowthRates 同函數）。 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                房價年增率（%）
                {resolvedGrowth ? (
                  <span
                    className="ml-2 text-xs font-normal text-indigo-600"
                    data-testid="growth-source-badge-price"
                    title="macro 模式：房價年增率由總體情境假設模型推導（what-if，非預測）"
                  >
                    由模型推導（情境假設）
                  </span>
                ) : (
                  marketData?.priceYoYChange !== undefined && (
                    <span
                      className="ml-2 text-xs font-normal text-blue-600"
                      title="此 YoY 為系統假設值（非實價登錄真實年增率），僅供預帶參考"
                    >
                      假設值: {formatYoY(marketData.priceYoYChange)} YoY
                    </span>
                  )
                )}
              </label>
              <input
                type="number"
                value={
                  resolvedGrowth
                    ? parseFloat(resolvedGrowth.priceGrowthRate.toFixed(1))
                    : (data.priceGrowthRate ?? '')
                }
                onChange={(e) => handleChange('priceGrowthRate', parseFloat(e.target.value) || 0)}
                disabled={!!resolvedGrowth}
                placeholder="例如：3"
                step="0.1"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
              />
              <p className="text-xs text-gray-500 mt-1">
                {resolvedGrowth
                  ? '由總體情境假設模型推導；切回「我自己輸入」可手動調整'
                  : '近十年平均約 2-5%，可正可負'}
              </p>
            </div>

            {/* 租金年增率（FR-FIX-3）：同房價年增率——macro 模式顯示模型推得值並 disabled + 徽章。 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                租金年增率（%）
                {resolvedGrowth ? (
                  <span
                    className="ml-2 text-xs font-normal text-indigo-600"
                    data-testid="growth-source-badge-rent"
                    title="macro 模式：租金年增率由總體情境假設模型推導（what-if，非預測）"
                  >
                    由模型推導（情境假設）
                  </span>
                ) : (
                  marketData?.rentYoYChange !== undefined && (
                    <span
                      className="ml-2 text-xs font-normal text-green-600"
                      title="此 YoY 為系統假設值（非真實租金年增率），僅供預帶參考"
                    >
                      假設值: {formatYoY(marketData.rentYoYChange)} YoY
                    </span>
                  )
                )}
              </label>
              <input
                type="number"
                value={
                  resolvedGrowth
                    ? parseFloat(resolvedGrowth.rentGrowthRate.toFixed(1))
                    : (data.rentGrowthRate ?? '')
                }
                onChange={(e) => handleChange('rentGrowthRate', parseFloat(e.target.value) || 0)}
                disabled={!!resolvedGrowth}
                placeholder="例如：2"
                step="0.1"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
              />
              <p className="text-xs text-gray-500 mt-1">
                {resolvedGrowth
                  ? '由總體情境假設模型推導；切回「我自己輸入」可手動調整'
                  : '近十年平均約 1-3%'}
              </p>
            </div>

            {/* 通膨率（CPI）欄位已移除（決策 #8 / design §3.3）：CPI 單一來源 = 下方「成長率來源」
                切到「用總體情境假設模型」後的 MacroAssumptionsEditor.cpiGrowthRate。macro 模式下
                CPI 透過 β1·CPI/γ1·CPI 進入房價/租金年增率（what-if，非 inert、非預測）；manual
                模式該 CPI 不覆寫手填年增率（誠實不生效）。此處不再並存第二個 inflationRate 欄位。 */}

            {/* 股市報酬率 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                股市報酬率（%）
              </label>
              <input
                type="number"
                value={data.alternativeInvestmentReturn ?? ''}
                onChange={(e) => {
                  // 驗證（D2）：空白/NaN → 0（沿用既有 fallback），再 clamp 到
                  // [0, STOCK_RETURN_MAX_PCT]（非負、設上限避免 Infinity/荒謬值外洩）。
                  const raw = parseFloat(e.target.value) || 0;
                  const clamped = Math.min(Math.max(raw, 0), STOCK_RETURN_MAX_PCT);
                  handleChange('alternativeInvestmentReturn', clamped);
                }}
                placeholder="例如：5"
                step="0.1"
                min="0"
                max={STOCK_RETURN_MAX_PCT}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
              <p className="text-xs text-gray-500 mt-1">
                將變現資金投入股市/ETF 的預期年報酬率（假設值，可自行設定）
              </p>
            </div>
          </div>
        </div>

        {/* 流動性 / 變現風險（A）+ 預估目前售價（D） */}
        <div>
          <h3 className="text-sm font-medium text-gray-600 mb-3 pb-2 border-b">
            流動性 / 變現風險
          </h3>

          {/* 預估目前售價（D-USERPRICE） */}
          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-700 mb-1">
              預估目前售價（萬元，可留空）
            </label>
            <input
              type="number"
              value={userExpectedSellingPrice ?? ''}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                onUserPriceChange(Number.isFinite(v) && v > 0 ? v : undefined);
              }}
              placeholder={
                mcpDerivedPrice !== null
                  ? `例如 ${mcpDerivedPrice}（區域均價推估）`
                  : '留空則由系統依市場資料／成長率推估'
              }
              min="0"
              step="1"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
            <p className="text-xs text-gray-500 mt-1">
              這是「今天的售價」基準：現在出售照用、持有情境會隨房價年增率成長。
              留空時優先用區域均價推估，無資料則退回成長率公式。
            </p>
            <p className="text-xs text-blue-600 mt-0.5">
              目前採用來源：{priceSourceLabel(resolvedPriceSource)}
            </p>
          </div>

          {/* 流動性折價開關 + 上限（A） */}
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={liquiditySettings.enabled}
                onChange={(e) =>
                  onLiquidityChange({ ...liquiditySettings, enabled: e.target.checked })
                }
                className="w-4 h-4"
              />
              <span className="text-sm font-medium text-gray-800">套用流動性折價</span>
            </label>

            <div className="mt-3">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                最低流動性折價上限（%）
              </label>
              <input
                type="number"
                value={liquiditySettings.maxDiscountPct}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  onLiquidityChange({
                    ...liquiditySettings,
                    maxDiscountPct: Number.isFinite(v) ? v : 0,
                  });
                }}
                disabled={!liquiditySettings.enabled}
                min={LIQUIDITY_DISCOUNT.maxDiscountRange.min}
                max={LIQUIDITY_DISCOUNT.maxDiscountRange.max}
                step="0.5"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:opacity-50"
              />
              <p className="text-xs text-gray-500 mt-1">
                範圍 {LIQUIDITY_DISCOUNT.maxDiscountRange.min}–
                {LIQUIDITY_DISCOUNT.maxDiscountRange.max}%；設為 0 或關閉開關即不折價。
              </p>
            </div>

            {/* 解析結果 readout（CONCERN-1：testid 供 e2e/元件層讀取；折價由房屋類型驅動的
                型別化件數得出，型別化不可得時回退不分類型件數並顯示誠實 basis 標籤）。 */}
            <div className="mt-3 pt-3 border-t border-amber-200 text-xs text-gray-700 space-y-0.5">
              <p>
                成交件數：
                {resolvedLiquidity.transactionCount !== null
                  ? `${resolvedLiquidity.transactionCount} 件（民國 ${resolvedLiquidity.transactionYear} 年）`
                  : '資料不足'}
                {liquidityLoading && (
                  <span className="ml-1 text-gray-400">（解析中…）</span>
                )}
              </p>
              <p data-testid="liquidity-percentile">
                流動性百分位：
                {resolvedLiquidity.score !== null
                  ? `${(resolvedLiquidity.score * 100).toFixed(0)}%（同市 ${resolvedLiquidity.cityDistrictN} 區排名）`
                  : '資料不足，未套用折價'}
              </p>
              <p>
                實際折價：
                <span className="font-medium" data-testid="liquidity-discount">
                  {resolvedLiquidity.discountPct.toFixed(1)}%
                </span>
              </p>
              {/* 型別化回退誠實標示（AC-006.6）：型別化件數不足時，件數改以不分類型全城估算。 */}
              {resolvedLiquidity.basisLabel && (
                <p className="text-amber-700" data-testid="liquidity-basis">
                  ⚠️ {resolvedLiquidity.basisLabel}
                </p>
              )}
            </div>

            <p className="mt-2 text-[11px] text-amber-700">
              ⚠️ 成交件數為市場熱度／流動性指標，非官方移轉棟數，非預測。此折價為「假設」，可調整、可關閉。
            </p>
          </div>
        </div>

        {/* 快速預設 */}
        <div>
          <h3 className="text-sm font-medium text-gray-600 mb-3">快速設定</h3>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onChange({
                ...data,
                priceGrowthRate: 3,
                rentGrowthRate: 2,
                alternativeInvestmentReturn: 5,
              })}
              className="px-3 py-1.5 text-sm bg-blue-50 text-blue-700 rounded-lg hover:bg-blue-100 transition-colors"
            >
              🏠 樂觀情境
            </button>
            <button
              type="button"
              onClick={() => onChange({
                ...data,
                priceGrowthRate: 1,
                rentGrowthRate: 1,
                alternativeInvestmentReturn: 5,
              })}
              className="px-3 py-1.5 text-sm bg-gray-50 text-gray-700 rounded-lg hover:bg-gray-100 transition-colors"
            >
              📊 穩健情境
            </button>
            <button
              type="button"
              onClick={() => onChange({
                ...data,
                priceGrowthRate: -2,
                rentGrowthRate: 0,
                alternativeInvestmentReturn: 5,
              })}
              className="px-3 py-1.5 text-sm bg-red-50 text-red-700 rounded-lg hover:bg-red-100 transition-colors"
            >
              📉 悲觀情境
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
