/**
 * liquidity.ts 單元測試 (Vitest) — Market Liquidity & User-Price Parameters
 *
 * Oracle 來源：.agents/tasks/design.md §1.5（流動性分數）、§2.1–§2.2（折價映射）、
 * §4.1/§4.3（CI 寬度乘數）、§5.1–§5.4（預估售價 resolver）。
 *
 * TDD：本檔先 RED（liquidity.ts 尚未實作），再實作到 GREEN。
 * 所有數值斷言比對 full-precision 值搭配容差（±1e-4 或 ±0.01），不比對四捨五入字串。
 */

import { describe, it, expect, vi } from 'vitest'
import marketDataCache from '../data/market-data-cache.json'
import {
  LIQUIDITY_DISCOUNT,
  CI_WIDTH,
  rocToTransactionYearRange,
  computeLiquidityScore,
  discountPctFromScore,
  resolveLiquidity,
  resolveLiquidityByType,
  LIQUIDITY_BY_TYPE_FALLBACK_LABEL,
  ciWidthMultiplier,
  resolveExpectedSellingPrice,
} from './liquidity'
import type { LiquiditySettings, MarketData, PropertyData } from '../types'

// 從真實快取取出台北市各區成交件數（design §1.5 的 oracle 來源）
const taipeiDistricts = (marketDataCache as {
  cities: Record<string, { districts: Record<string, { transactionCount: number; pricePerPing: number }> }>
}).cities['台北市'].districts
const taipeiCounts = Object.values(taipeiDistricts).map((d) => d.transactionCount)
const CACHE_TRANSACTION_YEAR = (marketDataCache as { transactionYear: number }).transactionYear // 114

// ===========================================
// 具名常數（single source of truth；不得是魔術數字）
// ===========================================

describe('named constants', () => {
  it('LIQUIDITY_DISCOUNT 預設 band 為 0%–5%、可調範圍 0–10%、預設開啟', () => {
    expect(LIQUIDITY_DISCOUNT.enabledDefault).toBe(true)
    expect(LIQUIDITY_DISCOUNT.maxDiscountPctDefault).toBe(5)
    expect(LIQUIDITY_DISCOUNT.minDiscountPct).toBe(0)
    expect(LIQUIDITY_DISCOUNT.maxDiscountRange).toEqual({ min: 0, max: 10 })
  })

  it('CI_WIDTH：referenceCount 500、乘數界 0.5–2.0', () => {
    expect(CI_WIDTH.referenceCount).toBe(500)
    expect(CI_WIDTH.minMultiplier).toBe(0.5)
    expect(CI_WIDTH.maxMultiplier).toBe(2.0)
  })
})

// ===========================================
// rocToTransactionYearRange（具名 helper：counts 永遠用 transaction_year_range）
// ===========================================

describe('rocToTransactionYearRange', () => {
  it('回傳 { min: rocYear, max: rocYear }', () => {
    expect(rocToTransactionYearRange(114)).toEqual({ min: 114, max: 114 })
    expect(rocToTransactionYearRange(115)).toEqual({ min: 115, max: 115 })
  })
})

// ===========================================
// 流動性分數 oracle（design §1.5；台北市 year 114，N=12）
// ===========================================

describe('computeLiquidityScore — 台北市 oracle（§1.5）', () => {
  const expected: Array<[string, number, number]> = [
    ['大同區', 824, 0.0],
    ['南港區', 890, 0.0909],
    ['中正區', 971, 0.1818],
    ['萬華區', 1203, 0.2727],
    ['松山區', 1330, 0.3636],
    ['信義區', 1534, 0.4545],
    ['士林區', 1665, 0.5455],
    ['北投區', 1691, 0.6364],
    ['文山區', 1699, 0.7273],
    ['中山區', 2158, 0.8182],
    ['大安區', 2191, 0.9091],
    ['內湖區', 2387, 1.0],
  ]

  for (const [district, count, score] of expected) {
    it(`${district}（count=${count}）→ score ≈ ${score}`, () => {
      // 驗證 fixture 真的來自快取
      expect(taipeiDistricts[district].transactionCount).toBe(count)
      expect(computeLiquidityScore(count, taipeiCounts)).toBeCloseTo(score, 4)
    })
  }
})

