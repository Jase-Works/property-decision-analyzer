/**
 * liquidity.ts — 市場流動性折價 / CI 寬度耦合 / 預估售價解析（純函數模組）
 *
 * 整合 FUNRAISE 實價登錄「買賣成交件數」(transaction_count) 作為市場熱度／
 * 流動性 proxy。設計依據：.agents/tasks/design.md §1、§2、§4、§5、§6。
 *
 * 誠實標示（D-SEMANTICS）：
 *   - transaction_count = 成交件數 / 流動性指標，非官方「移轉棟數」、非預測。
 *   - 以下所有係數皆為「假設常數」(ASSUMPTION)，具名、可由 UI 覆寫、可歸零，
 *     UI 必須標示為「流動性假設」，絕不折入房價成長率（anti-pattern guardrail）。
 *
 * 本模組為純函數（pure）、不丟錯（never throws）、確定性（deterministic）：
 * 資料不足一律 fail-toward-no-penalty（score→1.0 或 null → 折價 0%），
 * 使 MCP 緩慢／不可用時行為完全退回整合前（graceful degradation）。
 */

import type {
  ExpectedPriceSource,
  HouseUseType,
  LiquidityResolved,
  LiquiditySettings,
  MarketData,
  PropertyData,
} from '../types'

// ===========================================
// 具名常數（single source of truth；非魔術數字）
// ===========================================

/**
 * 流動性折價假設常數（ASSUMPTION, not official data）。
 * 全部可由 UI 覆寫、可歸零（maxDiscountPct=0 或 enabled=false → 折價一律 0%）。
 */
export const LIQUIDITY_DISCOUNT = {
  /** 功能總開關。false → 折價一律 0%（回到未整合前行為）。 */
  enabledDefault: true,
  /** 最低流動性（score=0）時的折價上限（%）。預設 5%。 */
  maxDiscountPctDefault: 5,
  /** 最高流動性（score=1）時的折價下限（%）。預設 0%。 */
  minDiscountPct: 0,
  /** 使用者可調整的 maxDiscount 範圍（UI slider 邊界）。 */
  maxDiscountRange: { min: 0, max: 10 },
} as const

/**
 * CI 寬度耦合常數（ASSUMPTION, illustrative）。
 *
 * referenceCount = 500 是「示意錨點」(illustrative anchor)——約略是中度流動性
 * 區的年成交件數（台北市落在 ~824–2387，較小縣市更低，故 500 刻意設在
 * 大城市中位數之下，避免全部 clamp 到 minMultiplier）。它只決定寬度乘數
 * 跨越 1.0 的件數位置，絕不碰中心估計，且為 UI 可調旋鈕——誠實是調校錨點，
 * 非擬合參數。
 */
export const CI_WIDTH = {
  referenceCount: 500, // 參考成交件數：達此量時乘數=1（示意錨點）
  minMultiplier: 0.5, // 比較件數很多 → 區間最窄（但不無限收斂）
  maxMultiplier: 2.0, // 比較件數很少 → 區間最寬（但有上限）
} as const

// ===========================================
// ROC/民國 年範圍 helper
// ===========================================

/**
 * 建立「成交年範圍」query 參數：{ min: rocYear, max: rocYear }。
 *
 * ⚠️ 具名 helper 的用意：成交件數（transaction_count）必須以
 * `transaction_year_range`（何時「成交／售出」）查詢，絕不可用 `year_range`
 * （建物完工年）——後者會導致 audit 曾出現的 2.7× 混用 bug。呼叫端一律
 * 透過此 helper 建立 range，從結構上杜絕混用。
 */
export function rocToTransactionYearRange(rocYear: number): { min: number; max: number } {
  return { min: rocYear, max: rocYear }
}

// ===========================================
// 流動性分數（percentile rank；design §1.1）
// ===========================================

