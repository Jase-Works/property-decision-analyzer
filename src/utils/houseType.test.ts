/**
 * houseType.ts 單元測試 (Vitest) — D3 房屋類型資料模型（design §4.1 / requirements AC-004.1、AC-004.6）
 *
 * 鎖定 6 類 main_use 皆存在、各有非空定義、beta/自用旗標正確。
 * 這些是純資料常數，無 MCP，不需 mock。
 */

import { describe, it, expect } from 'vitest'
import { HOUSE_TYPE_PROFILES, HOUSE_USE_TYPES } from './houseType'
import type { HouseUseType } from '../types'

describe('HOUSE_TYPE_PROFILES — D3 6 類 main_use（design §4.1 / AC-004.1）', () => {
  const EXPECTED: HouseUseType[] = [
    '住家用',
    '一般事務所',
    '辦公用',
    '商業用',
    '工業用',
    '停車空間',
  ]

  it('6 類 main_use 全部存在（verbatim enum 值）', () => {
    for (const t of EXPECTED) {
      expect(HOUSE_TYPE_PROFILES[t]).toBeDefined()
      expect(HOUSE_TYPE_PROFILES[t].type).toBe(t)
    }
    // HOUSE_USE_TYPES 列舉陣列與 profiles key 一致
    expect(HOUSE_USE_TYPES).toEqual(EXPECTED)
    expect(Object.keys(HOUSE_TYPE_PROFILES)).toHaveLength(6)
  })

  it('每一類都有非空定義（UI 顯示用）', () => {
    for (const t of EXPECTED) {
      expect(typeof HOUSE_TYPE_PROFILES[t].definition).toBe('string')
      expect(HOUSE_TYPE_PROFILES[t].definition.trim().length).toBeGreaterThan(0)
    }
  })

  it('isBeta：工業用 & 停車空間 = true，其餘 = false（AC-004.6）', () => {
    expect(HOUSE_TYPE_PROFILES['工業用'].isBeta).toBe(true)
    expect(HOUSE_TYPE_PROFILES['停車空間'].isBeta).toBe(true)
    expect(HOUSE_TYPE_PROFILES['住家用'].isBeta).toBe(false)
    expect(HOUSE_TYPE_PROFILES['一般事務所'].isBeta).toBe(false)
    expect(HOUSE_TYPE_PROFILES['辦公用'].isBeta).toBe(false)
    expect(HOUSE_TYPE_PROFILES['商業用'].isBeta).toBe(false)
  })

  it('isSelfUseOnly：住家用 & 一般事務所 = true，其餘 = false（供 D2 方案適用性）', () => {
    expect(HOUSE_TYPE_PROFILES['住家用'].isSelfUseOnly).toBe(true)
    expect(HOUSE_TYPE_PROFILES['一般事務所'].isSelfUseOnly).toBe(true)
    expect(HOUSE_TYPE_PROFILES['辦公用'].isSelfUseOnly).toBe(false)
    expect(HOUSE_TYPE_PROFILES['商業用'].isSelfUseOnly).toBe(false)
    expect(HOUSE_TYPE_PROFILES['工業用'].isSelfUseOnly).toBe(false)
    expect(HOUSE_TYPE_PROFILES['停車空間'].isSelfUseOnly).toBe(false)
  })
})
