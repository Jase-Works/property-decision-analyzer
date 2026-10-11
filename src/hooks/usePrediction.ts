/**
 * usePrediction - 房價/租金預測 Hook
 * 管理總體經濟假設、情境切換、時間範圍選擇
 */

import { useState, useCallback, useMemo, useEffect } from 'react';
import type {
  MacroAssumptions,
  PredefinedScenario,
  PredictionHorizon,
  PredictionResult,
} from '../types/prediction';
import type { MarketData, ScenarioData } from '../types';
import {
  generatePrediction,
  getScenarioAssumptions,
  getLatestEconomicData,
} from '../utils/predictor';

/**
 * 成長率情境（SSOT；design §2 wiring A）。由 App 統一解析後下傳，
 * 讓「卡片」與「圖表」用同一組規則：
 *   - mode==='manual'：把使用者手調 price/rent 設為 override，chart 與卡片一致。
 *   - mode==='macro' ：不設 override，chart 直接跑 macro what-if 模型。
 */
export interface GrowthContext {
  mode: 'macro' | 'manual';
  manual: { priceGrowthRate: number; rentGrowthRate: number };
  macro: MacroAssumptions;
}

interface UsePredictionProps {
  city: string;
  district: string;
  currentPricePerPing: number;
  currentMonthlyRent: number;
  propertyArea: number;
  /**
   * 使用者輸入的情境假設（可選）。保留供顯示來源指示器之用；
   * 成長率是否覆蓋改由 growthContext（mode-driven）決定，不再無條件注入。
   */
  scenarioData?: ScenarioData;
  /**
   * 成長率情境（SSOT；design §2 wiring A）。提供時，僅在 mode==='manual'
   * 設定 override（讓圖表與卡片一致）；mode==='macro' 時不設 override，
   * 讓 generatePrediction 直接以 macro 假設運行模型。未提供時維持無 override。
   */
  growthContext?: GrowthContext;
}

interface UsePredictionReturn {
  /** 預測結果 */
  prediction: PredictionResult | null;
  /** 目前選擇的情境 */
  scenario: PredefinedScenario;
  /** 目前的總體經濟假設 */
  assumptions: MacroAssumptions;
  /** 目前的預測時間範圍 */
  horizon: PredictionHorizon;
  /** 是否正在計算 */
  isCalculating: boolean;
  /** 錯誤訊息 */
  error: string | null;
  /** 最新經濟數據（用於顯示） */
  latestEconomicData: ReturnType<typeof getLatestEconomicData>;
  /** 是否正在使用 scenarioData 的成長率覆蓋 */
  isUsingScenarioOverrides: boolean;
  /** 切換情境 */
  setScenario: (scenario: PredefinedScenario) => void;
  /** 更新假設 */
  updateAssumptions: (updates: Partial<MacroAssumptions>) => void;
  /** 重設為預設假設 */
  resetAssumptions: () => void;
  /** 設定預測時間範圍 */
  setHorizon: (horizon: PredictionHorizon) => void;
  /** 重新計算預測 */
  recalculate: () => void;
}