/**
 * 計算選定區在「同城同年」各區成交件數中的流動性百分位（0..1）。
 *
 * 規則（design §1.1，ties 共用較低 rank）：
 *   - selectedCount === null（選定區不在集合）→ null（不猜測）
 *   - N <= 1（singleton 或空集合）→ 1.0（無法排名 → fail toward no penalty）
 *   - max === min（uniform，全城件數相同）→ 1.0（no-signal → 不折價）
 *   - 否則 below / (N - 1)，below = 嚴格小於 selectedCount 的區數
 *
 * 0.0 = 相對最不流動（最大折價）；1.0 = 相對最流動（0% 折價）。
 * 確定性、與輸入順序無關、永不丟錯。
 *
 * @param selectedCount 選定區的成交件數；null 表示該區無資料
 * @param counts 同城同年全部有資料區的成交件數陣列
 */
export function computeLiquidityScore(
  selectedCount: number | null,
  counts: number[],
): number | null {
  if (selectedCount === null) return null

  const N = counts.length
  if (N <= 1) return 1.0

  const maxCount = Math.max(...counts)
  const minCount = Math.min(...counts)
  if (maxCount === minCount) return 1.0 // uniform → no signal

  let below = 0
  for (const c of counts) {
    if (c < selectedCount) below += 1
  }
  return below / (N - 1)
}

// ===========================================
// score → 折價 %（design §2.2）
// ===========================================

/**
 * 由流動性分數映射折價 %（線性、反向：低分 → 高折價）。
 *
 * discountPct = enabled && score!==null
 *   ? minDiscountPct + (maxDiscountPct - minDiscountPct) × (1 - score)
 *   : 0
 * discountFactor = 1 - discountPct / 100
 */
export function discountPctFromScore(
  score: number | null,
  settings: LiquiditySettings,
): { discountPct: number; discountFactor: number } {
  const { minDiscountPct } = LIQUIDITY_DISCOUNT
  const maxDiscountPct = settings.maxDiscountPct
  const discountPct =
    settings.enabled && score !== null
      ? minDiscountPct + (maxDiscountPct - minDiscountPct) * (1 - score)
      : 0
  return { discountPct, discountFactor: 1 - discountPct / 100 }
}

// ===========================================
// 從快取解析完整流動性結果（design §1、§2、§6.1）
// ===========================================

/** market-data-cache.json 的最小結構（只取排名所需欄位）。 */
interface LiquidityCacheShape {
  transactionYear?: number
  cities: {
    [city: string]: {
      districts: {
        [district: string]: { transactionCount: number }
      }
    }
  }
}

/**
 * 從靜態快取（或已填入的 city-wide 資料）解析 LiquidityResolved。
 *
 * 單一真實來源：讀取「全城各區」成交件數做百分位排名（design §0.1，流動性
 * 分數需要同城所有 peer，而非只有選定區）。台/臺 正規化與既有 app 一致。
 *
 * 資料不足一律 graceful：城市或區不在快取 → score null、discountPct 0、
 * applied false（＝整合前行為，sale math 完全退回原狀）。永不丟錯。
 */
export function resolveLiquidity(
  settings: LiquiditySettings,
  city: string,
  district: string,
  cache: LiquidityCacheShape,
  transactionYear: number,
): LiquidityResolved {
  const normalizedCity = city.replace('臺', '台')
  const cityData = cache.cities?.[normalizedCity]

  // 城市不在快取 → 無信號（決策 #4 / F-1：noSignal true）
  if (!cityData) {
    return {
      score: null,
      discountPct: 0,
      discountFactor: 1,
      transactionCount: null,
      cityDistrictN: 0,
      transactionYear,
      applied: false,
      noSignal: true,
    }
  }

  const districts = cityData.districts ?? {}
  const counts = Object.values(districts).map((d) => d.transactionCount)
  const cityDistrictN = counts.length

  const selected = districts[district]
  const selectedCount = selected ? selected.transactionCount : null

  const score = computeLiquidityScore(selectedCount, counts)
  const { discountPct, discountFactor } = discountPctFromScore(score, settings)
  const applied = settings.enabled && score !== null && discountPct > 0

  // no-signal 旗標（決策 #4 / F-1）：在 counts 仍在 scope 處計算（唯一能判 max===min 之處）。
  // true ⟺ score===null || cityDistrictN<=1 || uniform(max===min)。折價端不受影響（仍 FToNP）。
  const uniform = cityDistrictN >= 1 && Math.max(...counts) === Math.min(...counts)
  const noSignal = score === null || cityDistrictN <= 1 || uniform

  return {
    score,
    discountPct,
    discountFactor,
    transactionCount: selectedCount,
    cityDistrictN,
    transactionYear,
    applied,
    noSignal,
  }
}

