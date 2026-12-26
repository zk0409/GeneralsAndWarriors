<script setup lang="ts">
import GameIcon from './GameIcon.vue'
import { computed, ref, watch } from 'vue'
import buildingsJson from '../config/buildings.json'
import culturesJson from '../config/cultures.json'
import factionsJson from '../config/factions.json'
import policiesJson from '../config/policies.json'
import townsJson from '../config/towns.json'
import troopsJson from '../config/troops.json'
import { useGameStore } from '../store/useGameStore'
import { useSaveStore } from '../store/useSaveStore'
import { useWorldStore } from '../store/useWorldStore'
import type { KingdomFlagColor } from '../types/game'
import type { BuildingId, DailyProjectId, PolicyId } from '../types/politics'
import FiefManagePanel from './FiefManagePanel.vue'
import KingdomCreateModal from './KingdomCreateModal.vue'
import KingdomDiplomacyPanel from './KingdomDiplomacyPanel.vue'
import KingdomPoliciesPanel from './KingdomPoliciesPanel.vue'
import KingdomVassalsPanel from './KingdomVassalsPanel.vue'

type TabId = 'overview' | 'fiefs' | 'policies' | 'diplomacy' | 'vassals'
const props = defineProps<{ modelValue: boolean; initialTab?: TabId; initialTownId?: string | null }>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  siegeAttack: [townId: string]
  siegeDefense: [townId: string, enemyId: string]
  openArmyAssembly: []
  openPersuasion: [lordId: string]
  openVictoryScroll: []
}>()

const game = useGameStore()
const world = useWorldStore()
const saveStore = useSaveStore()
const towns = townsJson as Array<{ id: string; name: string; settlementType?: string; style?: string; culture?: string }>
const troops = troopsJson as Array<{ id: string; name: string }>
const cultures = (culturesJson as unknown as { cultures: Array<{ id: string; name: string; description?: string; passives?: Record<string, number> }> }).cultures
const factions = factionsJson as Array<{
  id: string
  name: string
  cultureId: string
  primaryColor: string
  kingId: string
  clans: Array<{ id: string; name: string; leaderId: string }>
  lords: Array<{ id: string; name: string; clanId: string; isKing?: boolean }>
}>
const buildings = buildingsJson as unknown as {
  buildings: Array<{ id: BuildingId; name: string; description: string; maxLevel: number; costs: number[]; buildDays: number[] }>
  dailyProjects: Array<{ id: DailyProjectId; name: string; description: string; effects: Record<string, number> }>
}
const tabs: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: '王国概况与征伐' },
  { id: 'fiefs', label: '封地治理' },
  { id: 'policies', label: '政策法案' },
  { id: 'diplomacy', label: '六国外交与阶梯' },
  { id: 'vassals', label: '封臣与军团' },
]
const activeTab = ref<TabId>('overview')
const showCreateKingdom = ref(false)
const kingdomMessage = ref('')
const lastVoteFeedback = ref('')
const diplomacyMessage = ref('')
const selectedTownId = ref('')
const troopNames = new Map(troops.map(troop => [troop.id, troop.name]))
const cultureName = (cultureId: string | undefined) => cultures.find(culture => culture.id === cultureId)?.name ?? cultureId ?? '未知文化'

const townRows = computed(() => towns
  .filter(town => town.settlementType === 'town' || town.settlementType === 'castle' || town.style === 'fortress')
  .map(town => ({ ...town, state: world.townStates[town.id], threat: world.findThreateningEnemyForTown(town.id, 32) })))
const ownedFiefs = computed(() => townRows.value.filter(town => town.state?.ownerId === 'player'))
const controlledFiefs = computed(() => ownedFiefs.value.length)
const selectedTown = computed(() => ownedFiefs.value.find(town => town.id === selectedTownId.value) ?? ownedFiefs.value[0] ?? null)
const selectedFiefState = computed(() => selectedTown.value ? game.ensureFiefState(selectedTown.value.id) : null)
const politicalRankLabel = computed(() => ({
  independent: '独立家族', mercenary: '雇佣兵', vassal: '封臣', ruler: '一国之君',
}[game.politicalRank] ?? '独立家族'))
const playerFactionId = computed(() => game.kingdom ? 'player' : game.vassalFactionId ?? game.mercenaryFactionId ?? null)

