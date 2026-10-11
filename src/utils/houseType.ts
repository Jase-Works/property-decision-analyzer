/**
 * houseType.ts — 房屋使用類型（D3，design §4.1）資料模型（純常數，無副作用）
 *
 * 6 類 main_use 的定義／beta／自用旗標 single source of truth（requirements AC-004.1、AC-004.6）。
 *   - definition：UI 顯示的中文定義，逐字取自 requirements AC-004.1 表格。
 *   - isBeta：工業用 / 停車空間 = true（「beta — 資料較少，僅供參考」）。
 *   - isSelfUseOnly：住家用 / 一般事務所 = true（一般視為自用住宅，供 D2 貸款方案適用性判定）。
 *
 * HouseUseType 的 6 個 enum 值即送往 FUNRAISE 工具的 `main_use` 字串（verbatim，不轉換）。
 */

import type { HouseUseType, HouseTypeProfile } from '../types'

/** 6 類 main_use 的列舉順序（UI 下拉與測試基準用；verbatim enum 值）。 */
export const HOUSE_USE_TYPES: HouseUseType[] = [
  '住家用',
  '一般事務所',
  '辦公用',
  '商業用',
  '工業用',
  '停車空間',
]

/**
 * 房屋類型 profile 表（design §4.1 / requirements AC-004.1）。
 *
 * 定義文字逐字對應 requirements AC-004.1 表格；beta/自用旗標依 AC-004.6 與 §4.1。
 */
export const HOUSE_TYPE_PROFILES: Record<HouseUseType, HouseTypeProfile> = {
  住家用: {
    type: '住家用',
    definition: '供日常居住的一般住宅（公寓、電梯大樓、透天等自用／出租住宅）。',
    isBeta: false,
    isSelfUseOnly: true,
  },
  一般事務所: {
    type: '一般事務所',
    definition:
      '小型辦公用途，常登記於住宅大樓內（SOHO／工作室型），兼具居住與辦公彈性。',
    isBeta: false,
    isSelfUseOnly: true,
  },
  辦公用: {
    type: '辦公用',
    definition: '正式辦公／商辦大樓之辦公空間，純商業辦公使用。',
    isBeta: false,
    isSelfUseOnly: false,
  },
  商業用: {
    type: '商業用',
    definition: '店面／營業場所（零售、餐飲、服務業之營業用不動產）。',
    isBeta: false,
    isSelfUseOnly: false,
  },
  工業用: {
    type: '工業用',
    definition: '廠房／工業用地上之建物（生產、倉儲、工業使用）。',
    isBeta: true,
    isSelfUseOnly: false,
  },
  停車空間: {
    type: '停車空間',
    definition: '車位（法定、增設或獎勵停車位），單獨或附隨主建物交易。',
    isBeta: true,
    isSelfUseOnly: false,
  },
}