// ===========================================
// CI 寬度乘數（design §4.1）
// ===========================================

/**
 * 由成交件數算出 CI 寬度乘數（僅影響寬度，不改變中心估計）。
 *
 * null / <=0 → 1（無資料不改變寬度）；否則 clamp(√(referenceCount/count),
 * minMultiplier, maxMultiplier)：件數越多 → 乘數越小（區間越窄），但有上下限。
 */
export function ciWidthMultiplier(transactionCount: number | null): number {
  if (transactionCount === null || transactionCount <= 0) return 1
  const raw = Math.sqrt(CI_WIDTH.referenceCount / transactionCount)
  return Math.min(CI_WIDTH.maxMultiplier, Math.max(CI_WIDTH.minMultiplier, raw))
}

// ===========================================
// 預估售價 resolver（design §5.1/§5.2/§5.4）
// ===========================================

/**
 * 解析「預估目前售價」（current-price basis，§5.1）與其來源。
 *
 * precedence：
 *   1. 使用者輸入（> 0）→ { price: user, source: 'user' }（覆寫一切）
 *   2. MCP/快取區域均價 → { price: averagePrice × area, source: 'mcp' }
 *      （沿用既有 單價(萬/坪) × 坪 的 basePrice 基準，§5.2；size-normalized）
 *   3. 否則 → { price: null, source: 'growth' }（引擎回退成長率公式）
 *
 * 回傳的 price 在三種來源下語意一致＝「今天的售價」：sell-now 照用、hold 成長。
 * 永不丟錯；任一階段的 null/0 都 fall through 到下一規則。
 */
export function resolveExpectedSellingPrice(
  userInput: number | undefined,
  marketData: MarketData | null,
  property: PropertyData,
): { price: number | null; source: ExpectedPriceSource } {
  // 1. 使用者輸入覆寫
  if (userInput !== undefined && userInput > 0) {
    return { price: userInput, source: 'user' }
  }

  // 2. MCP/快取區域均價（單價 × 坪）
  if (marketData && marketData.averagePrice > 0 && property.area > 0) {
    return { price: marketData.averagePrice * property.area, source: 'mcp' }
  }

  // 3. 成長率公式（引擎沿用既有行為）
  return { price: null, source: 'growth' }
}

// ===========================================
// 型別化流動性解析（D5，design §4.3）
// ===========================================

/** 型別化回退時的誠實標示（AC-006.6）：UI 顯示件數非該類型，而是全城不分類型估算。 */
export const LIQUIDITY_BY_TYPE_FALLBACK_LABEL = '流動性以不分類型件數估算'