// ===========================================
// 邊界案例（design §1.3 / §8.1 #2）
// ===========================================

describe('computeLiquidityScore — 邊界案例', () => {
  it('N<=1（singleton，選定區有件數）→ 1.0（無法排名 → 不折價）', () => {
    expect(computeLiquidityScore(500, [500])).toBe(1.0)
  })

  it('選定區無件數（null）即使集合非空 → null（district-missing 優先，不猜測）', () => {
    // design §1.3：選定區不在集合 → null（永不 fabricate illiquidity）。
    // 此規則優先於 N<=1 的 fail-toward-no-penalty（後者僅適用於選定區「有」件數時）。
    expect(computeLiquidityScore(null, [])).toBeNull()
  })

  it('uniform（所有區件數相同，max===min）→ 1.0（no-signal，不折價）', () => {
    expect(computeLiquidityScore(1000, [1000, 1000, 1000, 1000])).toBe(1.0)
  })

  it('選定區不在集合（selectedCount=null）→ null（不猜測）', () => {
    expect(computeLiquidityScore(null, [800, 1000, 1200])).toBeNull()
  })

  it('count=0 但其他區有資料 → 正常排名（score 0.0 → 最大折價）', () => {
    expect(computeLiquidityScore(0, [0, 100, 200, 300])).toBeCloseTo(0.0, 10)
  })

  it('確定性：與輸入順序無關', () => {
    const a = computeLiquidityScore(1534, taipeiCounts)
    const shuffled = [...taipeiCounts].reverse()
    const b = computeLiquidityScore(1534, shuffled)
    expect(a).toBeCloseTo(b!, 10)
  })
})

// ===========================================
// 折價映射（design §2.2 / §8.1 #3）
// ===========================================

describe('discountPctFromScore — 映射', () => {
  const settings: LiquiditySettings = { enabled: true, maxDiscountPct: 5 }

  it('score 0 → maxDiscountPct（5）', () => {
    const r = discountPctFromScore(0, settings)
    expect(r.discountPct).toBeCloseTo(5, 10)
    expect(r.discountFactor).toBeCloseTo(0.95, 10)
  })

  it('score 1 → 0', () => {
    const r = discountPctFromScore(1, settings)
    expect(r.discountPct).toBeCloseTo(0, 10)
    expect(r.discountFactor).toBeCloseTo(1, 10)
  })

  it('score 0.5 → maxDiscountPct·0.5（2.5）', () => {
    expect(discountPctFromScore(0.5, settings).discountPct).toBeCloseTo(2.5, 10)
  })

  it('enabled=false → 0', () => {
    const r = discountPctFromScore(0, { enabled: false, maxDiscountPct: 5 })
    expect(r.discountPct).toBe(0)
    expect(r.discountFactor).toBe(1)
  })

  it('score null → 0', () => {
    const r = discountPctFromScore(null, settings)
    expect(r.discountPct).toBe(0)
    expect(r.discountFactor).toBe(1)
  })

  it('maxDiscountPct=0（等同關閉）→ 任何 score 都 0', () => {
    expect(discountPctFromScore(0, { enabled: true, maxDiscountPct: 0 }).discountPct).toBe(0)
  })
})

// ===========================================
// resolveLiquidity（從快取讀全城排名；design §1、§2）
// ===========================================

