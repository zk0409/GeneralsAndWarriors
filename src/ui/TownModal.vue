<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import townsJson from '../config/towns.json'
import itemsJson from '../config/items.json'
import questsJson from '../config/quests.json'
import troopsJson from '../config/troops.json'
import workshops from '../config/workshops.json'
import smithing from '../config/smithingParts.json'
import type { ForgeParams, SmithingTemplate } from '../types/game'
import { audioSynth } from '../engine/AudioSynth'
import CharacterPortrait from './CharacterPortrait.vue'
import GameIcon from './GameIcon.vue'
import type { ActiveQuest, BountyTemplate, ItemConfig, QuestOffer, TownConfig } from '../types/overworld'
import { useGameStore } from '../store/useGameStore'
import { useSaveStore } from '../store/useSaveStore'
import { useWorldStore } from '../store/useWorldStore'
import type { TroopConfig } from '../types/battle'

const props = defineProps<{
  modelValue: boolean
  townId: string | null
  arenaNotice: string
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  wait: []
  tournament: []
  visitLord: [lordId: string]
  openMarriage: []
  openFiefManage: [townId: string]
  siegeAttack: [townId: string]
  siegeDefense: [townId: string, enemyId: string]
}>()

const game = useGameStore()
const saveStore = useSaveStore()
const world = useWorldStore()
const towns = townsJson as TownConfig[]
const items = itemsJson as ItemConfig[]
const troops = troopsJson as TroopConfig[]
const bountyTemplates = (questsJson as { bounties: BountyTemplate[] }).bounties
const activeTab = ref('')
const feedback = ref('')
const town = computed(() => towns.find(entry => entry.id === props.townId))
const townState = computed(() => props.townId ? world.townStates[props.townId] : undefined)
// 旧存档缺少据点级别时，按微缩建筑形制判定。
const kind = computed(() => town.value?.settlementType ?? (town.value?.style === 'village' ? 'village'
  : ['fortress', 'castle', 'pass'].includes(town.value?.style ?? '') ? 'castle' : 'town'))
const isHostile = computed(() => townState.value?.ownerId === 'enemy' || world.isFactionHostile(townState.value?.ownerFactionId ?? ''))
const isPlayerOwned = computed(() => townState.value?.ownerId === 'player')
// 只向敌方或中立的城镇、城堡提供建立围城营地入口。
const canStartSiege = computed(() => kind.value !== 'village' && !isPlayerOwned.value)
const recovery = computed(() => Math.max(0, (townState.value?.raidedUntilDay ?? 0) - game.day))
const faction = computed(() => world.factions.find(entry => entry.id === townState.value?.ownerFactionId))
const ownerName = computed(() => isPlayerOwned.value ? game.kingdom?.name ?? game.hero.clanName : faction.value?.name)
const lordName = computed(() => isPlayerOwned.value
  ? game.companions.find(c => c.governorTownId === props.townId)?.name ?? game.kingdom?.generals.find(g => g.appointment === 'governor' && g.townId === props.townId)?.name ?? game.hero.name
  : faction.value?.lords.find(lord => lord.initialSettlementId === props.townId)?.name ?? faction.value?.lords.find(lord => lord.isKing)?.name)
const lordPortraitId = computed(() => isPlayerOwned.value
  ? game.companions.find(companion => companion.governorTownId === props.townId)?.id ?? game.hero.originId
  : faction.value?.lords.find(lord => lord.initialSettlementId === props.townId)?.id ?? faction.value?.id ?? 'noble')
const visitingLords = computed(() => world.worldLords.filter(lord => lord.factionId === townState.value?.ownerFactionId && town.value
  && Math.hypot(lord.x - town.value.x, lord.z - town.value.z) < 7.5))
const caravan = computed(() => world.villagerParties.find(party => party.villageId === props.townId))
const product = computed(() => items.find(item => item.id === town.value?.production?.itemId))
const tabs = computed(() => {
  if (kind.value === 'village') return isHostile.value || recovery.value ? ['村庄概况'] : ['村庄概况','要人与募兵','购买乡村特产','领主大厅']
  if (isHostile.value) return ['围城']
  if (kind.value === 'castle') return ['城堡驻军与贵族募兵','领主大厅','城内等待']
  return ['要人与募兵','集市','酒馆','竞技场','铁匠铺','产业','领主大厅','城内等待','管理']
})
// 战后优先返回竞技场，重新进城则回到设施首页。
watch([() => props.modelValue, () => props.townId], () => {
  const delivery = game.activeQuests.find(q => q.targetTownId === props.townId && ['lord_errand','deliver_goods'].includes(q.type))
  const destination = delivery?.type === 'lord_errand' ? '领主大厅' : delivery ? '要人与募兵' : ''
  activeTab.value = props.modelValue && props.arenaNotice && tabs.value.includes('竞技场') ? '竞技场' : tabs.value.includes(destination) ? destination : tabs.value[0]!
  feedback.value = ''
}, { immediate: true })
// 劫掠或外交变化时只切走失效页签，保留结算提示。
watch(tabs, available => {
  if (!available.includes(activeTab.value)) activeTab.value = available[0]!
})
const groups = { infantry: '步兵', archer: '远程', cavalry: '骑兵' }
const troopNames = new Map(troops.map(t => [t.id,t.name]))
const ransomQuote = computed(() => game.prisoners.reduce((sum, row) => sum + game.prisonerPrice(row.troopId) * row.count, 0))
// 本城工坊只占两块地，家族总额度与商队额度随声望增长。
const businessTab = ref('工坊')
const workshopIndex = new Map(workshops.map(w => [w.id, w]))
const convertTo = ref<Record<string, string>>({})
const localWorkshops = computed(() => game.ownedWorkshops.filter(w => w.townId === props.townId).map(w => {
  const current = workshopIndex.get(w.type)!
  const conversion = workshopIndex.get(convertTo.value[w.id])
  return { ...w, current, cost: conversion ? 250 + Math.max(0, conversion.price - current.price) : 0 }
}))
const suppliers = computed(() => towns.filter(village => village.boundSettlementId === props.townId && village.production))
const leader = ref('')
const guards = ref(15)
const caravanCost = computed(() => 1500 + (guards.value - 15) * 50)
// 不填姓名时由商店分配默认领队，护卫费计入首笔启动资金。
function dispatchCaravan(): void {
  if (!props.townId || !game.startCaravan(props.townId, leader.value.trim() || undefined, guards.value)) {
    notify('组建失败，请确认商队名额、资金和可通商城镇')
    return
  }
  leader.value = ''
  notify('商队已启程，将按各城市价自动选路')
}
const tournament = computed(() => game.tournamentState?.townId === props.townId ? game.tournamentState : null)
const round = computed(() => tournament.value?.status === 'active' ? tournament.value.rounds[tournament.value.round - 1] : null)
const formats = { melee: '4 人混战', '2v2': '2v2 团队战', '1v1': '1v1 决赛' }
// 初次查看时生成本届签表；返回本轮或读档后沿用原奖品、对手和押金。
watch([activeTab, () => props.modelValue, () => townState.value?.hasTournament], () => {
  if (props.modelValue && activeTab.value === '竞技场' && props.townId && townState.value?.hasTournament
    && game.tournamentState?.status !== 'active') game.startTournament(props.townId)
})
// 保留要人及槽位编号；同一兵种在不同人处有独立库存和好感门槛。
const troopIndex = computed(() => new Map(troops.map(t => [t.id, { ...t,
  price: Math.ceil(t.recruitCost * (1 - (t.squadType === 'infantry' ? game.culturePassives.recruitCostDiscount ?? 0 : 0))) }])))
