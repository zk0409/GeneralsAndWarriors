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

function troopName(stack: TroopStack): string {
  // 战斗编制只保存 troopId，展示时映射为配置中的中文兵种名。
  return troops.find((troop) => troop.id === stack.troopId)?.name ?? stack.troopId
}

function close(): void {
  emit('update:modelValue', false)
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
    <div v-if="modelValue && assessment" class="fixed inset-0 z-50 grid place-items-center bg-[#171814]/82 pl-[max(.75rem,var(--safe-area-left))] pr-[max(.75rem,var(--safe-area-right))] pt-[max(.75rem,var(--safe-area-top))] pb-[max(.75rem,var(--safe-area-bottom))] backdrop-blur-sm" @click.self="close">
      <section class="relative max-h-[calc(100dvh-max(1.5rem,var(--safe-area-top))-max(1.5rem,var(--safe-area-bottom)))] w-full max-w-2xl overflow-y-auto border-2 border-[#9C7639] bg-[#F5EFE2] text-[#1F1E1C] shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="encounter-title">
        <div class="pointer-events-none absolute inset-1 border border-[#9C7639]/35" />
        <div class="relative p-5 sm:p-7">
          <header class="flex items-start justify-between gap-4 border-b border-[#9C7639]/45 pb-4">
            <div>
              <div class="text-[10px] tracking-[.35em] text-[#76613C]">山河纪 · 斥候急报</div>
              <h2 id="encounter-title" class="mt-1 text-2xl font-bold tracking-[.12em]">{{ enemyName }}</h2>
              <p class="mt-2 text-sm text-[#76613C]">{{ assessment.label }} · 敌军总人数 {{ totalEnemy }}</p>
            </div>
            <span class="rounded-full px-3 py-2 text-xs font-bold" :class="labelClass">{{ assessment.label }}</span>
          </header>

          <section class="mt-4 border border-[#9C7639]/35 bg-white/35 p-4">
            <h3 class="text-xs font-bold tracking-[.18em] text-[#76613C]">敌军编制</h3>
            <div class="mt-3 grid gap-2 sm:grid-cols-2">
              <div v-for="stack in enemyTroops" :key="stack.troopId" class="flex justify-between border-b border-[#9C7639]/20 pb-1 text-sm">
                <span>{{ troopName(stack) }}</span><b>{{ stack.count + stack.wounded }} 人<span v-if="stack.wounded" class="ml-1 text-[#C83E37]">伤 {{ stack.wounded }}</span></b>
              </div>
            </div>
          </section>

          <section class="mt-4 border border-[#9C7639]/35 bg-[#EFE7D7] p-4">
            <div class="flex items-center justify-between text-xs font-bold"><span class="text-[#C83E37]">我军战力 {{ assessment.playerPower }}</span><span class="text-[#2B4C7E]">敌军战力 {{ assessment.estimatedPower }}</span></div>
            <div class="mt-3 flex h-5 overflow-hidden border border-[#9C7639]/35 bg-[#2B4C7E]">
              <div class="h-full bg-[#C83E37]" :style="{ width: playerWidth }" />
              <div class="h-full bg-[#2B4C7E]" :style="{ width: enemyWidth }" />
            </div>
            <p class="mt-2 text-center text-xs text-[#76613C]">战力评估基于当前健康兵力、将领属性与敌军编制</p>
          </section>

          <footer class="mt-5 grid gap-2 sm:grid-cols-2">
            <button class="min-h-12 border border-[#C83E37] bg-[#C83E37] px-5 font-bold text-[#FFF7E8]" @click="engage">率军迎战</button>
            <button class="min-h-12 border border-[#9C7639] bg-transparent px-5 font-bold text-[#514C43]" @click="retreat">撤退避战</button>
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
