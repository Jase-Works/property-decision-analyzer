/**
 * predictor.ts - 房價/租金情境假設引擎（scenario assumption engine）
 * 根據 prediction-model-design.md § 3 和 § 7.3
 *
 * ⚠️ 這是「透明手調線性 what-if 模型」（transparent hand-tuned linear what-if model），
 * 不是資料擬合的迴歸模型（NOT a fitted regression）。
 * PRICE_MODEL / RENT_MODEL 的係數是人工設定的常數，並非從 cpi.json /
 * salary.json / fertility.json 估計出來的；因此輸出應視為「情境假設 /
 * scenario assumption」，而非統計上可靠的「預測 / forecast」。
 * 它的用途是提供一個透明、可調的敏感度旋鈕（sensitivity knob），
 * 讓使用者看到「若總體假設如此，房價/租金會怎麼走」，而非宣稱準確預測未來。
 */

import type {
  MacroAssumptions,
  PredictionHorizon,
  PredictionResult,
  YearlyPrediction,
  PredefinedScenario,
  ConfidenceRating,
  ScenarioDefinition,
} from '../types/prediction';

// 匯入靜態資料
import cpiData from '../data/economic/cpi.json';
import salaryData from '../data/economic/salary.json';
import fertilityData from '../data/demographic/fertility.json';

// ===========================================
// 模型係數（根據 prediction-model-design.md § 3.2）
//
// 注意：以下係數為「手動設定的常數」（hand-set constants），
// 並非從歷史資料擬合（NOT fitted / estimated from data）。
// 它們定義一個透明的線性 what-if 關係，用來做情境假設，不是迴歸估計值。
// 請勿將其解讀為資料驗證過的預測參數。
// ===========================================

/** 房價 what-if 模型係數（手調常數，非擬合值） */
const PRICE_MODEL = {
  /** 基礎漂移項（假設的平均房價漲幅 %，手調常數） */
  beta0: 2.5,
  /** 通膨敏感係數（房價對 CPI 的反應） */
  beta1: 0.8,
  /** 薪資敏感係數（購買力對房價的影響） */
  beta2: 1.2,
  /** 人口敏感係數（需求面對房價的影響） */
  beta3: 0.3,
};

/** 租金 what-if 模型係數（手調常數，非擬合值） */
const RENT_MODEL = {
  /** 基礎漂移項（假設的平均租金漲幅 %，手調常數） */
  gamma0: 1.5,
  /** 通膨敏感係數 */
  gamma1: 0.6,
  /** 薪資敏感係數（租客支付能力） */
  gamma2: 0.8,
  /** 房價落後效應（房價上漲會推升租金） */
  gamma3: 0.2,
};

/** 信心區間參數 */
const CONFIDENCE_PARAMS = {
  /**
   * 每年不確定性累積率（每年標準差 σ）。
   *
   * ⚠️ 此 0.02（2%）為「示意值」（ILLUSTRATIVE），非由資料估計而來
   * （not data-derived）。它只是用來畫出「隨時間擴大」的示意區間，
   * √t 的形狀對隨機漫步是合理的，但 0.02 這個數字本身是任意選定的，
   * 不代表實際歷史波動度。請勿將產生的區間當作統計上有效的信心區間。
   */
  annualUncertainty: 0.02, // 2%（示意值 / illustrative，非擬合）
  /** 95% 區間 Z 值（搭配上述示意 σ，產生示意性區間寬度） */
  zScore95: 1.96,
};

// ===========================================
// 預設情境
// ===========================================

/** 樂觀情境 */
export const OPTIMISTIC_SCENARIO: ScenarioDefinition = {
  name: '樂觀',
  nameEn: 'optimistic',
  description: '低通膨、高薪資成長、人口持平',
  assumptions: {
    cpiGrowthRate: 1.5,
    salaryGrowthRate: 4.0,
    populationGrowthRate: 0.0,
  },
};