const recruits = computed(() => [...troopIndex.value.values()].filter(t => townState.value?.availableRecruits.includes(t.id))
  .sort((a,b) => Number(b.isNoble) - Number(a.isNoble)))
const notables = computed(() => (game.notables[props.townId ?? ''] ?? []).map(person => ({ ...person,
  slots: person.slots.map(slot => ({ ...slot, troop: troopIndex.value.get(slot.troopId)!, locked: person.relation < slot.requiredRelation })),
  quest: commissions.value.find(q => q.giverId === person.id),
})))
// 发布地与交付地可不同，密信和税款在目标据点的大厅办理，无需追逐原领主。
const commissions = computed(() => {
  if (!props.modelValue || !props.townId) return []
  const local: (QuestOffer | ActiveQuest)[] = [
    ...game.activeQuests.filter(q => q.townId === props.townId || q.targetTownId === props.townId),
    ...game.availableQuests.filter(q => q.townId === props.townId),
  ]
  return local.map(q => {
    const active = 'expiresDay' in q, errand = q.type === 'lord_errand'
    const reward = q.rewardGold + (errand && game.skills.roguery.level >= 40 ? 120 : 0)
    const relation = Math.ceil(q.rewardRelation * (1 + game.activeSkillModifiers.relationBonus)) + (errand && game.skills.charm.level >= 40 ? 5 : 0)
    const stock = q.itemId ? game.getItem(q.itemId)?.category === 'food' ? game.food : inventoryCount(q.itemId) : 0
    const canDeliver = q.targetTownId === props.townId && (errand || q.type === 'deliver_goods' && stock >= q.required)
    const target = world.getTownConfig(q.targetTownId)?.name
    const action = !active ? game.activeQuests.length >= 3 ? '委托已满' : '接取委托' : canDeliver ? '交差领奖'
      : q.itemId ? `持有 ${stock}/${q.required}` : errand ? `前往${target}` : '完成后自动交差'
    return { ...q, active, action, disabled: active ? !canDeliver : game.activeQuests.length >= 3,
      issuer: world.worldLords.find(l => l.id === q.giverId)?.name ?? world.factions.flatMap(f => f.lords).find(l => l.id === q.giverId)?.name,
      details: `${active ? `剩 ${q.expiresDay - game.day}` : `限 ${q.durationDays}`} 日 · ${reward} 第纳尔 · 声望 +${q.rewardRenown} · 好感 +${relation}`,
      target: errand || q.type === 'escort_caravan' ? ` → ${target}` : '' }
  })
})
const lordQuests = computed(() => commissions.value.filter(q => q.type === 'lord_errand'))
const guests = computed(() => game.tavernCompanions.filter(c => c.townId === props.townId).map(c => ({ ...c,
  core: [...game.skillDefinitions].sort((a,b) => c.skills[b.id] - c.skills[a.id]).slice(0,3).map(s => `${s.name} ${c.skills[s.id]}`).join(' · '),
})))
function handleQuest(id: string, active: boolean): void {
  const gold = game.gold
  if (active) notify(game.completeQuest(id) ? `交差成功 · +${game.gold - gold} 第纳尔` : '尚未满足交付条件')
  else notify(game.acceptQuest(id) ? '已接取，可在大地图左侧追踪目标' : '委托已失效或已接满三项')
}
// 村庄只售特产，主城集市同时支持常规货物和军需装备。
const marketTab = ref<'货物' | '装备'>('货物')
const goods = computed(() => {
  const townId = props.townId
  if (!townId || !townState.value || !['集市','购买乡村特产'].includes(activeTab.value)) return []
  const discount = Math.min(.15, (game.culturePassives.tradePenaltyReduction ?? 0) * .3 + game.activeSkillModifiers.tradeDiscount)
  return items.filter(item => {
    if (!town.value?.shopItemIds?.includes(item.id)) return false
    if (kind.value === 'village') return item.id === product.value?.id || item.id === 'food_ration'
    return (marketTab.value === '装备') === ['weapon','armor','horse'].includes(item.category)
  }).map(item => {
    const stock = townState.value!.marketStock[item.id] ?? 0
    const buyInfo = world.getItemPriceInfo(townId, item.id, 'buy')
    const sellInfo = world.getItemPriceInfo(townId, item.id, 'sell')
    // 文化折扣与回收价上限沿用商店结算口径，批量交易逐件沿库存曲线变价。
    const floor = Math.ceil(buyInfo.basePrice * .55)
    const buy = buyInfo.price && Math.max(floor, Math.round(buyInfo.price * (1 - discount)))
    const sell = discount ? Math.min(Math.round(sellInfo.price * (1 + discount)), Math.max(floor,
      Math.round(world.getItemPriceInfo(townId, item.id, 'buy', stock + 1).price * (1 - discount)))) : sellInfo.price
    return { ...item, stock, buy, sell,
      buyDelta: Math.round((buy / buyInfo.basePrice - 1) * 100),
      sellDelta: Math.round((sell / sellInfo.basePrice - 1) * 100),
    }
  })
})
const activeBounty = computed(() => game.quests.activeBounty)
const bountyTargetTownName = computed(() => {
  const targetId = activeBounty.value?.type === 'deliver' ? activeBounty.value.targetId : ''
  return towns.find((entry) => entry.id === targetId)?.name ?? targetId
})
const availableBounties = computed(() => bountyTemplates.map((template) => ({
  ...template,
  rewardGold: Math.floor((template.rewardGoldMin + template.rewardGoldMax) / 2),
})))

function close(): void {
  audioSynth.playButton()
  emit('update:modelValue', false)
}

function notify(message: string): void {
  // 反馈只在当前弹窗内短暂显示，避免阻塞玩家继续操作。
  feedback.value = message
  window.setTimeout(() => {
    if (feedback.value === message) feedback.value = ''
  }, 2200)
}

function recruit(troopId: string, cost: number, notableId?: string, slot?: number): void {
  audioSynth.playButton()
  const success = game.recruitTroop(troopId, cost, props.townId ?? undefined, notableId, slot)
  if (success) audioSynth.playCoin()
  notify(success ? '募兵成功，队伍已壮大' : '第纳尔不足或队伍已满')
}

function inventoryCount(itemId: string): number {
  return game.inventory.find((entry) => entry.itemId === itemId)?.quantity ?? 0
}

