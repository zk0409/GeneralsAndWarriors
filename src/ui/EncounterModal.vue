<script setup lang="ts">
import { computed } from 'vue'
import factions from '../config/factions.json'
import troopsJson from '../config/troops.json'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'
import type { EncounterAssessment } from '../types/overworld'
import type { TroopStack } from '../types/game'
import type { TroopConfig } from '../types/battle'

const props = defineProps<{
  modelValue: boolean
  assessment: EncounterAssessment | null
  enemyName: string
  mode?: 'field' | 'siege_attack' | 'siege_defense' | 'hideout'
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  engage: []
  sendTroops: []
  retreat: []
}>()

const troops = troopsJson as TroopConfig[]
const game = useGameStore()
const world = useWorldStore()
// 夜袭名单与战场分槽一致，随军副将单列，不计入精锐兵栈。
const raiders = computed(() => [game.hero, ...game.partyCompanions, ...(game.kingdom?.generals.filter(g => g.appointment === 'companion') ?? [])]
  .filter(member => !('id' in member) || !game.woundedCompanionIds.includes(member.id)).map(member => member.name))
const enemyTroops = computed(() => props.assessment?.enemyTroops ?? [])
const totalEnemy = computed(() => enemyTroops.value.reduce((sum, stack) => sum + stack.count + stack.wounded, 0))
// 友军拜访保留兵力预览，告辞不计为撤退。
const friendly = computed(() => props.assessment?.encounterType === 'lord' && props.assessment.hostile === false)
const faction = computed(() => factions.find(entry => entry.id === props.assessment?.factionId))
const maxPower = computed(() => Math.max(1, (props.assessment?.playerPower ?? 0) + (props.assessment?.estimatedPower ?? 0)))
const playerWidth = computed(() => `${Math.min(100, ((props.assessment?.playerPower ?? 0) / maxPower.value) * 100)}%`)
const enemyWidth = computed(() => `${Math.min(100, ((props.assessment?.estimatedPower ?? 0) / maxPower.value) * 100)}%`)
const labelClass = computed(() => props.assessment?.outcome === 'favorable'
  ? 'bg-[#3A8C7D] text-white'
  : props.assessment?.outcome === 'even' ? 'bg-[#D9A441] text-[#1F1E1C]' : 'bg-[#C83E37] text-white')
const headerKicker = computed(() => (
  props.mode === 'hideout' ? '月夜潜袭' : props.mode === 'siege_attack' ? '攻城军情' : props.mode === 'siege_defense' ? '守城急报' : '斥候急报'
))
const engageLabel = computed(() => (
  props.mode === 'hideout' ? '夜间潜入突袭' : props.mode === 'siege_attack' ? '率军攻城' : props.mode === 'siege_defense' ? '据城迎敌' : '率军迎战'
))
const retreatLabel = computed(() => (
  props.mode === 'hideout' ? '撤退' : props.mode === 'siege_attack' ? '暂缓攻城' : props.mode === 'siege_defense' ? '弃城避战' : '撤退避战'
))

function troopName(stack: TroopStack): string {
  // 战斗编制只保存 troopId，展示时映射为配置中的中文兵种名。
  return troops.find((troop) => troop.id === stack.troopId)?.name ?? '未知兵种'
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
  <div v-if="modelValue && assessment" class="veil">
    <section class="scroll-panel max-w-2xl" role="dialog" aria-modal="true" aria-labelledby="encounter-title">
      <header class="shrink-0">
        <h2 id="encounter-title" class="truncate">{{ friendly ? '拜访领主' : headerKicker }} · {{ enemyName }}</h2>
        <span v-if="!friendly" class="px-3 py-1 text-xs" :class="labelClass">{{ assessment.label }}</span>
        <!-- 关闭键与底栏的离开操作走同一条结算路径。 -->
        <button :aria-label="friendly ? '礼貌告辞' : retreatLabel" @click="retreat">×</button>
      </header>
      <div class="scroll-body min-h-0 flex-1 space-y-3 overflow-y-auto">
        <p v-if="friendly" class="ledger">{{ enemyName }} 向你举手致意：「愿你一路顺风。{{ faction?.name }} 的商道上，也许我们还会再见。」</p>
        <p v-else-if="mode === 'siege_attack'" class="text-xs font-bold text-[#305748]">攻城前架设器械约需 {{ (12 / (1 + world.siegeBonus)).toFixed(1) }} 小时 · 工程 {{ game.getActiveRoleSkillLevel('engineerId') }}</p>
        <p v-else-if="mode === 'siege_defense'" class="font-bold text-[#8d3026]">弃城将损失一半税粮与部分繁荣度。</p>
        <section v-if="mode === 'hideout'" class="ledger space-y-1 text-xs">
          <h3 class="font-bold text-[#305748]">精锐突击队 · {{ raiders.join('、') }}</h3>
          <div class="flex flex-wrap gap-x-4"><span v-for="(stack,i) in assessment.playerTroops" :key="i">{{ troopName(stack) }} ×{{ stack.count }}</span></div>
          <p>全员步行潜入，接近守卫或主动攻击会惊动营地。清剿成功后自动交差。</p>
        </section>
        <section class="ledger">
          <h3 class="font-bold">{{ friendly ? faction?.name : mode === 'hideout' ? '匪巢守敌' : '敌军编制' }} · {{ totalEnemy }} 人</h3>
          <div class="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
            <div v-for="stack in enemyTroops" :key="stack.troopId" class="flex justify-between border-b border-[#9C7639]/20 text-xs">
              <span>{{ troopName(stack) }}</span><b>{{ stack.count + stack.wounded }} 人<span v-if="stack.wounded"> · 伤 {{ stack.wounded }}</span></b>
            </div>
          </div>
        </section>
        <section class="ledger">
          <div class="flex justify-between text-xs font-bold"><span>我军战力 {{ assessment.playerPower }}</span><span>{{ friendly ? '对方' : '敌军' }}战力 {{ assessment.estimatedPower }}</span></div>
          <div class="mt-2 flex h-2"><div class="bg-[#8d3026]" :style="{width: playerWidth}"/><div class="bg-[#2b4c7e]" :style="{width: enemyWidth}"/></div>
          <p v-if="friendly" class="mt-2 text-xs text-[#8d3026]">强行开战将向{{ faction?.name }}宣战，其领主与据点将与你敌对。</p>
        </section>
      </div>
      <footer class="shrink-0">
        <button class="flex-1" @click="retreat">{{ friendly ? '礼貌告辞' : retreatLabel }}</button>
        <!-- 坐镇同样会宣战，明确提示拜访中立领主的后果。 -->
        <button class="flex-1" :disabled="mode === 'hideout' && !assessment.playerTroops?.length" @click="emit('sendTroops')">{{ mode === 'hideout' ? '坐镇清剿' : '坐镇指挥' }}{{ friendly ? '（宣战）' : '' }}</button>
        <button class="primary flex-1" @click="engage">{{ friendly ? '强行开战（宣战）' : engageLabel }}</button>
      </footer>
    </section>
  </div>
</template>
