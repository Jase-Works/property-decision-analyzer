/**
 * FUNRAISE MCP 客戶端
 * 封裝與 FUNRAISE MCP 的通訊，取得實價登錄和租金行情資料
 * 
 * 注意：在瀏覽器環境中，直接呼叫 MCP 會遇到 CORS 限制，
 * 因此會透過 /api/mcp-proxy 進行代理。
 */

import type { MarketData, HouseUseType } from '../types';
import { rocToTransactionYearRange } from './liquidity';
import { getDistrictsByCity } from '../data/taiwan-cities';

// ===========================================
// YoY 假設常數（ASSUMPTION, not real YoY data）
// ===========================================
//
// ⚠️ 以下兩個值是「假設的占位值」（hardcoded placeholders / ASSUMPTION），
// 不是從實價登錄歷史資料計算出來的真實年增率（NOT real YoY data）。
// 它們會被填入 MarketData.priceYoYChange / rentYoYChange，再被 UI 當作
// 「市場 YoY」顯示並用來預帶情境成長率。因此 UI 必須清楚標示為「假設值」，
// 以免被誤認為真實市場數據（對應 audit §4.20 與使用者「設定值沒有重新帶入」疑慮）。
// TODO: 實際應查詢去年同期資料來計算真實 YoY，再移除這些假設常數。

/** 假設的房價年增率（%）—— 占位值，非真實 YoY 資料。 */
export const ASSUMED_PRICE_YOY = 2.5;

/** 假設的租金年增率（%）—— 占位值，非真實 YoY 資料。 */
export const ASSUMED_RENT_YOY = 1.5;

/**
 * 取得 YoY 假設值（純函數，便於測試）。
 *
 * 回傳的是「假設值」而非真實市場 YoY；呼叫端若要顯示，應標註為假設值。
 */
export function getAssumedYoY(): { priceYoY: number; rentYoY: number } {
  return { priceYoY: ASSUMED_PRICE_YOY, rentYoY: ASSUMED_RENT_YOY };
}

// MCP 回應格式
interface McpResponse<T = unknown> {
  jsonrpc: '2.0';
  id: number;
  result?: T;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

// FUNRAISE 實價登錄查詢結果
interface ActualSalesResult {
  averagePrice: number;      // 平均單價（萬/坪）
  medianPrice: number;       // 中位數單價
  transactionCount: number;  // 成交筆數
  priceRange: {
    min: number;
    max: number;
  };
  recentTransactions: Array<{
    date: string;
    price: number;
    area: number;
    unitPrice: number;
  }>;
}

// FUNRAISE 租金行情查詢結果
interface ActualRentalsResult {
  averageRent: number;       // 平均月租金
  medianRent: number;        // 中位數月租金
  rentPerPing: number;       // 每坪租金
  listingCount: number;      // 物件數量
  rentRange: {
    min: number;
    max: number;
  };
}

// FUNRAISE 全城各區成交聚合結果（design §6.2）
interface AggregateSalesByDistrictResult {
  city: string;
  aggregations: Array<{
    district: string;
    transaction_count: number;  // 該區成交件數（流動性指標），非移轉棟數
    avg_price: number;          // 元（whole-transaction）
    median_price: number;       // 元（whole-transaction）
  }>;
}

/**
 * 判斷是否在瀏覽器環境
 */
function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

/**
 * 取得 API base URL
 * - 開發環境：使用本地 dev-proxy server (port 3001)
 * - 生產環境：使用 Vercel Edge Function proxy
 */
function getApiBaseUrl(): string {
  if (isBrowser()) {
    // 開發環境用本地 proxy，生產環境用相對路徑
    if (import.meta.env.DEV) {
      return 'http://localhost:3001/api/mcp-proxy';
    }
    return '/api/mcp-proxy';
  }
  // Server 環境：可以直接呼叫
  return '';
}

/**
 * MCP 客戶端類別
 */
export class McpClient {
  private configId: string;

  constructor(configId: string) {
    this.configId = configId;
  }

  /**
   * 發送 MCP 請求（透過 proxy）
   */
  private async sendRequest<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const apiUrl = getApiBaseUrl();
    
    if (apiUrl) {
      // 使用 proxy
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          configId: this.configId,
          method,
          params,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `HTTP ${response.status}: ${response.statusText}`);
      }

