<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import itemsJson from '../config/items.json'
import troopsJson from '../config/troops.json'
import { assetRegistry, createFallbackPortraitUrl } from '../engine/AssetRegistry'
import { useGameStore } from '../store/useGameStore'
import type { HeroState, TroopStack } from '../types/game'
import type { ItemConfig } from '../types/overworld'

import type { TroopConfig } from '../types/battle'

// 同为骑兵的骑射手按专有标记单列，贵族身份独立显示。
const groups = { infantry: '步兵', archer: '远程', cavalry: '骑兵' }
type StatKey = 'might' | 'leadership' | 'vitality'
type EquipmentSlot = keyof HeroState['equipment']

defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const game = useGameStore()
const items = itemsJson as ItemConfig[]
const troops = new Map((troopsJson as TroopConfig[]).map(t => [t.id,t]))
const activeTab = ref<'hero' | 'party'>('hero')
const feedback = ref('')
const portraitUrl = ref(createFallbackPortraitUrl(game.hero.originId))

const slotDefinitions: Array<{ key: EquipmentSlot; label: string }> = [
  { key: 'mainWeaponId', label: '主手武器' },
  { key: 'rangedWeaponId', label: '远程武器' },
  { key: 'armorId', label: '护甲' },
  { key: 'horseId', label: '战马' },
]

const equipmentItems = computed(() => game.inventory
  .map((entry) => ({ entry, config: items.find((item) => item.id === entry.itemId) }))
  .filter((item): item is { entry: { itemId: string; quantity: number }; config: ItemConfig } => {
    const config = item.config
    if (!config) return false
    return item.entry.quantity > 0
      && config.category !== 'food'
      && config.category !== 'trade'
      && config.category !== 'loot'
  }))
const heroXpNeed = computed(() => Math.floor(100 * Math.pow(game.hero.level, 1.4)))
const heroXpProgress = computed(() => Math.min(100, game.hero.xp / Math.max(1, heroXpNeed.value) * 100))
// 战后可保留同兵种多个参战栈，界面合并名册并只统计健康栈可用经验。
const partyForDisplay = computed(() => {
  const grouped = new Map<string, TroopStack>()
  for (const stack of game.party) {
    const row = grouped.get(stack.troopId) ?? { troopId: stack.troopId, count: 0, wounded: 0, xpPool: 0 }
    row.count += stack.count
    row.wounded += stack.wounded
    if (stack.count > 0) row.xpPool += stack.xpPool
    grouped.set(stack.troopId, row)
  }
  return [...grouped.values()].flatMap(stack => {
    const troop = troops.get(stack.troopId)
    if (!troop || stack.count + stack.wounded <= 0) return []
    const targets = troop.upgradesTo.map(id => troops.get(id)).filter((t): t is TroopConfig => !!t)
    return [{ stack, troop, targets }]
  })
})

function close(): void {
  emit('update:modelValue', false)
}

function notify(message: string): void {
  feedback.value = message
  window.setTimeout(() => {
    if (feedback.value === message) feedback.value = ''
  }, 2200)
}

function itemById(itemId: string | null): ItemConfig | undefined {
  return itemId ? items.find((item) => item.id === itemId) : undefined
}

function itemBonus(item: ItemConfig | undefined): string {
  if (!item) return '未装备'
  const bonuses: string[] = []
  if (item.atk) bonuses.push(`攻击 +${item.atk}`)
  if (item.armor) bonuses.push(`护甲 +${item.armor}`)
  if (item.speedBonus) bonuses.push(`移速 +${Math.round(item.speedBonus * 100)}%`)
  return bonuses.join(' · ') || item.description
}

function equippedSlot(itemId: string): EquipmentSlot | null {
  const entry = slotDefinitions.find((slot) => game.hero.equipment[slot.key] === itemId)
  return entry?.key ?? null
}

function equip(itemId: string): void {
  notify(game.equipItem(itemId) ? '装备已穿戴' : '当前无法穿戴这件装备')
}

function unequip(slot: EquipmentSlot): void {
  notify(game.unequipSlot(slot) ? '装备已卸下' : '该装备槽为空')
}

function allocate(stat: StatKey, label: string): void {
  const benefit = stat === 'might' ? '武力加伤' : stat === 'leadership' ? '统御 +5 带兵上限、+1%伤兵存活' : '体魄 +10 气血'
  notify(game.allocateStat(stat) ? `${label}提升：${benefit}` : '自由属性点不足')
}

function xpRequired(config: TroopConfig): number {
  return Math.ceil((config.xpToUpgrade || (config.tier === 1 ? 100 : 260)) * (1 - (game.culturePassives.upgradeXpDiscount ?? 0)))
}

