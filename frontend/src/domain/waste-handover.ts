/**
 * 废液容器的交接领取与处置
 *
 * 超量废液不是一个「总量数字」，而是一批具体容器：
 * - 分析交接只能领取「已确认且未撤回」的交班记录对应的接班人；
 * - 领取之后凭容器的登记编号登记去向，处置成功才从累积量里扣除；
 * - 已处置的容器不能再被领取或处置第二次；
 * - 上一班已领取但未办结的事项，可以移交给本班，或保留给上一班办结。
 *
 * 领取/处置记录保存在 localStorage 的 wasteClaims 集合里，与废液记录一一对应。
 */

import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

export const CLAIM_KEY = 'wasteClaims'
export const WASTE_LIMIT = 500

export const CLAIM_STATUS = {
  claimed: '已领取',
  disposed: '已处置',
  invalid: '已失效',
} as const

export const ARRANGEMENT = {
  current: '本班办理',
  transferred: '移交给本班',
  previous: '上一班办结',
} as const

export type ClaimResult = { ok: boolean; message: string }

export type WasteContainer = {
  wasteId: number
  containerNo: string
  category: string
  volume: number
  claim: EntryRow | null
  disposed: boolean
}

export type OverflowItem = WasteContainer & {
  /** 已领取时的实际领取人 */
  claimant: string
  /** 领取安排 */
  arrangement: string
}

export type OverflowWarning = {
  total: number
  limit: number
  items: OverflowItem[]
  summary: string
  detail: string
}

function nowText(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function parseVolume(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : NaN
}

export function containerNumberOf(row: EntryRow): string {
  const no = String(row['登记编号'] ?? '').trim()
  return no || `未编号容器-${row.id}`
}

function claimRows(): EntryRow[] {
  return listRows(CLAIM_KEY)
}

/**
 * 把原交接已经撤回的领取记录标成失效。
 * 已撤回的旧交接不能继续作为接收人，也不能被新的接班人沿用。
 */
export function syncClaims(): EntryRow[] {
  const handovers = listRows('handover')
  const rows = claimRows()
  let changed = false
  const next = rows.map((row) => {
    if (row.status !== CLAIM_STATUS.claimed) return row
    const handover = handovers.find((h) => Number(h.id) === Number(row['交接编号']))
    if (!handover) {
      changed = true
      return {
        ...row,
        status: CLAIM_STATUS.invalid,
        pending: false,
        abnormal: true,
        '失效原因': '原交接记录已不存在，未交付本班',
      }
    }
    if (handover.status === '已撤回') {
      changed = true
      return {
        ...row,
        status: CLAIM_STATUS.invalid,
        pending: false,
        abnormal: true,
        '失效原因': '原交接记录已撤回，旧的已撤回交班不能变成新的接收人',
      }
    }
    return row
  })
  if (changed) saveRows(CLAIM_KEY, next)
  return next
}

export function listClaims(): EntryRow[] {
  return syncClaims()
}

/** 已成功处置的容器登记号 */
export function disposedContainerNumbers(): Set<string> {
  return new Set(
    syncClaims()
      .filter((row) => row.status === CLAIM_STATUS.disposed)
      .map((row) => String(row['容器登记号'] ?? '')),
  )
}

export function activeClaim(containerNo: string): EntryRow | null {
  const rows = syncClaims()
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]
    if (String(row['容器登记号'] ?? '') === containerNo && row.status === CLAIM_STATUS.claimed) {
      return row
    }
  }
  return null
}

export function latestClaim(containerNo: string): EntryRow | null {
  const rows = syncClaims()
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (String(rows[i]['容器登记号'] ?? '') === containerNo) return rows[i]
  }
  return null
}

function confirmedWasteRows(): EntryRow[] {
  return listRows('waste').filter((row) => row.status === '已确认')
}

/** 尚未成功处置的已确认废液容器 */
export function untreatedContainers(): WasteContainer[] {
  const disposed = disposedContainerNumbers()
  return confirmedWasteRows()
    .filter((row) => !disposed.has(containerNumberOf(row)))
    .map((row) => ({
      wasteId: Number(row.id),
      containerNo: containerNumberOf(row),
      category: String(row['废液类别'] ?? ''),
      volume: parseVolume(row['产生量']),
      claim: activeClaim(containerNumberOf(row)),
      disposed: false,
    }))
    .filter((item) => Number.isFinite(item.volume))
}

export function untreatedTotal(): number {
  return untreatedContainers().reduce((sum, item) => sum + item.volume, 0)
}

