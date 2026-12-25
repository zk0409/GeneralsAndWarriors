<script setup lang="ts">
import { computed, ref } from 'vue'
import townsJson from '../config/towns.json'
import itemsJson from '../config/items.json'
import questsJson from '../config/quests.json'
import troopsJson from '../config/troops.json'
import { audioSynth } from '../engine/AudioSynth'
import type { BountyTemplate, ItemConfig, TownConfig } from '../types/overworld'
import { useGameStore } from '../store/useGameStore'
import { useSaveStore } from '../store/useSaveStore'
import { useWorldStore } from '../store/useWorldStore'

interface RecruitConfig {
  id: string
  name: string
  tier: 1 | 2 | 3
  squadType: string
  recruitCost: number
  dailyWage: number
  powerScore: number
}

const props = defineProps<{
  modelValue: boolean
  townId: string | null
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  siegeAttack: [townId: string]
  siegeDefense: [townId: string, enemyId: string]
}>()

const game = useGameStore()
const saveStore = useSaveStore()
const world = useWorldStore()
const towns = townsJson as TownConfig[]
const items = itemsJson as ItemConfig[]
const troops = troopsJson as unknown as RecruitConfig[]
const bountyTemplates = (questsJson as { bounties: BountyTemplate[] }).bounties
const activeTab = ref<'recruit' | 'market' | 'bounty' | 'inn'>('recruit')
const feedback = ref('')

const town = computed(() => towns.find((entry) => entry.id === props.townId) ?? null)
const townState = computed(() => props.townId ? world.townStates[props.townId] : undefined)
const isHostile = computed(() => {
  const ownerId = townState.value?.ownerId ?? town.value?.faction
  return ownerId === 'enemy' || (ownerId !== 'player' && town.value?.hasShop === false)
})
const isPlayerOwned = computed(() => townState.value?.ownerId === 'player')
const fallbackRecruitIds = ['militia', 'archer']
const fallbackShopItemIds = ['dao_common', 'bow_hunter', 'armor_cloth', 'food_ration']
const recruitIds = computed(() => {
  const available = townState.value?.availableRecruits ?? town.value?.recruitIds ?? []
  return props.townId === 'heifeng' && isPlayerOwned.value && available.length === 0 ? fallbackRecruitIds : available
})
const recruits = computed(() => recruitIds.value
  .map((id) => troops.find((troop) => troop.id === id))
  .filter((troop): troop is NonNullable<typeof troop> => Boolean(troop)))
const shopItems = computed(() => {
  const configured = town.value?.shopItemIds ?? []
  const available = props.townId === 'heifeng' && isPlayerOwned.value && configured.length === 0
    ? fallbackShopItemIds
    : configured
  return available
  .map((id) => items.find((item) => item.id === id))
    .filter((item): item is ItemConfig => Boolean(item))
})
const tradeItems = computed(() => ['salt', 'tea', 'fur']
  .map((id) => items.find((item) => item.id === id))
  .filter((item): item is ItemConfig => Boolean(item)))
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
  const success = game.recruitTroop(troopId, cost)
  if (success) audioSynth.playCoin()
  notify(success ? '募兵成功，队伍已壮大' : '铜钱不足或队伍已满')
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
  notify(bought > 0 ? `买入${item.name} ×${bought}` : '铜钱不足')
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

function buyShopItem(item: ItemConfig): void {
  if (!props.townId) return
  const price = world.getItemTownPrice(props.townId, item.id, 'buy')
  const bought = game.buyItem(item.id, price, 1)
  audioSynth.playButton()
  if (bought > 0) audioSynth.playCoin()
  notify(bought > 0 ? `购入${item.name}` : '铜钱不足')
}

function sellAllLoot(): void {
  const result = game.sellAllLoot()
  audioSynth.playButton()
  if (result.soldCount > 0) audioSynth.playCoin()
  notify(`一键出售 ${result.soldCount} 件战利品，获得 ${result.totalGold} 铜钱`)
}

function refillFood(): void {
  const unitPrice = props.townId
    ? world.getItemTownPrice(props.townId, 'food_ration', 'buy')
    : (town.value?.foodPrice || 10)
  const result = game.refillFoodFor7Days(unitPrice)
  audioSynth.playButton()
  if (result.quantity > 0) audioSynth.playCoin()
  notify(result.quantity > 0 ? `补入 ${result.quantity} 份军粮，花费 ${result.spent} 铜钱` : '粮草已满或铜钱不足')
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
  notify(reward > 0 ? `军粮交付完成，获得 ${reward} 铜钱` : '尚未满足交付条件')
}