// 切换武器类型时按槽位重置为已解锁部件，保留尺寸与铭文。
const smithTab = ref('精炼')
// 和商店扣费采用相同的向上取整规则，避免体力折扣生效后按钮仍被禁用。
const staminaCost = (cost: number) => Math.ceil(cost * (1 - game.activeSkillModifiers.smithingStaminaReduction))
const templates: Record<SmithingTemplate, string> = { one_handed: '单手剑', two_handed: '双手刃斧', polearm: '长杆骑枪' }
const partSlots = [
  { key: 'bladeId', slot: 'blade', name: '刃' }, { key: 'guardId', slot: 'guard', name: '护手' },
  { key: 'gripId', slot: 'grip', name: '柄' }, { key: 'pommelId', slot: 'pommel', name: '配重' },
] as const
const forge = ref<ForgeParams>({ templateType: 'one_handed', bladeId: '', guardId: '', gripId: '', pommelId: '', sizeScale: 1, customName: '' })
const availableParts = computed(() => smithing.parts.filter(part => part.templateType === forge.value.templateType && game.unlockedSmithingParts.includes(part.id)))
watch(availableParts, parts => {
  for (const { key, slot } of partSlots) {
    if (!parts.some(part => part.id === forge.value[key])) forge.value[key] = parts.find(part => part.slot === slot)?.id ?? ''
  }
}, { immediate: true })
const preview = computed(() => game.previewCustomWeapon(forge.value))
// 仅显示背包持有的武器，最后一件在用武器须先卸下。
const weapons = computed(() => game.inventory.flatMap(entry => {
  const item = game.getItem(entry.itemId)
  if (item?.category !== 'weapon') return []
  const available = entry.quantity - Number(Object.values(game.hero.equipment).includes(item.id))
  return [{ ...item, available, templateType: game.customWeapons[item.id]?.templateType }]
}))
const deliveries = ref<Record<string, string>>({})
const orders = computed(() => (game.smithingOrders[props.townId ?? ''] ?? []).map(order => ({
  ...order, eligible: weapons.value.filter(w => w.available > 0 && w.templateType === order.templateType && (w.atk ?? 0) >= order.minAttack),
})))
// 熔炼和开炉均有机会解锁部件，比较操作前后数量显示真实解锁结果。
function workForge(itemId?: string): void {
  const count = game.unlockedSmithingParts.length
  const result = itemId ? game.smeltWeapon(itemId) : game.forgeCustomWeapon(forge.value)
  if (!result) return notify('材料或锻造体力不足')
  const unlocked = smithing.parts.find(part => part.id === game.unlockedSmithingParts[count])
  const message = typeof result === 'string' ? `${game.getItem(result)?.name} 已入库` : '熔炼完成，金属已回收'
  notify(unlocked ? `${message} · 解锁 ${unlocked.name}` : message)
  if (!itemId) forge.value.customName = ''
}

// 城镇切换与存档加载后清理旧订单的武器选择和领队草稿。
watch(() => props.modelValue, open => {
  if (!open) return
  deliveries.value = {}
  convertTo.value = {}
  leader.value = ''
  forge.value.customName = ''
})

function buyTrade(item: ItemConfig, quantity: number): void {
  // 城镇价格由世界商店统一计算，界面只负责传递数量。
  if (!props.townId) return
  const price = world.getItemTownPrice(props.townId, item.id, 'buy')
  const before = game.gold
  const bought = game.buyItem(item.id, price, quantity, props.townId)
  audioSynth.playButton()
  if (bought > 0) audioSynth.playCoin()
  notify(bought > 0 ? `买入${item.name} ×${bought} · 支付 ${before - game.gold} 第纳尔` : '库存或第纳尔不足')
}

function sellTrade(item: ItemConfig, quantity: number): void {
  // 交易货物可按单件或背包持有量批量出售。
  if (!props.townId) return
  const price = world.getItemTownPrice(props.townId, item.id, 'sell')
  const before = game.gold
  const sold = game.sellItem(item.id, price, quantity, props.townId)
  audioSynth.playButton()
  if (sold > 0) audioSynth.playCoin()
  notify(sold > 0 ? `卖出${item.name} ×${sold} · 收入 ${game.gold - before} 第纳尔` : '背包中没有可卖货物')
}

function sellAllLoot(): void {
  const result = game.sellAllLoot()
  audioSynth.playButton()
  if (result.soldCount > 0) audioSynth.playCoin()
  notify(`一键出售 ${result.soldCount} 件战利品，获得 ${result.totalGold} 第纳尔`)
}

function refillFood(): void {
  const unitPrice = props.townId
    ? world.getItemTownPrice(props.townId, 'food_ration', 'buy')
    : (town.value?.foodPrice || 10)
  const result = game.refillFoodFor7Days(unitPrice)
  audioSynth.playButton()
  if (result.quantity > 0) audioSynth.playCoin()
  notify(result.quantity > 0 ? `补入 ${result.quantity} 份军粮，花费 ${result.spent} 第纳尔` : '粮草已满或第纳尔不足')
}

function acceptBounty(template: BountyTemplate): void {
  audioSynth.playButton()
  notify(game.acceptBounty(template, props.townId ?? '') ? `已接取悬赏：${template.name}` : '已有进行中的悬赏')
}

function deliverBounty(): void {
  // 到达目标城镇后推进运粮悬赏并立即尝试结算。
  if (!activeBounty.value || !props.townId) return
  game.recordBountyProgress('deliver', props.townId)
  const reward = game.claimBounty()
  audioSynth.playButton()
  if (reward > 0) audioSynth.playCoin()
  notify(reward > 0 ? `军粮交付完成，获得 ${reward} 第纳尔` : '尚未满足交付条件')
}

function claimHunt(): void {
  const reward = game.claimBounty()
  audioSynth.playButton()
  if (reward > 0) audioSynth.playCoin()
  notify(reward > 0 ? `悬赏结算完成，获得 ${reward} 第纳尔` : '清剿进度尚未达标')
}

function rest(): void {
  audioSynth.playButton()
  const success = game.restAtInn(props.townId ?? '')
  if (success) saveStore.autoSave()
  notify(success ? '客栈休整完成，伤兵已归队' : '第纳尔不足或此处无法休整')
}

const hostileDefenderCount = computed(() => (
  props.townId ? world.getTownDefenseTroops(props.townId).reduce((sum, stack) => sum + stack.count, 0) : 0
))
const threateningEnemy = computed(() => (
  props.townId && isPlayerOwned.value ? world.findThreateningEnemyForTown(props.townId, 32) : undefined
))

function launchSiegeAttack(): void {
  if (!props.townId) return
  audioSynth.playButton()
  emit('update:modelValue', false)
  emit('siegeAttack', props.townId)
}

function launchSiegeDefense(): void {
  if (!props.townId || !threateningEnemy.value) return
  audioSynth.playButton()
  emit('update:modelValue', false)
  emit('siegeDefense', props.townId, threateningEnemy.value.id)
}