/** 本班真正待领的容器：尚未处置、也还没有有效领取记录 */
export function pendingContainers(): WasteContainer[] {
  return untreatedContainers().filter((item) => !item.claim)
}

export function overflowWarning(): OverflowWarning | null {
  const items = untreatedContainers()
  const total = items.reduce((sum, item) => sum + item.volume, 0)
  if (total <= WASTE_LIMIT) return null
  const described: OverflowItem[] = items.map((item) => ({
    ...item,
    claimant: String(item.claim?.['领取人'] ?? ''),
    arrangement: String(item.claim?.['移交安排'] ?? ''),
  }))
  const labels = described
    .map((item) => {
      const owner = item.claimant
        ? `已由${item.claimant}领取${item.arrangement === ARRANGEMENT.previous ? '，等待上一班办结' : '，待登记去向'}`
        : '待领取'
      return `容器 ${item.containerNo}（${item.category || '废液'} ${item.volume}，${owner}）`
    })
    .join('、')
  const summary = `废液累积量 ${total} 超过 ${WASTE_LIMIT} 限值`
  return {
    total,
    limit: WASTE_LIMIT,
    items: described,
    summary,
    detail: `${summary}。本次超量涉及 ${described.length} 个容器：${labels}。请接班人在分析交接中按容器领取，领取后凭容器登记号登记去向，处置成功后才从累积量中扣除。`,
  }
}

/** 领取时的警示依据快照，用于处置后核对旧警示 */
function warningBasis(): string {
  const warning = overflowWarning()
  if (warning) return `${warning.summary}；涉及 ${warning.items.map((item) => item.containerNo).join('、')}`
  const pending = pendingContainers()
  return `领取时为待处置容器：${pending.map((item) => item.containerNo).join('、') || '无'}`
}

function handoverById(id: number): EntryRow | undefined {
  return listRows('handover').find((row) => Number(row.id) === id)
}

/**
 * 接班人从警示中领取一个容器。
 * 只有已确认且未撤回的交班记录可以作为领取依据。
 */
export function claimContainer(containerNo: string, handoverId: number): ClaimResult {
  const waste = confirmedWasteRows().find((row) => containerNumberOf(row) === containerNo)
  if (!waste) {
    return { ok: false, message: `没有找到容器登记号为 ${containerNo} 的已确认废液记录` }
  }
  const disposed = syncClaims().find(
    (row) => String(row['容器登记号'] ?? '') === containerNo && row.status === CLAIM_STATUS.disposed,
  )
  if (disposed) {
    return {
      ok: false,
      message: `容器 ${containerNo} 已由 ${String(disposed['处置人'] ?? '')} 处置，实际处置只写入一次，不能再领取`,
    }
  }
  const active = activeClaim(containerNo)
  if (active) {
    return {
      ok: false,
      message: `容器 ${containerNo} 已由 ${String(active['领取人'] ?? '')} 领取，不能重复领取`,
    }
  }
  const handover = handoverById(handoverId)
  if (!handover) {
    return { ok: false, message: `没有找到编号为 ${handoverId} 的分析交接记录` }
  }
  if (handover.status !== '已确认') {
    return {
      ok: false,
      message: `交接记录 #${handoverId} 当前是「${handover.status}」，只有已确认的交班才能领取；旧的已撤回交班不能变成新的接收人`,
    }
  }
  const successor = String(handover['接班人员'] ?? '').trim()
  if (!successor) {
    return { ok: false, message: '交接记录缺少接班人员，无法确定实际领取人' }
  }

  const id = Math.max(0, ...claimRows().map((row) => Number(row.id) || 0)) + 1
  const record: EntryRow = {
    id,
    status: CLAIM_STATUS.claimed,
    pending: true,
    abnormal: false,
    '容器登记号': containerNo,
    '废液记录编号': Number(waste.id),
    '废液类别': String(waste['废液类别'] ?? ''),
    '产生量': String(waste['产生量'] ?? ''),
    '交接编号': Number(handover.id),
    '交班人员': String(handover['交班人员'] ?? ''),
    '原领取人': '',
    '领取人': successor,
    '领取时间': nowText(),
    '移交安排': ARRANGEMENT.current,
    '处置去向': '',
    '处置人': '',
    '处置时间': '',
    '处置结果': '',
    '警示依据': warningBasis(),
    '失效原因': '',
  }
  saveRows(CLAIM_KEY, [...claimRows(), record])
  return { ok: true, message: `容器 ${containerNo} 已由接班人 ${successor} 领取，待登记去向` }
}

/**
 * 把上一班在办的事项移交给本班接班人。
 */
