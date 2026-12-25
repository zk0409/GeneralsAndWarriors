<script setup lang="ts">
import { computed, ref } from 'vue'

export interface PolicyItemView {
  id: string
  name: string
  description: string
  influenceCost: number
  enacted: boolean
  supportPercent: number
  positiveTags: string[]
  negativeTags: string[]
}

const props = defineProps<{
  policies: PolicyItemView[]
  playerInfluence: number
  canVote: boolean
  isRuler: boolean
  activeModifiersSummary: Array<{ label: string; value: string; positive: boolean }>
  lastVoteFeedback?: string
}>()

const emit = defineEmits<{
  enact: [policyId: string]
  repeal: [policyId: string]
}>()

const filter = ref<'all' | 'enacted' | 'pending'>('all')
const enactedCount = computed(() => props.policies.filter(policy => policy.enacted).length)
const visiblePolicies = computed(() => props.policies.filter(policy =>
  filter.value === 'all' || (filter.value === 'enacted' ? policy.enacted : !policy.enacted),
))
</script>

<template>
  <section class="flex h-full min-h-0 flex-col text-sm">
    <div class="shrink-0 border-b border-[#9C7639]/35 px-2 py-1.5">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong class="text-[#1F1E1C]">已颁布 {{ enactedCount }}/14</strong>
        <span class="tabular-nums text-[#76613C]">影响力 {{ playerInfluence }}</span>
        <span v-if="isRuler" class="text-xs font-semibold text-[#B8322A]">君主表决权</span>
        <div class="flex min-w-0 flex-1 flex-wrap gap-1">
          <span
            v-for="modifier in activeModifiersSummary"
            :key="`${modifier.label}-${modifier.value}`"
            class="rounded-sm border px-1.5 py-0.5 text-[11px]"
            :class="modifier.positive ? 'border-[#2B6D62]/40 bg-[#2B6D62]/10 text-[#24594f]' : 'border-[#B8322A]/35 bg-[#B8322A]/10 text-[#9d2b24]'"
          >{{ modifier.label }} {{ modifier.value }}</span>
          <span v-if="!activeModifiersSummary.length" class="text-xs text-[#76613C]">暂无生效修正</span>
        </div>
      </div>
      <nav class="mt-1.5 flex gap-1" aria-label="法案筛选">
        <button class="min-h-11 px-3 text-xs" :aria-pressed="filter === 'all'" @click="filter = 'all'">全部</button>
        <button class="min-h-11 px-3 text-xs" :aria-pressed="filter === 'enacted'" @click="filter = 'enacted'">已颁布</button>
        <button class="min-h-11 px-3 text-xs" :aria-pressed="filter === 'pending'" @click="filter = 'pending'">未颁布</button>
      </nav>
      <p
        v-if="lastVoteFeedback"
        class="mt-1 border border-[#9C7639]/40 bg-[#fff7e6]/70 px-2 py-1 text-xs text-[#5d4828]"
        role="status"
      >{{ lastVoteFeedback }}</p>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      <div class="grid grid-cols-1 gap-2 md:grid-cols-2">
        <article v-for="policy in visiblePolicies" :key="policy.id" class="ledger flex min-w-0 flex-col gap-1.5 p-2">
          <div class="flex items-start justify-between gap-2">
            <h3 class="min-w-0 flex-1 font-bold text-[#1F1E1C]">{{ policy.name }}</h3>
            <span
              v-if="policy.enacted"
              class="shrink-0 border border-[#2B6D62]/50 bg-[#2B6D62]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#24594f]"
            >生效中</span>
          </div>
          <p class="text-xs leading-snug text-[#5c5141]">{{ policy.description }}</p>
          <div class="flex flex-wrap gap-1">
            <span
              v-for="tag in policy.positiveTags"
              :key="`positive-${tag}`"
              class="border border-[#2B6D62]/35 bg-[#2B6D62]/10 px-1.5 py-0.5 text-[11px] text-[#24594f]"
            >{{ tag }}</span>
            <span
              v-for="tag in policy.negativeTags"
              :key="`negative-${tag}`"
              class="border border-[#B8322A]/30 bg-[#B8322A]/10 px-1.5 py-0.5 text-[11px] text-[#9d2b24]"
            >{{ tag }}</span>
          </div>
          <div class="mt-auto">
            <div class="mb-1 flex items-center justify-between text-[11px]">
              <span>贵族支持率</span>
              <span class="tabular-nums">{{ Math.round(Math.max(0, Math.min(100, policy.supportPercent))) }}%</span>
            </div>
            <div class="h-1.5 overflow-hidden bg-[#1F1E1C]/15" role="meter" :aria-valuenow="Math.round(Math.max(0, Math.min(100, policy.supportPercent)))" aria-valuemin="0" aria-valuemax="100" :aria-label="`${policy.name}支持率`">
              <div class="h-full bg-[#2B6D62]" :style="{ width: `${Math.max(0, Math.min(100, policy.supportPercent))}%` }" />
            </div>
          </div>
          <button
            class="min-h-11 w-full px-2 text-xs"
            :class="policy.enacted ? '' : 'primary'"
            :disabled="!canVote || playerInfluence < policy.influenceCost"
            @click="policy.enacted ? emit('repeal', policy.id) : emit('enact', policy.id)"
          >{{ policy.enacted ? `废除法案 · ${policy.influenceCost} 影响力` : `颁布法案 · ${policy.influenceCost} 影响力` }}</button>
        </article>
        <p v-if="!visiblePolicies.length" class="ledger col-span-full text-center text-[#76613C]">此筛选下暂无法案</p>
      </div>
    </div>
  </section>
</template>