/** 基準情境 */
export const BASELINE_SCENARIO: ScenarioDefinition = {
  name: '基準',
  nameEn: 'baseline',
  description: '溫和通膨、一般薪資成長、人口緩降',
  assumptions: {
    cpiGrowthRate: 2.0,
    salaryGrowthRate: 2.5,
    populationGrowthRate: -0.3,
  },
};

/** 悲觀情境 */
export const PESSIMISTIC_SCENARIO: ScenarioDefinition = {
  name: '悲觀',
  nameEn: 'pessimistic',
  description: '高通膨、薪資停滯、人口快速下降',
  assumptions: {
    cpiGrowthRate: 3.0,
    salaryGrowthRate: 1.0,
    populationGrowthRate: -0.8,
  },
};

/** 所有預設情境 */
export const PREDEFINED_SCENARIOS: Record<Exclude<PredefinedScenario, 'custom'>, ScenarioDefinition> = {
  optimistic: OPTIMISTIC_SCENARIO,
  baseline: BASELINE_SCENARIO,
  pessimistic: PESSIMISTIC_SCENARIO,
};

// ===========================================
// 預測函數
// ===========================================

/**
 * 計算房價年成長率（情境假設 / scenario assumption，非擬合預測）
 *
 * 以手調常數組成的線性 what-if 公式，依總體假設推算一個情境化的年成長率。
 * 這不是統計迴歸的預測輸出，請勿解讀為對未來的準確 forecast。
 */
export function predictPriceGrowthRate(assumptions: MacroAssumptions): number {
  const { beta0, beta1, beta2, beta3 } = PRICE_MODEL;
  
  // 如果使用者有覆寫值，直接使用
  if (assumptions.priceGrowthRateOverride !== undefined) {
    return assumptions.priceGrowthRateOverride;
  }
  
  // 多因子線性 what-if 公式（手調係數，非資料擬合迴歸）
  return (
    beta0 +
    beta1 * assumptions.cpiGrowthRate +
    beta2 * assumptions.salaryGrowthRate +
    beta3 * assumptions.populationGrowthRate
  );
}

/**
 * 計算租金年成長率（情境假設 / scenario assumption，非擬合預測）
 *
 * 同 predictPriceGrowthRate：手調常數的線性 what-if，不是資料擬合迴歸。
 */
export function predictRentGrowthRate(
  assumptions: MacroAssumptions,
  priceGrowthRate: number
): number {
  const { gamma0, gamma1, gamma2, gamma3 } = RENT_MODEL;
  
  // 如果使用者有覆寫值，直接使用
  if (assumptions.rentGrowthRateOverride !== undefined) {
    return assumptions.rentGrowthRateOverride;
  }
  
  // 多因子線性 what-if 公式（含房價落後效應；手調係數，非資料擬合迴歸）
  return (
    gamma0 +
    gamma1 * assumptions.cpiGrowthRate +
    gamma2 * assumptions.salaryGrowthRate +
    gamma3 * priceGrowthRate
  );
}

// ===========================================
// 成長率解析器（SSOT；design §1.2）
// ===========================================

/**
 * resolveGrowthRates 的輸出：卡片與圖表共用的「實際採用成長率」。
 * source 標示來源，讓 UI 誠實呈現 manual（使用者手調）vs macro（情境假設模型）。
 */
export interface ResolvedGrowth {
  /** 實際採用的房價年增率（%/年），卡片與圖表共用 */
  priceGrowthRate: number;
  /** 實際採用的租金年增率（%/年），卡片與圖表共用 */
  rentGrowthRate: number;
  /** 來源：'manual'（使用者手調）或 'macro'（情境假設 what-if 模型推得） */
  source: 'manual' | 'macro';
}

