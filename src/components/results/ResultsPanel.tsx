/**
 * ResultsPanel - 分析結果面板
 * 顯示「現在出售」vs「持有出租」兩種情境的財務分析結果
 */

import { useState } from 'react';
import type { AnalysisResult, CardBreakdown, FormulaLine, LiquidityResolved } from '../../types';
import { ArrowRight, Building, Wallet, Calculator, Info, ChevronDown, AlertTriangle } from 'lucide-react';
import { resolveLiquidityScorecard } from '../../utils/scorecard';
import { buildRecommendationWithCaveat, NEUTRAL_BAND_WAN } from '../../utils/calculator';

interface ResultsPanelProps {
  result: AnalysisResult | null;
  holdingYears: number;
  /**
   * 股市報酬率（%）：僅用於「變現投入股市」行的 label caption（年報酬 N%）。
   * 顯示的金額仍一律讀 sellNow.reinvestmentReturn（引擎同源，anti-drift），
   * 此 prop 不參與任何算術。
   */
  alternativeInvestmentReturn: number;
  /**
   * 已解析的流動性結果（FEAT-003 layer 2/3；可選）。提供時渲染「最小風險評分卡」
   * （流動性燈號，決策 #4/#5）與綜合建議的非翻轉紅燈 WARNING（決策 #7）。
   * 燈號與建議由純函數（scorecard.ts / buildRecommendationWithCaveat）算出，元件只 render。
   * 未提供 → 評分卡/綜合建議層不渲染（向後相容既有 DOM）。
   */
  liquidity?: LiquidityResolved;
}

/**
 * 單行 Info 展開器（design §5.3）：一個可鍵盤聚焦的按鈕，控制一個 aria 面板，
 * 揭露該行的 formula（+ note）。純顯示：只 render 傳入的 line，元件不做任何算術。
 * line 來源為引擎 breakdown.lines（anti-drift：字串由引擎自身 local 內插）。
 */