watch(() => props.modelValue, open => {
  if (!open) return
  activeTab.value = props.initialTab ?? 'overview'
  // 从领主大厅进入时优先选中刚才查看的那座封地。
  selectedTownId.value = ownedFiefs.value.find(town => town.id === props.initialTownId)?.id ?? ownedFiefs.value[0]?.id ?? ''
  kingdomMessage.value = ''
  lastVoteFeedback.value = ''
  diplomacyMessage.value = ''
})
watch(() => props.initialTab, tab => {
  if (props.modelValue && tab) activeTab.value = tab
})
watch(ownedFiefs, fiefs => {
  if (!fiefs.some(fief => fief.id === selectedTownId.value)) selectedTownId.value = fiefs[0]?.id ?? ''
})

const fiefGovernors = computed(() => {
  const members = [...game.companions]
  if (game.spouse && !members.some(member => member.id === game.spouse!.id)) members.push(game.spouse)
  return members.map(member => ({
    id: member.id,
    name: member.name,
    cultureName: cultureName(member.cultureId),
    sameCulture: member.cultureId === selectedFiefState.value?.cultureId,
    stewardLevel: member.skills.steward,
  }))
})
const fiefView = computed(() => {
  const town = selectedTown.value
  const fief = selectedFiefState.value
  if (!town || !fief) return null
  const governor = [...game.companions, ...(game.spouse ? [game.spouse] : [])]
    .find(member => member.governorTownId === town.id)
  const queued = fief.constructionQueue[0]
  return {
    fiefName: town.name,
    fiefType: town.settlementType === 'castle' ? 'castle' as const : 'town' as const,
    cultureName: cultureName(fief.cultureId),
    governorName: governor?.name ?? null,
    governorSameCulture: governor ? governor.cultureId === fief.cultureId : undefined,
    availableGovernors: fiefGovernors.value,
    stats: {
      prosperity: fief.prosperity,
      loyalty: fief.loyalty,
      security: fief.security,
      foodSurplus: fief.foodSurplus,
      loyaltyDelta: 0,
      prosperityDelta: 0,
      rebellionRisk: fief.rebellionRisk > 0 || fief.rebellionActive,
    },
    buildings: buildings.buildings.map(building => {
      const level = fief.buildings[building.id] ?? 0
      const queue = fief.constructionQueue.find(item => item.buildingId === building.id)
      const targetLevel = queue?.targetLevel ?? level
      return {
        id: building.id,
        name: building.name,
        description: building.description,
        level,
        maxLevel: building.maxLevel,
        nextCost: building.costs[Math.min(level, building.costs.length - 1)] ?? 0,
        buildDays: building.buildDays[Math.min(level, building.buildDays.length - 1)] ?? 0,
        isQueued: Boolean(queue),
        progressPct: queue && queued ? Math.min(100, Math.round(queue.progressDays / Math.max(1, building.buildDays[targetLevel - 1] ?? 1) * 100)) : 0,
      }
    }),
    dailyProjects: buildings.dailyProjects.map(project => ({
      id: project.id,
      name: project.name,
      description: project.description,
      effectLabel: Object.entries(project.effects).map(([key, value]) => `${key} ${value > 0 ? '+' : ''}${value}`).join(' · '),
    })),
    activeDailyProjectId: fief.dailyProject ?? '',
    playerGold: game.gold,
  }
})

const policyViews = computed(() => policiesJson.map(policy => {
  const enacted = game.enactedPolicies.includes(policy.id as PolicyId)
  const clans = world.getFactionClans(playerFactionId.value ?? 'player')
  const support = clans.reduce((sum, clan) => sum + Number(clan.policySupport?.[policy.id as PolicyId] ?? (enacted ? 0.65 : 0.35)), 0)
  const tags = Object.entries(policy.effects as unknown as Record<string, number>)
  return {
    id: policy.id,
    name: policy.name,
    description: policy.description,
    influenceCost: policy.influenceCost,
    enacted,
    supportPercent: support / Math.max(1, clans.length) * 100,
    positiveTags: tags.filter(([, value]) => value > 0).map(([key, value]) => `${key} +${value}`),
    negativeTags: tags.filter(([, value]) => value < 0).map(([key, value]) => `${key} ${value}`),
  }
}))
const activeModifiersSummary = computed(() => Object.entries(game.activePolicyModifiers).filter(([, value]) => value !== 0).map(([label, value]) => ({
  label, value: `${value > 0 ? '+' : ''}${Number(value).toFixed(2)}`, positive: value > 0,
})))