function promotionCost(config: TroopConfig, target: TroopConfig): number {
  return target.upgradeCost || (config.tier === 1 ? 30 : 80)
}

function canPromote(stack: TroopStack, config: TroopConfig, target: TroopConfig): boolean {
  return stack.count > 0 && stack.xpPool >= xpRequired(config) && game.gold >= promotionCost(config, target)
}

function promote(stack: TroopStack, target: TroopConfig): void {
  const success = game.promoteTroop(stack.troopId, target.id)
  notify(success ? `晋升成功：${target.name}` : '经验或第纳尔不足，暂不能晋升')
}

watch(() => game.hero.originId, (originId) => {
  // 存档切换出身时先更新占位图，再异步加载对应立绘。
  portraitUrl.value = createFallbackPortraitUrl(originId)
  void assetRegistry.getPortraitUrl(originId).then((url) => {
    if (game.hero.originId === originId) portraitUrl.value = url
  })
}, { immediate: true })
</script>

<template>
  <div v-if="modelValue" class="veil" @click.self="close">
    <section class="scroll-panel max-w-5xl" role="dialog" aria-modal="true" aria-label="部队管理">
      <header class="shrink-0">
        <h2>部队管理</h2>
        <nav class="flex gap-1 text-xs">
          <button class="px-3" :aria-pressed="activeTab === 'hero'" @click="activeTab = 'hero'">将领与换装</button>
          <button class="px-3" :aria-pressed="activeTab === 'party'" @click="activeTab = 'party'">兵团与晋升</button>
        </nav>
        <span>{{ game.gold }} 第纳尔</span>
        <button aria-label="关闭部队管理" @click="close">×</button>
      </header>
      <div :key="activeTab" class="scroll-body min-h-0 flex-1 overflow-y-auto">
      <div v-if="activeTab === 'hero'" class="grid items-start gap-3 sm:grid-cols-[30%_1fr]">
        <section class="ledger text-center">
          <!-- 立绘与家族战旗同列并排，保留装备与属性的可视空间。 -->
          <div class="flex items-center justify-center gap-3">
            <img class="h-[min(24dvh,150px)] w-1/2 object-contain" :src="portraitUrl" :alt="`${game.hero.name}立绘`" />
            <svg class="w-14" viewBox="0 0 72 90" role="img" aria-label="家族旗帜">
              <path d="M2 2H70V68L36 88 2 68Z" :fill="game.hero.banner.bgColor" stroke="#ad8042" stroke-width="3"/>
              <use :href="`#clan-${game.hero.banner.iconId}`" :fill="game.hero.banner.sigilColor" transform="translate(10 12) scale(.81)"/>
            </svg>
          </div>
          <h3 class="truncate text-base font-bold">{{ game.hero.name }} · {{ game.hero.clanName }}</h3>
          <p class="text-xs">{{ game.culture.name }} · 等级 {{ game.hero.level }} · 经验 {{ game.hero.xp }}/{{ heroXpNeed }}</p>
          <div class="my-2 h-1.5 bg-[#9C7639]/20"><div class="h-full bg-[#305748]" :style="{ width: `${heroXpProgress}%` }" /></div>
          <p class="text-xs">气血 {{ game.hero.hp }}/{{ game.hero.maxHp }} · 战力 {{ Math.floor(game.playerPowerScore) }}</p>
          <p class="mt-1 text-xs">部队 {{ game.totalPartySize }}/{{ game.partyCapacity }}</p>
        </section>
        <div class="space-y-4">
          <section class="border border-[#9C7639]/35 bg-white/35 p-3">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-bold tracking-[.1em]">自由属性点</h3>
              <span class="text-sm text-[#C83E37]">剩余 {{ game.hero.statPoints }} 点</span>
            </div>
            <div class="mt-3 grid gap-2 sm:grid-cols-3">
              <button class="stat-button" :disabled="game.hero.statPoints <= 0" @click="allocate('might', '武力')">+ 武力 {{ game.hero.stats.might }}<small>加伤</small></button>
              <button class="stat-button" :disabled="game.hero.statPoints <= 0" @click="allocate('leadership', '统御')">+ 统御 {{ game.hero.stats.leadership }}<small>+5 带兵 / +1%伤兵存活</small></button>
              <button class="stat-button" :disabled="game.hero.statPoints <= 0" @click="allocate('vitality', '体魄')">+ 体魄 {{ game.hero.stats.vitality }}<small>+10 气血</small></button>
            </div>
          </section>

          <section class="border border-[#9C7639]/35 bg-white/35 p-3">
            <h3 class="font-bold tracking-[.1em]">装备槽</h3>
            <div class="mt-3 grid gap-2 sm:grid-cols-2">
              <article v-for="slot in slotDefinitions" :key="slot.key" class="border border-[#9C7639]/25 bg-[#FFF7E8]/50 p-3">
                <p class="text-xs text-[#76613C]">{{ slot.label }}</p>
                <p class="mt-1 font-bold">{{ itemById(game.hero.equipment[slot.key])?.name ?? '空置' }}</p>
                <p class="mt-1 text-xs text-[#76613C]">{{ itemBonus(itemById(game.hero.equipment[slot.key])) }}</p>
                <button v-if="game.hero.equipment[slot.key]" class="mt-2 min-h-12 border border-[#9C7639] px-3 text-xs" @click="unequip(slot.key)">卸下</button>
              </article>
            </div>
          </section>

          <section class="border border-[#9C7639]/35 bg-white/35 p-3">
            <h3 class="font-bold tracking-[.1em]">背包装备</h3>
            <div class="mt-3 grid gap-2 sm:grid-cols-2">
              <article v-for="item in equipmentItems" :key="item.entry.itemId" class="flex items-center justify-between gap-3 border border-[#9C7639]/25 bg-[#FFF7E8]/50 p-3">
                <div>
                  <p class="font-semibold">{{ item.config.name }} <span class="text-xs text-[#76613C]">×{{ item.entry.quantity }}</span></p>
                  <p class="mt-1 text-xs text-[#76613C]">{{ itemBonus(item.config) }}</p>
                </div>
                <button v-if="equippedSlot(item.entry.itemId)" class="min-h-12 shrink-0 border border-[#9C7639] px-3 text-xs" @click="unequip(equippedSlot(item.entry.itemId)!)">卸下</button>
                <button v-else class="min-h-12 shrink-0 border border-[#C83E37] bg-[#C83E37] px-3 text-xs font-bold text-[#FFF7E8]" @click="equip(item.entry.itemId)">穿戴</button>
              </article>
              <p v-if="equipmentItems.length === 0" class="text-sm text-[#76613C]">背包中暂无可用装备</p>
            </div>
          </section>
        </div>
      </div>

      <div v-else>
        <p class="mb-2 text-center text-xs">健康 {{ game.totalHealthyTroops }}　伤兵 {{ game.totalWoundedTroops }}　上限 {{ game.partyCapacity }}　每日粮草 {{ game.dailyFoodCost }}　日饷 {{ game.dailyWageCost }} 第纳尔</p>
        <div class="grid items-start gap-2 sm:grid-cols-2">
          <article v-for="{stack,troop,targets} in partyForDisplay" :key="troop.id" class="ledger space-y-2">
            <h3 class="font-bold">{{ troop.name }} · {{ troop.tier }} 阶 · {{ troop.isHorseArcher ? '骑射' : groups[troop.squadType] }} <small v-if="troop.isNoble" class="text-[#954920]">贵族</small></h3>
            <p class="text-xs">健康 {{ stack.count }} · 伤兵 {{ stack.wounded }} · 战力 {{ troop.powerScore }} · {{ targets.length ? `经验 ${stack.xpPool}/${xpRequired(troop)}` : '已达顶阶' }}</p>
            <!-- 每条分支按目标兵种独立报价，顶阶不再显示虚构经验门槛。 -->
            <button v-for="target in targets" :key="target.id" class="w-full px-2 text-left text-xs" :disabled="!canPromote(stack,troop,target)" @click="promote(stack,target)">
              <b>晋升 · {{ target.name }}（{{ target.tier }} 阶）</b>
              <span class="block">{{ target.isHorseArcher ? '骑射' : groups[target.squadType] }} · {{ target.antiCavalry ? '克制骑兵' : target.armorPierce ? '破甲' : target.mounted ? '突击' : '坚守' }} · {{ promotionCost(troop,target) }} 第纳尔</span>
            </button>
          </article>
          <p v-if="!partyForDisplay.length">尚无随从，前往据点招募新兵。</p>
        </div>
      </div>
      </div>
      <footer class="shrink-0">
        <span role="status" class="truncate text-xs">{{ feedback || `${game.hero.clanName} · 部队 ${game.totalPartySize}/${game.partyCapacity}` }}</span>
        <button class="primary" @click="close">返回大地图</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.stat-button { padding: .4rem; font-weight: 700; }
.stat-button small { display: block; font-size: .68rem; font-weight: 400; }
</style>