      const data: McpResponse<T> = await response.json();

      if (data.error) {
        throw new Error(`MCP Error ${data.error.code}: ${data.error.message}`);
      }

      if (!data.result) {
        throw new Error('Empty result from MCP');
      }

      return data.result;
    } else {
      // 直接呼叫（Server 環境）
      const mcpUrl = `https://connector.mcp.funraise.ai/c/${this.configId}/mcp`;
      const response = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method,
          params,
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data: McpResponse<T> = await response.json();

      if (data.error) {
        throw new Error(`MCP Error ${data.error.code}: ${data.error.message}`);
      }

      if (!data.result) {
        throw new Error('Empty result from MCP');
      }

      return data.result;
    }
  }

  /**
   * 列出可用的工具
   */
  async listTools(): Promise<string[]> {
    const result = await this.sendRequest<{ tools: Array<{ name: string }> }>('tools/list', {});
    return result.tools.map((t) => t.name);
  }

  /**
   * 呼叫工具
   */
  async callTool<T>(toolName: string, args: Record<string, unknown>): Promise<T> {
    return this.sendRequest<T>('tools/call', {
      name: toolName,
      arguments: args,
    });
  }

  /**
   * 查詢實價登錄資料（D3/D5：擴充既有方法，支援型別化 main_use 與成交年範圍）。
   *
   * Arg 組裝規則（design §4.2.1，鎖定）：
   *   - WHEN options.mainUse 有值 → 送 `main_use: <value>`（verbatim enum 字串），
   *     且**省略 property_type**（兩者互斥，避免工具端以 property_type 蓋過 main_use）。
   *     WHEN 未提供 → 維持既有 `property_type: options.propertyType ?? '住宅'`（向後相容）。
   *   - WHEN options.rocYear 有值 → 送 `transaction_year_range: rocToTransactionYearRange(rocYear)`，
   *     且**省略 months**（成交年範圍優先；避免成交年 vs 月數雙重篩選的年份基準不明 bug）。
   *     WHEN 未提供 → 維持既有 `months: options.months ?? 12`（向後相容）。
   *   - **一律不送 building_type / year_range**（辦公/商辦用 building_type 會拿到誤導的 0 筆；
   *     year_range=建物完工年會造成 audit 的 2.7× 混用 bug）。
   */
  async searchActualSales(
    city: string,
    district: string,
    options?: {
      mainUse?: HouseUseType;   // D3/D5：提供時以 main_use 驅動，省略 property_type
      propertyType?: string;    // 既有：僅在未提供 mainUse 時沿用（預設 '住宅'）
      minArea?: number;
      maxArea?: number;
      months?: number;
      rocYear?: number;         // 提供時改用 transaction_year_range，省略 months
    }
  ): Promise<ActualSalesResult> {
    const args: Record<string, unknown> = {
      city,
      district,
      min_area: options?.minArea,
      max_area: options?.maxArea,
    };

    // 類型維度：mainUse 與 property_type 互斥（main_use 優先）
    if (options?.mainUse) {
      args.main_use = options.mainUse; // verbatim enum → main_use 字串
    } else {
      args.property_type = options?.propertyType || '住宅';
    }

    // 年份基準：rocYear（成交年範圍）與 months 互斥（transaction_year_range 優先）
    if (options?.rocYear !== undefined) {
      args.transaction_year_range = rocToTransactionYearRange(options.rocYear);
    } else {
      args.months = options?.months || 12;
    }

    return this.callTool<ActualSalesResult>('search_actual_sales', args);
  }

  /**
   * 查詢租金行情
   */
  async searchActualRentals(
    city: string,
    district: string,
    options?: {
      propertyType?: string;
      minArea?: number;
      maxArea?: number;
    }
  ): Promise<ActualRentalsResult> {
    return this.callTool<ActualRentalsResult>('search_actual_rentals', {
      city,
      district,
      property_type: options?.propertyType || '住宅',
      min_area: options?.minArea,
      max_area: options?.maxArea,
    });
  }

  /**
   * 查詢全城各區成交聚合（design §6.2）。
   *
   * ⚠️ 件數必須以「成交年範圍」(transaction_year_range) 查詢——何時「售出／成交」，
   * 絕不可用 year_range（建物完工年）。透過具名 helper rocToTransactionYearRange
   * 建立範圍，從結構上杜絕 audit 曾出現的 2.7× 混用 bug。
   */
  async aggregateSalesByDistrict(
    city: string,
    rocYear: number
  ): Promise<AggregateSalesByDistrictResult> {
    return this.callTool<AggregateSalesByDistrictResult>(
      'actual-price-sale__aggregate_sales_by_district',
      {
        city,
        // 具名 helper：counts 永遠用 transaction_year_range，NEVER year_range
        transaction_year_range: rocToTransactionYearRange(rocYear),
      }
    );
  }
}