/**
 * 決定全 app 實際採用的成長率的「唯一地點」（single source of truth）。
 *
 * design §1.2 / §1.3 的明確 precedence（非永遠開啟的隱性預設）：
 *   - mode==='manual'：逐字沿用使用者手調 price/rent（source 'manual'），
 *     與總體假設無關 → 預設 manual 時完全重現既有基準（§1.4 無聲漂移保護）。
 *   - mode==='macro' ：由手調 what-if 模型推得（predictPriceGrowthRate /
 *     predictRentGrowthRate，不設任何 override），移動 CPI/薪資/人口 slider
 *     即可改變卡片 headline（source 'macro'）。
 *
 * ⚠️ 誠實標示（§1.5）：macro 來源是「情境假設 / what-if」而非「預測 / 迴歸」；
 * 係數為手調常數，未改動；此函數不硬編任何新成長數字，一律經由既有模型。
 */
export function resolveGrowthRates(
  mode: 'macro' | 'manual',
  manual: { priceGrowthRate: number; rentGrowthRate: number },
  macro: MacroAssumptions
): ResolvedGrowth {
  if (mode === 'manual') {
    return { ...manual, source: 'manual' };
  }
  // macro 模式：由手調 what-if 模型推得（不設 override，讓係數真正運算）
  const priceGrowthRate = predictPriceGrowthRate(macro);
  const rentGrowthRate = predictRentGrowthRate(macro, priceGrowthRate);
  return { priceGrowthRate, rentGrowthRate, source: 'macro' };
}

/**
 * 計算示意性區間（illustrative band）
 *
 * ⚠️ 使用的每年 σ（annualUncertainty = 0.02）為示意值而非資料估計，
 * 因此此處產生的「區間」是示意性的、非統計上有效的 95% 信心區間。
 * 僅用來在圖表上呈現「不確定性隨時間擴大」的視覺概念。
 */
export function calculateConfidenceInterval(
  centralValue: number,
  yearFromNow: number,
  widthMultiplier = 1
): { lower: number; upper: number } {
  const { annualUncertainty, zScore95 } = CONFIDENCE_PARAMS;
  
  // 區間寬度隨時間以 √t 擴大（示意性，非由歷史波動度估計）。
  // widthMultiplier（design §4）：由成交件數導出的「寬度」乘數——比較件數越多
  // 區間越窄、越少越寬——僅縮放 margin，不改變中心估計（centralValue）。
  // 預設 1（未提供時）→ 完全重現既有行為（無聲變動保護）。
  const cumulativeStdDev = annualUncertainty * Math.sqrt(yearFromNow);
  const margin = centralValue * cumulativeStdDev * zScore95 * widthMultiplier;
  
  return {
    lower: Math.max(0, centralValue - margin),
    upper: centralValue + margin,
  };
}

/**
 * 取得信心度評級
 */
export function getConfidenceRating(years: number): ConfidenceRating {
  if (years <= 1) {
    return { stars: 3, label: '相對可靠', color: 'green' };
  } else if (years <= 3) {
    return { stars: 2, label: '中等不確定性', color: 'yellow' };
  } else if (years <= 5) {
    return { stars: 1, label: '高不確定性', color: 'orange' };
  } else {
    return { stars: 1, label: '僅供參考', color: 'red' };
  }
}

/**
 * 生成歷史資料點（用於圖表顯示）
 */
function generateHistoricalData(
  currentPricePerPing: number,
  currentMonthlyRent: number,
  propertyArea: number
): YearlyPrediction[] {
  const currentYear = new Date().getFullYear();
  const startYear = currentYear - 5;
  const historical: YearlyPrediction[] = [];
  
  // 反推歷史價格（假設過去 5 年平均年增率約 3%）
  const historicalPriceGrowth = 0.03;
  const historicalRentGrowth = 0.015;
  
  for (let i = 0; i <= 5; i++) {
    const year = startYear + i;
    const yearsAgo = 5 - i;
    
    // 反推歷史價格
    const priceValue = currentPricePerPing / Math.pow(1 + historicalPriceGrowth, yearsAgo);
    const rentValue = currentMonthlyRent / Math.pow(1 + historicalRentGrowth, yearsAgo);
    
    // 計算毛報酬率
    const annualRent = rentValue * 12;
    const propertyValue = priceValue * propertyArea * 10000;
    const grossYield = propertyValue > 0 ? (annualRent / propertyValue) * 100 : 0;
    
    // 指數基準為當前值；當前值為 0 時以 0 代替，避免 Infinity/NaN
    const priceIndex = currentPricePerPing > 0 ? (priceValue / currentPricePerPing) * 100 : 0;
    const rentIndex = currentMonthlyRent > 0 ? (rentValue / currentMonthlyRent) * 100 : 0;

    historical.push({
      year,
      isHistorical: true,
      priceIndex,
      priceValue,
      priceConfidenceLower: priceValue,
      priceConfidenceUpper: priceValue,
      rentIndex,
      rentValue,
      rentConfidenceLower: rentValue,
      rentConfidenceUpper: rentValue,
      grossYield,
    });
  }
  
  return historical;
}