function LineInfo({ line }: { line?: FormulaLine }) {
  const [open, setOpen] = useState(false);
  if (!line) return null;
  const panelId = `line-info-${line.id}`;
  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${line.label} 計算說明`}
        onClick={() => setOpen((v) => !v)}
        className="text-gray-400 hover:text-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-400 rounded"
      >
        <Info className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span
          id={panelId}
          role="region"
          className="mt-1 block max-w-[22rem] text-[10px] text-gray-500 bg-gray-50 border border-gray-200 rounded px-2 py-1 text-right"
        >
          <span className="block whitespace-pre-wrap break-words">{line.formula}</span>
          {line.note && <span className="block mt-0.5 text-gray-400">{line.note}</span>}
        </span>
      )}
    </span>
  );
}

/**
 * 每張卡片的「如何計算 / 計算明細」區塊（design §5.3）：可收合，依序列出
 * breakdown.lines 的 formula（+ note），再列 totalFormula，最後列出 §5.3 的
 * 易誤讀規則。全部只讀引擎 breakdown（元件不做任何算術 → anti-drift）。
 *
 * extraNotes：卡片專屬的額外規則（如左卡兩視野註記，直接讀引擎字串傳入）。
 */
function CardHowToCalc({
  breakdown,
  rules,
  testId,
}: {
  breakdown: CardBreakdown;
  rules: string[];
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3 border-t border-gray-200 pt-2" data-testid={testId}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-400 rounded"
      >
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        如何計算 / 計算明細
      </button>
      {open && (
        <div className="mt-2 space-y-1 text-[11px] text-gray-600">
          <ol className="space-y-1 list-decimal list-inside">
            {breakdown.lines.map((l) => (
              <li key={l.id} className="break-words">
                <span className="text-gray-700">{l.label}：</span>
                <span className="text-gray-500">{l.formula}</span>
                {l.note && <span className="block ml-4 text-gray-400">※ {l.note}</span>}
              </li>
            ))}
          </ol>
          <p className="pt-1 font-medium text-gray-700 break-words">
            總報酬：{breakdown.totalFormula}
          </p>
          {rules.length > 0 && (
            <ul className="pt-1 space-y-0.5 text-gray-400 list-disc list-inside">
              {rules.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** 從 breakdown 取出指定 id 的行（供 LineInfo 讀取；找不到回 undefined → 不 render）。 */
function lineOf(breakdown: CardBreakdown, id: string): FormulaLine | undefined {
  return breakdown.lines.find((l) => l.id === id);
}

export function ResultsPanel({ result, holdingYears, alternativeInvestmentReturn, liquidity }: ResultsPanelProps) {
  if (!result) {
    return (
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-8">
        <div className="text-center text-gray-500">
          <Calculator className="w-12 h-12 mx-auto mb-4 text-gray-300" />
          <p>請填寫完整資料後開始分析</p>
          <p className="text-sm mt-1">系統將計算「現在出售」與「持有出租」兩種情境</p>
        </div>
      </div>
    );
  }

  const { sellNow, holdAndRent, recommendation, breakEvenYears, sellEndWealth, holdEndWealth } = result;
  const isSellBetter = recommendation === 'sell';

  // FEAT-003 layer 2/3（決策 #4/#5/#7）：評分卡燈號 + 綜合建議（含非翻轉紅燈 WARNING）。
  // 兩者皆由純函數算出（scorecard.ts / buildRecommendationWithCaveat），元件只 render（不做算術）。
  // liquidity 未提供 → 不渲染此兩層（向後相容）。
  const scorecard = liquidity ? resolveLiquidityScorecard(liquidity) : null;
  const recWithCaveat =
    scorecard
      ? buildRecommendationWithCaveat(sellEndWealth, holdEndWealth, scorecard.light, NEUTRAL_BAND_WAN)
      : null;

  // 期末財富 headline（design §5）：值一律讀引擎 EndWealthResult（anti-drift，元件不做算術）。
  // CAGR 以引擎 breakdown 行（sellNow.endWealthCagr / hold.endWealthCagr）純 render。
  const sellEwCagrLine = lineOf(sellNow.breakdown, 'sellNow.endWealthCagr');
  const holdEwCagrLine = lineOf(holdAndRent.breakdown, 'hold.endWealthCagr');
  // 房屋類型 / 貸款方案 / 混合貸款行（engine-sourced；任一卡都附相同 meta 行，取 sellNow 卡即可）。
  const houseTypeLine = lineOf(sellNow.breakdown, 'property.houseType');
  const loanProgramLine = lineOf(sellNow.breakdown, 'financial.loanProgram');
  const loanBlendLine = lineOf(sellNow.breakdown, 'financial.loanBlend');
  // Part A/B（design §5.5/§7.3）：鑑價基準 / 自備款行（僅偏離預設時引擎才 push；anti-drift，純 render）。
  const appraisalBasisLine = lineOf(sellNow.breakdown, 'financial.appraisalBasis');
  const selfPayLine = lineOf(sellNow.breakdown, 'financial.selfPay');
  // 預售屋資金結構行（design §7.3/§7.4；僅預售屋時引擎才 push；anti-drift，純 render）。
  const presaleFundingLine = lineOf(sellNow.breakdown, 'financial.presaleFunding');

  return (
    <div className="space-y-6">
      {/* 建議卡片 */}
      <div className={`rounded-xl p-6 ${isSellBetter ? 'bg-gradient-to-r from-orange-500 to-red-500' : 'bg-gradient-to-r from-blue-500 to-purple-500'}`}>
        <div className="text-white">
          <p className="text-sm opacity-90 mb-1">AI 分析建議</p>
          <h3 className="text-2xl font-bold mb-2">
            {isSellBetter ? '🏠 建議現在出售' : '🔑 建議持有出租'}
          </h3>
          <p className="text-white/90">
            {isSellBetter 
              ? `在${holdingYears}年分析期間內，現在出售的總報酬較高`
              : `持有${holdingYears}年後出售可獲得更高的總報酬`
            }
          </p>
          {breakEvenYears !== null && (
            <p className="mt-2 text-sm text-white/80">
              💡 損益兩平點：約 {breakEvenYears.toFixed(1)} 年
              <span className="block text-xs text-white/60 mt-0.5">
                比較基準：持有出租 vs 現在出售（含再投資，名目值）
              </span>
            </p>
          )}
        </div>
      </div>

      {/* FEAT-003 layer 2 — 最小風險評分卡（流動性燈號；決策 #4/#5）。
          只讀 scorecard（純函數）→ 燈號 + 文字標籤；不含任何貨幣數字；
          不含 資金彈性/房東心力。liquidity 未提供 → 整段不渲染。 */}
      {scorecard && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5" data-testid="scorecard">
          <h3 className="font-medium text-gray-900 mb-3 text-sm">風險評分卡</h3>
          <div className="flex items-start gap-3">
            <span
              data-testid="scorecard-liquidity-light"
              data-light={scorecard.light}
              aria-label={`流動性燈號：${scorecard.light}`}
              className={`mt-0.5 inline-block w-3.5 h-3.5 rounded-full shrink-0 ${
                scorecard.light === 'green'
                  ? 'bg-green-500'
                  : scorecard.light === 'yellow'
                    ? 'bg-amber-400'
                    : 'bg-red-500'
              }`}
            />
            <div>
              <p className="text-sm font-medium text-gray-800">
                流動性（脫手難易）
                <span
                  className={`ml-2 text-xs font-semibold ${
                    scorecard.light === 'green'
                      ? 'text-green-600'
                      : scorecard.light === 'yellow'
                        ? 'text-amber-600'
                        : 'text-red-600'
                  }`}
                >
                  {scorecard.light === 'green' ? '綠燈' : scorecard.light === 'yellow' ? '黃燈' : '紅燈'}
                </span>
              </p>
              <p className="text-xs text-gray-500 mt-0.5" data-testid="scorecard-liquidity-label">
                {scorecard.label}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* FEAT-003 layer 3 — 綜合建議（財務贏家 + 非翻轉紅燈 WARNING；決策 #7）。
          主結論一律為財務期末財富贏家（recWithCaveat.recommendation，由純函數算，紅燈不翻轉）；
          紅燈 + 建議賣 → 顯示 WARNING 區塊。liquidity 未提供 → 不渲染。 */}
      {recWithCaveat && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5" data-testid="recommendation">
          <h3 className="font-medium text-gray-900 mb-2 text-sm">綜合建議</h3>
          <p className="text-lg font-semibold text-gray-900" data-testid="recommendation-main">
            {recWithCaveat.recommendation === 'sell'
              ? '🏠 綜合建議：現在出售'
              : recWithCaveat.recommendation === 'hold'
                ? '🔑 綜合建議：持有出租'
                : '⚖️ 綜合建議：兩案接近（中性）'}
          </p>
          <p className="text-xs text-gray-500 mt-1" data-testid="recommendation-reason">
            {recWithCaveat.reason}
          </p>
          {recWithCaveat.warning && (
            <div
              className="mt-3 flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
              data-testid="recommendation-warning"
            >
              <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <p className="text-xs text-red-700">{recWithCaveat.warning}</p>
            </div>
          )}
          {!recWithCaveat.warning && recWithCaveat.caveat && (
            <p className="mt-2 text-xs text-amber-600" data-testid="recommendation-caveat">
              {recWithCaveat.caveat}
            </p>
          )}
        </div>
      )}

      {/* 房屋類型 / 貸款方案 / 混合貸款（design §5；engine-sourced，純 render，anti-drift）。
          僅在 App 有 thread 房屋類型/貸款方案時出現（breakdown 無該行則不 render）。 */}
      {(houseTypeLine || loanProgramLine || loanBlendLine || appraisalBasisLine || selfPayLine || presaleFundingLine) && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 space-y-2 text-sm">
          {houseTypeLine && (
            <div data-testid="line-houseType" className="flex items-start justify-between gap-3">
              <span className="text-gray-600 shrink-0">{houseTypeLine.label}</span>
              <span className="text-gray-800 text-right">{houseTypeLine.formula}</span>
            </div>
          )}
          {loanProgramLine && (
            <div data-testid="line-loanProgram" className="flex items-start justify-between gap-3">
              <span className="text-gray-600 shrink-0">{loanProgramLine.label}</span>
              <span className="text-gray-800 text-right">
                {loanProgramLine.formula}
                {loanProgramLine.note && (
                  <span className="block text-[11px] text-amber-600 mt-0.5">※ {loanProgramLine.note}</span>
                )}
              </span>
            </div>
          )}
          {loanBlendLine && (
            <div data-testid="line-loanBlend" className="flex items-start justify-between gap-3">
              <span className="text-gray-600 shrink-0">{loanBlendLine.label}</span>
              <span className="text-gray-800 text-right">
                {loanBlendLine.formula}
                {loanBlendLine.note && (
                  <span className="block text-[11px] text-gray-400 mt-0.5">※ {loanBlendLine.note}</span>
                )}
              </span>
            </div>
          )}
          {appraisalBasisLine && (
            <div data-testid="line-appraisalBasis" className="flex items-start justify-between gap-3">
              <span className="text-gray-600 shrink-0">{appraisalBasisLine.label}</span>
              <span className="text-gray-800 text-right">
                {appraisalBasisLine.formula}
                {appraisalBasisLine.note && (
                  <span className="block text-[11px] text-amber-600 mt-0.5">※ {appraisalBasisLine.note}</span>
                )}
              </span>
            </div>
          )}
          {selfPayLine && (
            <div data-testid="line-selfPay" className="flex items-start justify-between gap-3">
              <span className="text-gray-600 shrink-0">{selfPayLine.label}</span>
              <span className="text-gray-800 text-right">
                {selfPayLine.formula}
                {selfPayLine.note && (
                  <span className="block text-[11px] text-gray-400 mt-0.5">※ {selfPayLine.note}</span>
                )}
              </span>
            </div>
          )}
          {presaleFundingLine && (
            <div data-testid="line-presaleFunding" className="flex items-start justify-between gap-3">
              <span className="text-gray-600 shrink-0">{presaleFundingLine.label}</span>
              <span className="text-gray-800 text-right">
                {presaleFundingLine.formula}
                {presaleFundingLine.note && (
                  <span className="block text-[11px] text-amber-600 mt-0.5">※ {presaleFundingLine.note}</span>
                )}
              </span>
            </div>
          )}
        </div>
      )}

      {/* 情境比較 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* 現在出售 */}
        <div className={`bg-white rounded-xl shadow-sm border-2 p-6 ${isSellBetter ? 'border-orange-400' : 'border-gray-200'}`}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
              <Building className="w-5 h-5 text-orange-500" />
              現在出售
            </h3>
            {isSellBetter && (
              <span className="px-2 py-1 bg-orange-100 text-orange-700 text-xs font-medium rounded-full">
                推薦
              </span>
            )}
          </div>

          {/* 期末總財富 headline（design §5）：兩卡皆以「期末總財富」為主標題，CAGR 為次要行。
              值讀引擎 result.sellEndWealth（anti-drift）；CAGR 讀引擎 breakdown 行（純 render）。 */}
          <div className="mb-4 pb-4 border-b border-gray-200">
            <p className="text-xs text-gray-500">期末總財富（{holdingYears} 年後）</p>
            <p className="text-3xl font-bold text-orange-600" data-testid="sellnow-endwealth">
              {formatMoney(sellEndWealth.endWealth)} 萬
            </p>
            <p className="text-xs text-gray-500 mt-1" data-testid="sellnow-endwealth-cagr">
              年化 (CAGR)：{formatPercent(sellEndWealth.cagr)}
              <span className="text-gray-400">（以未來 {holdingYears} 年計）</span>
            </p>
            {sellEwCagrLine && <LineInfo line={sellEwCagrLine} />}
          </div>

          <div className="space-y-3">
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                預估售價
                <LineInfo line={lineOf(sellNow.breakdown, 'sellNow.estimatedSellingPrice')} />
              </span>
              <span className="font-medium" data-testid="sellnow-line-estimatedSellingPrice">{formatMoney(sellNow.estimatedSellingPrice)} 萬</span>
            </div>
            {sellNow.appliedLiquidityDiscountPct !== undefined && sellNow.appliedLiquidityDiscountPct > 0 && (
              <div className="flex justify-between">
                <span className="text-amber-700 text-sm">流動性折價 −{sellNow.appliedLiquidityDiscountPct.toFixed(1)}%</span>
                <span className="text-amber-700 text-sm">（已反映於預估售價）</span>
              </div>
            )}
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                交易成本
                <LineInfo line={lineOf(sellNow.breakdown, 'sellNow.transactionCosts')} />
              </span>
              <span className="font-medium text-red-600" data-testid="sellnow-line-transactionCosts">-{formatMoney(sellNow.transactionCosts)} 萬</span>
            </div>
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                清償貸款
                <LineInfo line={lineOf(sellNow.breakdown, 'sellNow.remainingLoan')} />
              </span>
              <span className="font-medium text-red-600" data-testid="sellnow-line-remainingLoan">-{formatMoney(sellNow.remainingLoan)} 萬</span>
            </div>
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                房地合一稅
                <LineInfo line={lineOf(sellNow.breakdown, 'sellNow.capitalGainsTax')} />
              </span>
              <span className="font-medium text-red-600" data-testid="sellnow-line-capitalGainsTax">-{formatMoney(sellNow.capitalGainsTax)} 萬</span>
            </div>
            <div className="pt-3 border-t border-gray-200">
              <div className="flex justify-between items-start">
                <span className="text-gray-900 font-medium flex items-center gap-1">
                  淨收入（賣房後現金）
                  <LineInfo line={lineOf(sellNow.breakdown, 'sellNow.netProceeds')} />
                </span>
                <span className="text-xl font-bold text-gray-900" data-testid="sellnow-line-netProceeds">{formatMoney(sellNow.netProceeds)} 萬</span>
              </div>
            </div>
            <div className="flex justify-between bg-red-50 -mx-6 px-6 py-2">
              <span className="text-gray-600">初始投入（頭期款）</span>
              <span className="font-medium text-red-600" data-testid="sellnow-line-initialInvestment">-{formatMoney(sellNow.initialInvestment)} 萬</span>
            </div>
            {/* 甲案（display-only）：把原本單一「純獲利」行拆成兩條誠實項目——
                「房價損益」（房子本身漲跌）＋「收回已繳出去的房貸」（本金淨值回收）。
                兩條數值一律讀引擎結果（sellNow.priceGainLoss / sellNow.equityRecovery），
                元件不做任何算術（anti-drift）；兩者相加恆等於引擎 pureProfit，故
                下方總報酬（純獲利＋變現投入股市）與年化、期末財富 byte-identical 不變。
                淨收入 − 初始投入 = 純獲利 = 房價損益 + 收回已繳出去的房貸；
                純獲利 + 變現投入股市 = 總報酬。 */}
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                房價損益
                <LineInfo line={lineOf(sellNow.breakdown, 'sellNow.priceGainLoss')} />
              </span>
              <span className={`font-medium ${sellNow.priceGainLoss >= 0 ? 'text-gray-900' : 'text-red-600'}`} data-testid="sellnow-line-priceGainLoss">
                {sellNow.priceGainLoss >= 0 ? '+' : ''}{formatMoney(sellNow.priceGainLoss)} 萬
              </span>
            </div>
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                收回已繳出去的房貸
                <LineInfo line={lineOf(sellNow.breakdown, 'sellNow.equityRecovery')} />
              </span>
              <span className={`font-medium ${sellNow.equityRecovery >= 0 ? 'text-gray-900' : 'text-red-600'}`} data-testid="sellnow-line-equityRecovery">
                {sellNow.equityRecovery >= 0 ? '+' : ''}{formatMoney(sellNow.equityRecovery)} 萬
              </span>
            </div>
            {/* 誠實 caption（甲案）：只有本金部分可回收；已繳利息（資金成本）不會回收。
                若引擎能由攤還導出「購入至今已繳利息」（elapsedInterestPaid > 0）則顯示數字，
                否則維持質性描述（不杜撰數字）。 */}
            <p className="text-[10px] text-gray-400 -mt-1" data-testid="sellnow-equityRecovery-memo">
              {sellNow.elapsedInterestPaid > 0
                ? `僅本金部分可回收；已繳利息（資金成本）不會回收。購入至今已繳利息 ≈ ${formatMoney(sellNow.elapsedInterestPaid)} 萬（沉沒成本，不計入）。`
                : '僅本金部分可回收；已繳利息（資金成本，沉沒成本）不會回收。'}
            </p>
            {/* 沉沒成本框架註記（與 KEEP 卡一致）：過去已繳房貸為沉沒成本，不計入「從今天往前看」
                的前瞻比較；兩卡皆採同一前向視野。 */}
            <p className="text-[10px] text-gray-400 -mt-1" data-testid="sellnow-sunkcost-note">
              購入至今已繳房貸為沉沒成本，不計入前向比較（與右卡同一前向視野）。
            </p>
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                變現投入股市（年報酬 {alternativeInvestmentReturn}%，{holdingYears} 年）
                <LineInfo line={lineOf(sellNow.breakdown, 'sellNow.reinvestmentReturn')} />
              </span>
              <span className={`font-medium ${sellNow.reinvestmentReturn >= 0 ? 'text-green-600' : 'text-red-600'}`} data-testid="sellnow-line-reinvestmentReturn">
                {sellNow.reinvestmentReturn >= 0 ? '+' : ''}{formatMoney(sellNow.reinvestmentReturn)} 萬
              </span>
            </div>
            <div className="pt-3 border-t border-gray-200 bg-gray-50 -mx-6 px-6 py-3 -mb-6 rounded-b-lg">
              <div className="flex justify-between items-center">
                <span className="text-gray-900 font-medium">總報酬（純獲利＋變現投入股市）</span>
                <span className={`text-2xl font-bold ${sellNow.totalReturn >= 0 ? 'text-orange-600' : 'text-red-600'}`} data-testid="sellnow-total">
                  {sellNow.totalReturn >= 0 ? '+' : ''}{formatMoney(sellNow.totalReturn)} 萬
                </span>
              </div>
              <p className="text-xs text-gray-500 mt-1">
                年化報酬率：<span data-testid="sellnow-annualized">{formatPercent(sellNow.annualizedReturn)}</span>
                <span className="text-gray-400" data-testid="sellnow-annualized-basis">（以持有/未來 {sellNow.annualizationYears} 年計）</span>
              </p>
              {/* 短期槓桿年化易放大（design §4.2）：基準 < 2 年時提醒參考性。 */}
              {sellNow.annualizationYears < 2 && (
                <p className="text-[10px] text-amber-600 mt-1">
                  ⚠️ 短期槓桿年化易放大，長期較具參考性
                </p>
              )}
              {/* design addendum §0/§2.2：左卡單一前向視野註記，逐字 render 引擎 breakdown 字串
                  （不在元件重算；總報酬與年化均以未來 N 年計；購入至今為沉沒期間）。 */}
              {(() => {
                const reinvestNote = sellNow.breakdown.lines.find(
                  (l) => l.id === 'sellNow.reinvestmentReturn',
                )?.note;
                return reinvestNote ? (
                  <p className="text-[10px] text-gray-400 mt-1">{reinvestNote}</p>
                ) : null;
              })()}
            </div>
            {/* design §5.3：每卡「如何計算」明細，只讀引擎 breakdown（元件不做算術）。
                易誤讀規則含左卡兩視野註記（逐字讀引擎 reinvestmentReturn.note）。 */}
            <CardHowToCalc
              testId="howto-sellnow"
              breakdown={sellNow.breakdown}
              rules={[
                '房貸只有「利息」計入報酬；本金償還轉為資產（售屋時從剩餘貸款扣除）',
                `年化以「持有/未來 ${sellNow.annualizationYears} 年」計`,
                sellNow.breakdown.lines.find((l) => l.id === 'sellNow.reinvestmentReturn')?.note ?? '',
                '流動性折價為假設，可於上方調整或關閉；高流動性區折價趨近 0%',
                '現在出售以「今天售價」計、不套成長率；持有情境才套房價年增率',
              ].filter((r) => r.length > 0)}
            />
          </div>
        </div>

        {/* 持有出租 */}
        <div className={`bg-white rounded-xl shadow-sm border-2 p-6 ${!isSellBetter ? 'border-blue-400' : 'border-gray-200'}`}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
              <Wallet className="w-5 h-5 text-blue-500" />
              持有 {holdingYears} 年後出售
            </h3>
            {!isSellBetter && (
              <span className="px-2 py-1 bg-blue-100 text-blue-700 text-xs font-medium rounded-full">
                推薦
              </span>
            )}
          </div>

          {/* 期末總財富 headline（HOLD；design §5）：含 V1/V2 慣例註記（讀引擎 breakdown 行 note）。 */}
          <div className="mb-4 pb-4 border-b border-gray-200">
            <p className="text-xs text-gray-500">期末總財富（{holdingYears} 年後）</p>
            <p className="text-3xl font-bold text-blue-600" data-testid="hold-endwealth">
              {formatMoney(holdEndWealth.endWealth)} 萬
            </p>
            <p className="text-xs text-gray-500 mt-1" data-testid="hold-endwealth-cagr">
              年化 (CAGR)：{formatPercent(holdEndWealth.cagr)}
              <span className="text-gray-400">（以持有 {holdingYears} 年計）</span>
            </p>
            {/* 慣例 V1/V2 註記：逐字 render 引擎 hold.endWealth 行 note（不在元件判斷慣例）。 */}
            {(() => {
              const ewNote = lineOf(holdAndRent.breakdown, 'hold.endWealth')?.note;
              return ewNote ? (
                <p className="text-[10px] text-gray-400 mt-1" data-testid="hold-endwealth-note">{ewNote}</p>
              ) : null;
            })()}
            {holdEwCagrLine && <LineInfo line={holdEwCagrLine} />}
          </div>

          <div className="space-y-3">
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                累計租金收入
                <LineInfo line={lineOf(holdAndRent.breakdown, 'hold.totalRentalIncome')} />
              </span>
              <span className="font-medium text-green-600" data-testid="hold-line-totalRentalIncome">+{formatMoney(holdAndRent.totalRentalIncome)} 萬</span>
            </div>
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                累計持有成本
                <LineInfo line={lineOf(holdAndRent.breakdown, 'hold.totalHoldingCosts')} />
              </span>
              <span className="font-medium text-red-600" data-testid="hold-line-totalHoldingCosts">-{formatMoney(holdAndRent.totalHoldingCosts)} 萬</span>
            </div>
            {/* FEAT-002（design §3）：房貸拆成「利息（計入報酬）」+「本金償還（不計入報酬）」，
                使可見扣除行加總恰等於下方 totalReturn。數值全部直接讀引擎結果，元件不做算術。 */}
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                累計利息支出
                <LineInfo line={lineOf(holdAndRent.breakdown, 'hold.totalInterestPaid')} />
              </span>
              <span className="font-medium text-red-600" data-testid="hold-line-totalInterestPaid">-{formatMoney(holdAndRent.totalInterestPaid)} 萬</span>
            </div>
            <div className="flex justify-between items-start">
              <span className="text-gray-700 flex items-center gap-1">
                累計本金償還
                <LineInfo line={lineOf(holdAndRent.breakdown, 'hold.principalRepaid')} />
              </span>
              <span className="font-medium text-gray-700" data-testid="hold-line-principalRepaid">-{formatMoney(holdAndRent.principalRepaid)} 萬</span>
            </div>
            <p className="text-[10px] text-gray-400 -mt-2">
              本金償還轉為資產：售屋時從剩餘貸款扣除，非損失（不計入下方總報酬）
            </p>
            {/* 全房貸支出 memo：僅供參考，不計入總報酬（灰字、明確標註，不可誤認為扣除行） */}
            <div className="flex justify-between">
              <span className="text-gray-400 text-xs">累計房貸支出（利息＋本金）</span>
              <span className="text-gray-400 text-xs" data-testid="hold-line-totalMortgagePayments">{formatMoney(holdAndRent.totalMortgagePayments)} 萬</span>
            </div>
            <p className="text-[10px] text-gray-400 -mt-2">
              僅供參考，不計入下方總報酬；其中本金已轉為資產
            </p>
            <div className="pt-3 border-t border-gray-200">
              <div className="flex justify-between items-start">
                <span className="text-gray-600 flex items-center gap-1">
                  預估未來售價
                  <LineInfo line={lineOf(holdAndRent.breakdown, 'hold.futureSellingPrice')} />
                </span>
                <span className="font-medium" data-testid="hold-line-futureSellingPrice">{formatMoney(holdAndRent.futureSellingPrice)} 萬</span>
              </div>
            </div>
            {holdAndRent.appliedLiquidityDiscountPct !== undefined && holdAndRent.appliedLiquidityDiscountPct > 0 && (
              <div className="flex justify-between">
                <span className="text-amber-700 text-sm">流動性折價 −{holdAndRent.appliedLiquidityDiscountPct.toFixed(1)}%</span>
                <span className="text-amber-700 text-sm">（已反映於預估未來售價）</span>
              </div>
            )}
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                未來交易成本
                <LineInfo line={lineOf(holdAndRent.breakdown, 'hold.futureTransactionCosts')} />
              </span>
              <span className="font-medium text-red-600" data-testid="hold-line-futureTransactionCosts">-{formatMoney(holdAndRent.futureTransactionCosts)} 萬</span>
            </div>
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                房地合一稅（{holdingYears}年後）
                <LineInfo line={lineOf(holdAndRent.breakdown, 'hold.futureCapitalGainsTax')} />
              </span>
              <span className="font-medium text-red-600" data-testid="hold-line-futureCapitalGainsTax">-{formatMoney(holdAndRent.futureCapitalGainsTax)} 萬</span>
            </div>
            <div className="flex justify-between items-start">
              <span className="text-gray-600 flex items-center gap-1">
                清償剩餘貸款
                <LineInfo line={lineOf(holdAndRent.breakdown, 'hold.remainingLoan')} />
              </span>
              <span className="font-medium text-red-600" data-testid="hold-line-remainingLoan">-{formatMoney(holdAndRent.remainingLoan)} 萬</span>
            </div>
            <div className="flex justify-between bg-red-50 -mx-6 px-6 py-2">
              <span className="text-gray-600">初始投入（頭期款）</span>
              <span className="font-medium text-red-600" data-testid="hold-line-initialInvestment">-{formatMoney(sellNow.initialInvestment)} 萬</span>
            </div>
            <div className="pt-3 border-t border-gray-200 bg-gray-50 -mx-6 px-6 py-3 -mb-6 rounded-b-lg">
              <div className="flex justify-between items-center">
                <span className="text-gray-900 font-medium">總報酬（純獲利）</span>
                <span className={`text-2xl font-bold ${holdAndRent.totalReturn >= 0 ? 'text-blue-600' : 'text-red-600'}`} data-testid="hold-total">
                  {holdAndRent.totalReturn >= 0 ? '+' : ''}{formatMoney(holdAndRent.totalReturn)} 萬
                </span>
              </div>
              <p className="text-xs text-gray-500 mt-1">
                年化報酬率：<span data-testid="hold-annualized">{formatPercent(holdAndRent.annualizedReturn)}</span>
                <span className="text-gray-400" data-testid="hold-annualized-basis">（以持有 {holdAndRent.annualizationYears} 年計）</span>
              </p>
              {/* 短期槓桿年化易放大（design §4.2）：基準 < 2 年時提醒參考性。 */}
              {holdAndRent.annualizationYears < 2 && (
                <p className="text-[10px] text-amber-600 mt-1">
                  ⚠️ 短期槓桿年化易放大，長期較具參考性
                </p>
              )}
              {/* design §5.5：growthSource==='macro' 時，逐字 render 引擎未來售價行的
                  macro what-if 註記（含 CPI/薪資/人口；非預測）。manual → 引擎未附 → 不顯示。 */}
              {(() => {
                const macroNote = holdAndRent.breakdown.lines.find(
                  (l) => l.id === 'hold.futureSellingPrice',
                )?.note;
                return macroNote ? (
                  <p className="text-[10px] text-gray-400 mt-1">{macroNote}</p>
                ) : null;
              })()}
            </div>
            {/* design §5.3：每卡「如何計算」明細，只讀引擎 breakdown（元件不做算術）。 */}
            <CardHowToCalc
              testId="howto-hold"
              breakdown={holdAndRent.breakdown}
              rules={[
                '房貸只有「利息」計入報酬；本金償還轉為資產（售屋時從剩餘貸款扣除）',
                `年化以「持有 ${holdAndRent.annualizationYears} 年」計`,
                '流動性折價為假設，可於上方調整或關閉；高流動性區折價趨近 0%',
                '持有情境以「今日售價 × (1+房價年增率)^年數」成長後，再套流動性折價',
              ]}
            />
          </div>
        </div>
      </div>

      {/* 差額說明 */}
      <div className="bg-gray-50 rounded-xl p-6">
        <h3 className="font-medium text-gray-900 mb-4 flex items-center gap-2">
          <ArrowRight className="w-5 h-5" />
          報酬差異分析
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="text-center p-4 bg-white rounded-lg">
            <p className="text-sm text-gray-500 mb-1">報酬差額</p>
            <p className={`text-2xl font-bold ${Math.abs(sellNow.totalReturn - holdAndRent.totalReturn) > 0 ? (isSellBetter ? 'text-orange-600' : 'text-blue-600') : 'text-gray-600'}`}>
              {formatMoney(Math.abs(sellNow.totalReturn - holdAndRent.totalReturn))} 萬
            </p>
            <p className="text-xs text-gray-500 mt-1">
              {isSellBetter ? '出售較佳' : '持有較佳'}
            </p>
          </div>
          <div className="text-center p-4 bg-white rounded-lg">
            <p className="text-sm text-gray-500 mb-1">年化報酬率差</p>
            <p className="text-2xl font-bold text-gray-900" data-testid="diff-annualized">
              {Number.isFinite(sellNow.annualizedReturn) && Number.isFinite(holdAndRent.annualizedReturn)
                ? `${Math.abs(sellNow.annualizedReturn - holdAndRent.annualizedReturn).toFixed(2)}%`
                : '—'}
            </p>
          </div>
          <div className="text-center p-4 bg-white rounded-lg">
            <p className="text-sm text-gray-500 mb-1">現金流考量</p>
            <p className="text-lg font-bold text-gray-900">
              {holdAndRent.totalRentalIncome - holdAndRent.totalHoldingCosts - holdAndRent.totalInterestPaid > 0 
                ? '租金正現金流' 
                : '租金負現金流'}
            </p>
            <p className="text-xs text-gray-500 mt-1">
              月均：{formatMoney((holdAndRent.totalRentalIncome - holdAndRent.totalHoldingCosts - holdAndRent.totalInterestPaid) / holdingYears / 12 * 10000, 0)} 元
            </p>
            <p className="text-[10px] text-gray-400 mt-1">
              只扣利息（本金計入資產），與上方總報酬同基準
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function formatMoney(value: number, decimals: number = 1): string {
  return value.toLocaleString('zh-TW', { 
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals 
  });
}

/**
 * 格式化年化報酬率。非有限值（NaN / Infinity，即計算引擎的 sentinel）
 * 一律顯示 '—'，而不是 'NaN%' / 'Infinity%'。
 */
function formatPercent(value: number): string {
  return Number.isFinite(value) ? `${value.toFixed(2)}%` : '—';
}