// 演武消耗游戏内时间，跨日仍会扣除军饷与口粮。
function train(): void {
  if (kind.value !== 'town' || isHostile.value) return
  game.advanceTime(4)
  game.grantHeroXp(25)
  game.gold += 12
  notify('演武结束，获得 25 经验与 12 第纳尔')
}
function raid(): void {
  if (!props.townId || !isHostile.value || recovery.value || !world.raidVillage(props.townId)) return
  saveStore.autoSave()
  notify('村庄遭劫，募兵与特产供应中断')
}
</script>
<template>
  <div v-if="modelValue && town && townState" class="veil" @click.self="close">
    <section class="scroll-panel max-w-4xl" role="dialog" aria-modal="true" :aria-label="town.name">
      <header class="shrink-0">
        <h2 class="truncate">{{ town.name }}</h2>
        <span class="truncate text-xs">{{ ownerName }} · {{ isHostile ? '敌对' : isPlayerOwned ? '我方领地' : '中立' }}</span>
        <span class="truncate text-xs">{{ game.gold }} 第纳尔　粮草 {{ game.food }}　部队 {{ game.totalPartySize }}/{{ game.partyCapacity }}</span>
        <button aria-label="离开据点" @click="close">×</button>
      </header>
      <!-- 主设施与锻造工具栏固定，切换页签只重置正文卷轴。 -->
      <nav v-if="tabs.length > 1" class="flex shrink-0 gap-1 px-2 pt-2">
        <button v-for="tab in tabs" :key="tab" class="flex-1 text-[13px]" :aria-pressed="activeTab === tab" @click="activeTab = tab">{{ tab }}</button>
      </nav>
      <div v-if="activeTab === '铁匠铺'" class="shrink-0 px-2 pt-1 text-xs">
        <div class="flex items-center justify-between gap-1 bg-[#49331d12] px-2 py-1 tabular-nums">
          <b>锻造体力 {{ Math.floor(game.smithingStamina) }}/100</b>
          <div class="h-2 max-w-32 flex-1 bg-[#96703e44]"><div class="h-full bg-[#305748]" :style="{ width: `${game.smithingStamina}%` }" /></div>
          <span v-for="id in ['hardwood','charcoal','iron','pig_iron','steel','calradian_steel']" :key="id">{{ id === 'calradian_steel' ? '优质钢' : game.getItem(id)?.name }} {{ inventoryCount(id) }}</span>
        </div>
        <nav class="flex gap-1 pt-1">
          <button v-for="tab in ['精炼','熔炼','自由锻造','锻造订单']" :key="tab" class="flex-1" :aria-pressed="smithTab === tab" @click="smithTab = tab">{{ tab }}</button>
        </nav>
      </div>
      <div :key="activeTab + smithTab" class="scroll-body min-h-0 flex-1 space-y-2 overflow-y-auto">
        <article v-if="activeTab === '围城'" class="ledger space-y-2">
          <h3 class="text-lg font-bold text-[#8f3024]">围城 · {{ town.name }}</h3>
          <p>{{ ownerName }} 的守军已关闭城门。城防兵力约 {{ hostileDefenderCount }} 人，攻克后可接管据点。</p>
          <p class="text-xs">城主 {{ lordName }} · 繁荣度 {{ townState.prosperity }} · 我方健康兵力 {{ game.totalHealthyTroops }}</p>
        </article>
        <article v-else-if="activeTab === '村庄概况'" class="ledger grid gap-2 sm:grid-cols-2">
          <h3 class="font-bold sm:col-span-2">村庄概况 · {{ town.name }}</h3>
          <p>隶属 · {{ towns.find(t => t.id === town?.boundSettlementId)?.name }}</p>
          <p>特产 · {{ product?.name }}，每日 {{ town.production?.dailyAmount }} 份</p>
          <p>村民商队 · {{ caravan ? caravan.returning ? '正在返村' : `前往${towns.find(t => t.id === caravan?.destinationId)?.name}` : recovery ? '暂停出发' : '尚未出发' }}</p>
          <p>繁荣度 {{ townState.prosperity }} · {{ recovery ? `遭劫后还需 ${recovery} 日恢复` : '生产正常' }}</p>
          <p v-if="isHostile && !recovery" class="text-[#8c3025] sm:col-span-2">劫掠将清空当地兵源与库存，村庄需两日恢复。</p>
        </article>
        <!-- 要人的四个兵源分别扣库存，任务完成后高阶槽即时开放。 -->
        <template v-else-if="activeTab === '要人与募兵'">
          <article v-for="person in notables" :key="person.id" class="ledger space-y-1.5 text-xs">
            <div class="flex items-center gap-2">
              <CharacterPortrait :portrait-id="person.id" :alt="`${person.name}立绘`" compact />
              <h3 class="text-sm font-bold">{{ person.name }}</h3>{{ person.occupation }}
              <span class="rounded-full border border-[#a9d2bc] bg-[#e6f5eb] px-2 py-0.5 text-[#35654f]">好感 {{ person.relation }}</span>
              <span v-if="!person.quest" class="ml-auto text-[#73562e]">{{ game.questCooldowns[person.id] > game.day ? `第 ${game.questCooldowns[person.id]} 日可再访` : '暂无委托' }}</span>
            </div>
            <div class="grid grid-cols-4 gap-1.5">
              <button v-for="(slot,i) in person.slots" :key="i" class="recruit-slot px-1 py-1" :class="{ locked: slot.locked }"
                :disabled="slot.locked || !slot.stock || game.totalPartySize >= game.partyCapacity || game.gold < slot.troop.price"
                @click="recruit(slot.troopId,slot.troop.recruitCost,person.id,i)">
                <b class="flex items-center justify-center gap-1"><GameIcon :name="slot.troop.isHorseArcher ? 'horse-archer' : slot.troop.squadType" :size="17" />{{ slot.troop.name }}{{ slot.troop.isNoble ? ' · 贵族' : '' }}</b>
                <span v-if="slot.locked"><GameIcon name="lock" :size="13" /> 好感 ≥ {{ slot.requiredRelation }} 解锁</span>
                <template v-else>
                  <span class="block">{{ slot.troop.tier }} 阶 · {{ slot.troop.isHorseArcher ? '骑射' : groups[slot.troop.squadType] }} · 日饷 {{ slot.troop.dailyWage }}</span>
                  <span class="text-[#8d621d]">{{ slot.stock ? `招募 ${slot.troop.price} 第纳尔 · 余 ${slot.stock}` : '兵源已尽' }}</span>
                </template>
              </button>
            </div>
            <div v-if="person.quest" class="flex items-center gap-2 border-t border-[#96703e55] pt-1">
              <div class="min-w-0 flex-1">
                <b class="text-[#8d3026]">{{ person.quest.active ? '进行中 · ' : '' }}{{ person.quest.name }}{{ person.quest.target }}</b>　{{ person.quest.description }}
                <p>{{ person.quest.details }}</p>
              </div>
              <button class="primary shrink-0 px-2" :disabled="person.quest.disabled" @click="handleQuest(person.quest.id,person.quest.active)">{{ person.quest.action }}</button>
            </div>
          </article>
        </template>
        <template v-else-if="activeTab === '城堡驻军与贵族募兵'">
          <p v-if="kind === 'castle'" class="text-xs">城堡驻军 · {{ isPlayerOwned ? townState.garrison.reduce((n,s) => n+s.count,0) : hostileDefenderCount }} 人　贵族兵源优先列出</p>
          <div class="grid gap-2 sm:grid-cols-2">
            <article v-for="troop in recruits" :key="troop.id" class="ledger flex items-center justify-between gap-2">
              <div>
                <h3 class="font-bold">{{ troop.name }} <small v-if="troop.isNoble" class="text-[#90421d]">贵族</small></h3>
                <p class="text-xs">{{ troop.tier }} 阶 · {{ troop.isHorseArcher ? '骑射' : groups[troop.squadType] }} · 战力 {{ troop.powerScore }} · 可募 {{ townState.recruitStock[troop.id] }}</p>
                <p class="text-xs">日饷 {{ troop.dailyWage }} 第纳尔</p>
              </div>
              <button class="primary shrink-0 px-2 text-xs" :disabled="game.totalPartySize >= game.partyCapacity || game.gold < troop.price || !townState.recruitStock[troop.id]" @click="recruit(troop.id, troop.recruitCost)">招募<br />{{ troop.price }} 第纳尔</button>
            </article>
            <p v-if="!recruits.length">本地兵源已尽，稍后再访。</p>
          </div>
        </template>
        <template v-else-if="['集市','购买乡村特产'].includes(activeTab)">
          <div v-if="activeTab === '集市'" class="grid grid-cols-4 gap-1 text-xs">
            <button v-for="tab in ['货物','装备'] as const" :key="tab" :aria-pressed="marketTab === tab" @click="marketTab = tab">{{ tab }}</button>
            <button @click="sellAllLoot">出售全部战利品</button><button @click="refillFood">补足 7 日粮草</button>
          </div>
          <p class="text-xs">相对大陆均价 · 绿色有利，红色不利 · 批量交易按库存逐件计价</p>
          <div class="grid gap-2 sm:grid-cols-2">
            <article v-for="item in goods" :key="item.id" class="ledger space-y-2">
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <b>{{ item.name }}{{ item.id === product?.id ? ' · 本村特产' : '' }}</b>
                  <p class="text-xs">{{ item.description }}</p>
                  <small>库存 {{ item.stock }} · 持有 {{ item.category === 'food' ? game.food : inventoryCount(item.id) }} · 均价 {{ item.basePrice }}</small>
                </div>
                <button class="primary shrink-0 px-2 text-xs" :disabled="!item.stock || !item.buy || game.gold < item.buy" @click="buyTrade(item,1)">买入 1<br />{{ item.buy }} 第纳尔</button>
              </div>
              <div class="flex flex-wrap gap-2 text-xs font-bold tabular-nums">
                <span :class="item.buyDelta < 0 ? 'text-[#156044]' : item.buyDelta > 0 ? 'text-[#a02a1c]' : ''">买 {{ item.buy }} · {{ item.buyDelta < 0 ? '折 ' : item.buyDelta > 0 ? '溢 +' : '平价' }}{{ item.buyDelta ? `${item.buyDelta}%` : '' }}</span>
                <span v-if="item.category !== 'food'" :class="item.sellDelta > 0 ? 'text-[#156044]' : item.sellDelta < 0 ? 'text-[#a02a1c]' : ''">卖 {{ item.sell }} · {{ item.sellDelta > 0 ? '高价 +' : item.sellDelta < 0 ? '低价 ' : '平价' }}{{ item.sellDelta ? `${item.sellDelta}%` : '' }}</span>
              </div>
              <div v-if="item.category === 'trade' || item.category === 'food'" class="flex gap-1 text-xs">
                <button class="flex-1" :disabled="!item.stock || game.gold < item.buy" @click="buyTrade(item,5)">买入至多 5</button>
                <template v-if="item.category === 'trade'">
                  <button class="flex-1" :disabled="!inventoryCount(item.id)" @click="sellTrade(item,1)">卖出 1</button>
                  <button class="flex-1" :disabled="!inventoryCount(item.id)" @click="sellTrade(item,inventoryCount(item.id))">卖全部</button>
                </template>
              </div>
              <button v-else-if="inventoryCount(item.id)" class="w-full text-xs" :disabled="inventoryCount(item.id) === 1 && Object.values(game.hero.equipment).includes(item.id)" @click="sellTrade(item,1)">卖出 1 件闲置装备</button>
            </article>
          </div>
        </template>
        <!-- 炉台只提交配方与所选部件，实际消耗和成品由商店统一计算。 -->
        <template v-else-if="activeTab === '铁匠铺'">
          <div v-if="smithTab === '精炼'" class="grid gap-2 text-xs sm:grid-cols-2">
            <article v-for="recipe in smithing.recipes" :key="recipe.id" class="ledger flex items-center justify-between gap-1">
              <div>
                <b>{{ recipe.inputs.map(i => `${game.getItem(i.itemId)?.name} ×${i.quantity}`).join(' + ') }}</b>
                <p>→ {{ game.getItem(recipe.output.itemId)?.name }} ×{{ recipe.output.quantity }} · 体力 {{ staminaCost(recipe.stamina) }}</p>
              </div>
              <button class="px-2" :disabled="game.smithingStamina < staminaCost(recipe.stamina) || recipe.inputs.some(i => inventoryCount(i.itemId) < i.quantity)"
                @click="notify(game.refineMaterial(recipe.id) ? `精炼完成 · ${game.getItem(recipe.output.itemId)?.name}` : '材料或体力不足')">精炼</button>
            </article>
          </div>
          <div v-else-if="smithTab === '熔炼'" class="grid gap-2 text-xs sm:grid-cols-2">
            <article v-for="weapon in weapons" :key="weapon.id" class="ledger flex items-center justify-between gap-2">
              <div class="min-w-0 break-all">
                <b>{{ weapon.name }} · {{ weapon.available ? `可熔 ${weapon.available}` : '请先卸下' }}</b>
                <p>木炭 ×1 · 体力 {{ staminaCost(15) }} → {{ (weapon.atk ?? 0) >= 40 ? '优质钢' : (weapon.atk ?? 0) >= 26 ? '精钢' : (weapon.atk ?? 0) >= 18 ? '生铁' : '粗铁' }} ×1</p>
              </div>
              <button class="shrink-0 px-2" :disabled="!weapon.available || game.smithingStamina < staminaCost(15) || !inventoryCount('charcoal')" @click="workForge(weapon.id)">熔炼</button>
            </article>
            <p v-if="!weapons.length">背包中没有可熔炼的武器。</p>
          </div>
          <div v-else-if="smithTab === '自由锻造'" class="space-y-1 text-xs">
            <div class="grid grid-cols-3 gap-1">
              <label class="flex items-center gap-1">类型
                <select v-model="forge.templateType" class="min-w-0 flex-1"><option v-for="(name,id) in templates" :key="id" :value="id">{{ name }}</option></select>
              </label>
              <label v-for="part in partSlots" :key="part.slot" class="flex items-center gap-1">{{ part.name }}
                <select v-model="forge[part.key]" class="min-w-0 flex-1">
                  <option v-for="piece in availableParts.filter(p => p.slot === part.slot)" :key="piece.id" :value="piece.id">{{ piece.name }} · 攻 +{{ piece.attack }}</option>
                </select>
              </label>
              <label class="flex items-center gap-1">尺寸 {{ Math.round(forge.sizeScale * 100) }}%
                <input v-model.number="forge.sizeScale" class="min-w-0 flex-1" type="range" min="0.8" max="1.2" step="0.01" />
              </label>
            </div>
            <div v-if="preview" class="flex flex-wrap items-center gap-2">
              <input v-model="forge.customName" maxlength="24" placeholder="为武器命名（可选）" aria-label="自定义武器名称" class="w-40" />
              <b>攻击 +{{ preview.atk }} · 体力 {{ staminaCost(preview.stamina) }}</b>
              <span v-for="i in preview.inputs" :key="i.itemId" :class="{ 'text-[#a12119]': inventoryCount(i.itemId) < i.quantity }">{{ game.getItem(i.itemId)?.name }} ×{{ i.quantity }}</span>
              <button class="primary ml-auto px-3" :disabled="game.smithingStamina < staminaCost(preview.stamina) || preview.inputs.some(i => inventoryCount(i.itemId) < i.quantity)" @click="workForge()">开炉锻造</button>
            </div>
          </div>
          <!-- 订单只接收本家族打造、类型与攻击达标的闲置兵器。 -->
          <div v-else class="space-y-2 text-xs">
            <article v-for="order in orders" :key="order.id" class="ledger flex flex-wrap items-center gap-2">
              <div class="flex-1">
                <b>自铸{{ templates[order.templateType] }} · 攻击 ≥ {{ order.minAttack }}</b>
                <p>赏金 {{ order.rewardGold }} · 声望 +{{ order.rewardRenown }} · 第 {{ order.expiresDay }} 日截止</p>
              </div>
              <b v-if="order.completed" class="text-[#305748]">✓ 已交付</b>
              <template v-else>
                <select v-model="deliveries[order.id]" class="w-56" aria-label="选择交付武器" :disabled="!order.eligible.length">
                  <option :value="undefined">{{ order.eligible.length ? '选择背包武器' : '没有达标的闲置自铸武器' }}</option>
                  <option v-for="w in order.eligible" :key="w.id" :value="w.id">{{ w.name }} · 攻击 {{ w.atk }}</option>
                </select>
                <button class="primary px-3" :disabled="!order.eligible.some(w => w.id === deliveries[order.id])" @click="notify(game.fulfillSmithingOrder(town.id,order.id,deliveries[order.id]) ? `已交付 · 第纳尔 +${order.rewardGold} · 声望 +${order.rewardRenown}` : '交付未完成，请核对武器与期限')">交付订单</button>
              </template>
            </article>
            <p v-if="!orders.length">今日没有待接委托</p>
          </div>
        </template>
        <!-- 原料库存来自城镇市场，村庄供给状态与每日工坊结算共用判定。 -->
        <template v-else-if="activeTab === '产业'">
          <div class="flex items-center gap-2 text-xs">
            <button class="flex-1" :aria-pressed="businessTab === '工坊'" @click="businessTab = '工坊'">家族工坊 {{ game.ownedWorkshops.length }}/{{ game.maxWorkshops }}</button>
            <button class="flex-1" :aria-pressed="businessTab === '商队'" @click="businessTab = '商队'">自动商队 {{ game.playerCaravans.length }}/{{ game.maxCaravans }}</button>
            <span>家族声望 {{ game.renown }}</span>
          </div>
          <template v-if="businessTab === '工坊'">
            <div class="ledger flex flex-wrap gap-2 text-xs">
              <b>本城地块 {{ localWorkshops.length }}/2 · 家族每升一级增加一座工坊名额</b>
              <span v-for="village in suppliers" :key="village.id">{{ village.name }} · {{ game.getItem(village.production!.itemId)?.name }} · {{ world.townStates[village.id]?.raidedUntilDay > game.day ? '遭劫' : world.townStates[village.id]?.ownerFactionId !== townState.ownerFactionId ? '断供' : '正常供货' }}</span>
            </div>
            <article v-for="lot in localWorkshops" :key="lot.id" class="ledger flex flex-wrap items-center gap-2 text-xs">
              <b class="flex-1">{{ lot.current.name }} · 昨日净利 +{{ lot.lastDailyProfit }}</b>
              <select v-model="convertTo[lot.id]" aria-label="改建工坊类型">
                <option :value="undefined">选择改建类型</option>
                <option v-for="w in workshops.filter(w => w.id !== lot.type)" :key="w.id" :value="w.id">{{ w.name }}</option>
              </select>
              <button class="px-2" :disabled="!lot.cost || game.gold < lot.cost" @click="notify(game.convertWorkshop(lot.id,convertTo[lot.id]) ? '改建完成' : '无法改建'); delete convertTo[lot.id]">改建 {{ lot.cost || '—' }}</button>
              <button class="px-2" @click="notify(game.sellWorkshop(lot.id) ? '工坊已出售' : '无法出售'); delete convertTo[lot.id]">出售 +{{ Math.floor(lot.current.price * .7) }}</button>
            </article>
            <div class="grid gap-2 text-xs sm:grid-cols-2">
              <article v-for="w in workshops" :key="w.id" class="ledger flex items-center gap-2">
                <div class="flex-1">
                  <b>{{ w.name }} → {{ game.getItem(w.output)?.name }}</b>
                  <p v-for="material in w.inputs" :key="material">{{ game.getItem(material)?.name }} · 库存 {{ townState.marketStock[material] ?? 0 }} · {{ world.getMarketConditions(town.id, material).supplied ? '村庄直供' : '市场采购' }}</p>
                </div>
                <button class="primary px-2" :disabled="game.gold < w.price || localWorkshops.length >= 2 || game.ownedWorkshops.length >= game.maxWorkshops" @click="notify(game.buyWorkshop(town.id,w.id) ? `已购入${w.name}` : '无法购买工坊')">购买 {{ w.price }}</button>
              </article>
            </div>
            <p v-for="lot in game.ownedWorkshops.filter(w => w.townId !== townId)" :key="lot.id" class="text-xs">{{ world.getTownConfig(lot.townId)?.name }} · {{ workshopIndex.get(lot.type)?.name }} · 昨日净利 +{{ lot.lastDailyProfit }}</p>
          </template>
          <template v-else>
            <div class="ledger flex flex-wrap items-center gap-2 text-xs">
              <label>领队 <input v-model="leader" class="w-36" placeholder="自动指派" maxlength="18" /></label>
              <label>护卫 <select v-model="guards"><option v-for="n in [15,20,25,30]" :key="n" :value="n">{{ n }} 人</option></select></label>
              <button class="primary flex-1 px-2" :disabled="game.gold < caravanCost || game.playerCaravans.length >= game.maxCaravans" @click="dispatchCaravan">组建自动商队 · {{ caravanCost }} 第纳尔</button>
              <p class="w-full">家族每升两级增加一支名额，最多四支。每日净利润自动汇入家族金库。</p>
            </div>
            <article v-for="team in game.playerCaravans" :key="team.id" class="ledger text-xs">
              <b>{{ team.name }} · {{ world.getTownConfig(team.originId)?.name }} → {{ world.getTownConfig(team.destinationId)?.name }} · 护卫 {{ team.guards }} 人</b>
              <p>{{ team.cargo ? `${game.getItem(team.cargo.itemId)?.name} ×${team.cargo.quantity} · 进价 ${team.cargo.unitCost}` : '空车调度' }}　昨日汇入 +{{ team.lastDailyProfit }} · 累计 +{{ team.totalProfit }} 第纳尔</p>
            </article>
            <p v-for="(report,i) in game.caravanReports" :key="i" class="text-xs text-[#8d3026]">{{ report }}</p>
          </template>
        </template>
        <template v-else-if="activeTab === '酒馆'">
          <!-- 客人按商店的五日轮换表驻留，招募后立即从本地名单消失。 -->
          <h3 class="font-bold">酒馆流浪同伴 · {{ game.companions.length }}/{{ game.maxCompanions }} <small>每五日轮换驻地</small></h3>
          <article v-for="c in guests" :key="c.id" class="ledger flex items-center gap-3 text-xs">
            <CharacterPortrait :portrait-id="c.id" :alt="`${c.name}立绘`" compact />
            <div class="min-w-0 flex-1 leading-5">
              <b class="text-sm text-[#8d3026]">{{ c.name }}「{{ c.nickname }}」</b> · {{ c.personality }}　{{ c.core }}
              <p>{{ c.biography }}</p>
            </div>
            <button class="primary shrink-0 px-3" :disabled="game.gold < c.hireCost || game.companions.length >= game.maxCompanions || game.totalPartySize >= game.partyCapacity"
              @click="notify(game.hireCompanion(c.id,town.id) ? `${c.name} 已入队，可在家族面板任命军职` : '请核对同伴名额和雇佣费')">
              {{ game.companions.length >= game.maxCompanions ? '同伴已满' : game.totalPartySize >= game.partyCapacity ? '队伍已满' : '招募入队' }}<br />{{ c.hireCost }} 第纳尔
            </button>
          </article>
          <p v-if="!guests.length" class="ledger text-xs">目前没有流浪同伴驻留。</p>
          <!-- 经纪人不收购领主，敌将单独在军帐处置。 -->
          <article class="ledger flex items-center justify-between gap-2">
            <div><b>赎金经纪人</b><p class="text-xs">随队战俘 {{ game.prisonerCount }} 人 · 总报价 {{ ransomQuote }} 第纳尔</p></div>
            <button class="primary px-3 text-xs" :disabled="!game.prisonerCount" @click="notify(`已出售全部战俘，获得 ${game.ransomAllPrisoners(town.id)} 第纳尔`)">出售全部战俘</button>
          </article>
          <article class="ledger flex items-center justify-between gap-2">
            <div><b>酒馆休整</b><p class="text-xs">气血 {{ game.hero.hp }}/{{ game.hero.maxHp }} · 伤兵 {{ game.totalWoundedTroops }} · 休整后恢复气血、伤兵与士气</p></div>
            <button class="px-3 text-xs" :disabled="game.gold < 20" @click="rest">休整 {{ town.innHealHours || 8 }} 小时 · 20 第纳尔</button>
          </article>
          <article v-if="activeBounty" class="ledger flex items-center justify-between gap-2">
            <div>
              <b>悬赏 · {{ activeBounty.type === 'hunt' ? '清剿流寇' : `运粮至${bountyTargetTownName}` }}</b>
              <p class="text-xs">进度 {{ activeBounty.current }}/{{ activeBounty.required }} · 赏金 {{ activeBounty.rewardGold }} 第纳尔</p>
            </div>
            <button v-if="activeBounty.type === 'deliver'" class="px-3" :disabled="activeBounty.targetId !== town.id" @click="deliverBounty">交付领赏</button>
            <button v-else class="px-3" :disabled="activeBounty.current < activeBounty.required" @click="claimHunt">领取赏金</button>
          </article>
          <div v-else class="grid gap-2 sm:grid-cols-2">
            <article v-for="bounty in availableBounties" :key="bounty.id" class="ledger flex items-center justify-between gap-2">
              <div><b>{{ bounty.name }}</b><p class="text-xs">{{ bounty.description }} 赏金 {{ bounty.rewardGold }} 第纳尔</p></div>
              <button class="shrink-0 px-3 text-xs" @click="acceptBounty(bounty)">接取悬赏</button>
            </article>
          </div>
        </template>
        <template v-else-if="activeTab === '竞技场'">
          <!-- 赛果来自战役商店，返城时直接显示下一轮赔率或最终奖金。 -->
          <p v-if="arenaNotice" role="status" class="gilt-bar p-2 text-center font-bold">{{ arenaNotice }}</p>
          <div class="grid items-start gap-2 text-xs sm:grid-cols-[minmax(0,1fr)_13rem]">
            <div class="space-y-2">
              <article v-if="tournament && round" class="ledger space-y-2">
                <h3 class="font-bold text-[#8d3026]"><GameIcon name="trophy" :size="18" /> 比武大会正在举行 · 冠军奖品 {{ game.getItem(tournament.prizeItemId)?.name }} + {{ tournament.prizeGold }} 第纳尔</h3>
                <ol class="grid grid-cols-3 gap-1">
                  <li v-for="(match,i) in tournament.rounds" :key="match.format" class="rounded-xl border border-[#d5cfba] p-1.5" :class="i+1 === tournament.round ? 'bg-[#e6f5eb] text-[#35654f]' : 'bg-[#fffdf5]'">
                    <b>{{ i < tournament.round-1 ? '✓' : `第 ${i+1} 轮` }} · {{ formats[match.format] }}</b>
                    <p v-if="match.ally">队友：{{ match.ally }}</p>
                    <p>{{ match.opponents.join('、') }}</p>
                  </li>
                </ol>
                <p>本轮 {{ game.getItem(round.weaponId)?.name }} · 赔率 ×{{ round.odds }} · 已押 {{ round.bet }}/200 · 夺冠兑现累计彩金 {{ tournament.pendingPayout }}</p>
                <div class="flex items-center gap-1"><b class="mr-1">押注自己获胜</b>
                  <button v-for="bet in [10,50,100,200]" :key="bet" class="flex-1" :disabled="game.gold < bet || round.bet + bet > 200" @click="game.placeTournamentBet(bet)">+{{ bet }}</button>
                </div>
              </article>
              <article v-else-if="game.tournamentState?.status === 'active'" class="ledger space-y-2">
                <p>正在参加{{ world.getTownConfig(game.tournamentState.townId)?.name }}的比武，请回该城继续。弃赛会失去押金与累计彩金。</p>
                <button class="px-3" @click="game.resolveTournamentRound(false); activeTab = '要人与募兵'">放弃该届比武</button>
              </article>
              <p v-else class="ledger">本城暂无比武大会，可在舆图上寻找标有奖杯的城镇。</p>
              <p>日常演武 · 训练四小时，获得 25 经验和 12 第纳尔。</p>
            </div>
            <aside class="ledger">
              <h3 class="mb-1 font-bold text-[#8d3026]">全大陆竞技场冠军榜</h3>
              <p v-for="(rank,i) in game.tournamentLeaderboard" :key="rank.id" class="flex gap-1 leading-5" :class="{ 'font-bold text-[#8d3026]': rank.id === 'player' }">
                <span>{{ i+1 }}.</span><span class="min-w-0 flex-1 truncate">{{ rank.id === 'player' ? `你 · ${game.hero.name}` : rank.name }}</span><b>{{ rank.wins }} 冠</b>
              </p>
            </aside>
          </div>
        </template>
        <template v-else-if="activeTab === '领主大厅'">
          <div class="ledger flex items-center gap-3">
            <CharacterPortrait :portrait-id="lordPortraitId" :alt="`${lordName ?? ownerName}立绘`" compact />
            <div class="min-w-0"><p class="mb-1 text-[9px] tracking-[.18em] text-[#a58b59]">LORD'S HALL</p><h3 class="font-bold">城主 · {{ lordName }}　<span class="text-xs">{{ ownerName }} · 繁荣度 {{ townState.prosperity }}</span></h3></div>
            <GameIcon class="ml-auto opacity-45" name="crown" :size="29" />
          </div>
          <!-- 领主大厅集中提供联姻与当前封地治理入口。 -->
          <div v-if="kind === 'town' || kind === 'castle'" class="flex flex-wrap gap-2">
            <button class="min-h-11 px-3" @click="emit('openMarriage')">贵族联姻提亲</button>
            <button v-if="isPlayerOwned" class="primary min-h-11 px-3" @click="emit('openFiefManage', town.id)">封地治理</button>
          </div>
          <article v-for="q in lordQuests" :key="q.id" class="ledger flex items-center gap-2 text-xs">
            <div class="min-w-0 flex-1 leading-5">
              <b class="text-sm text-[#8d3026]">{{ q.issuer }} · {{ q.name }}{{ q.target }}</b>　好感 {{ game.lordRelations[q.giverId] ?? 0 }}
              <p>{{ q.description }}　{{ q.details }}</p>
            </div>
            <button class="primary shrink-0 px-3" :disabled="q.disabled" @click="handleQuest(q.id,q.active)">{{ q.action }}</button>
          </article>
          <article v-for="lord in visitingLords" :key="lord.id" class="ledger flex items-center justify-between gap-2">
            <CharacterPortrait :portrait-id="lord.id" :alt="`${lord.name}立绘`" compact />
            <div><b>{{ lord.name }} · {{ lord.clanName }}</b><p class="text-xs">{{ lord.action === 'resting' ? '战后重整' : '城中驻留' }} · 随军 {{ lord.troops.reduce((n,s) => n+s.count,0) }} 人</p></div>
            <button class="px-3" :disabled="lord.action === 'resting' || !lord.troops.some(s => s.count > 0)" @click="close(); emit('visitLord',lord.id)">拜访领主</button>
          </article>
          <p v-if="!visitingLords.length">当前没有本国领主在此驻留。</p>
        </template>
        <article v-else-if="activeTab === '城内等待'" class="ledger space-y-2">
          <h3 class="font-bold">城内等待 · 第 {{ game.day }} 日</h3>
          <p>返回大地图以两倍速等待。跨日时伤兵逐渐归队，每日消耗 {{ game.dailyFoodCost }} 粮草、{{ game.dailyWageCost }} 第纳尔。</p>
          <p class="text-xs">点击「停止等待」或选择新的行军目的地即可结束。</p>
        </article>
        <!-- 城堡驻军与城镇管理共用同一份领地账簿。 -->
        <article v-if="activeTab === '管理' || (kind === 'castle' && activeTab === tabs[0] && isPlayerOwned)" class="ledger space-y-2">
          <p v-if="!isPlayerOwned">此地由 {{ ownerName }} 管辖，取得领地后可查阅税粮、调拨驻军。</p>
          <template v-else>
            <h3 class="font-bold">驻军与税粮 · 金库 {{ townState.treasury }} 第纳尔 · 储粮 {{ townState.foodReserve }}</h3>
            <p v-if="!game.kingdom">建立王国后可调拨驻军及征收税粮。</p>
            <div v-else class="flex flex-wrap gap-2 text-xs">
              <button v-for="stack in game.party.filter(s => s.count > 0)" :key="`station-${stack.troopId}`" class="px-2" @click="game.stationGarrison(town.id,stack.troopId,1)">驻入 {{ troopNames.get(stack.troopId) }} +1（随军 {{ stack.count }}）</button>
              <button v-for="stack in townState.garrison" :key="`recall-${stack.troopId}`" class="px-2" :disabled="!stack.count || game.totalPartySize >= game.partyCapacity" @click="game.recallGarrison(town.id,stack.troopId,1)">调回 {{ troopNames.get(stack.troopId) }} +1（驻军 {{ stack.count }}）</button>
            </div>
          </template>
        </article>
      </div>
      <footer class="shrink-0">
        <span class="min-w-0 flex-1 text-xs break-all" role="status">{{ feedback || (activeTab === '铁匠铺' ? '城内等待每小时恢复 10 体力，客栈休息回满。熔炼可解锁部件。' : threateningEnemy ? '敌军正逼近据点' : `第 ${game.day} 日 · ${town.name}`) }}</span>
        <button v-if="threateningEnemy && kind !== 'village'" class="primary" @click="launchSiegeDefense">据城迎敌</button>
        <button v-if="canStartSiege && activeTab !== '围城'" class="siege-action min-h-11 px-4 font-bold shadow-md" @click="launchSiegeAttack">围攻此城</button>
        <button v-if="activeTab === '围城'" class="siege-action min-h-11 px-4 font-bold shadow-md" @click="launchSiegeAttack">围攻此城</button>
        <button v-else-if="kind === 'village' && isHostile && !recovery" class="primary" @click="raid">劫掠村庄</button>
        <template v-else-if="activeTab === '竞技场'">
          <button @click="train">开始演武</button>
          <button v-if="round" class="primary" @click="emit('tournament')">登场出战本轮</button>
        </template>
        <button v-else-if="activeTab === '城内等待'" class="primary" @click="close(); emit('wait')">开始等待 · 2×</button>
        <button v-else-if="isPlayerOwned && game.kingdom && (activeTab === '管理' || (kind === 'castle' && activeTab === tabs[0]))" class="primary" @click="game.collectKingdomTaxes(); notify('已征收王国全部税粮')">征收全境税粮</button>
        <button @click="close">离开据点</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
/* 封锁兵源仍保留可读的招募条件。 */
.recruit-slot.locked { opacity: 1; filter: none; background: #eaf0f3; color: #708194; text-shadow: none; box-shadow: inset 0 1px #fff; }
.siege-action { border-color: #e79a84; border-radius: 999px; background: linear-gradient(#ffb29c, #ed7769); color: #753e32; }
</style>
