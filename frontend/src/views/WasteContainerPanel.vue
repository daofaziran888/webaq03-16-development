<template>
  <!-- 废液容器交接：按实际领取容器展开本班待办 -->
  <section class="container-panel" data-testid="container-panel" :data-handover-id="handover?.id ?? ''">
    <header class="container-panel-head">
      <div>
        <h3>本班容器待领视图</h3>
        <p class="container-panel-desc">
          按实际领取的容器列出本班待办。领取后凭容器登记号登记去向，处置成功才算完成这笔待办。
        </p>
      </div>
      <div class="container-panel-actions">
        <span class="volume-chip" data-testid="untreated-total">未处置累积量 {{ total }} / {{ WASTE_LIMIT }}</span>
        <button class="btn ghost" type="button" data-testid="container-refresh" @click="refresh">
          刷新容器状态
        </button>
      </div>
    </header>

    <div v-if="handover" class="handover-summary" data-testid="handover-summary">
      <span class="handover-line">
        本次交接：{{ handover['交班人员'] }} → {{ handover['接班人员'] }}
      </span>
      <span class="handover-code">登记编号 {{ handover['登记编号'] || '—' }}</span>
      <span class="handover-status">状态 {{ handover.status }}</span>
    </div>

    <div v-if="warning" class="overflow-banner" data-testid="overflow-banner">
      <div class="overflow-head">
        <strong>{{ warning.summary }}</strong>
        <button class="link" type="button" data-testid="overflow-claim-all" @click="claimAllPending">
          领取本班仍待领的 {{ pending.length }} 个容器
        </button>
      </div>
      <p class="overflow-detail">
        本次超量涉及 {{ warning.items.length }} 个容器，已按容器拆分，不再把过往交接记录算入影响范围。
      </p>
    </div>
    <div v-else class="overflow-banner clear" data-testid="overflow-banner">
      <strong>当前未处置累积量未超过 {{ WASTE_LIMIT }}</strong>
    </div>

    <div v-if="message" class="container-message" :class="{ error: messageError }" data-testid="container-message">
      {{ message }}
    </div>

    <p class="container-hint">
      本班真正待领：{{ pending.length }} 个容器。展开每个容器可查看实际处置记录与接班人。
    </p>

    <!-- 用容器登记号直接登记去向 -->
    <form class="quick-dispose" data-testid="quick-dispose" @submit.prevent="quickDispose(false)">
      <h4>凭容器登记号登记去向</h4>
      <div class="quick-fields">
        <label class="disposal-field">
          <span>容器登记号</span>
          <input v-model="quick.containerNo" data-testid="quick-container-no" placeholder="如：W-3" />
        </label>
        <label class="disposal-field">
          <span>经办人</span>
          <input v-model="quick.actor" data-testid="quick-actor" placeholder="实际经办人" />
        </label>
        <label class="disposal-field">
          <span>处置去向</span>
          <input v-model="quick.destination" data-testid="quick-destination" placeholder="如：危废暂存间 B-02" />
        </label>
      </div>
      <p class="disposal-hint">按当前有效领取校验经办人；处置成功才完成待办，实际处置只写入一次。</p>
      <div class="disposal-buttons">
        <button class="btn" type="submit" data-testid="quick-dispose-fail">登记未成功</button>
        <button class="btn primary" type="button" data-testid="quick-dispose-success" @click="quickDispose(true)">
          处置成功，完成待办
        </button>
      </div>
    </form>

    <h4 class="container-group-title">本班待办（{{ todoBoard.length }}）</h4>
    <div class="container-list">
      <article
        v-for="item in todoBoard"
        :key="item.containerNo"
        class="container-item"
        :data-testid="`container-${item.containerNo}`"
        :data-state="item.state"
      >
        <header class="container-item-head" @click="toggle(item.containerNo)">
          <span class="container-no">{{ item.containerNo }}</span>
          <span class="container-category">{{ item.category || '废液' }}</span>
          <span class="container-volume">{{ item.volume }}</span>
          <span class="container-state" :class="`state-${item.state}`">{{ item.state }}</span>
          <span class="container-owner" v-if="item.record && item.record['领取人']">
            领取人 {{ item.record['领取人'] }}
          </span>
          <span class="container-disposed-by" v-if="item.state === '已处置'">
            处置人 {{ item.record?.['处置人'] }}
          </span>
          <button class="link container-expand" type="button" :aria-expanded="expanded.has(item.containerNo)">
            {{ expanded.has(item.containerNo) ? '收起' : '展开' }}
          </button>
        </header>

        <div v-if="expanded.has(item.containerNo)" class="container-detail" data-testid="container-detail">
          <div class="claim-facts">
            <div class="fact">
              <span>实际领取人</span>
              <strong>{{ item.record?.['领取人'] || '—' }}</strong>
            </div>
            <div class="fact">
              <span>移交安排</span>
              <strong>{{ item.record?.['移交安排'] || '—' }}</strong>
            </div>
            <div class="fact">
              <span>领取时间</span>
              <strong>{{ item.record?.['领取时间'] || '—' }}</strong>
            </div>
            <div class="fact">
              <span>接收交接人</span>
              <strong>{{ receiverOf(item.record) }}</strong>
            </div>
          </div>

          <div class="claim-actions" v-if="item.state === '待领取' && handover">
            <button class="btn primary" type="button" :data-testid="`container-claim-${item.containerNo}`" @click="claim(item.containerNo)">
              由本班（{{ handover['接班人员'] }}）领取
            </button>
          </div>

          <div class="claim-actions" v-if="item.state === '已领取' && item.record">
            <button
              class="btn"
              type="button"
              :data-testid="`container-transfer-${item.containerNo}`"
              @click="transfer(item.containerNo)"
            >
              移交给本班 {{ handover?.['接班人员'] }}
            </button>
            <button
              class="btn"
              type="button"
              :data-testid="`container-hold-${item.containerNo}`"
              @click="holdForPrevious(item.containerNo)"
            >
              保留上一班办结
            </button>
            <label class="disposal-field invalidate-field">
              <span>失效原因（便于后续核对）</span>
              <input v-model="invalidReason[item.containerNo]" :data-testid="`invalidate-reason-${item.containerNo}`" placeholder="如：上一班未交付本班" />
            </label>
            <button
              class="btn ghost"
              type="button"
              :data-testid="`container-invalidate-${item.containerNo}`"
              @click="invalidate(item.containerNo)"
            >
              登记旧项目失效
            </button>
          </div>

          <form
            v-if="item.state === '已领取' && item.record"
            class="disposal-form"
            data-testid="disposal-form"
            @submit.prevent="dispose(item.containerNo, false)"
          >
            <label class="disposal-field">
              <span>容器登记号</span>
              <input :value="item.containerNo" readonly />
            </label>
            <label class="disposal-field">
              <span>处置人</span>
              <input v-model="disposal[item.containerNo].actor" :data-testid="`disposal-actor-${item.containerNo}`" placeholder="实际经办人" />
            </label>
            <label class="disposal-field">
              <span>处置去向</span>
              <input v-model="disposal[item.containerNo].destination" :data-testid="`disposal-destination-${item.containerNo}`" placeholder="如：危废暂存间 A-03" />
            </label>
            <div class="disposal-buttons">
              <button class="btn" type="submit" :data-testid="`disposal-fail-${item.containerNo}`">登记未成功</button>
              <button
                class="btn primary"
                type="button"
                :data-testid="`disposal-success-${item.containerNo}`"
                @click="dispose(item.containerNo, true)"
              >
                处置成功，完成待办
              </button>
            </div>
            <p class="disposal-hint">
              当前约定：{{ item.record['移交安排'] || '待定' }}。
              {{ item.record['移交安排'] === ARRANGEMENT.previous
                ? `本班不能登记，需上一班 ${item.record['原领取人']} 办结`
                : '可由实际领取人登记' }}
            </p>
          </form>

          <div v-if="item.state === '已处置'" class="disposed-note" data-testid="disposed-note">
            旧警示仅供核对：{{ item.record?.['警示依据'] || '—' }}。
            实际处置 {{ item.record?.['处置去向'] }}，处置人 {{ item.record?.['处置人'] }}，
            处置时间 {{ item.record?.['处置时间'] }}。
          </div>

          <div v-if="item.state === '已失效'" class="invalid-note" data-testid="invalid-note">
            失效原因：{{ item.record?.['失效原因'] || '未交付本班' }}
          </div>

          <table v-if="claimsFor(item.containerNo).length" class="claim-history-table" data-testid="claim-history">
            <thead>
              <tr><th>领取人</th><th>原领取人</th><th>移交安排</th><th>接收交接</th><th>状态</th><th>处置人</th><th>处置去向</th></tr>
            </thead>
            <tbody>
              <tr v-for="entry in claimsFor(item.containerNo)" :key="String(entry.id)">
                <td>{{ entry['领取人'] || '—' }}</td>
                <td>{{ entry['原领取人'] || '—' }}</td>
                <td>{{ entry['移交安排'] || '—' }}</td>
                <td>{{ entry['交接编号'] ? `#${entry['交接编号']}` : '—' }}</td>
                <td>{{ entry.status }}</td>
                <td>{{ entry['处置人'] || '—' }}</td>
                <td>{{ entry['处置去向'] || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </article>
      <p v-if="!todoBoard.length" class="empty-state">本班没有待办理的废液容器</p>
    </div>

    <h4 class="container-group-title">仅供核对（已处置 / 已失效，{{ referenceBoard.length }}）</h4>
    <div class="container-list">
      <article
        v-for="item in referenceBoard"
        :key="item.containerNo"
        class="container-item"
        :data-testid="`container-${item.containerNo}`"
        :data-state="item.state"
      >
        <header class="container-item-head" @click="toggle(item.containerNo)">
          <span class="container-no">{{ item.containerNo }}</span>
          <span class="container-category">{{ item.category || '废液' }}</span>
          <span class="container-volume">{{ item.volume }}</span>
          <span class="container-state" :class="`state-${item.state}`">{{ item.state }}</span>
          <span class="container-owner" v-if="item.record && item.record['领取人']">
            领取人 {{ item.record['领取人'] }}
          </span>
          <span class="container-disposed-by" v-if="item.state === '已处置'">
            处置人 {{ item.record?.['处置人'] }}
          </span>
          <button class="link container-expand" type="button" :aria-expanded="expanded.has(item.containerNo)">
            {{ expanded.has(item.containerNo) ? '收起' : '展开' }}
          </button>
        </header>
        <div v-if="expanded.has(item.containerNo)" class="container-detail" data-testid="container-detail">
          <div class="claim-facts">
            <div class="fact"><span>实际领取人</span><strong>{{ item.record?.['领取人'] || '—' }}</strong></div>
            <div class="fact"><span>移交安排</span><strong>{{ item.record?.['移交安排'] || '—' }}</strong></div>
            <div class="fact"><span>领取时间</span><strong>{{ item.record?.['领取时间'] || '—' }}</strong></div>
            <div class="fact"><span>接收交接人</span><strong>{{ receiverOf(item.record) }}</strong></div>
          </div>
          <div v-if="item.state === '已处置'" class="disposed-note" data-testid="disposed-note">
            旧警示仅供核对：{{ item.record?.['警示依据'] || '—' }}。
            实际处置 {{ item.record?.['处置去向'] }}，处置人 {{ item.record?.['处置人'] }}，
            处置时间 {{ item.record?.['处置时间'] }}。
          </div>
          <div v-if="item.state === '已失效'" class="invalid-note" data-testid="invalid-note">
            失效原因：{{ item.record?.['失效原因'] || '未交付本班' }}
          </div>
          <table v-if="claimsFor(item.containerNo).length" class="claim-history-table" data-testid="claim-history">
            <thead>
              <tr><th>领取人</th><th>原领取人</th><th>移交安排</th><th>接收交接</th><th>状态</th><th>处置人</th><th>处置去向</th></tr>
            </thead>
            <tbody>
              <tr v-for="entry in claimsFor(item.containerNo)" :key="String(entry.id)">
                <td>{{ entry['领取人'] || '—' }}</td>
                <td>{{ entry['原领取人'] || '—' }}</td>
                <td>{{ entry['移交安排'] || '—' }}</td>
                <td>{{ entry['交接编号'] ? `#${entry['交接编号']}` : '—' }}</td>
                <td>{{ entry.status }}</td>
                <td>{{ entry['处置人'] || '—' }}</td>
                <td>{{ entry['处置去向'] || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </article>
      <p v-if="!referenceBoard.length" class="empty-state">暂无需要核对的容器</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'

import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  ARRANGEMENT,
  WASTE_LIMIT,
  claimContainer,
  claimsForContainer,
  containerBoard,
  holdClaimForPrevious,
  invalidateContainer,
  overflowWarning,
  pendingContainers,
  registerDisposal,
  transferClaim,
  untreatedTotal,
} from '@/domain/waste-handover'

const props = defineProps<{ handoverId?: number }>()
const emit = defineEmits<{ (event: 'changed'): void }>()

const board = ref(containerBoard())
const pending = ref(pendingContainers())
const warning = ref(overflowWarning())
const total = ref(untreatedTotal())
const expanded = ref(new Set<string>())
const disposal = reactive<Record<string, { actor: string; destination: string }>>({})
const quick = reactive({ containerNo: '', actor: '', destination: '' })
const invalidReason = reactive<Record<string, string>>({})
const message = ref('')
const messageError = ref(false)
const handover = ref<EntryRow | undefined>()

function pickHandover(): EntryRow | undefined {
  const rows = listRows('handover')
  if (props.handoverId !== undefined) {
    const exact = rows.find((row) => Number(row.id) === Number(props.handoverId))
    if (exact) return exact
  }
  // 当前交接 = 最新一笔已确认的交接；已撤回的旧交班不能作为接收人
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]
    if (row.status === '已确认') return row
  }
  return undefined
}

function refresh() {
  board.value = containerBoard()
  pending.value = pendingContainers()
  warning.value = overflowWarning()
  total.value = untreatedTotal()
  handover.value = pickHandover()
  // 为每个已领取容器保证处置表单对象存在，模板不会读到 undefined
  for (const item of board.value) {
    if (item.state === '已领取') ensureDisposal(item.containerNo)
  }
}

function announce(text: string, error = false) {
  message.value = text
  messageError.value = error
}

function toggle(containerNo: string) {
  const next = new Set(expanded.value)
  if (next.has(containerNo)) {
    next.delete(containerNo)
  } else {
    next.add(containerNo)
    // 展开时初始化处置表单，避免模板访问未定义对象
    ensureDisposal(containerNo)
  }
  expanded.value = next
}

function ensureDisposal(containerNo: string) {
  if (!disposal[containerNo]) {
    const record = board.value.find((item) => item.containerNo === containerNo)?.record
    disposal[containerNo] = {
      actor: String(record?.['领取人'] ?? ''),
      destination: '',
    }
  }
  return disposal[containerNo]
}

function receiverOf(record: EntryRow | null): string {
  if (!record) return '—'
  const receiver = String(record['本班接班人'] ?? '')
  if (receiver) return receiver
  const linked = listRows('handover').find((row) => Number(row.id) === Number(record['交接编号']))
  return String(linked?.['接班人员'] ?? '—')
}

function doClaim(containerNo: string): boolean {
  if (!handover.value) {
    announce('没有可用的已确认交接记录，无效或已撤回的交班不能领取', true)
    return false
  }
  const result = claimContainer(containerNo, Number(handover.value.id))
  announce(result.message, !result.ok)
  refresh()
  emit('changed')
  return result.ok
}

function claim(containerNo: string) {
  if (doClaim(containerNo)) expanded.value = new Set([...expanded.value, containerNo])
}

function claimAllPending() {
  if (!handover.value) {
    announce('没有可用的已确认交接记录，无效或已撤回的交班不能领取', true)
    return
  }
  let count = 0
  for (const item of pending.value) {
    const result = claimContainer(item.containerNo, Number(handover.value.id))
    if (result.ok) count += 1
  }
  announce(`已由接班人 ${handover.value['接班人员']} 领取 ${count} 个容器`, count === 0)
  refresh()
  emit('changed')
}

function transfer(containerNo: string) {
  const successor = String(handover.value?.['接班人员'] ?? '')
  const result = transferClaim(containerNo, successor)
  announce(result.message, !result.ok)
  const detail = ensureDisposal(containerNo)
  if (result.ok) detail.actor = successor
  refresh()
  emit('changed')
}

function holdForPrevious(containerNo: string) {
  const current = String(handover.value?.['接班人员'] ?? '')
  const result = holdClaimForPrevious(containerNo, current)
  announce(result.message, !result.ok)
  refresh()
  emit('changed')
}

function invalidate(containerNo: string) {
  const reason = invalidReason[containerNo]?.trim() || '上一班未交付本班，原入口已失效'
  const result = invalidateContainer(containerNo, reason)
  announce(result.message, !result.ok)
  refresh()
  emit('changed')
}

function dispose(containerNo: string, success: boolean) {
  const detail = ensureDisposal(containerNo)
  const result = registerDisposal(containerNo, detail.actor, detail.destination, success)
  announce(result.message, !result.ok)
  refresh()
  emit('changed')
}

function quickDispose(success = false) {
  const result = registerDisposal(quick.containerNo, quick.actor, quick.destination, success)
  announce(result.message, !result.ok)
  if (result.ok) {
    // 成功即完成待办，清空登记号避免重复提交
    quick.containerNo = ''
    quick.destination = ''
  }
  refresh()
  emit('changed')
}

const todoBoard = computed(() =>
  board.value.filter((item) => item.state === '待领取' || item.state === '已领取'),
)
const referenceBoard = computed(() =>
  board.value.filter((item) => item.state === '已处置' || item.state === '已失效'),
)

onMounted(refresh)

const claimsFor = (containerNo: string) => claimsForContainer(containerNo)
</script>