describe('resolveLiquidity — 從快取解析', () => {
  const settings: LiquiditySettings = { enabled: true, maxDiscountPct: 5 }

  it('台北市 大同區（最低流動性）→ score 0 → discountPct 5、applied true', () => {
    const r = resolveLiquidity(settings, '台北市', '大同區', marketDataCache as never, CACHE_TRANSACTION_YEAR)
    expect(r.score).toBeCloseTo(0, 4)
    expect(r.discountPct).toBeCloseTo(5, 10)
    expect(r.discountFactor).toBeCloseTo(0.95, 10)
    expect(r.transactionCount).toBe(824)
    expect(r.cityDistrictN).toBe(12)
    expect(r.transactionYear).toBe(114)
    expect(r.applied).toBe(true)
  })

  it('台北市 內湖區（最高流動性）→ score 1 → discountPct 0、applied false', () => {
    const r = resolveLiquidity(settings, '台北市', '內湖區', marketDataCache as never, CACHE_TRANSACTION_YEAR)
    expect(r.score).toBeCloseTo(1, 4)
    expect(r.discountPct).toBeCloseTo(0, 10)
    expect(r.applied).toBe(false)
  })

  it('台/臺 正規化：臺北市 == 台北市', () => {
    const r = resolveLiquidity(settings, '臺北市', '大安區', marketDataCache as never, CACHE_TRANSACTION_YEAR)
    expect(r.score).toBeCloseTo(0.9091, 4)
    expect(r.transactionCount).toBe(2191)
  })

  it('城市不在快取 → score null、discountPct 0、applied false（graceful）', () => {
    const r = resolveLiquidity(settings, '不存在市', '某區', marketDataCache as never, CACHE_TRANSACTION_YEAR)
    expect(r.score).toBeNull()
    expect(r.discountPct).toBe(0)
    expect(r.discountFactor).toBe(1)
    expect(r.applied).toBe(false)
  })

  it('區不在快取 → score null、discountPct 0、transactionCount null', () => {
    const r = resolveLiquidity(settings, '台北市', '不存在區', marketDataCache as never, CACHE_TRANSACTION_YEAR)
    expect(r.score).toBeNull()
    expect(r.discountPct).toBe(0)
    expect(r.transactionCount).toBeNull()
    expect(r.applied).toBe(false)
  })

  it('enabled=false → discountPct 0、applied false（即使 score 可算出）', () => {
    const r = resolveLiquidity({ enabled: false, maxDiscountPct: 5 }, '台北市', '大同區', marketDataCache as never, CACHE_TRANSACTION_YEAR)
    expect(r.score).toBeCloseTo(0, 4) // 分數照算（供顯示）
    expect(r.discountPct).toBe(0)
    expect(r.applied).toBe(false)
  })
})

// ===========================================
// CI 寬度乘數 oracle（design §4.3 / §8.1 #6）
// ===========================================

describe('ciWidthMultiplier — oracle（§4.3）', () => {
  const pairs: Array<[number, number]> = [
    [50, 2.0],
    [100, 2.0],
    [500, 1.0],
    [890, 0.7495],
    [2387, 0.5],
    [5000, 0.5],
  ]
  for (const [count, mult] of pairs) {
    it(`count=${count} → multiplier ≈ ${mult}`, () => {
      expect(ciWidthMultiplier(count)).toBeCloseTo(mult, 4)
    })
  }

  it('null / 0 / 負數 → 1（不改變寬度）', () => {
    expect(ciWidthMultiplier(null)).toBe(1)
    expect(ciWidthMultiplier(0)).toBe(1)
    expect(ciWidthMultiplier(-10)).toBe(1)
  })
})

// ===========================================
// 預估售價 resolver（design §5.1/§5.2/§5.4 / §8.1 #7 非引擎部分）
// ===========================================

