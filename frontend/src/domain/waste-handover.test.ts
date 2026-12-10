// @ts-nocheck
/**
 * 废液容器领取/处置与交接视图的领域测试
 *
 * 覆盖：
 * - 累积量只统计未处置容器，已处置的出量不再重复计入
 * - 影响范围只指本次超量涉及的容器，不把 330 笔历史交接算进去
 * - 已撤回的交班不能变成新的接收人
 * - 处置成功才完成待办、且实际处置只写入一次
 * - 移交本班 / 保留上一班办结两种安排
 * - 旧项目失效原因可核对
 */

import { beforeEach, describe, expect, it } from 'vitest'

import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  ARRANGEMENT,
  CLAIM_STATUS,
  claimContainer,
  claimsForContainer,
  containerBoard,
  disposalPermission,
  holdClaimForPrevious,
  invalidateContainer,
  overflowWarning,
  pendingContainers,
  registerDisposal,
  transferClaim,
  untreatedContainers,
  untreatedTotal,
} from './waste-handover'
import { checkWasteOverflow, runAllChecks } from './cross-module'

function row(overrides: Record<string, unknown>): EntryRow {
  return {
    id: overrides.id ?? 1,
    status: overrides.status ?? '已确认',
    pending: overrides.pending ?? false,
    abnormal: overrides.abnormal ?? false,
    ...overrides,
  } as EntryRow
}

function handover(id: number, status: string, successor: string): EntryRow {
  return row({
    id,
    status,
    pending: status !== '已确认',
    '交班人员': '交班人',
    '接班人员': successor,
    '待检样品': `样品-${id}`,
    '登记编号': `HAND-${id}`,
  })
}

function waste(id: number, containerNo: string, volume: string): EntryRow {
  return row({
    id,
    '废液类别': '酸性废液',
    '产生量': volume,
    '处置方式': '待处置',
    '登记编号': containerNo,
  })
}

function setupHistory() {
  const history: EntryRow[] = []
  for (let i = 1; i <= 330; i += 1) {
    // 329/330 是当前有效的两次交接；其余按周期混入已撤回的旧交班
    const status = i >= 330 ? '已确认' : i === 329 ? '已确认' : i % 7 === 0 ? '已撤回' : '草稿'
    history.push(handover(i, status, i >= 330 ? '本班接班人' : i === 329 ? '上一班接班人' : `接班员-${i}`))
  }
  saveRows('handover', history)
}

beforeEach(() => {
  setupHistory()
  saveRows('wasteClaims', [])
  saveRows('waste', [
    waste(1, 'W-1', '260'),
    waste(2, 'W-2', '250'),
    waste(3, 'W-3', '260'),
  ])
})

describe('累积量与影响范围', () => {
  it('累加未处置容器，超出 500 时给出按容器的警示', () => {
    const warning = overflowWarning()
    expect(warning).not.toBeNull()
    expect(warning!.total).toBe(770)
    expect(warning!.items.map((item) => item.containerNo)).toEqual(['W-1', 'W-2', 'W-3'])
  })

  it('已处置的容器不计入累积量，也不再出现在超量项目里', () => {
    const first = claimContainer('W-1', 330)
    expect(first.ok).toBe(true)
    const disposed = registerDisposal('W-1', '本班接班人', '危废暂存间 A-01', true)
    expect(disposed.ok).toBe(true)

    expect(untreatedTotal()).toBe(510)
    const warning = overflowWarning()
    expect(warning!.items.map((item) => item.containerNo)).toEqual(['W-2', 'W-3'])
    expect(warning!.detail).not.toContain('W-1')
  })

  it('检查的影响范围只包含本次超量容器，不含历史交接', () => {
    const checks = checkWasteOverflow()
    expect(checks).toHaveLength(1)
    expect(checks[0].affectedRowIds.sort()).toEqual([1, 2, 3])
    // 影响范围落在本次超量的废液容器上，而不是历史交接记录
    expect(checks[0].targetModule).toBe('waste')
  })

  it('W-1 处置后 W-2 仍越线时仍产生警示', () => {
    claimContainer('W-1', 330)
    registerDisposal('W-1', '本班接班人', 'A-01', true)
    const checks = checkWasteOverflow()
    expect(checks).toHaveLength(1)
    expect(checks[0].summary).toContain('510')
    expect(checks[0].affectedRowIds.sort()).toEqual([2, 3])
  })
})