/**
 * 生成完整情境走勢（scenario projection，非擬合預測）
 *
 * 依手調 what-if 模型推算一組情境化的房價/租金走勢與示意性區間。
 * 輸出為「情境假設」，而非統計上可靠的 forecast；horizon 越長越應視為示意。
 *
 * @param city - 縣市
 * @param district - 區域
 * @param currentPricePerPing - 目前每坪單價（萬元）
 * @param currentMonthlyRent - 目前月租金（元）
 * @param propertyArea - 房屋坪數
 * @param horizon - 情境時間範圍（年）
 * @param assumptions - 總體經濟假設
 * @param scenario - 使用的情境類型
 */
export function generatePrediction(
  city: string,
  district: string,
  currentPricePerPing: number,
  currentMonthlyRent: number,
  propertyArea: number,
  horizon: PredictionHorizon,
  assumptions: MacroAssumptions,
  scenario: PredefinedScenario = 'custom'
): PredictionResult {
  // 計算成長率
  const priceGrowthRate = predictPriceGrowthRate(assumptions);
  const rentGrowthRate = predictRentGrowthRate(assumptions, priceGrowthRate);
  
  const currentYear = new Date().getFullYear();
  const predicted: YearlyPrediction[] = [];
  
  // 生成情境年資料（scenario assumption，非擬合預測）
  for (let y = 1; y <= horizon; y++) {
    const priceValue = currentPricePerPing * Math.pow(1 + priceGrowthRate / 100, y);
    const rentValue = currentMonthlyRent * Math.pow(1 + rentGrowthRate / 100, y);
    
    const priceCI = calculateConfidenceInterval(priceValue, y);
    const rentCI = calculateConfidenceInterval(rentValue, y);
    
    // 毛報酬率 = 年租金 / 房屋總價
    const annualRent = rentValue * 12;
    const propertyValue = priceValue * propertyArea * 10000; // 轉換為元
    const grossYield = propertyValue > 0 ? (annualRent / propertyValue) * 100 : 0;
    
    // 指數基準為當前值；當前值為 0 時以 0 代替，避免 Infinity/NaN
    const priceIndex = currentPricePerPing > 0 ? (priceValue / currentPricePerPing) * 100 : 0;
    const rentIndex = currentMonthlyRent > 0 ? (rentValue / currentMonthlyRent) * 100 : 0;

    predicted.push({
      year: currentYear + y,
      isHistorical: false,
      priceIndex,
      priceValue,
      priceConfidenceLower: priceCI.lower,
      priceConfidenceUpper: priceCI.upper,
      rentIndex,
      rentValue,
      rentConfidenceLower: rentCI.lower,
      rentConfidenceUpper: rentCI.upper,
      grossYield,
    });
  }
  
  // 生成歷史資料
  const historical = generateHistoricalData(
    currentPricePerPing,
    currentMonthlyRent,
    propertyArea
  );
  
  // 計算摘要
  const lastPrediction = predicted[predicted.length - 1];
  // 累計變化率以當前值為基準；當前值為 0 時以 0 代替，避免 Infinity/NaN
  const cumulativePriceChange =
    currentPricePerPing > 0 ? ((lastPrediction.priceValue / currentPricePerPing) - 1) * 100 : 0;
  const cumulativeRentChange =
    currentMonthlyRent > 0 ? ((lastPrediction.rentValue / currentMonthlyRent) - 1) * 100 : 0;
  const confidenceRating = getConfidenceRating(horizon);
  
  return {
    city,
    district,
    horizon,
    scenario,
    assumptions,
    historical,
    predicted,
    summary: {
      cumulativePriceChange,
      cumulativeRentChange,
      endingGrossYield: lastPrediction.grossYield,
      confidenceRating: confidenceRating.stars,
      confidenceLabel: confidenceRating.label,
    },
    generatedAt: new Date().toISOString(),
    dataSourceVersions: {
      cpi: cpiData.lastUpdated,
      salary: salaryData.lastUpdated,
      fertility: fertilityData.lastUpdated,
    },
  };
}

