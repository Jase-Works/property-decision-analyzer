/**
 * 房產持有決策分析器 - 主應用程式
 * 幫助使用者分析「現在出售」vs「持有出租」哪個更划算
 */

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Home, Calculator, Settings, Info } from 'lucide-react';
import { PropertyForm } from './components/forms/PropertyForm';
import { FinancialForm } from './components/forms/FinancialForm';
import { ScenarioForm } from './components/forms/ScenarioForm';
import { MarketDataPanel } from './components/results/MarketDataPanel';
import { ResultsPanel } from './components/results/ResultsPanel';
import { ComparisonChart } from './components/charts/ComparisonChart';
import { PredictionPanel } from './components/prediction';
import { McpConfigDialog } from './components/McpConfigDialog';
import { useMarketData } from './hooks/useMarketData';
import type {
  PropertyData,
  FinancialData,
  ScenarioData,
  AnalysisResult,
  LiquiditySettings,
  LiquidityResolved,
  HouseUseType,
  LoanProgram,
  LoanOverrides,
  LoanInputMode,
  HouseStatus,
  PresaleFunding,
  IdleCashConvention,
} from './types';
import type { MacroAssumptions } from './types/prediction';
import { calculateAnalysis } from './utils/calculator';
import { HOUSE_TYPE_PROFILES } from './utils/houseType';
import { LOAN_PROGRAM_PROFILES, resolveLoan, resolvePresaleFunding } from './utils/loanProgram';
import { resolveGrowthRates, getScenarioAssumptions } from './utils/predictor';
import { LIQUIDITY_DISCOUNT, resolveLiquidity, resolveExpectedSellingPrice } from './utils/liquidity';
import marketDataCache from './data/market-data-cache.json';

// 預設值
const defaultPropertyData: PropertyData = {
  propertyType: 'existing', // 預設中古屋
  city: '',
  district: '',
  area: 0,
  purchasePrice: 0,
  purchaseDate: '',
  expectedDeliveryDate: '',
  buildingAge: 15, // 預設屋齡 15 年
};

const defaultFinancialData: FinancialData = {
  loanAmount: 0,
  loanInterestRate: 2.1,
  loanTerm: 30,
  monthlyManagementFee: 0,
  annualPropertyTax: 0,
  annualLandTax: 0,
  annualInsurance: 0,
  expectedMonthlyRent: 0,
  vacancyRate: 5,
  // FEAT-002 UI 預帶（design §3.1 / FR-F4/FR-F8；system suggests, user-editable）：
  // 維修 1%/年（基數＝今日現值）、出租所得稅預設開啟（邊際稅率 5%、課稅比例 100%）。
  // 引擎 absent 慣例為中性（0/off），故預帶值由此 App 初始 state 提供，使用者可編輯／關閉。
  annualMaintenanceRatePct: 1,
  rentalIncomeTaxEnabled: true,
  rentalIncomeTaxRatePct: 5,
  rentalIncomeTaxableRatio: 1,
};

const defaultScenarioData: ScenarioData = {
  holdingPeriodYears: 5,
  priceGrowthRate: 2,
  rentGrowthRate: 1,
  // FEAT-002（決策 #8）：inflationRate 欄位已移除；CPI 單一來源＝macroAssumptions.cpiGrowthRate。
  alternativeInvestmentReturn: 5,
};
// 流動性折價預設設定（具名常數來源，見 utils/liquidity.ts）
const defaultLiquiditySettings: LiquiditySettings = {
  enabled: LIQUIDITY_DISCOUNT.enabledDefault,
  maxDiscountPct: LIQUIDITY_DISCOUNT.maxDiscountPctDefault,
};
// 靜態快取（流動性排名的全城件數來源，見 design §6.1；台/臺 由 resolveLiquidity 正規化）
const liquidityCache = marketDataCache as Parameters<typeof resolveLiquidity>[3];
const CACHE_TRANSACTION_YEAR = (marketDataCache as { transactionYear: number }).transactionYear;

