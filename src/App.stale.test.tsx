// @vitest-environment jsdom
/**
 * App.stale.test.tsx — FR-FIX-2 結果過期（stale）狀態（FEAT-004 D-FIXES）
 *
 * 問題（FR-FIX-2）：結果卡渲染後，使用者改動任一引擎輸入（持有年數、LTV、原始銀行貸款…）但未重新「開始
 *   分析」時，表單顯示的貸款基準與結果卡的貸款基準會不一致，使用者卻看不出結果已過期。修正：App 追蹤
 *   resultIsStale，任一引擎輸入在結果已存在後變更即標記過期，於結果區顯示「輸入已變更，請重新分析」
 *   橫幅；按「開始分析」重算後清除。保證「表單貸款基準」與「結果卡貸款基準」永不在無提示下同時不一致。
 *
 * MCP 一律 spy mock（NO live FUNRAISE）。
 *
 * 斷言：
 *   T-ST1 首次分析後無 stale 橫幅；改動引擎輸入（持有年數）→ 出現 result-stale-banner（含「請重新分析」）；
 *          再按開始分析 → 橫幅消失（結果已與輸入同步）。
 *   T-ST2 改動貸款基準（原始銀行貸款 L0）→ 結果過期橫幅出現（表單 L0 與結果卡 L0 不一致時必有提示）；
 *          重算後橫幅消失。
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import App from './App'
import { McpClient, clearDistrictCountsMemo } from './utils/mcpClient'

const CONFIG_ID = 'test-config'

/** 安裝一個最小 MCP spy：任何工具呼叫皆失敗 → 回退靜態快取（信義區在快取 → 市場價確定）。 */
function installMcpFailSpy() {
  vi.spyOn(McpClient.prototype, 'callTool').mockImplementation(async () => {
    throw new Error('no live mcp')
  })
}

function setByLabel(labelText: string, value: string) {
  const label = Array.from(document.querySelectorAll('label')).find((el) =>
    (el.textContent ?? '').trim().startsWith(labelText),
  )
  if (!label) throw new Error(`no label for ${labelText}`)
  const container = label.closest('div')
  if (!container) throw new Error(`no container for ${labelText}`)
  const input = container.querySelector('input')
  if (!input) throw new Error(`no input for ${labelText}`)
  fireEvent.change(input, { target: { value } })
}

function fillTaipeiXinyi() {
  const citySelect = document.querySelector('select') as HTMLSelectElement
  fireEvent.change(citySelect, { target: { value: '台北市' } })
  const selects = document.querySelectorAll('select')
  fireEvent.change(selects[1], { target: { value: '信義區' } })
  setByLabel('建坪', '30')
  setByLabel('購入總價', '1500')
  const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement
  fireEvent.change(dateInput, { target: { value: '2020-01-01' } })
}

function clickCalculate() {
  fireEvent.click(screen.getByRole('button', { name: '開始分析' }))
}

/**
 * 等待 App 的 async 自動預帶（市場資料 300ms + 型別化流動性 effect）settle，再做首次分析，
 * 避免「分析後 async 預帶才落地」被 FR-FIX-2 正確地判為輸入變更（那是真實且正確的行為，
 * 但會干擾「首次分析後應無過期橫幅」的斷言）。對齊真實使用：使用者填完、待預帶穩定後才按分析。
 */
async function settleAutofill() {
  // 市場資料 hook 有 ~300ms 延遲 + 自動帶預設；多等一點讓 scenario/liquidity 預帶全部落地。
  await new Promise((r) => setTimeout(r, 600))
}

beforeEach(() => {
  localStorage.setItem('funraise_mcp_config_id', CONFIG_ID)
  installMcpFailSpy()
})

afterEach(() => {
  clearDistrictCountsMemo()
  vi.restoreAllMocks()
  cleanup()
  localStorage.clear()
})

describe('App 結果過期（stale）狀態（FR-FIX-2）', () => {
  it('T-ST1 改動持有年數 → 出現「請重新分析」橫幅；重算後消失', async () => {
    render(<App />)
    fillTaipeiXinyi()
    await settleAutofill()

    clickCalculate()
    await waitFor(() => expect(screen.getByTestId('sellnow-endwealth')).toBeTruthy())
    // 首次分析後無過期橫幅。
    await waitFor(() => expect(screen.queryByTestId('result-stale-banner')).toBeNull())

    // 改動引擎輸入（持有年數）→ 結果過期。
    setByLabel('持有年數', '7')
    await waitFor(() => {
      const banner = screen.getByTestId('result-stale-banner')
      expect(banner).toBeTruthy()
      expect(banner.textContent ?? '').toContain('請重新分析')
    })

    // 重新分析 → 橫幅消失。
    clickCalculate()
    await waitFor(() => expect(screen.queryByTestId('result-stale-banner')).toBeNull())
  })

  it('T-ST2 改動原始銀行貸款 L0（貸款基準）→ 過期橫幅出現；重算後消失', async () => {
    render(<App />)
    fillTaipeiXinyi()
    await settleAutofill()

    clickCalculate()
    await waitFor(() => expect(screen.getByTestId('sellnow-endwealth')).toBeTruthy())
    await waitFor(() => expect(screen.queryByTestId('result-stale-banner')).toBeNull())

    // 改動貸款基準（原始銀行貸款 L0）→ 表單 L0 與結果卡 L0 不一致 → 必須有過期提示。
    const l0 = screen.getByTestId('loan-original-bank-loan-input') as HTMLInputElement
    fireEvent.change(l0, { target: { value: '500' } })
    await waitFor(() => {
      expect(screen.getByTestId('result-stale-banner')).toBeTruthy()
    })

    clickCalculate()
    await waitFor(() => expect(screen.queryByTestId('result-stale-banner')).toBeNull())
  })
})