const diplomacyViews = computed(() => factions
  .filter(faction => faction.id !== playerFactionId.value)
  .map(faction => {
    const factionLords = world.worldLords.filter(lord => lord.factionId === faction.id)
    const factionFiefs = Object.values(world.townStates).filter(state => state.ownerFactionId === faction.id)
    const leader = factionLords.find(lord => lord.id === faction.kingId) ?? factionLords[0]
    const relation = faction.clans.reduce((sum, clan) => sum + (game.lordRelations[clan.id] ?? game.lordRelations[clan.leaderId] ?? 0), 0) / Math.max(1, faction.clans.length)
    const tribute = game.diplomacy.tributes.reduce((sum, item) => {
      if (item.payerId === 'player' && item.receiverId === faction.id) return sum - item.dailyAmount
      if (item.receiverId === 'player' && item.payerId === faction.id) return sum + item.dailyAmount
      return sum
    }, 0)
    return {
      id: faction.id,
      name: faction.name,
      cultureName: cultureName(faction.cultureId),
      color: faction.primaryColor,
      leaderName: leader?.name ?? faction.name,
      relation: Math.round(relation),
      fiefCount: factionFiefs.length,
      totalStrength: factionLords.reduce((sum, lord) => sum + lord.troops.reduce((total, stack) => total + stack.count, 0), 0),
      atWar: world.areFactionsAtWar(playerFactionId.value ?? 'player', faction.id),
      isPlayerKingdom: faction.id === playerFactionId.value,
      tributeDaily: tribute,
      estimatedPeaceTribute: game.estimatePeaceTribute(faction.id),
      warLedger: game.warLedgers[`${[playerFactionId.value ?? 'player', faction.id].sort().join('|')}`],
    }
  }))

const activeArmySummary = computed(() => game.activeArmy?.status === 'active' ? {
  lordCount: game.activeArmy.joinedLords.length,
  totalTroops: game.activeArmy.joinedLords.reduce((sum, lord) => sum + lord.troops.reduce((total, stack) => total + stack.count, 0), 0),
  cohesion: game.activeArmy.cohesion,
} : null)
const vassalViews = computed(() => world.getFactionClans(playerFactionId.value ?? 'player').map(clan => ({
  id: clan.id,
  name: clan.name,
  leaderName: world.worldLords.find(lord => lord.id === clan.leaderId)?.name ?? clan.name,
  tier: clan.tier,
  relation: game.lordRelations[clan.id] ?? clan.relation,
  fiefNames: clan.fiefIds.map(id => towns.find(town => town.id === id)?.name ?? id),
  totalStrength: clan.strength,
  isRuler: Boolean(clan.isRuler),
  isPlayer: Boolean(clan.isPlayer || clan.id === 'player_clan'),
  inActiveArmy: Boolean(game.activeArmy?.joinedLords.some(lord => clan.memberIds?.includes(lord.id))),
})))
const defectionViews = computed(() => world.worldLords
  .filter(lord => lord.factionId !== playerFactionId.value && !lord.factionId.startsWith('rebel_'))
  .map(lord => {
    const faction = factions.find(item => item.id === lord.factionId)
    const clan = world.getFactionClans(lord.factionId).find(item => item.memberIds?.includes(lord.id))
    return {
      lordId: lord.id,
      lordName: lord.name,
      clanName: lord.clanName,
      factionName: faction?.name ?? lord.factionId,
      factionColor: faction?.primaryColor ?? '#7a5b3a',
      relation: game.lordRelations[lord.id] ?? game.lordRelations[clan?.id ?? ''] ?? 0,
      fiefCount: clan?.fiefIds.length ?? 0,
      isLandless: !(clan?.fiefIds.length),
      atWar: world.areFactionsAtWar(playerFactionId.value ?? 'player', lord.factionId),
    }
  }))

const createCultures = computed(() => cultures.map(culture => ({
  id: culture.id,
  name: culture.name,
  bonusSummary: Object.entries(culture.passives ?? {}).map(([key, value]) => `${key} +${value}`).join(' · ') || '均衡发展',
})))
const createPolicies = computed(() => policiesJson.map(policy => ({ id: policy.id, name: policy.name, summary: policy.description })))
const createBlockReason = computed(() => game.canFoundKingdom ? '' : '需要家族 T4 且至少拥有一座城镇或城堡')