/**
 * 以既有 client 查詢全城各區成交聚合（薄 wrapper，便於測試注入 mock client）。
 *
 * design §6.2：回傳形狀 { city, aggregations: [{ district, transaction_count, … }] }。
 * 件數一律透過 transaction_year_range（當 sold），NEVER year_range。
 */
export async function aggregateSalesByDistrict(
  client: McpClient,
  city: string,
  rocYear: number
): Promise<AggregateSalesByDistrictResult> {
  return client.aggregateSalesByDistrict(city, rocYear);
}

/**
 * 全城件數的 in-memory memo（design §6.3）。
 *
 * memo key = `${configId}|${city}|${rocYear}`：以 config/city/year 當 sourceTag，
 * 保證不同 config（＝不同 live refresh 來源）或不同年份不會互相污染，避免對同一
 * city/year 服務到過時的表。只快取「成功」結果；失敗（null）不快取，以便下次重試。
 */
const districtCountsMemo = new Map<string, Record<string, number>>();

/**
 * 型別化（by main_use）全城件數 memo（design §4.2.3 第 5 點）。
 *
 * memo key = `${configId}|${city}|${rocYear}|${mainUse}`：key 擴充 main_use，
 * 避免跨類型污染（AC-006.6）——「辦公用」與「住家用」不共用快取。只快取成功結果。
 */
const districtCountsByTypeMemo = new Map<string, Record<string, number>>();

/** 測試用：清空所有件數 memo（含型別化；避免跨測試互相干擾）。 */
export function clearDistrictCountsMemo(): void {
  districtCountsMemo.clear();
  districtCountsByTypeMemo.clear();
}

/** 有界併發批次大小（design §4.2.3 第 3 點：一次至多 5 區，避免打爆 proxy）。 */
const DISTRICT_QUERY_CHUNK = 5;

/**
 * 取得全城各區「該 main_use 的成交件數」map（district → transaction_count），供型別化流動性排名（design §4.2.3，D5 核心）。
 *
 * 行為鎖定：
 *   1. 區清單來源：getDistrictsByCity(city)；查無城市 → [] → 回傳 null。
 *   2. 逐區查詢 searchActualSales(city, d, { mainUse, rocYear })（內部送 main_use + transaction_year_range）。
 *   3. 有界併發（≤5 區一批，Promise.allSettled），**呼叫次數 == 區數**；強依賴 memo。
 *   4. 件數年份一律 transaction_year_range（具名 helper），NEVER year_range。
 *   5. memo key 含 main_use（避免跨類型污染）；只快取成功結果。
 *   6. 某區失敗 → 省略該區（不以 0 代入，0 會壓低百分位）。
 *   7. 成功區數 < 2 → 回傳 null（無法形成有意義百分位），呼叫端 fallback 不分類型件數。
 *   8. 任何例外一律收斂為 null、不丟錯、不 block UI（graceful，沿用 fetchDistrictCounts pattern）。
 */
