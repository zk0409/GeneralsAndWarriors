<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import itemsJson from '../config/items.json'
import troopsJson from '../config/troops.json'
import { assetRegistry, createFallbackPortraitUrl } from '../engine/AssetRegistry'
import { useGameStore } from '../store/useGameStore'
import type { HeroState, TroopStack } from '../types/game'
import type { ItemConfig } from '../types/overworld'

interface TroopConfig {
  id: string
  name: string
  tier: 1 | 2 | 3
  squadType: string
  xpToUpgrade: number
  upgradeCost: number
  upgradesTo: string[]
  powerScore: number
  antiCavalry?: boolean
  armorPierce?: number
  mounted?: boolean
}

type StatKey = 'might' | 'leadership' | 'vitality'
type EquipmentSlot = keyof HeroState['equipment']

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const game = useGameStore()
const items = itemsJson as ItemConfig[]
const troops = troopsJson as TroopConfig[]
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
  return [...grouped.values()].filter((stack) => stack.count + stack.wounded > 0)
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

function troopConfig(troopId: string): TroopConfig | undefined {
  return troops.find((troop) => troop.id === troopId)
}

function xpRequired(config: TroopConfig): number {
  return config.xpToUpgrade || (config.tier === 1 ? 100 : 260)
}

function promotionCost(config: TroopConfig, target: TroopConfig): number {
  return target.upgradeCost || (config.tier === 1 ? 30 : 80)
}

function canPromote(stack: TroopStack, config: TroopConfig, target: TroopConfig): boolean {
  return stack.count > 0 && stack.xpPool >= xpRequired(config) && game.gold >= promotionCost(config, target)
}

function promote(stack: TroopStack, target: TroopConfig): void {
  const success = game.promoteTroop(stack.troopId, target.id)
  notify(success ? `晋升成功：${target.name}` : '经验或铜钱不足，暂不能晋升')
}

