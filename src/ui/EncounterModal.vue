<script setup lang="ts">
import { computed } from 'vue'
import troopsJson from '../config/troops.json'
import type { EncounterAssessment } from '../types/overworld'
import type { TroopStack } from '../types/game'
import type { TroopConfig } from '../types/battle'

const props = defineProps<{
  modelValue: boolean
  assessment: EncounterAssessment | null
  enemyName: string
  mode?: 'field' | 'siege_attack' | 'siege_defense'
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  engage: []
  retreat: []
}>()

const troops = troopsJson as TroopConfig[]
const enemyTroops = computed(() => props.assessment?.enemyTroops ?? [])
const totalEnemy = computed(() => enemyTroops.value.reduce((sum, stack) => sum + stack.count + stack.wounded, 0))
const maxPower = computed(() => Math.max(1, props.assessment?.playerPower ?? 0, props.assessment?.estimatedPower ?? 0))
const playerWidth = computed(() => `${Math.min(100, ((props.assessment?.playerPower ?? 0) / maxPower.value) * 100)}%`)
const enemyWidth = computed(() => `${Math.min(100, ((props.assessment?.estimatedPower ?? 0) / maxPower.value) * 100)}%`)
const labelClass = computed(() => props.assessment?.outcome === 'favorable'
  ? 'bg-[#3A8C7D] text-white'
  : props.assessment?.outcome === 'even' ? 'bg-[#D9A441] text-[#1F1E1C]' : 'bg-[#C83E37] text-white')
const headerKicker = computed(() => (
  props.mode === 'siege_attack' ? '山河纪 · 攻城军情' : props.mode === 'siege_defense' ? '山河纪 · 守城急报' : '山河纪 · 斥候急报'
))
const engageLabel = computed(() => (
  props.mode === 'siege_attack' ? '率军攻城' : props.mode === 'siege_defense' ? '据城迎敌' : '率军迎战'
))
const retreatLabel = computed(() => (
  props.mode === 'siege_attack' ? '暂缓攻城' : props.mode === 'siege_defense' ? '弃城避战' : '撤退避战'
))

function troopName(stack: TroopStack): string {
  // 战斗编制只保存 troopId，展示时映射为配置中的中文兵种名。
  return troops.find((troop) => troop.id === stack.troopId)?.name ?? stack.troopId
}

function engage(): void {
  emit('update:modelValue', false)
  emit('engage')
}

function retreat(): void {
  emit('update:modelValue', false)
  emit('retreat')
}
</script>

<template>
  <Transition name="encounter-modal">
    <!-- 遮罩不能静默关闭遭遇，必须明确迎战或撤退以应用保护时间。 -->
    <div v-if="modelValue && assessment" class="fixed inset-0 z-50 flex items-start justify-center overflow-hidden bg-[#171814]/82 pl-[max(.75rem,var(--safe-area-left))] pr-[max(.75rem,var(--safe-area-right))] pt-[max(.75rem,var(--safe-area-top))] pb-[max(.75rem,var(--safe-area-bottom))] backdrop-blur-sm">
      <section class="relative my-auto flex max-h-[calc(100dvh-max(1.5rem,var(--safe-area-top))-max(1.5rem,var(--safe-area-bottom)))] w-full max-w-2xl flex-col overflow-hidden border-2 border-[#9C7639] bg-[#F5EFE2] text-[#1F1E1C] shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="encounter-title">
        <div class="pointer-events-none absolute inset-1 border border-[#9C7639]/35" />
        <div class="relative flex min-h-0 flex-1 flex-col p-4 sm:p-6">
          <header class="shrink-0 flex items-start justify-between gap-4 border-b border-[#9C7639]/45 pb-3">
            <div>
              <div class="text-[10px] tracking-[.35em] text-[#76613C]">{{ headerKicker }}</div>
              <h2 id="encounter-title" class="mt-1 text-2xl font-bold tracking-[.12em]">{{ enemyName }}</h2>
              <p class="mt-2 text-sm text-[#76613C]">{{ assessment.label }} · 敌军总人数 {{ totalEnemy }}</p>
            </div>
            <span class="rounded-full px-3 py-2 text-xs font-bold" :class="labelClass">{{ assessment.label }}</span>
          </header>

          <div class="min-h-0 flex-1 overflow-y-auto pr-1">
          <section class="mt-3 border border-[#9C7639]/35 bg-white/35 p-3">
            <h3 class="text-xs font-bold tracking-[.18em] text-[#76613C]">敌军编制</h3>
            <div class="mt-3 grid gap-2 sm:grid-cols-2">
              <div v-for="stack in enemyTroops" :key="stack.troopId" class="flex justify-between border-b border-[#9C7639]/20 pb-1 text-sm">
                <span>{{ troopName(stack) }}</span><b>{{ stack.count + stack.wounded }} 人<span v-if="stack.wounded" class="ml-1 text-[#C83E37]">伤 {{ stack.wounded }}</span></b>
              </div>
            </div>
          </section>

          <section class="mt-3 border border-[#9C7639]/35 bg-[#EFE7D7] p-3">
            <div class="flex items-center justify-between text-xs font-bold"><span class="text-[#C83E37]">我军战力 {{ assessment.playerPower }}</span><span class="text-[#2B4C7E]">敌军战力 {{ assessment.estimatedPower }}</span></div>
            <div class="mt-3 flex h-5 overflow-hidden border border-[#9C7639]/35 bg-[#2B4C7E]">
              <div class="h-full bg-[#C83E37]" :style="{ width: playerWidth }" />
              <div class="h-full bg-[#2B4C7E]" :style="{ width: enemyWidth }" />
            </div>
            <p class="mt-2 text-center text-xs text-[#76613C]">战力评估基于当前健康兵力、将领属性与敌军编制</p>
          </section>

          </div>
          <footer class="mt-3 grid shrink-0 gap-2 border-t border-[#9C7639]/35 pt-3 sm:grid-cols-2">
            <button class="min-h-12 border border-[#C83E37] bg-[#C83E37] px-5 font-bold text-[#FFF7E8]" @click="engage">{{ engageLabel }}</button>
            <button class="min-h-12 border border-[#9C7639] bg-transparent px-5 font-bold text-[#514C43]" @click="retreat">{{ retreatLabel }}</button>
          </footer>
        </div>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.encounter-modal-enter-active,.encounter-modal-leave-active{transition:opacity .18s ease}
.encounter-modal-enter-active section,.encounter-modal-leave-active section{transition:transform .18s ease}
.encounter-modal-enter-from,.encounter-modal-leave-to{opacity:0}
.encounter-modal-enter-from section,.encounter-modal-leave-to section{transform:translateY(10px)}
</style>