describe('resolveExpectedSellingPrice — precedence（§5.1）', () => {
  const property: PropertyData = {
    propertyType: 'existing',
    city: '台北市',
    district: '內湖區',
    area: 30,
    purchasePrice: 1000,
    purchaseDate: '2020-01-01',
  }
  // 內湖區 pricePerPing 72.5 → averagePrice = 72.5（萬/坪，已是單價）
  const marketData: MarketData = {
    city: '台北市',
    district: '內湖區',
    averagePrice: 72.5,
    priceYoYChange: 2.5,
    averageRent: 25000,
    transactionVolume: 2387,
    grossYield: 2.1,
    lastUpdated: '2026-10-05T00:00:00.000Z',
    dataSource: 'test',
  }

  it('使用者輸入 2300 → { price:2300, source:user }（覆寫一切）', () => {
    const r = resolveExpectedSellingPrice(2300, marketData, property)
    expect(r.price).toBe(2300)
    expect(r.source).toBe('user')
  })

  it('留空 + 內湖區快取（area 30, pricePerPing 72.5）→ { price:2175, source:mcp }', () => {
    const r = resolveExpectedSellingPrice(undefined, marketData, property)
    expect(r.price).toBeCloseTo(2175, 6) // 72.5 × 30
    expect(r.source).toBe('mcp')
  })

  it('留空 + 無市場資料 → { price:null, source:growth }', () => {
    const r = resolveExpectedSellingPrice(undefined, null, property)
    expect(r.price).toBeNull()
    expect(r.source).toBe('growth')
  })

  it('留空 + averagePrice<=0 → { price:null, source:growth }', () => {
    const r = resolveExpectedSellingPrice(undefined, { ...marketData, averagePrice: 0 }, property)
    expect(r.price).toBeNull()
    expect(r.source).toBe('growth')
  })

  it('使用者輸入 <=0 視為未輸入 → 回退 MCP', () => {
    const r = resolveExpectedSellingPrice(0, marketData, property)
    expect(r.source).toBe('mcp')
  })
})