function App() {
  // 狀態
  const [propertyData, setPropertyData] = useState<PropertyData>(defaultPropertyData);
  const [financialData, setFinancialData] = useState<FinancialData>(defaultFinancialData);
  const [scenarioData, setScenarioData] = useState<ScenarioData>(defaultScenarioData);
  const [scenarioModified, setScenarioModified] = useState(false); // 追蹤使用者是否手動修改過情境假設
  // 成長率 SSOT（design §1.2）：macro 假設 + 成長率來源模式。
  // 預設 growthMode='manual' → 首次載入完全重現既有基準數字（§1.4 無聲漂移保護）；
  // 使用者需明確切到 'macro' 才讓總體假設驅動卡片 headline。
  const [macroAssumptions, setMacroAssumptions] = useState<MacroAssumptions>(() =>
    getScenarioAssumptions('baseline'),
  );
  const [growthMode, setGrowthMode] = useState<'macro' | 'manual'>('manual');
  const [liquiditySettings, setLiquiditySettings] = useState<LiquiditySettings>(defaultLiquiditySettings);
  const [userExpectedSellingPrice, setUserExpectedSellingPrice] = useState<number | undefined>(undefined);
  // D3 房屋使用類型（預設住家用）；D2 貸款方案（預設一般貸款）+ 可編輯 LTV/利率/額度上限覆寫；
  // D1 HOLD 閒置現金慣例（預設 V1 名目）。貸款輸入模式：'program'（方案 LTV 推 loanAmount）/
  // 'manual'（沿用使用者在 FinancialForm 直接輸入的 loanAmount）——Q6「兩個都做成可切換」。
  const [houseType, setHouseType] = useState<HouseUseType>('住家用');
  const [loanProgram, setLoanProgram] = useState<LoanProgram>('一般貸款');
  const [loanOverrides, setLoanOverrides] = useState<LoanOverrides>({});
  // 貸款輸入模式（design §3）：'program'（DEFAULT）/ 'manual'。
  const [loanInputMode, setLoanInputMode] = useState<LoanInputMode>('program');
  // 房屋狀態（design §3）：'resale'（成屋，DEFAULT）/ 'presale'（預售屋，NEW）。
  // 成屋 = 買價 × LTV；預售屋 = (買價 − 頭期款) × LTV。僅 program 模式有意義。
  const [houseStatus, setHouseStatus] = useState<HouseStatus>('resale');
  // 頭期款（record-only；design §2/§4）：預售屋原始購屋先付的現金（萬元）。不進攤還母數、不改寫 equityBasis。
  const [downPaymentWan, setDownPaymentWan] = useState<number>(0);
  // 自備款（record-only；design §2/§5）：原始購屋自備款（萬元）。呈現/對帳用，不進計算。undefined = 未填。
  const [selfPayWan, setSelfPayWan] = useState<number | undefined>(undefined);
  // 原始銀行貸款 L0（甲案；design §2）：既有房屋當初的銀行貸款（萬元）。undefined → 採系統預帶（成數×鑑價(買價)）。
  // 唯一驅動兩卡清償貸款 / equityBasis 的貸款量（program 模式）。
  const [originalBankLoanWan, setOriginalBankLoanWan] = useState<number | undefined>(undefined);
  // 已持有年數（甲案；design §2）：既有房屋 elapsedYears 的明確來源（clock-independent，優先於 purchaseDate）。
  const [elapsedYearsWan, setElapsedYearsWan] = useState<number>(5);
  // Part A（design §5.4）：鑑價比例（%，USER ASSUMPTION）；預設 100 = 鑑價=成交價，完全重現現況。
  const [appraisalRatioPct, setAppraisalRatioPct] = useState<number>(100);
  const [idleCashConvention, setIdleCashConvention] = useState<IdleCashConvention>('nominal');
  const [result, setResult] = useState<AnalysisResult | null>(null);
  // FR-FIX-2 結果過期（stale）：結果卡渲染後，若任一引擎輸入變更但尚未重新「開始分析」，標記過期並
  // 於結果區顯示「輸入已變更，請重新分析」。保證表單貸款基準與結果卡貸款基準永不在無提示下不一致。
  const [resultIsStale, setResultIsStale] = useState(false);
  // 最後一次成功分析時的引擎輸入簽章（FR-FIX-2 偵測變更用；見下方 effect）。
  const lastComputedSignatureRef = useRef<string | null>(null);
  const [showMcpConfig, setShowMcpConfig] = useState(false);
  const [mcpConfigId, setMcpConfigId] = useState(() => 
    localStorage.getItem('funraise_mcp_config_id') || 
    import.meta.env.VITE_FUNRAISE_MCP_CONFIG_ID || 
    ''
  );

  // 使用市場資料 Hook
  const { 
    marketData, 
    isLoading: marketDataLoading, 
    error: marketDataError, 
    fetchData: fetchMarketData,
    // CONCERN-1：型別化流動性（async；由房屋類型驅動）+ 回退靜態快取（design §4.3）。
    typedLiquidity,
    liquidityLoading,
    resolveTypedLiquidity,
  } = useMarketData();

  // 當市場資料變更時，自動更新情境假設的預設值（僅在使用者未手動修改時）
  useEffect(() => {
    if (marketData && !scenarioModified) {
      const updates: Partial<ScenarioData> = {};
      
      // 使用市場的房價年增率作為預設值
      if (marketData.priceYoYChange !== undefined) {
        updates.priceGrowthRate = marketData.priceYoYChange;
      }
      
      // 使用市場的租金年增率作為預設值
      if (marketData.rentYoYChange !== undefined) {
        updates.rentGrowthRate = marketData.rentYoYChange;
      }
      
      // 只在有更新時才 setState
      if (Object.keys(updates).length > 0) {
        setScenarioData(prev => ({ ...prev, ...updates }));
      }
    }
  }, [marketData, scenarioModified]);

  // 包裝 ScenarioForm 的 onChange，追蹤使用者手動修改
  const handleScenarioChange = useCallback((newScenarioData: ScenarioData) => {
    setScenarioModified(true); // 標記使用者已手動修改
    setScenarioData(newScenarioData);
  }, []);

  // 即時解析流動性（供表單 readout 與市場面板顯示；與 handleCalculate 用同一 resolver）。
  // 資料不足 → score null、折價 0%（graceful）。
  const resolvedLiquidity = useMemo<LiquidityResolved>(
    () =>
      resolveLiquidity(
        liquiditySettings,
        propertyData.city,
        propertyData.district,
        liquidityCache,
        CACHE_TRANSACTION_YEAR
      ),
    [liquiditySettings, propertyData.city, propertyData.district]
  );

  // CONCERN-1 連線（design §4.3；D-B/D-C）：以選定房屋類型解析型別化流動性。
  // 以 effect 觸發 async resolveTypedLiquidity，key 於 (city, district, houseType,
  // mcpConfigId, liquiditySettings)——改變房屋類型即重新解析該 main_use 的 per-district
  // 件數，讓流動性真正連動（AC-004.2/006.5）。city/district 任一空 → hook 清為 null。
  useEffect(() => {
    if (propertyData.city && propertyData.district) {
      resolveTypedLiquidity(
        liquiditySettings,
        propertyData.city,
        propertyData.district,
        CACHE_TRANSACTION_YEAR,
        houseType,
        mcpConfigId,
      );
    }
  }, [
    propertyData.city,
    propertyData.district,
    houseType,
    mcpConfigId,
    liquiditySettings,
    resolveTypedLiquidity,
  ]);

  // Precedence（D-C）：型別化結果可用（有 score，或至少有 city-wide 件數可排名）時為權威來源；
  // 否則回退靜態快取 resolveLiquidity（整合前行為，liquidity-OFF baseline 永不劣化）。
  // readout 與 handleCalculate 的引擎 thread 讀「同一個」effectiveLiquidity → card = readout。
  const effectiveLiquidity = useMemo<LiquidityResolved>(
    () =>
      typedLiquidity && (typedLiquidity.score !== null || typedLiquidity.cityDistrictN > 0)
        ? typedLiquidity
        : resolvedLiquidity,
    [typedLiquidity, resolvedLiquidity]
  );

  // 市場面板用的資料：附上流動性百分位（只讀顯示，不影響引擎計算）。
  const marketDataWithLiquidity = useMemo(
    () => (marketData ? { ...marketData, liquidityScore: effectiveLiquidity.score } : marketData),
    [marketData, effectiveLiquidity.score]
  );

  // 預估售價來源（供表單 caption 顯示 user / 區域均價推估 / 成長率公式推估）。
  const resolvedPriceSource = useMemo(
    () => resolveExpectedSellingPrice(userExpectedSellingPrice, marketData, propertyData).source,
    [userExpectedSellingPrice, marketData, propertyData]
  );
  // MCP 推估的預估售價（供輸入框 placeholder 顯示，如 2175）。
  const mcpDerivedPrice = useMemo(
    () =>
      marketData && marketData.averagePrice > 0 && propertyData.area > 0
        ? Math.round(marketData.averagePrice * propertyData.area)
        : null,
    [marketData, propertyData.area]
  );

  // FR-FIX-2 引擎輸入簽章：涵蓋 handleCalculate 實際消費的所有引擎輸入（與其依賴陣列對齊）。
  // 任一值變更 → 簽章改變 → 若結果已存在則標記過期。selfPawn 為 record-only（不入引擎）故不納入。
  const engineInputSignature = useMemo(() => {
    // macroAssumptions 可能被 PredictionPanel（結果渲染後才掛載）寫回 price/rentGrowthRateOverride
    // ——那是「預測圖表 manual 同步」用，鏡射 scenarioData 的手調值，對引擎卡片計算無獨立影響
    // （manual 模式 resolveGrowthRates 忽略 macro；macro 模式該 effect 會清掉 override）。故自簽章
    // 剔除此兩個預測專用欄位，避免 PredictionPanel 掛載造成的 macroAssumptions 變動被誤判為過期。
    const {
      priceGrowthRateOverride: _po,
      rentGrowthRateOverride: _ro,
      ...macroForSignature
    } = macroAssumptions;
    void _po;
    void _ro;
    return JSON.stringify([
        propertyData,
        financialData,
        scenarioData,
        marketData ?? null, // 市場資料晚於分析到達 → 預估售價改變 → 須標記過期
        effectiveLiquidity,
        userExpectedSellingPrice ?? null,
        growthMode,
        macroForSignature,
        houseType,
        loanProgram,
        loanOverrides,
        loanInputMode,
        houseStatus,
        downPaymentWan,
        originalBankLoanWan ?? null,
        elapsedYearsWan,
        idleCashConvention,
        appraisalRatioPct,
      ]);
    },
    [
      propertyData,
      financialData,
      scenarioData,
      marketData,
      effectiveLiquidity,
      userExpectedSellingPrice,
      growthMode,
      macroAssumptions,
      houseType,
      loanProgram,
      loanOverrides,
      loanInputMode,
      houseStatus,
      downPaymentWan,
      originalBankLoanWan,
      elapsedYearsWan,
      idleCashConvention,
      appraisalRatioPct,
    ],
  );

  // FR-FIX-2 過期偵測：有結果時，若目前引擎輸入簽章 ≠ 最後一次分析時的簽章 → 標記過期。
  // 以簽章比對（而非 raw effect over inputs）避免「分析當下那一輪」誤判為過期，且涵蓋所有引擎輸入。
  useEffect(() => {
    if (!result) return;
    if (
      lastComputedSignatureRef.current !== null &&
      engineInputSignature !== lastComputedSignatureRef.current
    ) {
      setResultIsStale(true);
    }
  }, [engineInputSignature, result]);

  // 執行分析計算
  const handleCalculate = useCallback(() => {
    // 驗證必填欄位
    if (!propertyData.city || !propertyData.district || !propertyData.area || !propertyData.purchasePrice) {
      alert('請填寫完整的房產資料');
      return;
    }

    // CONCERN-1（design §3/§4.3）：使用已解析的 effectiveLiquidity（型別化優先、否則靜態快取），
    // 與 readout 讀同一物件 → card = readout = chart = break-even 共用同一折價值。handleCalculate
    // 保持同步：只消費「已就緒」的 effectiveLiquidity，不在事件處理器內 await（避免 stale closure）。
    // 型別化不可得時 effectiveLiquidity 退回靜態快取 resolveLiquidity（graceful，＝整合前行為）。
    const liquidity: LiquidityResolved = effectiveLiquidity;

    // 成長率 SSOT（design §1.2 / §1.3）：由 growthMode 決定卡片實際採用的
    // price/rent 成長率。manual → 逐字沿用手調值（＝既有基準）；macro → 由手調
    // what-if 模型推得（移動 CPI/薪資/人口 slider 即改變 headline）。
    const growth = resolveGrowthRates(
      growthMode,
      { priceGrowthRate: scenarioData.priceGrowthRate, rentGrowthRate: scenarioData.rentGrowthRate },
      macroAssumptions,
    );

    // D2 貸款方案（design §4.6）：以 resolveLoan 從 房屋類型 + 方案 + 可編輯 LTV/利率/額度上限
    // 推得實際 loanAmount / 加權利率，真正驅動兩路徑期末財富。適用性回退（selfUseOnly 方案 +
    // 非自用類型）→ 回退一般貸款參數並標示。houseTypeProfile 供適用性判定與 breakdown 顯示。
    const houseTypeProfile = HOUSE_TYPE_PROFILES[houseType];
    const loanProfile = LOAN_PROGRAM_PROFILES[loanProgram];
    // Part A（design §5.4）：鑑價比例併入 overrides，使 resolveLoan 的 loanBase =
    // min(鑑價, 成交價) × LTV，連動 loanAmount → 頭期款 → 兩路徑期末財富。
    const effectiveOverrides: LoanOverrides = { ...loanOverrides, appraisalRatioPct };

    // 甲案（design §2 / FEAT-001 污染移除）：既有房屋唯一貸款情境由「原始銀行貸款 L0」驅動。
    // L0 以「全價基準」resolveLoan(買價,…) 預帶（成數×鑑價(買價)），使用者可覆寫 originalBankLoanWan。
    // 關鍵修正：loanAmount 餵進引擎的是 L0（NOT 買價 − 頭期款）；新購頭期款/自備款為 record-only，
    // 不進攤還母數、不改寫 equityBasis（= 買價 − L0）。loanBasisPrice 固定 = 買價（不回歸鑑價基準行）。
    const isPresale = loanInputMode === 'program' && houseStatus === 'presale';
    const resolvedLoan = resolveLoan(
      propertyData.purchasePrice, // 全價基準（§2：成數×鑑價 套用於買價，非買價 − 頭期款）
      loanProgram,
      effectiveOverrides,
      houseTypeProfile,
    );
    // 原始銀行貸款 L0：使用者覆寫優先，否則採系統預帶 resolvedLoan.loanAmount（成數×鑑價(買價)）。
    const effectiveL0 =
      originalBankLoanWan !== undefined && Number.isFinite(originalBankLoanWan)
        ? Math.max(0, originalBankLoanWan)
        : resolvedLoan.loanAmount;
    // 貸款母數基準（§7.3）：甲案固定 = 買價（成屋/預售屋皆是；頭期款不再縮減母數 → 鑑價基準行不回歸）。
    const loanBasisPrice = propertyData.purchasePrice;

    // 貸款輸入模式（design §3；§2）：
    //   'program'（成屋/預售屋）：以 L0（原始銀行貸款）+ 方案加權利率驅動引擎兩卡（唯一貸款情境）。
    //                            預售屋另算 presaleFunding（原始資金結構呈現，record-only）。
    //   'manual'：沿用使用者在 FinancialForm 直接輸入的 loanAmount / 利率（方案行仍顯示供對照）。
    let financialForEngine: FinancialData;
    let presaleFunding: PresaleFunding | undefined;
    if (loanInputMode === 'program') {
      financialForEngine = {
        ...financialData,
        loanAmount: effectiveL0, // ← 甲案：原始銀行貸款 L0 驅動兩卡（污染移除）
        loanInterestRate: resolvedLoan.blendedRate,
      };
      if (isPresale) {
        // 原始資金結構呈現（record-only；design §2）：以全價基準 L0 拆解，頭期款僅記錄、不縮減母數。
        presaleFunding = resolvePresaleFunding(
          propertyData.purchasePrice,
          downPaymentWan,
          effectiveL0,
        );
      }
    } else {
      financialForEngine = financialData;
    }

    const scenarioWithParams: ScenarioData = {
      ...scenarioData,
      priceGrowthRate: growth.priceGrowthRate, // ← 卡片由解析後的成長率驅動
      rentGrowthRate: growth.rentGrowthRate,
      liquidity,
      userExpectedSellingPrice, // 預估目前售價（undefined → §5.1 precedence 回退）
      // 成長率來源（design §5.5）：macro 時引擎在未來售價行附上誠實 what-if 註記
      // （含 CPI/薪資/人口）。只影響說明文案，不改任何計算數值。
      growthSource: growth.source,
      macroAssumptions,
      // D1/D2/D3：閒置現金慣例 + 房屋類型/貸款方案（供 end-wealth 與 breakdown FormulaLines）。
      idleCashConvention,
      houseTypeProfile,
      loanProfile,
      resolvedLoan,
      // 以 effectiveOverrides（含鑑價比例）作為 breakdown 的 LTV/利率/cap 顯示來源，與實際一致。
      loanOverrides: effectiveOverrides,
      // 預售屋資金結構（§7.2/§7.3）：僅預售屋為物件、否則 undefined → 成屋/manual DOM 不回歸。
      presaleFunding,
      // 貸款母數基準（§7.3）：甲案固定 = 買價（成屋/預售屋皆是；頭期款不縮減母數，鑑價基準行不回歸）。
      loanBasisPrice,
      // 已持有年數（甲案；design §2）：elapsedYears 明確來源，驅動兩卡攤還與稅率級距（clock-independent）。
      elapsedYearsOverride: Number.isFinite(elapsedYearsWan) ? Math.max(0, elapsedYearsWan) : undefined,
    };

    const analysisResult = calculateAnalysis(
      propertyData,
      financialForEngine,
      scenarioWithParams,
      marketData
    );
    setResult(analysisResult);
    // FR-FIX-2：記錄本次分析的引擎輸入簽章並清除過期旗標 → 結果卡與表單貸款基準即時同步。
    lastComputedSignatureRef.current = engineInputSignature;
    setResultIsStale(false);
  // 註：selfPayWan 為 record-only（僅 FinancialForm 的一致性提示用），不被 handleCalculate 的引擎輸入讀取，
  // 故不列入依賴陣列（避免 oxlint unnecessary-dependency 警告，維持 baseline 警告數）。
  }, [propertyData, financialData, scenarioData, marketData, effectiveLiquidity, userExpectedSellingPrice, growthMode, macroAssumptions, houseType, loanProgram, loanOverrides, loanInputMode, houseStatus, downPaymentWan, originalBankLoanWan, elapsedYearsWan, idleCashConvention, appraisalRatioPct, engineInputSignature]);

  // 取得市場資料
  const handleRefreshMarketData = useCallback(async () => {
    await fetchMarketData(propertyData, mcpConfigId, propertyData.address);
  }, [fetchMarketData, propertyData, mcpConfigId]);

  // 儲存 MCP Config ID
  const handleSaveMcpConfigId = (configId: string) => {
    setMcpConfigId(configId);
    localStorage.setItem('funraise_mcp_config_id', configId);
  };

  // 自動取得市場資料：當縣市區域或地址變更時
  useEffect(() => {
    if (propertyData.city && propertyData.district) {
      fetchMarketData(propertyData, mcpConfigId, propertyData.address);
    }
  }, [propertyData.city, propertyData.district, propertyData.address, propertyData.area, fetchMarketData, mcpConfigId]);

  // 檢查是否可以計算
  const canCalculate = 
    propertyData.city && 
    propertyData.district && 
    propertyData.area > 0 && 
    propertyData.purchasePrice > 0 &&
    scenarioData.holdingPeriodYears > 0;

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-10 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-gradient-to-br from-blue-500 to-blue-600 rounded-xl shadow-lg">
                <Home className="w-6 h-6 text-white" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-gray-900">房產持有決策分析器</h1>
                <p className="text-sm text-gray-500">現在賣 vs 持有出租，哪個更划算？</p>
              </div>
            </div>
            <button
              onClick={() => setShowMcpConfig(true)}
              className="flex items-center gap-2 px-4 py-2 text-sm text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors"
            >
              <Settings className="w-4 h-4" />
              <span className="hidden sm:inline">MCP 設定</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 py-8">
        {/* 說明卡片 */}
        <div className="mb-8 p-4 bg-blue-50 border border-blue-200 rounded-xl">
          <div className="flex items-start gap-3">
            <Info className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
            <div className="text-sm text-blue-800">
              <p className="font-medium mb-1">使用說明</p>
              <p className="text-blue-700">
                輸入您的房產資料、財務資訊和市場假設，系統將計算「現在出售」與「持有 N 年後出售」兩種情境的投資報酬，
                幫助您做出更明智的持有或出售決策。
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* 左側：輸入表單（2 columns） */}
          <div className="lg:col-span-2 space-y-6">
            <PropertyForm
              data={propertyData}
              onChange={setPropertyData}
              houseType={houseType}
              onHouseTypeChange={setHouseType}
            />

            <FinancialForm
              data={financialData}
              onChange={setFinancialData}
              propertyData={propertyData}
              marketData={marketData}
              houseType={houseType}
              loanProgram={loanProgram}
              onLoanProgramChange={setLoanProgram}
              loanOverrides={loanOverrides}
              onLoanOverridesChange={setLoanOverrides}
              loanInputMode={loanInputMode}
              onLoanInputModeChange={setLoanInputMode}
              houseStatus={houseStatus}
              onHouseStatusChange={setHouseStatus}
              downPaymentWan={downPaymentWan}
              onDownPaymentChange={setDownPaymentWan}
              selfPayWan={selfPayWan}
              onSelfPayChange={setSelfPayWan}
              originalBankLoanWan={originalBankLoanWan}
              onOriginalBankLoanChange={setOriginalBankLoanWan}
              elapsedYearsWan={elapsedYearsWan}
              onElapsedYearsChange={setElapsedYearsWan}
              appraisalRatioPct={appraisalRatioPct}
              onAppraisalRatioChange={setAppraisalRatioPct}
            />

            <ScenarioForm
              data={scenarioData}
              onChange={handleScenarioChange}
              marketData={marketData}
              liquiditySettings={liquiditySettings}
              onLiquidityChange={setLiquiditySettings}
              resolvedLiquidity={effectiveLiquidity}
              liquidityLoading={liquidityLoading}
              userExpectedSellingPrice={userExpectedSellingPrice}
              onUserPriceChange={setUserExpectedSellingPrice}
              resolvedPriceSource={resolvedPriceSource}
              mcpDerivedPrice={mcpDerivedPrice}
              growthMode={growthMode}
              onGrowthModeChange={setGrowthMode}
              macroAssumptions={macroAssumptions}
              onMacroAssumptionsChange={setMacroAssumptions}
              idleCashConvention={idleCashConvention}
              onIdleCashConventionChange={setIdleCashConvention}
            />

            {/* 計算按鈕 */}
            <button
              onClick={handleCalculate}
              disabled={!canCalculate}
              className="w-full py-4 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 
                         text-white font-semibold rounded-xl shadow-lg shadow-blue-500/30 
                         flex items-center justify-center gap-2 transition-all
                         disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none"
            >
              <Calculator className="w-5 h-5" />
              開始分析
            </button>
          </div>

          {/* 右側：市場資料（1 column） */}
          <div className="space-y-6">
            <MarketDataPanel
              data={marketDataWithLiquidity}
              isLoading={marketDataLoading}
              error={marketDataError}
              onRefresh={handleRefreshMarketData}
              transactionYear={CACHE_TRANSACTION_YEAR}
              cityDistrictN={effectiveLiquidity.cityDistrictN}
            />
          </div>
        </div>

        {/* 分析結果 */}
        {result && (
          <div className="mt-8 space-y-6">
            <h2 className="text-2xl font-bold text-gray-900">📊 分析結果</h2>

            {/* FR-FIX-2 結果過期橫幅：輸入在分析後變更但尚未重算 → 提示結果卡可能與目前輸入不一致，
                請重新「開始分析」。按鈕直接觸發 handleCalculate 重算並清除過期狀態。 */}
            {resultIsStale && (
              <div
                data-testid="result-stale-banner"
                role="alert"
                className="flex items-center justify-between gap-3 p-4 bg-amber-50 border border-amber-300 rounded-xl"
              >
                <div className="flex items-start gap-2 text-sm text-amber-800">
                  <Info className="w-5 h-5 flex-shrink-0 mt-0.5 text-amber-600" />
                  <span>
                    <strong>輸入已變更，請重新分析</strong>
                    ：下方結果卡以上次「開始分析」時的輸入計算，可能與目前表單（含貸款基準）不一致。
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCalculate}
                  className="shrink-0 px-4 py-2 text-sm font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors"
                >
                  重新分析
                </button>
              </div>
            )}

            <ResultsPanel
              result={result}
              holdingYears={scenarioData.holdingPeriodYears}
              alternativeInvestmentReturn={scenarioData.alternativeInvestmentReturn}
              liquidity={effectiveLiquidity}
            />

            <ComparisonChart
              result={result}
              holdingYears={scenarioData.holdingPeriodYears}
              alternativeInvestmentReturn={scenarioData.alternativeInvestmentReturn}
            />

            {/* 房價/租金走勢預測 */}
            <PredictionPanel
              city={propertyData.city}
              district={propertyData.district}
              marketData={marketData}
              purchasePrice={propertyData.purchasePrice}
              propertyArea={propertyData.area}
              scenarioData={scenarioData}
              expectedMonthlyRent={financialData.expectedMonthlyRent}
              growthContext={{
                mode: growthMode,
                manual: {
                  priceGrowthRate: scenarioData.priceGrowthRate,
                  rentGrowthRate: scenarioData.rentGrowthRate,
                },
                macro: macroAssumptions,
              }}
              macroAssumptions={macroAssumptions}
              onMacroAssumptionsChange={setMacroAssumptions}
            />
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-gray-200 mt-12">
        <div className="max-w-7xl mx-auto px-4 py-6">
          <div className="text-center text-sm text-gray-500">
            <p className="mb-2">
              資料來源：FUNRAISE MCP（實價登錄、租金行情）
            </p>
            <p>
              ⚠️ 免責聲明：本工具僅供參考，不構成投資建議。實際決策請諮詢專業人士。
            </p>
            <p className="mt-2 text-gray-400">
              v1.0.0 | 開源專案 | MIT License
            </p>
          </div>
        </div>
      </footer>

      {/* MCP 設定對話框 */}
      <McpConfigDialog
        isOpen={showMcpConfig}
        onClose={() => setShowMcpConfig(false)}
        onSave={handleSaveMcpConfigId}
        currentConfigId={mcpConfigId}
      />
    </div>
  );
}

export default App;