export function transferClaim(containerNo: string, toSuccessor: string): ClaimResult {
  const claim = activeClaim(containerNo)
  if (!claim) {
    return { ok: false, message: `容器 ${containerNo} 当前没有在办的领取记录，无需移交` }
  }
  if (!toSuccessor.trim()) {
    return { ok: false, message: '缺少本班接班人，无法移交' }
  }
  const rows = claimRows()
  const index = rows.findIndex((row) => Number(row.id) === Number(claim.id))
  const previousOwner = String(claim['领取人'] ?? '')
  const next: EntryRow = {
    ...rows[index],
    '原领取人': previousOwner,
    '领取人': toSuccessor.trim(),
    '本班接班人': toSuccessor.trim(),
    '移交安排': ARRANGEMENT.transferred,
    '移交时间': nowText(),
  }
  rows[index] = next
  saveRows(CLAIM_KEY, rows)
  return { ok: true, message: `容器 ${containerNo} 已从 ${previousOwner} 移交给本班接班人 ${toSuccessor}，可由本班登记去向` }
}

/**
 * 保留上一班的领取，由上一班把去向登记完再交班。
 */
export function holdClaimForPrevious(containerNo: string, currentSuccessor: string): ClaimResult {
  const claim = activeClaim(containerNo)
  if (!claim) {
    return { ok: false, message: `容器 ${containerNo} 当前没有在办的领取记录` }
  }
  const owner = String(claim['领取人'] ?? '')
  if (!currentSuccessor.trim()) {
    return { ok: false, message: '缺少本班接班人，无法确认交班安排' }
  }
  const rows = claimRows()
  const index = rows.findIndex((row) => Number(row.id) === Number(claim.id))
  rows[index] = {
    ...rows[index],
    '原领取人': owner,
    '本班接班人': currentSuccessor.trim(),
    '移交安排': ARRANGEMENT.previous,
    '确认时间': nowText(),
  }
  saveRows(CLAIM_KEY, rows)
  return { ok: true, message: `容器 ${containerNo} 仍由上一班 ${owner} 办结，本班不能登记去向；上一班仍可实办` }
}

/**
 * 判断某个经办人是否可以登记该容器的去向。
 */
export function disposalPermission(
  containerNo: string,
  actor: string,
): { ok: boolean; message: string; claim: EntryRow | null } {
  const claim = activeClaim(containerNo)
  if (!claim) {
    const disposed = latestClaim(containerNo)
    if (disposed && disposed.status === CLAIM_STATUS.disposed) {
      return {
        ok: false,
        message: `容器 ${containerNo} 已由 ${String(disposed['处置人'] ?? '')} 完成处置，实际处置只写入一次`,
        claim: disposed,
      }
    }
    if (disposed && disposed.status === CLAIM_STATUS.invalid) {
      return {
        ok: false,
        message: `该领取已失效：${String(disposed['失效原因'] ?? '未交付本班')}`,
        claim: disposed,
      }
    }
    return { ok: false, message: `容器 ${containerNo} 尚未被领取，不能登记去向`, claim: null }
  }
  const owner = String(claim['领取人'] ?? '')
  const arrangement = String(claim['移交安排'] ?? '')
  if (arrangement === ARRANGEMENT.previous) {
    const previousOwner = String(claim['原领取人'] ?? owner)
    if (actor.trim() !== previousOwner.trim()) {
      return {
        ok: false,
        message: `容器 ${containerNo} 约定由上一班 ${previousOwner} 办结，本班（${actor || '未指定'}）不能登记去向`,
        claim,
      }
    }
    return { ok: true, message: `上一班 ${previousOwner} 可登记去向`, claim }
  }
  if (actor.trim() !== owner.trim()) {
    return {
      ok: false,
      message: `容器 ${containerNo} 的实际领取人是 ${owner}，只有领取人可以登记去向`,
      claim,
    }
  }
  return { ok: true, message: '', claim }
}

/**
 * 用容器登记号登记去向。success=false 时不完成待办。
 */