function troopCounter(stack: TroopStack): string {
  return `${stack.count} / ${stack.count + stack.wounded}`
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
  <div v-if="modelValue" class="fixed inset-0 z-40 flex items-start justify-center overflow-hidden bg-[#1F1E1C]/70 p-[max(.75rem,var(--safe-area-left))] pt-[max(.75rem,var(--safe-area-top))] pb-[max(.75rem,var(--safe-area-bottom))] text-[#1F1E1C]" @click.self="close">
    <section class="relative my-auto flex max-h-[calc(100dvh-max(1.5rem,var(--safe-area-top))-max(1.5rem,var(--safe-area-bottom)))] w-full max-w-5xl flex-col overflow-hidden border-2 border-[#9C7639] bg-[#F5EFE2] p-4 shadow-2xl sm:p-6" role="dialog" aria-modal="true" aria-label="部队管理">
      <div class="pointer-events-none absolute inset-1 border border-[#9C7639]/35" />
      <header class="relative shrink-0 flex items-start justify-between gap-4 border-b border-[#9C7639]/45 pb-3">
        <div>
          <div class="text-[10px] tracking-[.35em] text-[#76613C]">军帐 · 卷轴名册</div>
          <h2 class="mt-1 text-2xl font-black tracking-[.12em]">部队管理</h2>
        </div>
        <button class="min-h-12 min-w-12 text-2xl text-[#76613C]" aria-label="关闭部队管理" @click="close">×</button>
      </header>

      <nav class="relative mt-4 grid grid-cols-2 gap-1 border-b border-[#9C7639]/35">
        <button class="min-h-12 border-b-2 font-bold" :class="activeTab === 'hero' ? 'border-[#C83E37] bg-[#C83E37]/10 text-[#C83E37]' : 'border-transparent text-[#76613C]'" @click="activeTab = 'hero'">将领属性与换装</button>
        <button class="min-h-12 border-b-2 font-bold" :class="activeTab === 'party' ? 'border-[#C83E37] bg-[#C83E37]/10 text-[#C83E37]' : 'border-transparent text-[#76613C]'" @click="activeTab = 'party'">兵团编组与晋升</button>
      </nav>

      <div class="min-h-0 flex-1 overflow-y-auto pr-1">
      <div v-if="activeTab === 'hero'" class="relative mt-4 grid gap-4 lg:grid-cols-[minmax(12rem,18rem)_1fr]">
        <section class="border border-[#9C7639]/35 bg-white/35 p-3 text-center">
          <img class="mx-auto h-64 w-full object-contain" :src="portraitUrl" :alt="`${game.hero.name}立绘`" />
          <h3 class="mt-2 text-xl font-black">{{ game.hero.name }}</h3>
          <p class="mt-1 text-xs text-[#76613C]">等级 {{ game.hero.level }} · 经验 {{ game.hero.xp }}/{{ heroXpNeed }}</p>
          <div class="mt-2 h-2 bg-[#9C7639]/20"><div class="h-full bg-[#3A8C7D]" :style="{ width: `${heroXpProgress}%` }" /></div>
          <div class="mt-3 grid grid-cols-2 gap-2 text-xs">
            <span class="border border-[#9C7639]/25 p-2">气血<strong class="mt-1 block text-base">{{ game.hero.hp }}/{{ game.hero.maxHp }}</strong></span>
            <span class="border border-[#9C7639]/25 p-2">总战力<strong class="mt-1 block text-base">{{ Math.floor(game.playerPowerScore) }}</strong></span>
          </div>
          <p class="mt-3 border border-[#9C7639]/25 bg-[#FFF7E8]/60 p-2 text-xs">带兵上限 <b>{{ game.partyCapacity }}</b></p>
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

      <div v-else class="relative mt-4">
        <section class="grid grid-cols-2 gap-2 border border-[#9C7639]/35 bg-white/35 p-3 text-center sm:grid-cols-5">
          <div><span class="text-xs text-[#76613C]">健康兵力</span><strong class="mt-1 block text-xl">{{ game.totalHealthyTroops }}</strong></div>
          <div><span class="text-xs text-[#76613C]">伤兵数</span><strong class="mt-1 block text-xl">{{ game.totalWoundedTroops }}</strong></div>
          <div><span class="text-xs text-[#76613C]">带兵上限</span><strong class="mt-1 block text-xl">{{ game.partyCapacity }}</strong></div>
          <div><span class="text-xs text-[#76613C]">每日粮草</span><strong class="mt-1 block text-xl">{{ game.dailyFoodCost }}</strong></div>
          <div><span class="text-xs text-[#76613C]">每日军饷</span><strong class="mt-1 block text-xl">{{ game.dailyWageCost }}</strong></div>
        </section>

        <div class="mt-4 grid gap-3 sm:grid-cols-2">
          <article v-for="stack in partyForDisplay" :key="stack.troopId" class="border border-[#9C7639]/35 bg-white/35 p-4">
            <template v-if="troopConfig(stack.troopId)">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <h3 class="text-lg font-black">{{ troopConfig(stack.troopId)!.name }}</h3>
                  <p class="mt-1 text-xs text-[#76613C]">{{ troopConfig(stack.troopId)!.squadType }} · 当前兵力 {{ troopCounter(stack) }}</p>
                </div>
                <span class="tier-badge">T{{ troopConfig(stack.troopId)!.tier }}</span>
              </div>
              <div class="mt-3 grid grid-cols-2 gap-2 text-xs">
                <span class="border border-[#9C7639]/25 p-2">健康 <b>{{ stack.count }}</b></span>
                <span class="border border-[#9C7639]/25 p-2">伤兵 <b>{{ stack.wounded }}</b></span>
              </div>
              <p class="mt-3 text-xs text-[#76613C]">可用经验 {{ stack.xpPool }} / {{ xpRequired(troopConfig(stack.troopId)!) }} · 晋升费 {{ troopConfig(stack.troopId)!.upgradesTo.length ? promotionCost(troopConfig(stack.troopId)!, troopConfig(troopConfig(stack.troopId)!.upgradesTo[0])!) : 0 }} 铜</p>
              <div v-if="troopConfig(stack.troopId)!.upgradesTo.length" class="mt-3 space-y-2">
                <div v-for="targetId in troopConfig(stack.troopId)!.upgradesTo" :key="targetId">
                  <template v-if="troopConfig(targetId)">
                    <button
                      class="min-h-12 w-full border px-3 text-left text-sm font-bold"
                      :class="canPromote(stack, troopConfig(stack.troopId)!, troopConfig(targetId)!) ? 'border-[#C83E37] bg-[#C83E37] text-[#FFF7E8]' : 'border-[#9C7639]/40 bg-white/40 text-[#76613C]'"
                      :disabled="!canPromote(stack, troopConfig(stack.troopId)!, troopConfig(targetId)!)"
                      @click="promote(stack, troopConfig(targetId)!)"
                    >
                      晋升为 {{ troopConfig(targetId)!.name }}
                      <span class="float-right text-xs font-normal">{{ troopConfig(targetId)!.antiCavalry ? '克制骑兵' : troopConfig(targetId)!.armorPierce ? '破甲' : troopConfig(targetId)!.mounted ? '机动突击' : '稳固推进' }}</span>
                    </button>
                  </template>
                </div>
              </div>
              <p v-else class="mt-3 text-xs text-[#76613C]">已达兵种树顶阶</p>
            </template>
          </article>
        </div>
      </div>

      <p v-if="feedback" class="relative mt-4 border border-[#3A8C7D]/45 bg-[#3A8C7D]/10 px-3 py-2 text-sm text-[#2B6D62]" role="status">{{ feedback }}</p>
      </div>
      <footer class="relative shrink-0 border-t border-[#9C7639]/35 pt-3">
        <button class="min-h-12 w-full border border-[#9C7639] bg-[#1F1E1C]/10 px-4 text-sm font-semibold text-[#514C43]" @click="close">返回大地图</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.stat-button {
  min-height: 3rem;
  border: 1px solid #9c7639;
  background: rgba(255, 247, 232, .7);
  padding: .5rem;
  font-weight: 700;
}

.stat-button small {
  display: block;
  margin-top: .25rem;
  color: #76613c;
  font-size: .68rem;
  font-weight: 400;
}

.stat-button:disabled {
  cursor: not-allowed;
  opacity: .5;
}

.tier-badge {
  border: 1px solid #c83e37;
  padding: .3rem .55rem;
  color: #c83e37;
  font-size: .75rem;
  font-weight: 800;
}
</style>