function close(): void { emit('update:modelValue', false) }
function createKingdom(payload: { name: string; flagColor: KingdomFlagColor; cultureId: string; initialPolicies: string[] }): void {
  if (!game.foundKingdom(payload.name, payload.flagColor, { cultureId: payload.cultureId as never, initialPolicies: payload.initialPolicies as PolicyId[] })) {
    kingdomMessage.value = '建国条件尚未满足'
    return
  }
  showCreateKingdom.value = false
  kingdomMessage.value = '王国已建立，初始法案已经生效'
  saveStore.autoSave()
}
function launchSiege(townId: string): void { close(); emit('siegeAttack', townId) }
function launchDefense(townId: string, enemyId: string): void { close(); emit('siegeDefense', townId, enemyId) }
// 将王国将领任命为随军副将、封地总督或撤销现有职务。
function updateGeneral(generalId: string, event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (value === 'companion') game.appointGeneral(generalId, 'companion')
  else if (value.startsWith('governor:')) game.appointGeneral(generalId, 'governor', value.slice('governor:'.length))
  else game.appointGeneral(generalId, null)
  saveStore.autoSave()
}
function assignGovernor(memberId: string | null): void {
  if (!selectedTown.value) return
  const members = [...game.companions, ...(game.spouse ? [game.spouse] : [])]
  const member = members.find(item => item.id === memberId)
  if (member) game.assignCompanionGovernor(member.id, selectedTown.value.id)
  else {
    const current = members.find(item => item.governorTownId === selectedTown.value!.id)
    if (current) game.assignCompanionGovernor(current.id, null)
  }
  saveStore.autoSave()
}
function queueBuilding(buildingId: string): void {
  if (!selectedTown.value) return
  const result = game.queueFiefBuilding(selectedTown.value.id, buildingId as BuildingId)
  kingdomMessage.value = result.success ? '建筑已加入施工队列' : result.reason ?? '无法排入施工队列'
  saveStore.autoSave()
}
function setDailyProject(projectId: string): void {
  // 仅在治理状态成功更新后写入自动存档。
  if (selectedTown.value && game.setFiefDailyProject(selectedTown.value.id, projectId as DailyProjectId)) saveStore.autoSave()
}
function votePolicy(policyId: string, action: 'enact' | 'repeal'): void {
  const result = game.votePolicy(policyId as PolicyId, action)
  lastVoteFeedback.value = result.passed ? `${action === 'enact' ? '法案已颁布' : '法案已废除'}：支持 ${result.support} / 反对 ${result.opposition}` : result.reason ?? '法案未通过'
  saveStore.autoSave()
}
function joinMercenary(factionId: string): void { const result = game.joinAsMercenary(factionId); diplomacyMessage.value = result.success ? '已签订雇佣兵契约' : result.reason ?? '无法加入'; saveStore.autoSave() }
function swearVassal(factionId: string): void { const result = game.swearVassalOath(factionId); diplomacyMessage.value = result.success ? '已宣誓效忠并成为封臣' : result.reason ?? '无法宣誓'; saveStore.autoSave() }
function leaveKingdom(keepFiefs: boolean): void { const result = game.leaveCurrentKingdom(keepFiefs); diplomacyMessage.value = result.success ? '已离开当前王国' : result.reason ?? '无法离开'; saveStore.autoSave() }
function declareWar(factionId: string): void { const result = game.declareKingdomWar(factionId); diplomacyMessage.value = result.success ? '战争宣言已送达' : result.reason ?? '无法宣战'; saveStore.autoSave() }
function proposePeace(factionId: string): void { const result = game.proposeKingdomPeace(factionId); diplomacyMessage.value = result.success ? '和平协议已经签署' : result.reason ?? '无法议和'; saveStore.autoSave() }
function grantFiefBonus(clanId: string): void {
  if (game.influence < 20) return
  game.influence -= 20
  game.lordRelations[clanId] = (game.lordRelations[clanId] ?? 0) + 10
  kingdomMessage.value = '已花费 20 影响力，家族关系提升 10'
  saveStore.autoSave()
}
</script>

