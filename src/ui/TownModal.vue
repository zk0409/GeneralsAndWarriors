<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import townsJson from '../config/towns.json'
import itemsJson from '../config/items.json'
import questsJson from '../config/quests.json'
import troopsJson from '../config/troops.json'
import { audioSynth } from '../engine/AudioSynth'
import type { BountyTemplate, ItemConfig, TownConfig } from '../types/overworld'
import { useGameStore } from '../store/useGameStore'
import { useSaveStore } from '../store/useSaveStore'
import { useWorldStore } from '../store/useWorldStore'
import type { TroopConfig } from '../types/battle'

const props = defineProps<{
  modelValue: boolean
  townId: string | null
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  wait: []
  visitLord: [lordId: string]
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
const recovery = computed(() => Math.max(0, (townState.value?.raidedUntilDay ?? 0) - game.day))
const faction = computed(() => world.factions.find(entry => entry.id === townState.value?.ownerFactionId))
const ownerName = computed(() => isPlayerOwned.value ? game.kingdom?.name ?? game.hero.clanName : faction.value?.name)
const lordName = computed(() => isPlayerOwned.value
  ? game.kingdom?.generals.find(g => g.appointment === 'governor' && g.townId === props.townId)?.name ?? game.hero.name
  : faction.value?.lords.find(lord => lord.initialSettlementId === props.townId)?.name ?? faction.value?.lords.find(lord => lord.isKing)?.name)
const visitingLords = computed(() => world.worldLords.filter(lord => lord.factionId === townState.value?.ownerFactionId && town.value
  && Math.hypot(lord.x - town.value.x, lord.z - town.value.z) < 7.5))
const caravan = computed(() => world.villagerParties.find(party => party.villageId === props.townId))
const product = computed(() => items.find(item => item.id === town.value?.production?.itemId))
const tabs = computed(() => {
  if (kind.value === 'village') return isHostile.value || recovery.value ? ['村庄概况'] : ['村庄概况','招募文化新兵','购买乡村特产']
  if (isHostile.value) return ['围城']
  if (kind.value === 'castle') return ['城堡驻军与贵族募兵','领主大厅','城内等待']
  return ['募兵','集市','酒馆','竞技场','铁匠铺','领主大厅','城内等待','管理']
})
watch([() => props.modelValue, () => props.townId], () => {
  activeTab.value = tabs.value[0]!
  feedback.value = ''
}, { immediate: true })
// 劫掠或外交变化时只切走失效页签，保留结算提示。
watch(tabs, available => {
  if (!available.includes(activeTab.value)) activeTab.value = available[0]!
})
const groups = { infantry: '步兵', archer: '远程', cavalry: '骑兵' }
const troopNames = new Map(troops.map(t => [t.id,t.name]))
const recruits = computed(() => troops.filter(t => townState.value?.availableRecruits.includes(t.id)
  && (kind.value !== 'village' || (!t.isNoble && t.tier === 1)))
  .map(t => ({ ...t, price: Math.ceil(t.recruitCost * (1 - (t.squadType === 'infantry' ? game.culturePassives.recruitCostDiscount ?? 0 : 0))) }))
  .sort((a,b) => Number(b.isNoble) - Number(a.isNoble)))
// 村庄的马匹与谷物也是特产；城镇将装备和普通商品分到不同商铺。
const goods = computed(() => {
  const discount = (game.culturePassives.tradePenaltyReduction ?? 0) * .3
  return items.filter(item => {
    if (!town.value?.shopItemIds?.includes(item.id)) return false
    if (kind.value === 'village') return item.id === product.value?.id || item.id === 'food_ration'
    return (activeTab.value === '铁匠铺') === ['weapon','armor','horse'].includes(item.category)
  }).map(item => ({ ...item,
    buy: Math.round(world.getItemTownPrice(props.townId!, item.id, 'buy') * (1 - discount)),
    sell: Math.round(world.getItemTownPrice(props.townId!, item.id, 'sell') * (1 + discount)),
  }))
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

function recruit(troopId: string, cost: number): void {
  audioSynth.playButton()
  const success = game.recruitTroop(troopId, cost, props.townId ?? undefined)
  if (success) audioSynth.playCoin()
  notify(success ? '募兵成功，队伍已壮大' : '第纳尔不足或队伍已满')
}

function inventoryCount(itemId: string): number {
  return game.inventory.find((entry) => entry.itemId === itemId)?.quantity ?? 0
}

function buyTrade(item: ItemConfig, quantity: number): void {
  // 城镇价格由世界商店统一计算，界面只负责传递数量。
  if (!props.townId) return
  const price = world.getItemTownPrice(props.townId, item.id, 'buy')
  const bought = game.buyItem(item.id, price, quantity)
  audioSynth.playButton()
  if (bought > 0) audioSynth.playCoin()
  notify(bought > 0 ? `买入${item.name} ×${bought}` : '第纳尔不足')
}

function sellTrade(item: ItemConfig, quantity: number): void {
  // 交易货物可按单件或背包持有量批量出售。
  if (!props.townId) return
  const price = world.getItemTownPrice(props.townId, item.id, 'sell')
  const sold = game.sellItem(item.id, price, quantity)
  audioSynth.playButton()
  if (sold > 0) audioSynth.playCoin()
  notify(sold > 0 ? `卖出${item.name} ×${sold}` : '背包中没有可卖货物')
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
      <!-- 横屏下八座设施排成一行，切换页签时仅重置正文卷轴。 -->
      <nav v-if="tabs.length > 1" class="flex shrink-0 gap-1 px-2 pt-2">
        <button v-for="tab in tabs" :key="tab" class="flex-1 text-[13px]" :aria-pressed="activeTab === tab" @click="activeTab = tab">{{ tab }}</button>
      </nav>
      <div :key="activeTab" class="scroll-body min-h-0 flex-1 space-y-2 overflow-y-auto">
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
        <template v-else-if="['募兵','城堡驻军与贵族募兵','招募文化新兵'].includes(activeTab)">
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
        <template v-else-if="['集市','购买乡村特产','铁匠铺'].includes(activeTab)">
          <div v-if="activeTab === '集市'" class="grid grid-cols-2 gap-2">
            <button @click="sellAllLoot">出售全部战利品</button><button @click="refillFood">补足 7 日粮草</button>
          </div>
          <p v-if="activeTab === '铁匠铺'" class="text-xs">武器 · 甲胄 · 军马　购入后可在部队中穿戴。锻造炉尚未开放，铁匠正在筹备粗铁与硬木。</p>
          <div class="grid gap-2 sm:grid-cols-2">
            <article v-for="item in goods" :key="item.id" class="ledger space-y-2">
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <b>{{ item.name }}{{ item.id === product?.id ? ' · 本村特产' : '' }}</b>
                  <p class="text-xs">{{ item.description }}</p>
                  <small v-if="item.category === 'trade'">持有 {{ inventoryCount(item.id) }} · 售价 {{ item.sell }} 第纳尔</small>
                </div>
                <button class="primary shrink-0 px-2 text-xs" :disabled="!item.buy || game.gold < item.buy" @click="buyTrade(item,1)">买入 1<br />{{ item.buy }} 第纳尔</button>
              </div>
              <div v-if="item.category === 'trade' || item.category === 'food'" class="flex gap-1 text-xs">
                <button class="flex-1" :disabled="game.gold < item.buy * 5" @click="buyTrade(item,5)">买入 5</button>
                <template v-if="item.category === 'trade'">
                  <button class="flex-1" :disabled="!inventoryCount(item.id)" @click="sellTrade(item,1)">卖出 1</button>
                  <button class="flex-1" :disabled="!inventoryCount(item.id)" @click="sellTrade(item,inventoryCount(item.id))">卖全部</button>
                </template>
              </div>
            </article>
          </div>
        </template>
        <template v-else-if="activeTab === '酒馆'">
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
        <article v-else-if="activeTab === '竞技场'" class="ledger space-y-2">
          <h3 class="font-bold">竞技场 · 演武历练</h3>
          <p>跟随教官训练四小时，获得 25 经验和 12 第纳尔。当前等级 {{ game.hero.level }} · 经验 {{ game.hero.xp }}</p>
          <p class="text-xs">比武预告 · 六国骑士将齐聚城中，正式比武尚未开放报名。</p>
        </article>
        <template v-else-if="activeTab === '领主大厅'">
          <h3 class="font-bold">城主 · {{ lordName }}　<span class="text-xs">{{ ownerName }} · 繁荣度 {{ townState.prosperity }}</span></h3>
          <article v-for="lord in visitingLords" :key="lord.id" class="ledger flex items-center justify-between gap-2">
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
        <span class="min-w-0 flex-1 truncate text-xs" role="status">{{ feedback || (threateningEnemy ? '敌军正逼近据点' : `第 ${game.day} 日 · ${town.name}`) }}</span>
        <button v-if="threateningEnemy && kind !== 'village'" class="primary" @click="launchSiegeDefense">据城迎敌</button>
        <button v-if="activeTab === '围城'" class="primary" @click="launchSiegeAttack">率军攻城</button>
        <button v-else-if="kind === 'village' && isHostile && !recovery" class="primary" @click="raid">劫掠村庄</button>
        <button v-else-if="activeTab === '竞技场'" class="primary" @click="train">开始演武</button>
        <button v-else-if="activeTab === '城内等待'" class="primary" @click="close(); emit('wait')">开始等待 · 2×</button>
        <button v-else-if="isPlayerOwned && game.kingdom && (activeTab === '管理' || (kind === 'castle' && activeTab === tabs[0]))" class="primary" @click="game.collectKingdomTaxes(); notify('已征收王国全部税粮')">征收全境税粮</button>
        <button @click="close">离开据点</button>
      </footer>
    </section>
  </div>
</template>