describe('按容器领取', () => {
  it('接班人从当前已确认交接领取容器，记录实际领取人', () => {
    const result = claimContainer('W-2', 330)
    expect(result.ok).toBe(true)
    expect(result.message).toContain('本班接班人')
    const claim = claimsForContainer('W-2')[0]
    expect(claim['领取人']).toBe('本班接班人')
    expect(claim['交接编号']).toBe(330)
    expect(claim.status).toBe(CLAIM_STATUS.claimed)
  })

  it('已撤回的旧交班不能成为新的接收人', () => {
    const withdrawn = 7 // 7 % 7 === 0 -> 已撤回
    const result = claimContainer('W-3', withdrawn)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('已撤回')
    expect(claimsForContainer('W-3')).toHaveLength(0)
  })

  it('同一容器不能重复领取', () => {
    expect(claimContainer('W-2', 330).ok).toBe(true)
    const again = claimContainer('W-2', 330)
    expect(again.ok).toBe(false)
    expect(again.message).toContain('不能重复领取')
  })

  it('被标记失效的领取不能再被登记处置', () => {
    const claim = claimContainer('W-2', 330)
    expect(claim.ok).toBe(true)
    const invalid = invalidateContainer('W-2', '上一班未交付本班')
    expect(invalid.ok).toBe(true)
    const dispose = registerDisposal('W-2', '本班接班人', 'A-02', true)
    expect(dispose.ok).toBe(false)
    expect(dispose.message).toContain('失效')
  })

  it('撤回原交接后已有领取自动失效，不能办理第二次', () => {
    expect(claimContainer('W-2', 330).ok).toBe(true)
    const history = listRows('handover')
    history[329] = { ...history[329], status: '已撤回' }
    saveRows('handover', history)
    const dispose = registerDisposal('W-2', '本班接班人', 'A-02', true)
    expect(dispose.ok).toBe(false)
    expect(dispose.message).toContain('失效')
    expect(untreatedTotal()).toBe(770)
  })
})

describe('登记去向与处置完成', () => {
  it('处置未成功不完成待办', () => {
    claimContainer('W-2', 330)
    const result = registerDisposal('W-2', '本班接班人', 'A-02', false)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('处置未成功')
    expect(untreatedTotal()).toBe(770)
  })

  it('处置成功才完成待办，实际处置只写入一次', () => {
    claimContainer('W-2', 330)
    expect(registerDisposal('W-2', '本班接班人', 'A-02', true).ok).toBe(true)
    expect(untreatedTotal()).toBe(520)
    expect(containerBoard().find((item) => item.containerNo === 'W-2')!.state).toBe('已处置')

    const second = registerDisposal('W-2', '本班接班人', 'A-02 再次', true)
    expect(second.ok).toBe(false)
    expect(second.message).toContain('实际处置只写入一次')
    const history = claimsForContainer('W-2')
    expect(history.filter((item) => item.status === CLAIM_STATUS.disposed)).toHaveLength(1)
  })

  it('领取和处置同时发生时，视图仍能查到是谁实际接手', () => {
    claimContainer('W-2', 330)
    registerDisposal('W-2', '本班接班人', 'A-02', true)
    const board = containerBoard().find((item) => item.containerNo === 'W-2')!
    expect(board.state).toBe('已处置')
    expect(board.record!['领取人']).toBe('本班接班人')
    expect(board.record!['处置人']).toBe('本班接班人')
  })
})

