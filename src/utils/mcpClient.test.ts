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
  clearDistrictCountsMemo,
} from './mcpClient'
import { resolveLiquidity, resolveExpectedSellingPrice } from './liquidity'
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