function claimHunt(): void {
  const reward = game.claimBounty()
  audioSynth.playButton()
  if (reward > 0) audioSynth.playCoin()
  notify(reward > 0 ? `悬赏结算完成，获得 ${reward} 铜钱` : '清剿进度尚未达标')
}

function rest(): void {
  audioSynth.playButton()
  const success = game.restAtInn(props.townId ?? '')
  if (success) saveStore.autoSave()
  notify(success ? '客栈休整完成，伤兵已归队' : '铜钱不足或此处无法休整')
}

function quickSellPrice(item: ItemConfig): number {
  return props.townId ? world.getItemTownPrice(props.townId, item.id, 'sell') : 0
}

function squadLabel(squadType: string): string {
  // 将配置中的英文兵种分类映射为面向玩家的中文名称。
  return ({ infantry: '步兵', archer: '弓弩', ranged: '远程', cavalry: '骑兵' } as Record<string, string>)[squadType] ?? squadType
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

const townFactionLabel = computed(() => {
  const ownerId = townState.value?.ownerId ?? town.value?.faction
  if (ownerId === 'player') return '我方据点'
  if (ownerId === 'neutral') return '中立据点'
  return town.value?.style === 'banditCamp' || town.value?.style === 'bandit' ? '敌对山寨' : '敌对城池'
})
</script>

<template>
  <Transition name="town-modal">
    <div v-if="modelValue && town" class="fixed inset-0 z-40 flex items-start justify-center overflow-hidden bg-[#171814]/78 pl-[max(.75rem,var(--safe-area-left))] pr-[max(.75rem,var(--safe-area-right))] pt-[max(.75rem,var(--safe-area-top))] pb-[max(.75rem,var(--safe-area-bottom))] text-[#1F1E1C] backdrop-blur-sm" @click.self="close">
      <section class="relative my-auto flex max-h-[calc(100dvh-max(1.5rem,var(--safe-area-top))-max(1.5rem,var(--safe-area-bottom)))] w-full max-w-4xl flex-col overflow-hidden border-2 border-[#9C7639] bg-[#F5EFE2] shadow-2xl" role="dialog" aria-modal="true">
        <div class="pointer-events-none absolute inset-1 border border-[#9C7639]/35" />
        <div class="relative flex min-h-0 flex-1 flex-col p-4 sm:p-6">
          <header class="shrink-0 flex items-start justify-between gap-4 border-b border-[#9C7639]/45 pb-3">
            <div>
              <div class="text-[10px] tracking-[.35em] text-[#76613C]">山河纪 · 据点文书</div>
              <h2 class="mt-1 text-2xl font-bold tracking-[.15em]">{{ town.name }}</h2>
              <p class="mt-1 text-xs text-[#76613C]">{{ townFactionLabel }}</p>
            </div>
            <button class="min-h-12 min-w-12 text-2xl text-[#76613C]" aria-label="关闭城镇窗口" @click="close">×</button>
          </header>

          <div class="min-h-0 flex-1 overflow-y-auto pr-1">
          <div v-if="isHostile" class="mt-5 border border-[#C83E37]/60 bg-[#C83E37]/10 p-5 text-center">
            <div class="text-3xl text-[#C83E37]">⚔</div>
            <h3 class="mt-2 text-xl font-bold text-[#C83E37]">{{ townFactionLabel }} · {{ town.name }}</h3>
            <p class="mt-2 text-sm text-[#514C43]">城内驻守敌军约 {{ hostileDefenderCount }} 人，攻克后可收归麾下并解锁城池服务。</p>
            <div class="mt-5 flex flex-wrap justify-center gap-3">
              <button class="min-h-12 border border-[#C83E37] bg-[#C83E37] px-6 font-bold text-[#FFF7E8]" @click="launchSiegeAttack">⚔ 率军攻城</button>
              <button class="min-h-12 border border-[#9C7639] bg-white/60 px-6 font-semibold text-[#514C43]" @click="close">暂且退兵</button>
            </div>
          </div>

          <template v-else>
            <div v-if="threateningEnemy" class="mt-3 flex flex-wrap items-center justify-between gap-2 border border-[#C83E37] bg-[#C83E37]/12 px-3 py-2 text-xs">
              <span class="font-semibold text-[#8E2925]">警报：敌军正逼近 {{ town.name }}，城内驻军可协同迎击</span>
              <button class="min-h-10 border border-[#C83E37] bg-[#C83E37] px-3 font-bold text-[#FFF7E8]" @click="launchSiegeDefense">据城迎敌</button>
            </div>
            <nav class="mt-4 grid grid-cols-4 gap-1 border-b border-[#9C7639]/35">
              <button v-for="tab in [{ id: 'recruit', label: '募兵' }, { id: 'market', label: '市集与铁匠' }, { id: 'bounty', label: '酒馆悬赏' }, { id: 'inn', label: '客栈休整' }]" :key="tab.id" class="min-h-12 border-b-2 px-2 text-xs font-semibold sm:text-sm" :class="activeTab === tab.id ? 'border-[#C83E37] bg-[#C83E37]/10 text-[#C83E37]' : 'border-transparent text-[#76613C]'" @click="audioSynth.playButton(); activeTab = tab.id as typeof activeTab">{{ tab.label }}</button>
            </nav>

            <div v-if="activeTab === 'recruit'" class="mt-4 grid gap-3 sm:grid-cols-2">
              <article v-for="troop in recruits" :key="troop.id" class="border border-[#9C7639]/35 bg-white/35 p-3">
                <div class="flex items-start justify-between gap-3">
                  <div><h3 class="font-bold">{{ troop.name }}</h3><p class="text-xs text-[#76613C]">T{{ troop.tier }} · {{ squadLabel(troop.squadType) }}</p></div>
                  <span class="text-sm text-[#9C7639]">{{ troop.recruitCost }} 铜</span>
                </div>
                <p class="mt-2 text-xs text-[#514C43]">战力 {{ troop.powerScore }} · 日耗 {{ troop.dailyWage }} 粮饷</p>
                <div class="mt-3 flex items-center justify-between gap-2">
                  <span class="text-xs">当前 {{ game.party.find((entry) => entry.troopId === troop.id)?.count ?? 0 }}/{{ game.partyCapacity }}</span>
                  <button class="min-h-12 border border-[#C83E37] bg-[#C83E37] px-4 text-sm font-bold text-[#FFF7E8]" @click="recruit(troop.id, troop.recruitCost)">招募</button>
                </div>
              </article>
              <p v-if="recruits.length === 0" class="col-span-full p-5 text-center text-sm text-[#76613C]">今日暂无可招募兵种。</p>
            </div>

            <div v-else-if="activeTab === 'market'" class="mt-4 space-y-5">
              <div class="grid gap-2 sm:grid-cols-2">
                <button class="min-h-12 border border-[#C83E37] bg-[#C83E37] px-3 text-sm font-bold text-[#FFF7E8]" @click="sellAllLoot">一键出售全部战利品</button>
                <button class="min-h-12 border border-[#3A8C7D] bg-[#3A8C7D] px-3 text-sm font-bold text-white" @click="refillFood">一键补满 7 日粮草</button>
              </div>
              <section>
                <h3 class="border-b border-[#9C7639]/35 pb-2 font-bold tracking-[.12em] text-[#76613C]">特产跑商</h3>
                <div class="mt-2 grid gap-2 sm:grid-cols-3">
                  <article v-for="item in tradeItems" :key="item.id" class="border border-[#9C7639]/35 bg-white/35 p-3">
                    <div class="flex justify-between gap-2"><b>{{ item.name }}</b><span class="text-xs">持有 {{ inventoryCount(item.id) }}</span></div>
                    <p class="mt-1 text-xs text-[#76613C]">{{ town.produce?.some((entry) => entry.itemId === item.id) ? '低价出产' : town.demand?.some((entry) => entry.itemId === item.id) ? '高价收购' : '常规价格' }} · 买 {{ world.getItemTownPrice(town.id, item.id, 'buy') }} / 卖 {{ quickSellPrice(item) }}</p>
                    <div class="mt-3 grid grid-cols-2 gap-1"><button class="min-h-12 border border-[#9C7639]/60 text-xs" @click="buyTrade(item, 1)">买 +1</button><button class="min-h-12 border border-[#9C7639]/60 text-xs" @click="buyTrade(item, 5)">买 +5</button><button class="min-h-12 border border-[#9C7639]/60 text-xs" @click="sellTrade(item, 1)">卖 1</button><button class="min-h-12 border border-[#9C7639]/60 text-xs" @click="sellTrade(item, inventoryCount(item.id))">卖全部</button></div>
                  </article>
                </div>
              </section>
              <section>
                <h3 class="border-b border-[#9C7639]/35 pb-2 font-bold tracking-[.12em] text-[#76613C]">装备与军粮</h3>
                <div class="mt-2 grid gap-2 sm:grid-cols-2">
                  <article v-for="item in shopItems" :key="item.id" class="flex min-h-16 items-center justify-between gap-3 border border-[#9C7639]/35 bg-white/35 p-3">
                    <div><b class="text-sm">{{ item.name }}</b><p class="text-[11px] text-[#76613C]">{{ item.description }}<span v-if="item.atk"> · 攻 {{ item.atk }}</span><span v-if="item.armor"> · 防 {{ item.armor }}</span></p></div>
                    <button class="min-h-12 shrink-0 border border-[#C83E37] px-3 text-xs font-semibold" @click="buyShopItem(item)">{{ world.getItemTownPrice(town.id, item.id, 'buy') }} 铜</button>
                  </article>
                </div>
              </section>
            </div>

            <div v-else-if="activeTab === 'bounty'" class="mt-4">
              <div v-if="activeBounty" class="border border-[#9C7639]/45 bg-white/35 p-4">
                <h3 class="font-bold text-[#C83E37]">进行中的悬赏</h3>
                <p class="mt-2 text-sm">目标：{{ activeBounty.type === 'hunt' ? '清剿指定敌军' : `运送军粮至 ${bountyTargetTownName}` }}</p>
                <div class="mt-3 h-2 bg-[#9C7639]/20"><div class="h-full bg-[#3A8C7D]" :style="{ width: `${Math.min(100, activeBounty.current / activeBounty.required * 100)}%` }" /></div>
                <p class="mt-1 text-xs text-[#76613C]">进度 {{ activeBounty.current }}/{{ activeBounty.required }} · 赏金 {{ activeBounty.rewardGold }} 铜</p>
                <button v-if="activeBounty.type === 'deliver' && activeBounty.targetId === town.id" class="mt-4 min-h-12 border border-[#C83E37] bg-[#C83E37] px-5 font-bold text-[#FFF7E8]" @click="deliverBounty">领赏交付</button>
                <button v-else-if="activeBounty.type === 'hunt' && activeBounty.current >= activeBounty.required" class="mt-4 min-h-12 border border-[#C83E37] bg-[#C83E37] px-5 font-bold text-[#FFF7E8]" @click="claimHunt">一键领赏</button>
              </div>
              <div v-else class="grid gap-3 sm:grid-cols-2">
                <article v-for="bounty in availableBounties" :key="bounty.id" class="border border-[#9C7639]/35 bg-white/35 p-4">
                  <h3 class="font-bold">{{ bounty.name }}</h3>
                  <p class="mt-2 text-xs text-[#514C43]">{{ bounty.description }}</p>
                  <p class="mt-2 text-xs text-[#9C7639]">赏金 {{ bounty.rewardGold }} 铜 · 需求 {{ bounty.required }}</p>
                  <button class="mt-4 min-h-12 w-full border border-[#C83E37] bg-[#C83E37] font-bold text-[#FFF7E8]" @click="acceptBounty(bounty)">接取悬赏</button>
                </article>
              </div>
            </div>

            <div v-else class="mt-4 grid gap-4 sm:grid-cols-[1fr_auto]">
              <div class="border border-[#9C7639]/35 bg-white/35 p-4">
                <h3 class="font-bold text-[#76613C]">客栈 · 八小时休整</h3>
                <div class="mt-4 grid grid-cols-3 gap-2 text-center text-xs"><div class="border border-[#9C7639]/25 p-2">主角气血<strong class="mt-1 block text-lg">{{ game.hero.hp }}/{{ game.hero.maxHp }}</strong></div><div class="border border-[#9C7639]/25 p-2">伤兵<strong class="mt-1 block text-lg">{{ game.totalWoundedTroops }}</strong></div><div class="border border-[#9C7639]/25 p-2">粮草<strong class="mt-1 block text-lg">{{ game.food }}</strong></div></div>
                <p class="mt-4 text-xs text-[#76613C]">消耗 20 铜钱，恢复主角气血、伤兵与少量士气。</p>
                <button class="mt-4 min-h-12 border border-[#C83E37] bg-[#C83E37] px-5 font-bold text-[#FFF7E8]" @click="rest">休整 8 小时</button>
              </div>
              <div class="flex items-center justify-center border border-[#9C7639]/35 bg-[#EFE7D7] px-8 py-5 text-center text-sm text-[#76613C]">客栈灯火<br />可安军心</div>
            </div>
            <p v-if="feedback" class="mt-4 border border-[#3A8C7D]/45 bg-[#3A8C7D]/10 px-3 py-2 text-sm text-[#2B6D62]" role="status">{{ feedback }}</p>
          </template>
          </div>
          <footer class="shrink-0 border-t border-[#9C7639]/35 pt-3">
            <button class="min-h-12 w-full border border-[#9C7639] bg-[#1F1E1C]/10 px-4 text-sm font-semibold text-[#514C43]" @click="close">返回大地图</button>
          </footer>
        </div>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.town-modal-enter-active,.town-modal-leave-active{transition:opacity .18s ease}
.town-modal-enter-active section,.town-modal-leave-active section{transition:transform .18s ease}
.town-modal-enter-from,.town-modal-leave-to{opacity:0}
.town-modal-enter-from section,.town-modal-leave-to section{transform:translateY(10px)}
</style>