export function registerDisposal(
  containerNo: string,
  actor: string,
  destination: string,
  success: boolean,
): ClaimResult {
  if (!containerNo.trim()) return { ok: false, message: '请填写容器登记号' }
  if (!destination.trim()) return { ok: false, message: '请填写处置去向/处置方式' }
  const permission = disposalPermission(containerNo, actor)
  if (!permission.ok || !permission.claim) {
    return { ok: false, message: permission.message }
  }
  const claim = permission.claim
  const rows = claimRows()
  const index = rows.findIndex((row) => Number(row.id) === Number(claim.id))
  if (!success) {
    rows[index] = {
      ...rows[index],
      '处置结果': '未成功',
      '最近处置尝试': `${nowText()} 由 ${actor} 登记 ${destination}，处置未成功`,
    }
    saveRows(CLAIM_KEY, rows)
    return { ok: false, message: `容器 ${containerNo} 登记了处置去向，但处置未成功，这笔待办仍未完成` }
  }
  rows[index] = {
    ...rows[index],
    status: CLAIM_STATUS.disposed,
    pending: false,
    abnormal: false,
    '处置去向': destination.trim(),
    '处置人': actor,
    '处置时间': nowText(),
    '处置结果': '成功',
  }
  saveRows(CLAIM_KEY, rows)
  return { ok: true, message: `容器 ${containerNo} 已由 ${actor} 处置成功，去向：${destination.trim()}，该待办已完成` }
}

/**
 * 把未交付的旧项目登记为失效，并写明可核对的原因。
 * 如果有在办领取记录就失效该记录；否则写入一条失效记录留档。
 */
export function invalidateContainer(containerNo: string, reason: string): ClaimResult {
  if (!reason.trim()) return { ok: false, message: '请填写失效原因，便于后续核对' }
  const rows = claimRows()
  const activeIndex = rows.findIndex(
    (row) => String(row['容器登记号'] ?? '') === containerNo && row.status === CLAIM_STATUS.claimed,
  )
  if (activeIndex >= 0) {
    rows[activeIndex] = {
      ...rows[activeIndex],
      status: CLAIM_STATUS.invalid,
      pending: false,
      abnormal: true,
      '失效原因': reason.trim(),
      '失效时间': nowText(),
    }
    saveRows(CLAIM_KEY, rows)
    return { ok: true, message: `容器 ${containerNo} 的旧领取已失效：${reason.trim()}` }
  }
  const waste = confirmedWasteRows().find((row) => containerNumberOf(row) === containerNo)
  if (!waste) {
    return { ok: false, message: `没有找到容器 ${containerNo} 的已确认废液记录` }
  }
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  rows.push({
    id,
    status: CLAIM_STATUS.invalid,
    pending: false,
    abnormal: true,
    '容器登记号': containerNo,
    '废液记录编号': Number(waste.id),
    '废液类别': String(waste['废液类别'] ?? ''),
    '产生量': String(waste['产生量'] ?? ''),
    '交接编号': 0,
    '交班人员': '',
    '原领取人': '',
    '领取人': '',
    '领取时间': '',
    '移交安排': '',
    '处置去向': '',
    '处置人': '',
    '处置时间': '',
    '处置结果': '',
    '警示依据': '',
    '失效原因': reason.trim(),
    '失效时间': nowText(),
  })
  saveRows(CLAIM_KEY, rows)
  return { ok: true, message: `容器 ${containerNo} 的旧项目已登记失效：${reason.trim()}` }
}

/** 当前正在交接的已确认记录（撤回的旧交班不在候选里） */
export function validHandovers(): EntryRow[] {
  return listRows('handover').filter((row) => row.status === '已确认')
}

export type BoardState = '待领取' | '已领取' | '已处置' | '已失效'

export type BoardContainer = WasteContainer & {
  state: BoardState
  record: EntryRow | null
}

/**
 * 所有已确认废液容器的完整看板状态。
 * 已处置的容器保留在列表里仅供核对旧警示，不再计入累积量。
 */
export function containerBoard(): BoardContainer[] {
  const rows = syncClaims()
  return confirmedWasteRows().map((row) => {
    const containerNo = containerNumberOf(row)
    let record: EntryRow | null = null
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (String(rows[i]['容器登记号'] ?? '') === containerNo) {
        record = rows[i]
        break
      }
    }
    const active = record && record.status === CLAIM_STATUS.claimed ? record : null
    const state: BoardState = active
      ? '已领取'
      : record?.status === CLAIM_STATUS.disposed
        ? '已处置'
        : record?.status === CLAIM_STATUS.invalid
          ? '已失效'
          : '待领取'
    return {
      wasteId: Number(row.id),
      containerNo,
      category: String(row['废液类别'] ?? ''),
      volume: parseVolume(row['产生量']),
      claim: active,
      disposed: state === '已处置',
      state,
      record,
    }
  })
}

/** 某个容器的全部领取/处置记录，按时间正序 */
export function claimsForContainer(containerNo: string): EntryRow[] {
  return syncClaims().filter((row) => String(row['容器登记号'] ?? '') === containerNo)
}
