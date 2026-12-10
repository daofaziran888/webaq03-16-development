<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div v-if="isLiquidModule" class="view-switch">
      <button class="btn primary" data-testid="open-container-view" type="button" @click="openContainerView">
        本班容器待领视图
      </button>
      <button class="btn ghost" data-testid="toggle-history" type="button" @click="toggleHistory">
        {{ showHistory ? '收起历史记录' : `查看历史记录（${total} 条）` }}
      </button>
    </div>

    <!-- 打开容器待领视图后，检查入口放在容器列表之前，离页首不超过 1000 px -->
    <CrossFlowPanel
      v-if="isLiquidModule && showContainerView"
      :actions="crossActions"
      :result="crossResult"
      :mark-result="crossMarkResult"
      @run-all="runAllCrossChecks"
      @run-single="runSingleCrossCheck"
      @apply-mark="applyCrossMark"
      @clear="clearCrossResult"
    />

    <!-- 本班容器待领视图：按接班人实际领取的容器展开待办 -->
    <WasteContainerPanel
      v-if="isLiquidModule && showContainerView"
      :key="containerPanelKey"
      @changed="reload"
    />

    <template v-if="showTable">
      <div class="stat-row">
        <article v-for="item in stats" :key="item.label" class="stat-card">
          <span class="stat-label">{{ item.label }}</span>
          <strong class="stat-value">{{ item.value }}</strong>
        </article>
      </div>

      <p class="status-legend">
        <span v-for="item in statusSummary" :key="item.status" class="legend-item">
          {{ item.status }}：{{ item.count }}
        </span>
      </p>

      <form class="filter-bar" @submit.prevent="reload">
        <label v-for="field in filterFields" :key="field" class="filter-item">
          <span>{{ field }}</span>
          <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
        </label>
        <button class="btn" data-testid="query" type="submit">查询</button>
        <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
      </form>

      <div class="table-scroll"><table class="data-table">
        <thead>
          <tr>
            <th v-for="column in meta.fields" :key="column">{{ column }}</th>
            <th>当前状态</th>
            <th>可执行动作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
            <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
            <td>{{ row.status }}</td>
            <td class="row-actions">
              <button
                v-for="action in meta.actions"
                :key="action"
                class="link"
                type="button"
                :data-testid="`action-${row.id}-${action}`"
                @click="runAction(action, row)"
              >
                {{ action }}
              </button>
            </td>
          </tr>
          <tr v-if="!rows.length">
            <td :colspan="meta.fields.length + 2" class="empty-state">
              暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
            </td>
          </tr>
        </tbody>
      </table></div>

      <footer class="page-foot">
        <span>共 {{ total }} 条{{ meta.name }}记录</span>
        <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
      </footer>
    </template>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <!-- 未打开容器视图时，保留原有的「表格 + 跨模块面板」布局 -->
    <CrossFlowPanel
      v-if="!isLiquidModule || !showContainerView"
      :actions="crossActions"
      :result="crossResult"
      :mark-result="crossMarkResult"
      @run-all="runAllCrossChecks"
      @run-single="runSingleCrossCheck"
      @apply-mark="applyCrossMark"
      @clear="clearCrossResult"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import CrossFlowPanel from '@/views/CrossFlowPanel.vue'
import WasteContainerPanel from '@/views/WasteContainerPanel.vue'
import {
  type CrossFlowAction,
  type CrossFlowResult,
  applyCrossModuleMark,
  getCrossFlowActions,
  runAllChecks,
} from '@/domain/cross-module'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

// 跨模块数据流
const crossActions = ref<CrossFlowAction[]>(getCrossFlowActions())
const crossResult = ref<CrossFlowResult | null>(null)
const crossMarkResult = ref<{ marked: number; byModule: Record<string, number> }>({ marked: 0, byModule: {} })
const isLiquidModule = meta.key === 'handover' || meta.key === 'waste'
const showContainerView = ref(false)
// 交接/废液页默认展示既有历史表格，点开「本班容器待领视图」后才收起历史
const showHistory = ref(true)
const showTable = computed(() => !isLiquidModule || showHistory.value)
const containerPanelKey = computed(() => `${meta.key}-${showContainerView.value}-${showHistory.value}`)

function openContainerView() {
  showContainerView.value = true
  // 300+ 条历史会把这页拉得很长；让检查入口留在容器视图之后
  if (total.value > 40) showHistory.value = false
}

function toggleHistory() {
  showHistory.value = !showHistory.value
}

function runAllCrossChecks() {
  crossMarkResult.value = { marked: 0, byModule: {} }
  crossResult.value = runAllChecks()
}

function runSingleCrossCheck(action: CrossFlowAction) {
  crossMarkResult.value = { marked: 0, byModule: {} }
  crossResult.value = action.execute()
}

function clearCrossResult() {
  crossResult.value = null
  crossMarkResult.value = { marked: 0, byModule: {} }
}

function applyCrossMark() {
  if (!crossResult.value) return
  crossMarkResult.value = applyCrossModuleMark(crossResult.value)
  void reload()
}

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>
