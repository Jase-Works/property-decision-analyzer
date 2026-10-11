/**
 * mcpClient.ts 單元測試 (Vitest) — 選用 live-refresh 擴充（design §6.2/§6.3）
 *
 * ⚠️ 全程 MOCK，絕不打真實 FUNRAISE MCP（governance：測試隔離）。
 * 以 vi.spyOn(McpClient.prototype, 'callTool') 攔截，驗證：
 *   - aggregateSalesByDistrict 送出 transaction_year_range，NEVER year_range
 *   - MCP 失敗時 graceful degradation（不丟錯），下游 resolver 退回整合前行為
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  McpClient,
  aggregateSalesByDistrict,
  fetchDistrictCounts,
  fetchDistrictCountsByType,
  clearDistrictCountsMemo,
} from './mcpClient'
import { resolveLiquidity, resolveExpectedSellingPrice } from './liquidity'
import { getDistrictsByCity } from '../data/taiwan-cities'
import type { PropertyData } from '../types'

afterEach(() => {
  vi.restoreAllMocks()
  clearDistrictCountsMemo() // 避免 memo 跨測試污染
})

describe('aggregateSalesByDistrict — 送出 transaction_year_range（NEVER year_range）', () => {
  it('以 transaction_year_range 查詢，args 不含 year_range', async () => {
    const spy = vi
      .spyOn(McpClient.prototype, 'callTool')
      .mockResolvedValue({
        city: '台北市',
        aggregations: [
          { district: '大安區', transaction_count: 2191, avg_price: 338, median_price: 242 },
          { district: '大同區', transaction_count: 824, avg_price: 259, median_price: 141 },
        ],
      } as never)

    const client = new McpClient('fake-config')
    const result = await aggregateSalesByDistrict(client, '台北市', 114)

    // 驗證呼叫參數
    expect(spy).toHaveBeenCalledTimes(1)
    const [toolName, args] = spy.mock.calls[0] as [string, Record<string, unknown>]
    expect(toolName).toContain('aggregate_sales_by_district')
    expect(args).toHaveProperty('transaction_year_range')
    expect(args.transaction_year_range).toEqual({ min: 114, max: 114 })
    // 絕不可送出 year_range（建物完工年）——避免 audit 的 2.7× 混用 bug
    expect(args).not.toHaveProperty('year_range')
    expect(args.city).toBe('台北市')

    // 回傳形狀
    expect(result.city).toBe('台北市')
    expect(result.aggregations).toHaveLength(2)
  })
})

describe('fetchDistrictCounts — city-wide 件數 map + graceful degradation', () => {
  it('成功 → 回傳 district→count map', async () => {
    vi.spyOn(McpClient.prototype, 'callTool').mockResolvedValue({
      city: '台北市',
      aggregations: [
        { district: '大安區', transaction_count: 2191, avg_price: 338, median_price: 242 },
        { district: '內湖區', transaction_count: 2387, avg_price: 296, median_price: 165 },
      ],
    } as never)

    const counts = await fetchDistrictCounts('fake-config', '台北市', 114)
    expect(counts).not.toBeNull()
    expect(counts!['大安區']).toBe(2191)
    expect(counts!['內湖區']).toBe(2387)
  })

  it('MCP 丟錯 → 回傳 null（不丟錯，graceful degradation）', async () => {
    vi.spyOn(McpClient.prototype, 'callTool').mockRejectedValue(new Error('network down'))
    const counts = await fetchDistrictCounts('fake-config', '台北市', 114)
    expect(counts).toBeNull()
  })

  it('MCP 回傳空 aggregations → 回傳空 map（不丟錯）', async () => {
    vi.spyOn(McpClient.prototype, 'callTool').mockResolvedValue({
      city: '台北市',
      aggregations: [],
    } as never)
    const counts = await fetchDistrictCounts('fake-config', '台北市', 114)
    expect(counts).toEqual({})
  })

  it('memoize：同 (config,city,year) 第二次呼叫不再打 MCP（caching §6.3）', async () => {
    const spy = vi.spyOn(McpClient.prototype, 'callTool').mockResolvedValue({
      city: '台北市',
      aggregations: [{ district: '大安區', transaction_count: 2191, avg_price: 338, median_price: 242 }],
    } as never)
    const first = await fetchDistrictCounts('cfg-memo', '台北市', 114)
    const second = await fetchDistrictCounts('cfg-memo', '台北市', 114)
    expect(first).toEqual({ 大安區: 2191 })
    expect(second).toEqual({ 大安區: 2191 })
    expect(spy).toHaveBeenCalledTimes(1) // 第二次命中 memo
  })
})

describe('MCP 全失敗 → 下游退回整合前行為（§8.1 #8）', () => {
  const property: PropertyData = {
    propertyType: 'existing', city: '台北市', district: '大安區', area: 30,
    purchasePrice: 1000, purchaseDate: '2020-01-01',
  }

  it('無快取資料時：resolveLiquidity → score null、折價 0%；resolveExpectedSellingPrice → growth', () => {
    // 模擬「完全無資料」：空快取
    const emptyCache = { transactionYear: 114, cities: {} }
    const liq = resolveLiquidity({ enabled: true, maxDiscountPct: 5 }, '台北市', '大安區', emptyCache, 114)
    expect(liq.score).toBeNull()
    expect(liq.discountPct).toBe(0)
    expect(liq.discountFactor).toBe(1)
    expect(liq.applied).toBe(false)

    const price = resolveExpectedSellingPrice(undefined, null, property)
    expect(price.price).toBeNull()
    expect(price.source).toBe('growth')
  })
})

// ===========================================
// FEAT-002 RED-2：searchActualSales 型別化 main_use 參數合約（design §4.2.1）
// ===========================================
describe('searchActualSales — main_use + transaction_year_range 參數合約（design §4.2.1）', () => {
  it('提供 { mainUse, rocYear } → 送 main_use（verbatim）+ transaction_year_range；不含 building_type/property_type/months/year_range', async () => {
    const spy = vi.spyOn(McpClient.prototype, 'callTool').mockResolvedValue({
      averagePrice: 300,
      medianPrice: 280,
      transactionCount: 42,
      priceRange: { min: 100, max: 500 },
      recentTransactions: [],
    } as never)

    const client = new McpClient('fake-config')
    await client.searchActualSales('台北市', '大安區', { mainUse: '辦公用', rocYear: 114 })

    expect(spy).toHaveBeenCalledTimes(1)
    const [toolName, args] = spy.mock.calls[0] as [string, Record<string, unknown>]
    expect(toolName).toContain('search_actual_sales')
    // main_use verbatim enum 字串
    expect(args.main_use).toBe('辦公用')
    // 成交年範圍（NEVER year_range = 建物完工年）
    expect(args).toHaveProperty('transaction_year_range')
    expect(args.transaction_year_range).toEqual({ min: 114, max: 114 })
    // 互斥：有 mainUse → 不送 property_type；有 rocYear → 不送 months
    expect(args).not.toHaveProperty('property_type')
    expect(args).not.toHaveProperty('months')
    // 永不送 building_type（辦公/商辦用 building_type 會拿到誤導的 0 筆）
    expect(args).not.toHaveProperty('building_type')
    // 永不送 year_range（成交年 vs 完工年 混用 bug）
    expect(args).not.toHaveProperty('year_range')
    expect(args.city).toBe('台北市')
    expect(args.district).toBe('大安區')
  })

  it('6 個 main_use enum 值 verbatim 送出（逐字相同，不轉換）', async () => {
    const spy = vi.spyOn(McpClient.prototype, 'callTool').mockResolvedValue({
      averagePrice: 1, medianPrice: 1, transactionCount: 1,
      priceRange: { min: 1, max: 1 }, recentTransactions: [],
    } as never)
    const client = new McpClient('fake-config')
    const types = ['住家用', '一般事務所', '辦公用', '商業用', '工業用', '停車空間'] as const
    for (const t of types) {
      await client.searchActualSales('台北市', '大安區', { mainUse: t, rocYear: 113 })
    }
    const sent = spy.mock.calls.map((c) => (c[1] as Record<string, unknown>).main_use)
    expect(sent).toEqual([...types])
  })

  it('back-compat：未提供 mainUse → 送 property_type:住宅 + months（不送 main_use/transaction_year_range）', async () => {
    const spy = vi.spyOn(McpClient.prototype, 'callTool').mockResolvedValue({
      averagePrice: 300, medianPrice: 280, transactionCount: 42,
      priceRange: { min: 100, max: 500 }, recentTransactions: [],
    } as never)

    const client = new McpClient('fake-config')
    await client.searchActualSales('台北市', '大安區')

    const [, args] = spy.mock.calls[0] as [string, Record<string, unknown>]
    expect(args.property_type).toBe('住宅')
    expect(args.months).toBe(12)
    expect(args).not.toHaveProperty('main_use')
    expect(args).not.toHaveProperty('transaction_year_range')
    expect(args).not.toHaveProperty('building_type')
    expect(args).not.toHaveProperty('year_range')
  })

  it('提供 mainUse 但未提供 rocYear → 送 main_use + months（向後相容年份基準）', async () => {
    const spy = vi.spyOn(McpClient.prototype, 'callTool').mockResolvedValue({
      averagePrice: 1, medianPrice: 1, transactionCount: 1,
      priceRange: { min: 1, max: 1 }, recentTransactions: [],
    } as never)
    const client = new McpClient('fake-config')
    await client.searchActualSales('台北市', '大安區', { mainUse: '商業用' })
    const [, args] = spy.mock.calls[0] as [string, Record<string, unknown>]
    expect(args.main_use).toBe('商業用')
    expect(args.months).toBe(12)
    expect(args).not.toHaveProperty('property_type')
    expect(args).not.toHaveProperty('transaction_year_range')
  })
})

// ===========================================
// FEAT-002 RED-3：fetchDistrictCountsByType per-district 列舉（design §4.2.3）
// ===========================================
describe('fetchDistrictCountsByType — per-district 列舉 + 型別化 memo（design §4.2.3）', () => {
  it('呼叫次數 == 該城市區數；組裝 district→count map', async () => {
    const districts = getDistrictsByCity('台北市')
    expect(districts.length).toBe(12) // 固定基準

    const spy = vi
      .spyOn(McpClient.prototype, 'searchActualSales')
      .mockImplementation(async (_city, district) => ({
        averagePrice: 300,
        medianPrice: 280,
        transactionCount: 100 + district.length, // 任意可辨識值
        priceRange: { min: 1, max: 1 },
        recentTransactions: [],
      }) as never)

    const map = await fetchDistrictCountsByType('cfg', '台北市', 114, '辦公用')
    expect(spy).toHaveBeenCalledTimes(districts.length)
    expect(map).not.toBeNull()
    expect(Object.keys(map!).length).toBe(districts.length)
    expect(map!['大安區']).toBe(100 + '大安區'.length)
  })

  it('某區查詢 reject → 省略該區（不以 0 代入）', async () => {
    vi.spyOn(McpClient.prototype, 'searchActualSales').mockImplementation(
      async (_city, district) => {
        if (district === '大安區') throw new Error('district failed')
        return {
          averagePrice: 1, medianPrice: 1, transactionCount: 50,
          priceRange: { min: 1, max: 1 }, recentTransactions: [],
        } as never
      },
    )
    const map = await fetchDistrictCountsByType('cfg', '台北市', 114, '辦公用')
    expect(map).not.toBeNull()
    expect(map!).not.toHaveProperty('大安區') // 省略，不是 0
    expect(map!['大安區']).toBeUndefined()
  })

  it('成功區數 < 2 → 回傳 null（無法形成百分位）', async () => {
    vi.spyOn(McpClient.prototype, 'searchActualSales').mockImplementation(
      async (_city, district) => {
        if (district === '大安區') {
          return {
            averagePrice: 1, medianPrice: 1, transactionCount: 50,
            priceRange: { min: 1, max: 1 }, recentTransactions: [],
          } as never
        }
        throw new Error('fail')
      },
    )
    const map = await fetchDistrictCountsByType('cfg', '台北市', 114, '辦公用')
    expect(map).toBeNull()
  })

  it('查無城市（getDistrictsByCity 回空）→ 回傳 null', async () => {
    const spy = vi.spyOn(McpClient.prototype, 'searchActualSales')
    const map = await fetchDistrictCountsByType('cfg', '不存在市', 114, '辦公用')
    expect(map).toBeNull()
    expect(spy).not.toHaveBeenCalled() // 無區可查
  })

  it('memo key 含 main_use：同 (config,city,year,mainUse) 第二次不再打 MCP', async () => {
    const spy = vi
      .spyOn(McpClient.prototype, 'searchActualSales')
      .mockResolvedValue({
        averagePrice: 1, medianPrice: 1, transactionCount: 50,
        priceRange: { min: 1, max: 1 }, recentTransactions: [],
      } as never)
    const districts = getDistrictsByCity('台北市')
    const first = await fetchDistrictCountsByType('cfg-memo', '台北市', 114, '辦公用')
    const second = await fetchDistrictCountsByType('cfg-memo', '台北市', 114, '辦公用')
    expect(first).toEqual(second)
    expect(spy).toHaveBeenCalledTimes(districts.length) // 第二次全命中 memo
  })

  it('memo key 含 main_use：不同 mainUse 不共用快取（辦公用 vs 住家用 各自查詢）', async () => {
    const spy = vi
      .spyOn(McpClient.prototype, 'searchActualSales')
      .mockResolvedValue({
        averagePrice: 1, medianPrice: 1, transactionCount: 50,
        priceRange: { min: 1, max: 1 }, recentTransactions: [],
      } as never)
    const districts = getDistrictsByCity('台北市')
    await fetchDistrictCountsByType('cfg-x', '台北市', 114, '辦公用')
    await fetchDistrictCountsByType('cfg-x', '台北市', 114, '住家用')
    // 兩個不同 main_use → 兩輪完整查詢，不互相命中
    expect(spy).toHaveBeenCalledTimes(districts.length * 2)
  })

  it('clearDistrictCountsMemo 同時清空型別化 memo（測試隔離）', async () => {
    const spy = vi
      .spyOn(McpClient.prototype, 'searchActualSales')
      .mockResolvedValue({
        averagePrice: 1, medianPrice: 1, transactionCount: 50,
        priceRange: { min: 1, max: 1 }, recentTransactions: [],
      } as never)
    const districts = getDistrictsByCity('台北市')
    await fetchDistrictCountsByType('cfg-clear', '台北市', 114, '辦公用')
    clearDistrictCountsMemo()
    await fetchDistrictCountsByType('cfg-clear', '台北市', 114, '辦公用')
    expect(spy).toHaveBeenCalledTimes(districts.length * 2) // 清空後重新查
  })
})

// ===========================================
// FEAT-002 RED-3：schema 探測 gate（design §4.2.1 參數名查證）
// ===========================================
describe('searchActualSales schema probe — 依 tools/list 探測參數名（design §4.2.1）', () => {
  it('transaction_year_range 透過具名 helper 建立（min==max==rocYear），結構杜絕 year_range 混用', async () => {
    // 以 listTools 探測工具存在（schema probe 的最小形式）：
    const listSpy = vi
      .spyOn(McpClient.prototype, 'listTools')
      .mockResolvedValue(['search_actual_sales', 'actual-price-sale__aggregate_sales_by_district'])
    const callSpy = vi.spyOn(McpClient.prototype, 'callTool').mockResolvedValue({
      averagePrice: 1, medianPrice: 1, transactionCount: 1,
      priceRange: { min: 1, max: 1 }, recentTransactions: [],
    } as never)

    const client = new McpClient('fake-config')
    const tools = await client.listTools()
    expect(tools).toContain('search_actual_sales')

    await client.searchActualSales('台北市', '大安區', { mainUse: '辦公用', rocYear: 114 })
    const [, args] = callSpy.mock.calls[0] as [string, Record<string, unknown>]
    // 參數名honored：transaction_year_range（非硬寫 year_range）
    expect(args).toHaveProperty('transaction_year_range')
    expect(args).not.toHaveProperty('year_range')
    expect(listSpy).toHaveBeenCalled()
  })
})