/**
 * 型別化流動性解析（design §4.3，D5）。
 *
 * **折價算術完全不變**（沿用 computeLiquidityScore / discountPctFromScore）；型別化只改變
 * 「餵入的 counts 來源」：
 *   1. 先以 fetchByType（＝ mcpClient.fetchDistrictCountsByType）取該 main_use 的全城各區件數 map。
 *      WHEN 回傳可用 map（≥2 區）→ 以選定區在該 map 的件數算百分位，countsBasis='byType'。
 *   2. ELSE 回退 fetchCityWide（＝ mcpClient.fetchDistrictCounts，不分類型全城件數）。
 *      WHEN 回傳可用 map（≥2 區）→ 以該 map 算百分位，countsBasis='cityWide' 並掛誠實標示
 *      LIQUIDITY_BY_TYPE_FALLBACK_LABEL（AC-006.6），供 FEAT-004 UI 顯示「流動性以不分類型件數估算」。
 *   3. ELSE（兩者皆不可得）→ score null、折價 0%、applied false（整合前行為，fail toward no penalty）。
 *
 * 以 fetcher 注入（dependency injection）避免 liquidity.ts ↔ mcpClient.ts 循環相依，與既有
 * aggregateSalesByDistrict(client, …) 的注入風格一致。永不丟錯、永不 block UI（fetcher 本身
 * graceful 回傳 null；此處再 catch 一次防禦）。
 *
 * @param fetchByType   型別化件數 fetcher：(configId, city, rocYear, mainUse) → map|null
 * @param fetchCityWide 不分類型件數 fetcher：(configId, city, rocYear) → map|null
 */
export async function resolveLiquidityByType(
  settings: LiquiditySettings,
  configId: string,
  city: string,
  district: string,
  rocYear: number,
  mainUse: HouseUseType,
  fetchByType: (
    configId: string,
    city: string,
    rocYear: number,
    mainUse: HouseUseType,
  ) => Promise<Record<string, number> | null>,
  fetchCityWide: (
    configId: string,
    city: string,
    rocYear: number,
  ) => Promise<Record<string, number> | null>,
): Promise<LiquidityResolved> {
  // 無信號時的基底結果（整合前行為；fail toward no penalty）。noSignal true（F-1 基底）。
  const noSignalResult = (): LiquidityResolved => ({
    score: null,
    discountPct: 0,
    discountFactor: 1,
    transactionCount: null,
    cityDistrictN: 0,
    transactionYear: rocYear,
    applied: false,
    noSignal: true,
  })

  /** 由 counts map 組裝 LiquidityResolved（折價算術不變）。 */
  const fromCounts = (
    counts: Record<string, number>,
    basis: 'byType' | 'cityWide',
  ): LiquidityResolved => {
    const values = Object.values(counts)
    const selectedCount = counts[district] ?? null
    const score = computeLiquidityScore(selectedCount, values)
    const { discountPct, discountFactor } = discountPctFromScore(score, settings)
    const applied = settings.enabled && score !== null && discountPct > 0
    // no-signal 旗標（F-1）：values 即 counts，於此處計 uniform（唯一 in-scope 判據）。
    const cityDistrictN = values.length
    const uniform = cityDistrictN >= 1 && Math.max(...values) === Math.min(...values)
    const noSignal = score === null || cityDistrictN <= 1 || uniform
    const resolved: LiquidityResolved = {
      score,
      discountPct,
      discountFactor,
      transactionCount: selectedCount,
      cityDistrictN,
      transactionYear: rocYear,
      applied,
      noSignal,
      countsBasis: basis,
    }
    if (basis === 'cityWide') resolved.basisLabel = LIQUIDITY_BY_TYPE_FALLBACK_LABEL
    return resolved
  }

  try {
    // 1. 型別化件數（≥2 區由 fetchDistrictCountsByType 的門檻保證）
    const typed = await fetchByType(configId, city, rocYear, mainUse)
    if (typed && Object.keys(typed).length >= 2) {
      return fromCounts(typed, 'byType')
    }

    // 2. 回退不分類型全城件數 + 誠實標示
    const cityWide = await fetchCityWide(configId, city, rocYear)
    if (cityWide && Object.keys(cityWide).length >= 2) {
      return fromCounts(cityWide, 'cityWide')
    }

    // 3. 皆不可得 → 無信號
    return noSignalResult()
  } catch {
    // 防禦：任何例外一律無信號，不丟錯、不 block UI
    return noSignalResult()
  }
}