// ===========================================
// FEAT-002：resolveLiquidityByType（型別化流動性，design §4.3 / AC-006.6）
// fetcher 以注入方式提供（避免真實 MCP；折價算術不變）
// ===========================================
describe('resolveLiquidityByType — 型別化件數 + 誠實回退（design §4.3）', () => {
  const settings: LiquiditySettings = { enabled: true, maxDiscountPct: 5 }

  it('型別化成功（≥2 區）→ 以該 main_use 件數算百分位，countsBasis=byType、無回退標示', async () => {
    const byType = { 大安區: 10, 內湖區: 50, 信義區: 90 } // 大安區最低 → score 0 → 最大折價
    const fetchByType = vi.fn().mockResolvedValue(byType)
    const fetchCityWide = vi.fn().mockResolvedValue({ 大安區: 999, 內湖區: 999 })

    const r = await resolveLiquidityByType(
      settings, 'cfg', '台北市', '大安區', 114, '辦公用', fetchByType, fetchCityWide,
    )
    expect(fetchByType).toHaveBeenCalledWith('cfg', '台北市', 114, '辦公用')
    expect(fetchCityWide).not.toHaveBeenCalled() // 型別化成功 → 不回退
    expect(r.countsBasis).toBe('byType')
    expect(r.basisLabel).toBeUndefined()
    // 算術與 computeLiquidityScore/discountPctFromScore 一致（大安區 score=0 → 折價=max 5%）
    const expectedScore = computeLiquidityScore(10, [10, 50, 90])
    expect(r.score).toBe(expectedScore)
    expect(r.discountPct).toBeCloseTo(5, 10)
    expect(r.transactionCount).toBe(10)
    expect(r.applied).toBe(true)
  })

  it('型別化不可得（null）→ 回退不分類型件數 + 誠實標示（AC-006.6）', async () => {
    const cityWide = { 大安區: 2191, 內湖區: 2387, 信義區: 1500 }
    const fetchByType = vi.fn().mockResolvedValue(null)
    const fetchCityWide = vi.fn().mockResolvedValue(cityWide)

    const r = await resolveLiquidityByType(
      settings, 'cfg', '台北市', '大安區', 114, '商業用', fetchByType, fetchCityWide,
    )
    expect(fetchCityWide).toHaveBeenCalledWith('cfg', '台北市', 114)
    expect(r.countsBasis).toBe('cityWide')
    expect(r.basisLabel).toBe(LIQUIDITY_BY_TYPE_FALLBACK_LABEL)
    const expectedScore = computeLiquidityScore(2191, [2191, 2387, 1500])
    expect(r.score).toBe(expectedScore)
  })

  it('兩者皆不可得 → score null、折價 0%、applied false（整合前行為）', async () => {
    const fetchByType = vi.fn().mockResolvedValue(null)
    const fetchCityWide = vi.fn().mockResolvedValue(null)
    const r = await resolveLiquidityByType(
      settings, 'cfg', '台北市', '大安區', 114, '工業用', fetchByType, fetchCityWide,
    )
    expect(r.score).toBeNull()
    expect(r.discountPct).toBe(0)
    expect(r.discountFactor).toBe(1)
    expect(r.applied).toBe(false)
  })

  it('fetcher 丟錯 → graceful 無信號（不丟錯、不 block）', async () => {
    const fetchByType = vi.fn().mockRejectedValue(new Error('boom'))
    const fetchCityWide = vi.fn().mockResolvedValue(null)
    const r = await resolveLiquidityByType(
      settings, 'cfg', '台北市', '大安區', 114, '辦公用', fetchByType, fetchCityWide,
    )
    expect(r.score).toBeNull()
    expect(r.applied).toBe(false)
  })

  it('選定區不在型別化 map → selectedCount null → score null（不猜測）', async () => {
    const byType = { 內湖區: 50, 信義區: 90 } // 不含大安區
    const fetchByType = vi.fn().mockResolvedValue(byType)
    const fetchCityWide = vi.fn()
    const r = await resolveLiquidityByType(
      settings, 'cfg', '台北市', '大安區', 114, '辦公用', fetchByType, fetchCityWide,
    )
    expect(r.countsBasis).toBe('byType')
    expect(r.score).toBeNull()
    expect(r.discountPct).toBe(0)
  })

  // CONCERN-1 characterization（guard）：不同 main_use 回傳不同 per-district 件數時，
  // resolveLiquidityByType 必然算出「不同」的 score/discountPct。這條 pins App 連線
  // （useMarketData.resolveTypedLiquidity → App effectiveLiquidity）所依賴的行為：
  // 房屋類型真的驅動型別化流動性。resolveLiquidityByType 已實作，故此為 characterization，
  // 非 RED（見 plan 步驟 1）。
  it('CONCERN-1：同一選定區，不同 main_use → 不同件數 → 不同 score/discountPct（連動保證）', async () => {
    const selected = '信義區'
    // 住家用：信義區在同城為「最高件數」→ score 1 → 折價 0%。
    const residentialCounts = { 大同區: 100, 中正區: 300, [selected]: 900 }
    // 商業用：信義區在同城為「最低件數」→ score 0 → 折價 = maxDiscountPct。
    const commercialCounts = { 大同區: 500, 中正區: 700, [selected]: 100 }

    const fetchByType = vi.fn(
      async (_c: string, _city: string, _y: number, mainUse: string) =>
        mainUse === '住家用' ? residentialCounts : commercialCounts,
    )
    const fetchCityWide = vi.fn()

    const residential = await resolveLiquidityByType(
      settings, 'cfg', '台北市', selected, 114, '住家用', fetchByType, fetchCityWide,
    )
    const commercial = await resolveLiquidityByType(
      settings, 'cfg', '台北市', selected, 114, '商業用', fetchByType, fetchCityWide,
    )

    // 兩者皆走型別化路徑（無回退）。
    expect(residential.countsBasis).toBe('byType')
    expect(commercial.countsBasis).toBe('byType')
    // 件數不同 → 百分位不同 → 折價嚴格不同（這就是「房屋類型連動流動性」的核心保證）。
    expect(residential.score).not.toBe(commercial.score)
    expect(residential.discountPct).not.toBeCloseTo(commercial.discountPct, 6)
    // 具體方向：住家用 score 1 → 0% 折價；商業用 score 0 → max 折價。
    expect(residential.discountPct).toBeCloseTo(0, 10)
    expect(commercial.discountPct).toBeCloseTo(settings.maxDiscountPct, 10)
    // 皆為有限數值，無 NaN/Infinity。
    expect(Number.isFinite(residential.discountFactor)).toBe(true)
    expect(Number.isFinite(commercial.discountFactor)).toBe(true)
  })
})

