<script setup lang="ts">
import { computed } from 'vue'
import factions from '../config/factions.json'
import troopsJson from '../config/troops.json'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'
import type { EncounterAssessment } from '../types/overworld'
import type { TroopStack, UrgentDefenseAlert } from '../types/game'
import type { TroopConfig } from '../types/battle'
import CharacterPortrait from './CharacterPortrait.vue'
import GameIcon from './GameIcon.vue'

const props = defineProps<{
  modelValue: boolean
  assessment: EncounterAssessment | null
  enemyName: string
  mode?: 'field' | 'siege_attack' | 'siege_defense' | 'hideout'
  aiSiegeAlert?: UrgentDefenseAlert | null
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  engage: []
  sendTroops: []
  retreat: []
  siegeReliefField: []
  siegeReliefBreakIn: []
  startPersuasion: []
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
const playerFactionId = computed(() => game.kingdom ? 'player' : game.vassalFactionId ?? game.mercenaryFactionId)
// 敌对与中立领主均可游说，但不允许劝降己方势力领主。
const canPersuade = computed(() => props.assessment?.encounterType === 'lord'
  && Boolean(props.assessment.factionId && props.assessment.factionId !== playerFactionId.value)
  && (game.politicalRank === 'ruler' || game.politicalRank === 'vassal'))
const armySupport = computed(() => game.activeArmy?.status === 'active' ? game.getArmyBattleReinforcements() : null)
const faction = computed(() => factions.find(entry => entry.id === props.assessment?.factionId))
const encounterPortraitId = computed(() => props.assessment?.encounterType === 'lord'
  ? props.assessment.enemyPartyId
  : props.assessment?.factionId ?? 'ranger')
const maxPower = computed(() => Math.max(1, (props.assessment?.playerPower ?? 0) + (props.assessment?.estimatedPower ?? 0)))
const playerWidth = computed(() => `${Math.min(100, ((props.assessment?.playerPower ?? 0) / maxPower.value) * 100)}%`)
const enemyWidth = computed(() => `${Math.min(100, ((props.assessment?.estimatedPower ?? 0) / maxPower.value) * 100)}%`)
// 解围预览只展示估算值，实际选择突入时再由战役状态结算。
const breakInCost = computed(() => props.aiSiegeAlert
  ? game.calculateBreakInCost(props.aiSiegeAlert.townId, props.aiSiegeAlert.attackerLordId)
  : { wounded: 0, killed: 0 })
const labelClass = computed(() => props.assessment?.outcome === 'favorable'
  ? 'bg-[#3A8C7D] text-white'
  : props.assessment?.outcome === 'even' ? 'bg-[#D9A441] text-[#1F1E1C]' : 'bg-[#C83E37] text-white')
const headerKicker = computed(() => (
  props.aiSiegeAlert ? '驰援解围' : props.mode === 'hideout' ? '月夜潜袭' : props.mode === 'siege_attack' ? '攻城军情' : props.mode === 'siege_defense' ? '守城急报' : '斥候急报'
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

// 关闭战术选择并交由父级发动城外野战。
function chooseReliefField(): void {
  emit('update:modelValue', false)
  emit('siegeReliefField')
}

// 关闭战术选择并交由父级应用突入损耗。
function chooseReliefBreakIn(): void {
  emit('update:modelValue', false)
  emit('siegeReliefBreakIn')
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
        <section class="encounter-identity ledger">
          <CharacterPortrait :portrait-id="encounterPortraitId" :alt="`${enemyName}半身立绘`" class="encounter-portrait" />
          <div class="min-w-0">
            <p class="mb-1 text-[9px] tracking-[.2em] text-[#927848]">{{ friendly ? 'LORD OF THE REALM' : 'THE ENCOUNTER' }}</p>
            <h3 class="text-lg font-bold text-[#53666b]">{{ enemyName }}</h3>
            <p class="mt-1 text-xs text-[#728388]">{{ faction?.name ?? (mode === 'hideout' ? '荒野匪巢' : '荒野势力') }} · {{ friendly ? '领主来访' : mode === 'hideout' ? '月夜突袭' : '列阵相对' }}</p>
            <p class="mt-2 text-xs leading-5">{{ friendly ? '向你举手致意，等待你的来意。' : '斥候送来最新军情。审视对方阵容，选择你的战术。' }}</p>
          </div>
          <GameIcon class="encounter-seal" :name="friendly ? 'banner' : 'sword'" :size="32" />
        </section>
        <section v-if="aiSiegeAlert" class="ledger space-y-1 text-xs">
          <h3 class="font-bold text-[#8d3026]">{{ aiSiegeAlert.townName }}正遭围攻</h3>
          <p>围城进度 {{ Math.round(aiSiegeAlert.progress * 100) }}% · 守军粮草约 {{ aiSiegeAlert.defenderFoodDays.toFixed(1) }} 天</p>
          <p>杀入城内预计伤兵 {{ breakInCost.wounded }} 人、阵亡 {{ breakInCost.killed }} 人。</p>
        </section>
        <p v-if="friendly" class="ledger">{{ enemyName }} 向你举手致意：「愿你一路顺风。{{ faction?.name }} 的商道上，也许我们还会再见。」</p>
        <div v-if="armySupport && armySupport.totalAddedTroops > 0" class="inline-flex min-h-11 items-center rounded border border-emerald-500/50 bg-emerald-900/15 px-3 text-xs font-bold text-emerald-800">
          大军团协同参战：+{{ armySupport.totalAddedTroops }} 名友军（{{ armySupport.participatingLordIds.length }} 位领主）
        </div>
        <button v-if="canPersuade" class="primary min-h-11 w-full" @click="emit('update:modelValue', false); emit('startPersuasion')">四轮游说劝降</button>
        <p v-if="!friendly && mode === 'siege_attack'" class="text-xs font-bold text-[#305748]">攻城前架设器械约需 {{ (12 / (1 + world.siegeBonus)).toFixed(1) }} 小时 · 工程 {{ game.getActiveRoleSkillLevel('engineerId') }}</p>
        <p v-if="!friendly && mode === 'siege_defense'" class="font-bold text-[#8d3026]">弃城将损失一半税粮与部分繁荣度。</p>
        <section v-if="mode === 'hideout'" class="ledger space-y-1 text-xs">
          <h3 class="font-bold text-[#305748]">精锐突击队 · {{ raiders.join('、') }}</h3>
          <div class="flex flex-wrap gap-x-4"><span v-for="(stack,i) in assessment.playerTroops" :key="i">{{ troopName(stack) }} ×{{ stack.count }}</span></div>
          <p>全员步行潜入，接近守卫或主动攻击会惊动营地。清剿成功后自动交差。</p>
        </section>
        <section class="ledger">
          <h3 class="font-bold">{{ friendly ? faction?.name : mode === 'hideout' ? '匪巢守敌' : '敌军编制' }} · {{ totalEnemy }} 人</h3>
          <div class="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
            <div v-for="stack in enemyTroops" :key="stack.troopId" class="flex justify-between border-b border-[#9C7639]/20 text-xs">
              <span><GameIcon :name="troops.find(troop => troop.id === stack.troopId)?.isHorseArcher ? 'horse-archer' : troops.find(troop => troop.id === stack.troopId)?.squadType ?? 'infantry'" :size="15" /> {{ troopName(stack) }}</span><b>{{ stack.count + stack.wounded }} 人<span v-if="stack.wounded"> · 伤 {{ stack.wounded }}</span></b>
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
        <template v-if="aiSiegeAlert">
          <button class="min-h-11 flex-1" @click="retreat">暂避撤离</button>
          <button class="min-h-11 flex-1" @click="chooseReliefBreakIn">杀入城内协助守城</button>
          <button class="primary min-h-11 flex-1" @click="chooseReliefField">城外野战解围</button>
        </template>
        <template v-else>
          <button class="flex-1" @click="retreat">{{ friendly ? '礼貌告辞' : retreatLabel }}</button>
          <!-- 坐镇同样会宣战，明确提示拜访中立领主的后果。 -->
          <button class="flex-1" :disabled="mode === 'hideout' && !assessment.playerTroops?.length" @click="emit('sendTroops')">{{ mode === 'hideout' ? '坐镇清剿' : '坐镇指挥' }}{{ friendly ? '（宣战）' : '' }}</button>
          <button class="primary flex-1" @click="engage">{{ friendly ? '强行开战（宣战）' : engageLabel }}</button>
        </template>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.encounter-identity { display:flex; align-items:center; position:relative; gap:17px; padding:10px 15px 10px 10px; background:linear-gradient(110deg,#f1f8f2d9,#fffdf5b3); }
.encounter-portrait { width:96px; height:120px; }
.encounter-seal { position:absolute; right:13px; top:10px; opacity:.2; }
@media (orientation:landscape) and (max-height:430px) {
  .encounter-identity { gap:12px; padding:7px 12px 7px 7px; }
  .encounter-portrait { width:64px; height:80px; }
  .encounter-identity h3 { font-size:16px; }
  .encounter-identity p { margin-top:3px; line-height:1.5; }
}
</style>