<template>
  <div v-if="modelValue" class="veil" @click.self="close">
    <section class="scroll-panel h-[390px] max-w-5xl" role="dialog" aria-modal="true" aria-labelledby="kingdom-title">
      <header class="shrink-0">
        <div class="min-w-0 flex-1">
          <h2 id="kingdom-title" class="truncate">{{ game.kingdom?.name ?? '王国命令中心' }}</h2>
          <p class="truncate text-xs">{{ politicalRankLabel }} · 影响力 {{ game.influence }} · 封地 {{ controlledFiefs }}/12 · {{ game.gold }} 第纳尔</p>
        </div>
        <span v-if="kingdomMessage" class="truncate text-xs text-[#305748]" role="status">{{ kingdomMessage }}</span>
        <button class="min-h-11 min-w-11" aria-label="关闭王国面板" @click="close">×</button>
      </header>
      <nav class="flex shrink-0 gap-1 overflow-x-auto px-2 pt-2" aria-label="王国页签">
        <button v-for="tab in tabs" :key="tab.id" class="min-h-11 shrink-0 px-3 text-xs" :aria-pressed="activeTab === tab.id" @click="activeTab = tab.id">{{ tab.label }}</button>
      </nav>
      <div class="scroll-body min-h-0 flex-1 overflow-y-auto">
        <section v-if="activeTab === 'overview'" class="space-y-3 p-2">
          <div class="grid grid-cols-2 gap-2 md:grid-cols-4">
            <div class="ledger"><b class="block text-xs">政治等级</b><strong>{{ politicalRankLabel }}</strong></div>
            <div class="ledger"><b class="block text-xs">文化</b><strong>{{ cultureName(game.kingdomCultureId ?? game.hero.cultureId) }}</strong></div>
            <div class="ledger"><b class="block text-xs">统一进度</b><strong>{{ Math.round(game.victoryStats.unificationProgress * 100) }}%</strong></div>
            <div class="ledger"><b class="block text-xs">王国封地</b><strong>{{ controlledFiefs }} / 12</strong></div>
          </div>
          <div class="flex flex-wrap gap-2">
            <button v-if="!game.kingdom && game.canFoundKingdom" class="primary min-h-11 px-3" @click="showCreateKingdom = true">自立建国</button>
            <button v-if="game.kingdom" class="primary min-h-11 px-3" @click="game.collectKingdomTaxes(); kingdomMessage = '已征收全境税粮'; saveStore.autoSave()">征收税粮</button>
            <button v-if="game.hasUnifiedKingdom" class="min-h-11 px-3" @click="emit('openVictoryScroll')">查看统一史诗卷轴</button>
          </div>
          <p v-if="!game.kingdom" class="ledger text-xs">建国需要家族 T4 并拥有一座城镇或城堡。外交页可以加入雇佣兵契约或宣誓效忠。</p>
          <section class="ledger">
            <h3 class="mb-1 font-bold">城镇与城堡</h3>
            <article v-for="town in townRows" :key="town.id" class="flex min-h-12 flex-wrap items-center gap-2 border-t border-[#9C7639]/25 py-1.5">
              <div class="min-w-0 flex-1">
                <b>{{ town.name }}</b>
                <span class="ml-2 text-xs text-[#76613C]">{{ town.state?.ownerId === 'player' ? '我方封地' : town.state?.ownerId === 'enemy' ? '敌方' : '中立' }} · 驻军 {{ town.state?.garrison.reduce((sum, stack) => sum + stack.count, 0) ?? 0 }}</span>
              </div>
              <button v-if="town.state?.ownerId === 'enemy'" class="primary min-h-11 px-2 text-xs" @click="launchSiege(town.id)">讨伐攻城</button>
              <button v-else-if="town.threat && town.state?.ownerId === 'player'" class="primary min-h-11 px-2 text-xs" @click="launchDefense(town.id, town.threat.id)">守城迎敌</button>
              <template v-if="town.state?.ownerId === 'player'">
                <button v-for="stack in game.party.filter(item => item.count > 0)" :key="`${town.id}-${stack.troopId}`" class="min-h-11 px-2 text-xs" @click="game.stationGarrison(town.id, stack.troopId, 1)">驻军 {{ troopNames.get(stack.troopId) ?? stack.troopId }} +1</button>
                <button v-for="stack in town.state.garrison.filter(item => item.count > 0)" :key="`${town.id}-recall-${stack.troopId}`" class="min-h-11 px-2 text-xs" :disabled="game.totalPartySize >= game.partyCapacity" @click="game.recallGarrison(town.id, stack.troopId, 1)">召回 {{ troopNames.get(stack.troopId) ?? stack.troopId }} +1</button>
              </template>
            </article>
          </section>
          <section v-if="game.kingdom" class="ledger">
            <h3 class="mb-1 font-bold">将领任命</h3>
            <label v-for="general in game.kingdom.generals" :key="general.id" class="flex min-h-12 flex-wrap items-center justify-between gap-2 border-t border-[#9C7639]/25 py-1.5 text-sm">
              <span>{{ general.name }} · {{ general.trait === 'warrior' ? '猛将（随军武力+3）' : general.trait === 'strategist' ? '谋士（总督税粮增益）' : '守城校尉（总督协防+4）' }}</span>
              <select
                class="min-h-11 max-w-44 border border-[#9C7639]/50 bg-white px-2"
                :value="general.appointment === 'companion' ? 'companion' : general.appointment === 'governor' ? `governor:${general.townId}` : ''"
                :aria-label="`${general.name}的任命`"
                @change="updateGeneral(general.id, $event)"
              >
                <option value="">未任命</option>
                <option value="companion">随军副将</option>
                <option v-for="town in ownedFiefs" :key="town.id" :value="`governor:${town.id}`">{{ town.name }}总督</option>
              </select>
            </label>
          </section>
        </section>
        <section v-else-if="activeTab === 'fiefs'" class="flex min-h-full flex-col gap-2 p-2">
          <div class="flex shrink-0 gap-1 overflow-x-auto">
          <button v-for="town in ownedFiefs" :key="town.id" class="min-h-11 shrink-0 px-3 text-xs" :aria-pressed="selectedTown?.id === town.id" @click="selectedTownId = town.id">{{ town.name }} <GameIcon v-if="(town.state?.loyalty ?? 50) < 25" name="warning" :size="14" /></button>
          </div>
          <FiefManagePanel v-if="fiefView" v-bind="fiefView" @assign-governor="assignGovernor" @queue-building="queueBuilding" @select-daily-project="setDailyProject" />
          <p v-else class="ledger text-center text-xs">暂无可治理封地。</p>
        </section>
        <KingdomPoliciesPanel v-else-if="activeTab === 'policies'" :policies="policyViews" :player-influence="game.influence" :can-vote="game.politicalRank === 'ruler' || game.politicalRank === 'vassal'" :is-ruler="game.politicalRank === 'ruler'" :active-modifiers-summary="activeModifiersSummary" :last-vote-feedback="lastVoteFeedback" @enact="votePolicy($event, 'enact')" @repeal="votePolicy($event, 'repeal')" />
        <KingdomDiplomacyPanel v-else-if="activeTab === 'diplomacy'" :political-rank="game.politicalRank" :clan-tier="game.clanTier" :player-kingdom-id="playerFactionId" :player-kingdom-name="game.kingdom?.name ?? null" :player-influence="game.influence" :factions="diplomacyViews" :can-found-kingdom="game.canFoundKingdom" :diplomacy-message="diplomacyMessage" @join-mercenary="joinMercenary" @swear-vassal="swearVassal" @leave-kingdom="leaveKingdom" @declare-war="declareWar" @propose-peace="proposePeace" @open-found-kingdom="showCreateKingdom = true" />
        <KingdomVassalsPanel v-else :kingdom-name="game.kingdom?.name ?? game.hero.clanName" :political-rank="game.politicalRank" :player-influence="game.influence" :active-army-summary="activeArmySummary" :vassals="vassalViews" :defection-candidates="defectionViews" :can-assemble-army="game.politicalRank === 'ruler' || game.politicalRank === 'vassal'" :can-persuade-lords="game.politicalRank === 'ruler' || game.politicalRank === 'vassal'" @open-army-assembly="emit('openArmyAssembly')" @open-persuasion="emit('openPersuasion', $event)" @grant-fief-bonus="grantFiefBonus" />
      </div>
      <footer class="shrink-0">
        <span class="min-w-0 flex-1 truncate text-xs">第 {{ game.day }} 日 · {{ game.renown }} 声望 · 统一大陆需要控制全部 12 座城镇与城堡</span>
        <button class="min-h-11" @click="close">返回大地图</button>
      </footer>
    </section>
    <KingdomCreateModal v-model="showCreateKingdom" :default-name="game.kingdom?.name ?? ''" :default-culture-id="game.kingdomCultureId ?? game.hero.cultureId" :cultures="createCultures" :policies="createPolicies" :owned-fief-names="ownedFiefs.map(fief => fief.name)" :clan-tier="game.clanTier" :can-confirm="game.canFoundKingdom" :block-reason="createBlockReason" @confirm="createKingdom" />
  </div>
</template>
