<template>
  <!-- 跨模块数据流面板 -->
  <section class="cross-panel" data-testid="cross-panel">
    <header class="cross-panel-head">
      <h3>跨模块数据流分析</h3>
      <div class="cross-actions">
        <button class="btn primary" data-testid="cross-run-all" @click="$emit('run-all')">
          执行全部检查
        </button>
        <button
          class="btn"
          data-testid="cross-apply-mark"
          :disabled="!result || !result.hasFailed"
          @click="$emit('apply-mark')"
        >
          标记受影响记录
        </button>
        <button class="btn ghost" data-testid="cross-clear" @click="$emit('clear')">
          清除结果
        </button>
      </div>
    </header>

    <div class="cross-check-list">
      <button
        v-for="action in actions"
        :key="action.label"
        class="link cross-check-btn"
        data-testid="cross-action-btn"
        @click="$emit('run-single', action)"
      >
        {{ action.label }}
      </button>
    </div>

    <div v-if="result" class="cross-result-area">
      <div class="cross-result-head">
        <span v-if="result.hasFailed" class="cross-status-badge failed">
          异常：{{ result.checks.filter(c => !c.ok).length }} 项
        </span>
        <span v-else class="cross-status-badge ok">全部通过</span>
        <span class="cross-mark-summary" v-if="markResult.marked > 0">
          已标记 {{ markResult.marked }} 条受影响的记录
        </span>
      </div>

      <div class="cross-module-grid">
        <article
          v-for="(info, modKey) in result.moduleSummary"
          :key="modKey"
          class="cross-module-card"
          :class="{ 'has-fail': info.failed > 0 }"
        >
          <span class="cross-module-key">{{ modKey }}</span>
          <span class="cross-module-stat">{{ info.failed }}/{{ info.total }} 项异常</span>
        </article>
      </div>

      <div v-if="result.checks.length" class="cross-check-detail-list">
        <article
          v-for="check in result.checks"
          :key="check.id"
          class="cross-check-item"
          :class="{ 'check-fail': !check.ok, 'check-pass': check.ok }"
        >
          <header class="check-item-head">
            <span class="check-type-badge" :class="check.type">{{ check.type }}</span>
            <span class="check-trigger">{{ check.triggerModule }} → {{ check.targetModule }}</span>
            <span class="check-status">{{ check.ok ? '通过' : '异常' }}</span>
          </header>
          <p class="check-summary">{{ check.summary }}</p>
          <p class="check-detail" v-if="!check.ok">{{ check.detail }}</p>
          <p class="check-meta" v-if="check.affectedRowIds.length">
            影响 {{ check.affectedRowIds.length }} 条 {{ check.targetModule }} 记录
          </p>
        </article>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { CrossFlowAction, CrossFlowResult } from '@/domain/cross-module'

defineProps<{
  actions: CrossFlowAction[]
  result: CrossFlowResult | null
  markResult: { marked: number; byModule: Record<string, number> }
}>()

defineEmits<{
  (event: 'run-all'): void
  (event: 'run-single', action: CrossFlowAction): void
  (event: 'apply-mark'): void
  (event: 'clear'): void
}>()
</script>
