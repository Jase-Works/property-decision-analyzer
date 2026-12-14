/**
 * scorecard.ts — FEAT-003 OUTPUT layer 2「最小風險評分卡」純函數解析器
 *
 * 評分卡刻意極簡（決策 #5）：只有「流動性燈號」一項核心指標，
 * **不含** 資金彈性 / 房東心力（難以金錢化、已移除），**不含任何貨幣數字**。
 *
 * 流動性燈號依「同城各區成交件數百分位」三等分（決策 #4）：
 *   pctl = rank / max(cityDistrictN − 1, 1)  ──  ＝ resolveLiquidity 算出的 score
 *   red    ⟸ resolved.noSignal || pctl < 1/3
 *   yellow ⟸ 1/3 ≤ pctl < 2/3
 *   green  ⟸ pctl ≥ 2/3
 *
 * 關鍵（決策 #4 / design-review F-1）：燈號端**只讀** resolved.noSignal + pctl，
 * **絕不**從 score 的數值反推 uniform。uniform（全城件數相同）與「選定區為真·最高
 * 百分位」在 score 上皆為 1.0，二義不可分；唯一可靠判據是 resolveLiquidity 在
 * counts-in-scope 設定的 noSignal 旗標。折價算術完全與本模組無關（仍 fail-toward-no-penalty）。
 *
 * 純函數（pure）、確定性（deterministic）、不丟錯。ResultsPanel 只 render 本模組輸出，不自行運算。
 */

import type { LiquidityResolved } from '../types'

/** 燈號三值。 */
export type LiquidityLight = 'green' | 'yellow' | 'red'

// ===========================================
// 具名門檻常數（single source of truth；非魔術數字；決策 #4）
// ===========================================

/** green 下界：pctl ≥ 2/3（同城各區成交件數百分位前 1/3）。 */
export const LIQUIDITY_LIGHT_GREEN_MIN = 2 / 3

/** yellow 下界：pctl ≥ 1/3（中 1/3）；低於此且非 noSignal → red（後 1/3）。 */
export const LIQUIDITY_LIGHT_YELLOW_MIN = 1 / 3

/** 流動性評分卡輸出（無貨幣數字；僅燈號 + 百分位 + no-signal 旗標 + 文字標籤）。 */
export interface LiquidityScorecard {
  /** 三等分燈號（green/yellow/red）。 */
  light: LiquidityLight
  /** 使用的百分位（0..1）；noSignal / 無法算時為 null。 */
  pctl: number | null
  /** 是否資料不足（來自 resolved.noSignal，單一真實來源）。 */
  noSignal: boolean
  /** UI 文字標籤（無金額）：描述流動性相對位置或「資料不足」。 */
  label: string
}

/**
 * 核心：由 pctl + noSignal 算燈號（三等分 + noSignal 歸紅）。
 *
 * 規則（決策 #4）：
 *   noSignal === true           → red（uniform 二義 / 資料不足，一律保守歸紅）
 *   pctl === null               → red（score 無法算）
 *   pctl ≥ LIQUIDITY_LIGHT_GREEN_MIN (2/3)  → green
 *   pctl ≥ LIQUIDITY_LIGHT_YELLOW_MIN (1/3) → yellow
 *   否則                         → red
 *
 * 只讀這兩個入參，不觸碰折價 score 的任何其他推導（anti-ambiguity 契約）。
 */
export function computeLiquidityLight(
  pctl: number | null,
  noSignal: boolean,
): LiquidityLight {
  if (noSignal || pctl === null) return 'red'
  if (pctl >= LIQUIDITY_LIGHT_GREEN_MIN) return 'green'
  if (pctl >= LIQUIDITY_LIGHT_YELLOW_MIN) return 'yellow'
  return 'red'
}

/** 燈號 → 無金額的文字標籤（UI 用；決策 #5：不含任何貨幣數字）。 */
function labelFor(light: LiquidityLight, noSignal: boolean): string {
  if (noSignal) return '資料不足（同城可比區數過少或件數無差異），保守視為脫手風險偏高'
  switch (light) {
    case 'green':
      return '流動性相對高（同城成交件數百分位前段）：預期較易脫手'
    case 'yellow':
      return '流動性中等（同城成交件數百分位中段）：脫手速度普通'
    case 'red':
      return '流動性相對低（同城成交件數百分位後段）：變現時間／折價風險較高'
  }
}

/**
 * 由 LiquidityResolved 解析評分卡（決策 #4 / #5）。
 *
 * pctl 直接採 resolved.score（＝ rank / max(cityDistrictN − 1, 1)）；noSignal 直接採
 * resolved.noSignal（resolveLiquidity 在 counts-in-scope 設定的單一真實旗標）。
 * 燈號只由 computeLiquidityLight(pctl, noSignal) 決定，不再觸碰 discountPct / score 以外欄位。
 */
export function resolveLiquidityScorecard(
  resolved: LiquidityResolved,
): LiquidityScorecard {
  const pctl = resolved.score
  const noSignal = resolved.noSignal
  const light = computeLiquidityLight(pctl, noSignal)
  return {
    light,
    pctl,
    noSignal,
    label: labelFor(light, noSignal),
  }
}