describe('上一班在办事项的两种安排', () => {
  function previousClaimOnW2() {
    // 上一班已合法接手 W-2，但尚未登记去向
    const handover329 = listRows('handover')[328]
    saveRows('wasteClaims', [
      row({
        id: 1,
        status: CLAIM_STATUS.claimed,
        pending: true,
        '容器登记号': 'W-2',
        '废液记录编号': 2,
        '废液类别': '酸性废液',
        '产生量': '250',
        '交接编号': 329,
        '交班人员': handover329['交班人员'],
        '原领取人': '',
        '领取人': '上一班接班人',
        '领取时间': '2026-12-09 22:10',
        '移交安排': ARRANGEMENT.current,
        '警示依据': '废液累积量 510 超过 500 限值',
        '本班接班人': '上一班接班人',
      }),
    ])
  }

  it('移交给本班后，本班接班人可登记去向', () => {
    previousClaimOnW2()
    const moved = transferClaim('W-2', '本班接班人')
    expect(moved.ok).toBe(true)
    expect(disposalPermission('W-2', '本班接班人').ok).toBe(true)
    expect(registerDisposal('W-2', '本班接班人', 'B-01', true).ok).toBe(true)
    expect(untreatedTotal()).toBe(520)
    // 历史里同时保留原领取人，可查询实际接手
    const history = claimsForContainer('W-2')
    expect(history).toHaveLength(1)
    expect(history[0]['原领取人']).toBe('上一班接班人')
    expect(history[0]['领取人']).toBe('本班接班人')
  })

  it('保留上一班办结时本班不能登记，上一班仍可实办', () => {
    previousClaimOnW2()
    const held = holdClaimForPrevious('W-2', '本班接班人')
    expect(held.ok).toBe(true)
    expect(held.message).toContain('上一班')
    expect(disposalPermission('W-2', '本班接班人').ok).toBe(false)
    expect(disposalPermission('W-2', '上一班接班人').ok).toBe(true)
    expect(registerDisposal('W-2', '上一班接班人', 'B-02', true).ok).toBe(true)
    expect(untreatedTotal()).toBe(520)
  })

  it('两种安排下已领取历史都可查询，实际处置只写入一次', () => {
    previousClaimOnW2()
    holdClaimForPrevious('W-2', '本班接班人')
    expect(claimsForContainer('W-2')).toHaveLength(1)
    expect(registerDisposal('W-2', '本班接班人', 'B-03', true).ok).toBe(false)
    expect(registerDisposal('W-2', '上一班接班人', 'B-03', true).ok).toBe(true)
    expect(claimsForContainer('W-2').filter((item) => item.status === '已处置')).toHaveLength(1)
    // 再次进入仍可查到这次处置
    expect(containerBoard().find((item) => item.containerNo === 'W-2')!.record!['处置人']).toBe('上一班接班人')
  })
})

describe('待领视图与全部检查', () => {
  it('本班只列真正待领的容器', () => {
    claimContainer('W-2', 330)
    expect(pendingContainers().map((item) => item.containerNo)).toEqual(['W-1', 'W-3'])
  })

  it('W-1 已处置时，旧警示仍留在已处置容器上供核对', () => {
    claimContainer('W-1', 330)
    registerDisposal('W-1', '本班接班人', 'A-01', true)
    const board = containerBoard().find((item) => item.containerNo === 'W-1')!
    expect(board.state).toBe('已处置')
    expect(board.record!['警示依据']).toContain('W-1')
  })

  it('全部检查仍能在废液容器超量时给出待办项目', () => {
    const result = runAllChecks()
    const waste = result.checks.filter((check) => check.triggerModule === 'waste')
    expect(waste).toHaveLength(1)
    expect(waste[0].detail).toContain('W-1')
    expect(waste[0].detail).toContain('W-2')
  })
})