/**
 * 取得預設情境的假設值
 */
export function getScenarioAssumptions(scenario: PredefinedScenario): MacroAssumptions {
  if (scenario === 'custom') {
    return { ...BASELINE_SCENARIO.assumptions };
  }
  return { ...PREDEFINED_SCENARIOS[scenario].assumptions };
}

/**
 * 取得最新的歷史經濟數據（用於顯示）
 */
export function getLatestEconomicData(): {
  cpiGrowthRate: number;
  salaryGrowthRate: number;
  populationGrowthRate: number;
  lastUpdated: string;
} {
  const cpiRecords = cpiData.data as Array<{ year: number; cpi: number; yoyChange: number }>;
  const salaryRecords = salaryData.data as Array<{ year: number; averageMonthly: number }>;
  const fertilityRecords = fertilityData.data as Array<{ year: number; population: number }>;
  
  // 取得最新的 CPI 年增率
  const latestCpi = cpiRecords[cpiRecords.length - 1];
  
  // 計算近 3 年薪資平均成長率。
  // 不足 2 筆無法計算年增率（分母 length-1 = 0 → 除以 0），
  // 回退至基準情境文件化預設值（salaryGrowthRate 2.5）。
  const recentSalaries = salaryRecords.slice(-4);
  let avgSalaryGrowth: number;
  if (recentSalaries.length < 2) {
    avgSalaryGrowth = BASELINE_SCENARIO.assumptions.salaryGrowthRate;
  } else {
    let salaryGrowthSum = 0;
    for (let i = 1; i < recentSalaries.length; i++) {
      const growth = ((recentSalaries[i].averageMonthly - recentSalaries[i - 1].averageMonthly) / recentSalaries[i - 1].averageMonthly) * 100;
      salaryGrowthSum += growth;
    }
    avgSalaryGrowth = salaryGrowthSum / (recentSalaries.length - 1);
  }
  
  // 計算近 3 年人口平均變化率。
  // 不足 2 筆無法計算（分母 length-1 = 0 → 除以 0），
  // 回退至基準情境文件化預設值（populationGrowthRate -0.3）。
  const recentPop = fertilityRecords.slice(-4);
  let avgPopGrowth: number;
  if (recentPop.length < 2) {
    avgPopGrowth = BASELINE_SCENARIO.assumptions.populationGrowthRate;
  } else {
    let popGrowthSum = 0;
    for (let i = 1; i < recentPop.length; i++) {
      const growth = ((recentPop[i].population - recentPop[i - 1].population) / recentPop[i - 1].population) * 100;
      popGrowthSum += growth;
    }
    avgPopGrowth = popGrowthSum / (recentPop.length - 1);
  }
  
  return {
    cpiGrowthRate: latestCpi?.yoyChange || 2.0,
    salaryGrowthRate: Math.round(avgSalaryGrowth * 10) / 10,
    populationGrowthRate: Math.round(avgPopGrowth * 10) / 10,
    lastUpdated: cpiData.lastUpdated,
  };
}