export function usePrediction(props: UsePredictionProps): UsePredictionReturn {
  // scenarioData 保留於 props 型別（供呼叫端相容與來源顯示），
  // 但成長率覆蓋已改由 growthContext 驅動，故此處不解構為區域變數（避免 unused）。
  const { city, district, currentPricePerPing, currentMonthlyRent, propertyArea, growthContext } = props;

  // 狀態
  const [scenario, setScenarioState] = useState<PredefinedScenario>('baseline');
  // 初始假設只用基準情境；成長率覆蓋改由 growthContext（mode-driven）決定，
  // 不再於 useState 無條件注入 scenarioData（移除舊的 always-on 行為，design §2）。
  const [assumptions, setAssumptions] = useState<MacroAssumptions>(() =>
    getScenarioAssumptions('baseline'),
  );
  const [horizon, setHorizonState] = useState<PredictionHorizon>(3);
  const [prediction, setPrediction] = useState<PredictionResult | null>(null);
  const [isCalculating, setIsCalculating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 取得最新經濟數據
  const latestEconomicData = useMemo(() => getLatestEconomicData(), []);

  // 判斷是否正在使用成長率覆蓋（＝manual 模式下才有）。
  const isUsingScenarioOverrides = useMemo(() => {
    return (
      assumptions.priceGrowthRateOverride !== undefined ||
      assumptions.rentGrowthRateOverride !== undefined
    );
  }, [assumptions.priceGrowthRateOverride, assumptions.rentGrowthRateOverride]);

  // 依 growthContext mode 設定 override（design §2 wiring A）：
  //   - manual：把使用者手調 price/rent 設為 override → 圖表與卡片一致。
  //   - macro ：清掉 override → 圖表直接以 macro 假設跑 what-if 模型。
  // 取代舊的「無條件、always-on」注入（移除無聲短路 macro slider 的 bug）。
  const growthMode = growthContext?.mode;
  const manualPrice = growthContext?.manual.priceGrowthRate;
  const manualRent = growthContext?.manual.rentGrowthRate;
  useEffect(() => {
    if (!growthContext) return;
    if (growthContext.mode === 'manual') {
      setAssumptions(prev => ({
        ...prev,
        priceGrowthRateOverride: growthContext.manual.priceGrowthRate,
        rentGrowthRateOverride: growthContext.manual.rentGrowthRate,
      }));
    } else {
      // macro：移除 override，讓模型係數真正運算
      setAssumptions(prev => {
        if (
          prev.priceGrowthRateOverride === undefined &&
          prev.rentGrowthRateOverride === undefined
        ) {
          return prev;
        }
        const next = { ...prev };
        delete next.priceGrowthRateOverride;
        delete next.rentGrowthRateOverride;
        return next;
      });
    }
    // 僅在 mode / 手調值變動時重設 override（具名、非 always-on）。
  }, [growthMode, manualPrice, manualRent, growthContext]);

  // 執行預測計算
  const calculatePrediction = useCallback(() => {
    // 驗證輸入
    if (!city || !district) {
      setError('請先選擇縣市和區域');
      setPrediction(null);
      return;
    }
    if (!currentPricePerPing || currentPricePerPing <= 0) {
      setError('請輸入有效的房價資料');
      setPrediction(null);
      return;
    }
    if (!currentMonthlyRent || currentMonthlyRent <= 0) {
      setError('請輸入有效的租金資料');
      setPrediction(null);
      return;
    }
    if (!propertyArea || propertyArea <= 0) {
      setError('請輸入有效的坪數');
      setPrediction(null);
      return;
    }

    setIsCalculating(true);
    setError(null);

    try {
      const result = generatePrediction(
        city,
        district,
        currentPricePerPing,
        currentMonthlyRent,
        propertyArea,
        horizon,
        assumptions,
        scenario
      );
      setPrediction(result);
    } catch (err) {
      console.error('Prediction calculation error:', err);
      setError('預測計算發生錯誤');
      setPrediction(null);
    } finally {
      setIsCalculating(false);
    }
  }, [city, district, currentPricePerPing, currentMonthlyRent, propertyArea, horizon, assumptions, scenario]);

  // 切換情境
  const setScenario = useCallback((newScenario: PredefinedScenario) => {
    setScenarioState(newScenario);
    if (newScenario !== 'custom') {
      setAssumptions(getScenarioAssumptions(newScenario));
    }
  }, []);

  // 更新假設（自動切換到 custom 情境）
  const updateAssumptions = useCallback((updates: Partial<MacroAssumptions>) => {
    setAssumptions(prev => ({ ...prev, ...updates }));
    setScenarioState('custom');
  }, []);

  // 重設為預設假設
  const resetAssumptions = useCallback(() => {
    setAssumptions(getScenarioAssumptions('baseline'));
    setScenarioState('baseline');
  }, []);

  // 設定時間範圍
  const setHorizon = useCallback((newHorizon: PredictionHorizon) => {
    setHorizonState(newHorizon);
  }, []);

  // 重新計算
  const recalculate = useCallback(() => {
    calculatePrediction();
  }, [calculatePrediction]);

  return {
    prediction,
    scenario,
    assumptions,
    horizon,
    isCalculating,
    error,
    latestEconomicData,
    isUsingScenarioOverrides,
    setScenario,
    updateAssumptions,
    resetAssumptions,
    setHorizon,
    recalculate,
  };
}

/**
 * 簡化版 Hook，用於只需要顯示預測結果的情境
 */
export function usePredictionSimple(
  marketData: MarketData | null,
  propertyArea: number
): {
  prediction: PredictionResult | null;
  isReady: boolean;
} {
  const city = marketData?.city || '';
  const district = marketData?.district || '';
  const pricePerPing = marketData?.averagePrice || 0;
  const monthlyRent = marketData?.averageRent || 0;

  const [prediction, setPrediction] = useState<PredictionResult | null>(null);

  // 當市場資料變更時自動計算
  useMemo(() => {
    if (!city || !district || !pricePerPing || !monthlyRent || !propertyArea) {
      setPrediction(null);
      return;
    }

    try {
      const result = generatePrediction(
        city,
        district,
        pricePerPing,
        monthlyRent,
        propertyArea,
        3, // 預設 3 年
        getScenarioAssumptions('baseline'),
        'baseline'
      );
      setPrediction(result);
    } catch (err) {
      console.error('Prediction calculation error:', err);
      setPrediction(null);
    }
  }, [city, district, pricePerPing, monthlyRent, propertyArea]);

  const isReady = !!prediction && !!marketData;

  return { prediction, isReady };
}