export async function fetchDistrictCountsByType(
  configId: string,
  city: string,
  rocYear: number,
  mainUse: HouseUseType
): Promise<Record<string, number> | null> {
  const memoKey = `${configId}|${city}|${rocYear}|${mainUse}`;
  const cached = districtCountsByTypeMemo.get(memoKey);
  if (cached) return cached;

  try {
    const districts = getDistrictsByCity(city);
    if (districts.length === 0) return null; // 查無城市 → fallback

    const client = new McpClient(configId);
    const counts: Record<string, number> = {};

    // 有界併發：每批至多 DISTRICT_QUERY_CHUNK 區，逐區查詢；失敗省略該區（不以 0 代入）
    for (let i = 0; i < districts.length; i += DISTRICT_QUERY_CHUNK) {
      const chunk = districts.slice(i, i + DISTRICT_QUERY_CHUNK);
      const settled = await Promise.allSettled(
        chunk.map((d) => client.searchActualSales(city, d, { mainUse, rocYear }))
      );
      settled.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          counts[chunk[idx]] = res.value.transactionCount;
        }
        // rejected → 省略該區（NOT 0）
      });
    }

    // 成功區數 < 2 → 無法形成百分位 → null（呼叫端回退不分類型）
    if (Object.keys(counts).length < 2) return null;

    districtCountsByTypeMemo.set(memoKey, counts); // 只快取成功結果
    return counts;
  } catch {
    // 任何例外一律 null（graceful）——不丟錯、不 block UI；不快取失敗
    return null;
  }
}

/**
 * 取得全城各區「成交件數」map（district → transaction_count），供流動性排名使用。
 *
 * Graceful degradation（design §6.3）：任何失敗（網路、MCP 錯誤）一律回傳 null，
 * 不丟錯——下游 resolver 會退回靜態快取或整合前行為，MCP 緩慢／不可用成為 non-event。
 * 成功結果以 (configId, city, rocYear) 為 key memoize，避免每次 keystroke 重新計算。
 */
export async function fetchDistrictCounts(
  configId: string,
  city: string,
  rocYear: number
): Promise<Record<string, number> | null> {
  const memoKey = `${configId}|${city}|${rocYear}`;
  const cached = districtCountsMemo.get(memoKey);
  if (cached) return cached;

  try {
    const client = new McpClient(configId);
    const result = await client.aggregateSalesByDistrict(city, rocYear);
    const counts: Record<string, number> = {};
    for (const agg of result.aggregations ?? []) {
      counts[agg.district] = agg.transaction_count;
    }
    districtCountsMemo.set(memoKey, counts); // 只快取成功結果
    return counts;
  } catch {
    // 失敗一律 null（graceful）——絕不讓 MCP 問題 crash 或 block UI；不快取失敗
    return null;
  }
}

/**
 * 從 FUNRAISE MCP 取得市場資料
 */
export async function fetchMarketData(
  configId: string,
  city: string,
  district: string,
  area?: number
): Promise<MarketData> {
  const client = new McpClient(configId);

  // 根據面積設定查詢範圍
  const areaOptions = area
    ? {
        minArea: Math.max(1, area - 10),
        maxArea: area + 10,
      }
    : undefined;

  // 並行查詢實價登錄和租金行情
  const [salesData, rentalData] = await Promise.all([
    client.searchActualSales(city, district, areaOptions).catch(() => null),
    client.searchActualRentals(city, district, areaOptions).catch(() => null),
  ]);

  // 如果兩者都失敗，拋出錯誤
  if (!salesData && !rentalData) {
    throw new Error('無法取得市場資料，請確認 MCP 設定是否正確');
  }

  // 年增率：目前使用「假設常數」，非真實歷史比較（見檔頭 ASSUMED_* 說明）。
  // TODO: 實際應該查詢去年同期資料來計算真實 YoY。
  const { priceYoY: estimatedPriceYoY, rentYoY: estimatedRentYoY } = getAssumedYoY();

  // 計算毛租金報酬率
  const averagePrice = salesData?.averagePrice || 0;
  const averageRent = rentalData?.averageRent || 0;
  const grossYield = averagePrice > 0 && averageRent > 0
    ? (averageRent * 12) / (averagePrice * (area || 30) * 10000) * 100
    : 2.5; // 預設 2.5%

  return {
    city,
    district,
    averagePrice: salesData?.averagePrice || 0,
    priceYoYChange: estimatedPriceYoY,
    averageRent: rentalData?.averageRent || 0,
    rentYoYChange: estimatedRentYoY,
    transactionVolume: salesData?.transactionCount || 0,
    volumeYoYChange: 0,
    grossYield,
    lastUpdated: new Date().toISOString(),
    dataSource: 'FUNRAISE MCP',
  };
}

/**
 * 測試 MCP 連線
 */
export async function testMcpConnection(configId: string): Promise<boolean> {
  try {
    const client = new McpClient(configId);
    const tools = await client.listTools();
    return tools.length > 0;
  } catch {
    return false;
  }
}
