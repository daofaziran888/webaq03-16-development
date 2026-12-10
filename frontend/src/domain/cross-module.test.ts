// @ts-nocheck
/**
 * 跨模块数据流关键链路断言测试
 *
 * 验证10个跨模块检查逻辑的正确性：
 * 1. sample-project-analysis 关联完整性
 * 2. curve 相关系数低影响 analysis
 * 3. qc 偏离触发 review
 * 4. parallel 偏差触发重测
 * 5. reagent 过期影响 project
 * 6. blank 空白值超标影响 analysis
 * 7. solution 过期触发 qc 复核
 * 8. room 温湿度异常影响 analysis
 * 9. instrument 检定到期影响 analysis
 * 10. waste 累积量超标触发 handover
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { allRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  checkSampleAssociation,
  checkCurveCoefficient,
  checkQcDeviation,
  checkParallelDeviation,
  checkReagentExpiry,
  checkBlankExceedance,
  checkSolutionExpiry,
  checkRoomAbnormal,
  checkInstrumentCalibration,
  checkWasteOverflow,
  runAllChecks,
  getCrossFlowActions,
  applyCrossModuleMark,
} from './cross-module'

// Helper: create EntryRow with typed fields
function makeRow(overrides: Partial<EntryRow> & Record<string, unknown>): EntryRow {
  return {
    id: overrides.id ?? 1,
    status: overrides.status ?? '已确认',
    pending: overrides.pending ?? false,
    abnormal: overrides.abnormal ?? false,
    ...overrides,
  } as EntryRow
}

function seedModule(key: string, rows: EntryRow[]) {
  saveRows(key, rows)
}

function resetAll() {
  // Seed minimal data needed for each module
  seedModule('sample', [
    makeRow({ id: 1, status: '已确认', '样品编号': 'S-001', '样品名称': 'Test Sample' }),
    makeRow({ id: 2, status: '已确认', '样品编号': 'S-002', '样品名称': 'Test Sample 2' }),
    makeRow({ id: 3, status: '草稿', '样品编号': 'S-DRAFT', '样品名称': 'Draft' }),
  ])
  seedModule('project', [
    makeRow({ id: 1, status: '已确认', '样品编号': 'S-001', '检测指标': 'COD', '检测标准': 'GB-11914' }),
  ])
  seedModule('analysis', [
    makeRow({ id: 1, status: '已确认', '样品编号': 'S-001', '检测值': '12.5', '方法编号': 'ANAL-0001' }),
    makeRow({ id: 2, status: '已确认', '样品编号': 'S-001', '检测值': '13.2', '方法编号': 'ANAL-0002' }),
  ])
  seedModule('curve', [
    makeRow({ id: 1, status: '已确认', '曲线编号': 'C-001', '相关系数': '0.999', '截距值': '0.05' }),
    makeRow({ id: 2, status: '已确认', '曲线编号': 'C-LOW', '相关系数': '0.980', '截距值': '0.10' }),
  ])
  seedModule('qc', [
    makeRow({ id: 1, status: '已确认', '质控编号': 'QC-001', '标称值': '100', '实测值': '102' }),
    makeRow({ id: 2, status: '已确认', '质控编号': 'QC-BAD', '标称值': '100', '实测值': '130' }),
  ])
  seedModule('parallel', [
    makeRow({ id: 1, status: '已确认', '样品编号': 'S-001', '平行序号': '1', '相对偏差': '5' }),
    makeRow({ id: 2, status: '已确认', '样品编号': 'S-002', '平行序号': '2', '相对偏差': '25' }),
  ])
  seedModule('blank', [
    makeRow({ id: 1, status: '已确认', '空白编号': 'B-001', '检测指标': 'COD', '空白值': '0.005' }),
    makeRow({ id: 2, status: '已确认', '空白编号': 'B-BAD', '检测指标': 'COD', '空白值': '0.05' }),
  ])
  seedModule('solution', [])
  seedModule('room', [
    makeRow({ id: 1, status: '已确认', '房间编号': 'R-001', '温度读数': '25', '湿度读数': '60' }),
    makeRow({ id: 2, status: '已确认', '房间编号': 'R-HOT', '温度读数': '35', '湿度读数': '55' }),
  ])
  seedModule('instrument', [
    makeRow({ id: 1, status: '已确认', '仪器编号': 'I-001', '仪器名称': 'HPLC', '检定日期': '2026-01-01' }),
    makeRow({ id: 2, status: '已确认', '仪器编号': 'I-OLD', '仪器名称': 'GC', '检定日期': '2024-01-01' }),
  ])
  seedModule('waste', [
    makeRow({ id: 1, status: '草稿', '废液类别': '有机溶剂', '产生量': '300', '处置方式': '焚烧' }),
    makeRow({ id: 2, status: '已确认', '废液类别': '酸性废液', '产生量': '200', '处置方式': '中和' }),
  ])
  seedModule('handover', [])
  seedModule('wasteClaims', [])
  seedModule('reagent', [
    makeRow({ id: 1, status: '已确认', '试剂名称': '硫酸', '批号信息': 'B2026001', '有效期': '2027-12-31' }),
    makeRow({ id: 2, status: '已确认', '试剂名称': '标准缓冲液', '批号信息': 'B2024001', '有效期': '2024-12-31' }),
  ])
  seedModule('review', [])
}

beforeEach(resetAll)

// =====================================================
// 核心跨模块检查测试
// =====================================================

describe('样品-项目-分析关联检查 (checkSampleAssociation)', () => {
  it('应检测到已确认样品缺少关联项目和分析记录', () => {
    // S-002 has no project and no analysis
    const checks = checkSampleAssociation()
    const s002 = checks.filter((c) => c.triggerRowId === 2)
    expect(s002.length).toBeGreaterThan(0)
    expect(s002.some((c) => c.detail.includes('缺少检测项目'))).toBe(true)
    expect(s002.some((c) => c.detail.includes('缺少分析记录'))).toBe(true)
  })

  it('已确认且关联完整的样品不应产生检查项', () => {
    // S-001 has both project and analysis
    const checks = checkSampleAssociation()
    const s001 = checks.filter((c) => c.triggerRowId === 1)
    expect(s001.length).toBe(0)
  })

  it('草稿状态的样品不应参与关联检查', () => {
    const checks = checkSampleAssociation()
    const drafts = checks.filter((c) => c.triggerRowId === 3)
    expect(drafts.length).toBe(0)
  })
})

describe('标准曲线系数检查 (checkCurveCoefficient)', () => {
  it('相关系数低于0.995的曲线应触发检查', () => {
    const checks = checkCurveCoefficient()
    const low = checks.filter((c) => c.triggerRowId === 2) // C-LOW with 0.980
    expect(low.length).toBe(1)
    expect(low[0].ok).toBe(false)
    expect(low[0].affectedRowIds).toContain(1)
    expect(low[0].affectedRowIds).toContain(2)
  })

  it('相关系数合格(0.999)的曲线不应触发检查', () => {
    const checks = checkCurveCoefficient()
    const ok = checks.filter((c) => c.triggerRowId === 1)
    expect(ok.length).toBe(0)
  })
})

describe('质控样偏离检查 (checkQcDeviation)', () => {
  it('实测值偏差超过10%应触发复核检查', () => {
    const checks = checkQcDeviation()
    const bad = checks.filter((c) => c.triggerRowId === 2) // QC-BAD 130 vs 100
    expect(bad.length).toBe(1)
    expect(bad[0].ok).toBe(false)
    expect(bad[0].detail).toContain('30.0%')
    expect(bad[0].detail).toContain('需启动复核流程')
  })

  it('实测值偏差在10%以内不应触发检查', () => {
    const checks = checkQcDeviation()
    const ok = checks.filter((c) => c.triggerRowId === 1) // QC-001 102 vs 100
    expect(ok.length).toBe(0)
  })
})

describe('平行样偏差检查 (checkParallelDeviation)', () => {
  it('相对偏差超过20%应触发重测检查', () => {
    const checks = checkParallelDeviation()
    const bad = checks.filter((c) => c.triggerRowId === 2) // 25%
    expect(bad.length).toBe(1)
    expect(bad[0].ok).toBe(false)
    expect(bad[0].detail).toContain('重测')
  })

  it('相对偏差在20%以内不应触发检查', () => {
    const checks = checkParallelDeviation()
    const ok = checks.filter((c) => c.triggerRowId === 1) // 5%
    expect(ok.length).toBe(0)
  })
})

describe('试剂过期检查 (checkReagentExpiry)', () => {
  it('已过期试剂应触发检查', () => {
    const checks = checkReagentExpiry()
    const expired = checks.filter((c) => c.triggerRowId === 2) // 2024-12-31
    expect(expired.length).toBe(1)
    expect(expired[0].ok).toBe(false)
    expect(expired[0].detail).toContain('已过期')
  })

  it('有效期内试剂不应触发检查', () => {
    const checks = checkReagentExpiry()
    const valid = checks.filter((c) => c.triggerRowId === 1) // 2027-12-31
    expect(valid.length).toBe(0)
  })
})

describe('空白实验检查 (checkBlankExceedance)', () => {
  it('空白值超标应触发检查', () => {
    const checks = checkBlankExceedance()
    const bad = checks.filter((c) => c.triggerRowId === 2) // 空白值 0.05
    expect(bad.length).toBe(1)
    expect(bad[0].ok).toBe(false)
    expect(bad[0].detail).toContain('超过')
  })

  it('空白值正常不应触发检查', () => {
    const checks = checkBlankExceedance()
    const ok = checks.filter((c) => c.triggerRowId === 1) // 0.005
    expect(ok.length).toBe(0)
  })
})

describe('标准溶液过期检查 (checkSolutionExpiry)', () => {
  it('无已确认溶液时不应产生检查项', () => {
    const checks = checkSolutionExpiry()
    expect(checks.length).toBe(0)
  })
})

describe('温湿度异常检查 (checkRoomAbnormal)', () => {
  it('温度超标应触发检查', () => {
    const checks = checkRoomAbnormal()
    const hot = checks.filter((c) => c.triggerRowId === 2) // 35°C
    expect(hot.length).toBe(1)
    expect(hot[0].ok).toBe(false)
    expect(hot[0].detail).toContain('偏高')
  })

  it('正常温湿度不应触发检查', () => {
    const checks = checkRoomAbnormal()
    const ok = checks.filter((c) => c.triggerRowId === 1) // 25°C, 60%
    expect(ok.length).toBe(0)
  })
})

describe('仪器检定到期检查 (checkInstrumentCalibration)', () => {
  it('检定到期应触发检查', () => {
    const checks = checkInstrumentCalibration()
    const old = checks.filter((c) => c.triggerRowId === 2) // 2024-01-01
    expect(old.length).toBe(1)
    expect(old[0].ok).toBe(false)
    expect(old[0].detail).toContain('已超过')
  })

  it('有效检定不应触发检查', () => {
    const checks = checkInstrumentCalibration()
    const valid = checks.filter((c) => c.triggerRowId === 1) // 2026-01-01
    expect(valid.length).toBe(0)
  })
})

describe('废液累积量检查 (checkWasteOverflow)', () => {
  it('累积量未超标不应触发检查', () => {
    const checks = checkWasteOverflow()
    // Total: 200 (only confirmed)
    // Should be 0 checks because 200 < 500
    expect(checks.length).toBe(0)
  })

  it('累积量超标应触发检查', () => {
    seedModule('waste', [
      makeRow({ id: 1, status: '已确认', '废液类别': '有机溶剂', '产生量': '300', '处置方式': '焚烧' }),
      makeRow({ id: 2, status: '已确认', '废液类别': '酸性废液', '产生量': '250', '处置方式': '中和' }),
    ])
    const checks = checkWasteOverflow()
    expect(checks.length).toBe(1)
    expect(checks[0].ok).toBe(false)
    expect(checks[0].detail).toContain('550')
  })
})

// =====================================================
// 统一入口测试
// =====================================================

describe('runAllChecks 全量检查', () => {
  it('应返回所有检查项的结构化结果', () => {
    const result = runAllChecks()
    expect(result.checks).toBeDefined()
    expect(result.moduleSummary).toBeDefined()
    expect(typeof result.hasFailed).toBe('boolean')
  })

  it('应包含至少 5 个失败的检查项', () => {
    const result = runAllChecks()
    const failed = result.checks.filter((c) => !c.ok)
    expect(result.hasFailed).toBe(true)
    expect(failed.length).toBeGreaterThanOrEqual(5)
  })

  it('moduleSummary 应按模块分组', () => {
    const result = runAllChecks()
    expect(Object.keys(result.moduleSummary).length).toBeGreaterThan(0)
    for (const [mod, info] of Object.entries(result.moduleSummary)) {
      expect(info.total).toBeGreaterThan(0)
      expect(typeof info.failed).toBe('number')
    }
  })
})

describe('getCrossFlowActions 获取动作列表', () => {
  it('应返回10个动作', () => {
    const actions = getCrossFlowActions()
    expect(actions.length).toBe(10)
  })

  it('每个动作应有 label 和 execute', () => {
    const actions = getCrossFlowActions()
    for (const action of actions) {
      expect(typeof action.label).toBe('string')
      expect(typeof action.execute).toBe('function')
    }
  })

  it('每个动作执行后应返回结构化结果', () => {
    const actions = getCrossFlowActions()
    for (const action of actions) {
      const result = action.execute()
      expect(result.checks).toBeDefined()
      expect(typeof result.hasFailed).toBe('boolean')
    }
  })
})

describe('applyCrossModuleMark 标记受影响记录', () => {
  it('应将 affectedRowIds 标记为 abnormal', () => {
    // First make all analysis records clean
    seedModule('analysis', [
      makeRow({ id: 1, status: '已确认', abnormal: false, '样品编号': 'S-001', '检测值': '12.5', '方法编号': 'ANAL-0001' }),
      makeRow({ id: 2, status: '已确认', abnormal: false, '样品编号': 'S-001', '检测值': '13.2', '方法编号': 'ANAL-0002' }),
    ])
    // Trigger curve check which marks analysis with low coefficient
    const result = runAllChecks()
    const markResult = applyCrossModuleMark(result)
    expect(markResult.marked).toBeGreaterThan(0)
    expect(markResult.byModule['analysis']).toBeGreaterThan(0)
  })

  it('已标记 abnormal 的记录不应重复计数', () => {
    seedModule('analysis', [
      makeRow({ id: 1, status: '已确认', abnormal: true, '样品编号': 'S-001', '检测值': '12.5', '方法编号': 'ANAL-0001' }),
      makeRow({ id: 2, status: '已确认', abnormal: true, '样品编号': 'S-001', '检测值': '13.2', '方法编号': 'ANAL-0002' }),
    ])
    const result = runAllChecks()
    const markResult = applyCrossModuleMark(result)
    // Already abnormal analysis records should not be newly counted
    expect(markResult.byModule['analysis'] ?? 0).toBe(0)
  })
})

// =====================================================
// 边界情况测试
// =====================================================

describe('边界情况', () => {
  it('空数据时不应崩溃', () => {
    seedModule('sample', [])
    seedModule('project', [])
    seedModule('analysis', [])
    seedModule('curve', [])
    seedModule('qc', [])
    seedModule('parallel', [])
    seedModule('blank', [])
    seedModule('solution', [])
    seedModule('room', [])
    seedModule('instrument', [])
    seedModule('waste', [])
    seedModule('reagent', [])
    seedModule('review', [])

    const result = runAllChecks()
    expect(result.checks.length).toBe(0)
    expect(result.hasFailed).toBe(false)
  })

  it('非数值字段应安全处理（不会NaN误判）', () => {
    seedModule('curve', [
      makeRow({ id: 1, status: '已确认', '曲线编号': 'C-X', '相关系数': 'not-a-number', '截距值': 'bad' }),
    ])
    // Should not throw
    const checks = checkCurveCoefficient()
    expect(Array.isArray(checks)).toBe(true)
  })

  it('日期字段格式异常应安全处理', () => {
    seedModule('reagent', [
      makeRow({ id: 1, status: '已确认', '试剂名称': 'X', '批号信息': 'B', '有效期': 'invalid-date' }),
    ])
    // Should not throw
    const checks = checkReagentExpiry()
    expect(Array.isArray(checks)).toBe(true)
  })
})