// ===========================================
// FEAT-002 — LiquidityResolved.noSignal 旗標（決策 #4 / design-review F-1）
// ===========================================
//
// noSignal = score===null || cityDistrictN<=1 || uniform(max===min over counts)。
// 燈號端據此歸紅「資料不足」；折價端不受影響（uniform→score 1.0→折價 0%，fail-toward-no-penalty）。
// 設定點必須在 counts-in-scope 之處：resolveLiquidity（主回傳 + city-miss）與
// resolveLiquidityByType.fromCounts / noSignal() 基底。

describe('resolveLiquidity — noSignal 旗標（決策 #4 / F-1）', () => {
  const settings: LiquiditySettings = { enabled: true, maxDiscountPct: 5 }

  it('正常多區非 uniform（台北市 大同區）→ noSignal false', () => {
    const r = resolveLiquidity(settings, '台北市', '大同區', marketDataCache as never, CACHE_TRANSACTION_YEAR)
    expect(r.noSignal).toBe(false)
  })

  it('城市不在快取（score=null）→ noSignal true', () => {
    const r = resolveLiquidity(settings, '不存在市', '某區', marketDataCache as never, CACHE_TRANSACTION_YEAR)
    expect(r.noSignal).toBe(true)
  })

  it('區不在快取（score=null）→ noSignal true', () => {
    const r = resolveLiquidity(settings, '台北市', '不存在區', marketDataCache as never, CACHE_TRANSACTION_YEAR)
    expect(r.noSignal).toBe(true)
  })

  it('單一區城市（cityDistrictN<=1）→ noSignal true（即使 score=1.0、折價 0）', () => {
    const singletonCache = {
      transactionYear: 114,
      cities: { 測試市: { districts: { 測試區: { transactionCount: 500 } } } },
    }
    const r = resolveLiquidity(settings, '測試市', '測試區', singletonCache as never, 114)
    expect(r.score).toBe(1.0)
    expect(r.discountPct).toBe(0)
    expect(r.cityDistrictN).toBe(1)
    expect(r.noSignal).toBe(true)
  })

  it('uniform counts [7,7,7]（max===min）→ noSignal true、discountPct 0、score 1.0', () => {
    const uniformCache = {
      transactionYear: 114,
      cities: {
        均勻市: {
          districts: { 甲區: { transactionCount: 7 }, 乙區: { transactionCount: 7 }, 丙區: { transactionCount: 7 } },
        },
      },
    }
    const r = resolveLiquidity(settings, '均勻市', '甲區', uniformCache as never, 114)
    expect(r.score).toBe(1.0)
    expect(r.discountPct).toBe(0)
    expect(r.noSignal).toBe(true) // 關鍵：uniform 即使 score=1.0 仍 noSignal（燈號必紅）
  })
})

describe('resolveLiquidityByType — noSignal（fromCounts / noSignal 基底；F-1）', () => {
  const settings: LiquiditySettings = { enabled: true, maxDiscountPct: 5 }

  it('兩者皆不可得（基底 noSignal()）→ noSignal true', async () => {
    const r = await resolveLiquidityByType(
      settings, 'cfg', '台北市', '大安區', 114, '工業用',
      vi.fn().mockResolvedValue(null),
      vi.fn().mockResolvedValue(null),
    )
    expect(r.score).toBeNull()
    expect(r.noSignal).toBe(true)
  })

  it('型別化非 uniform counts → noSignal false', async () => {
    const fetchByType = vi.fn().mockResolvedValue({ 大安區: 2000, 內湖區: 800, 中正區: 1200 })
    const r = await resolveLiquidityByType(
      settings, 'cfg', '台北市', '大安區', 114, '商業用',
      fetchByType,
      vi.fn(),
    )
    expect(r.noSignal).toBe(false)
  })

  it('型別化 uniform counts（[9,9]）→ noSignal true、discountPct 0', async () => {
    const fetchByType = vi.fn().mockResolvedValue({ 大安區: 9, 內湖區: 9 })
    const r = await resolveLiquidityByType(
      settings, 'cfg', '台北市', '大安區', 114, '商業用',
      fetchByType,
      vi.fn(),
    )
    expect(r.score).toBe(1.0)
    expect(r.discountPct).toBe(0)
    expect(r.noSignal).toBe(true)
  })
})
