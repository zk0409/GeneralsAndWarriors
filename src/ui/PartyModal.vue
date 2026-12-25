<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import towns from '../config/towns.json'
import { useWorldStore } from '../store/useWorldStore'
import troopsJson from '../config/troops.json'
import { assetRegistry, createFallbackPortraitUrl } from '../engine/AssetRegistry'
import { useGameStore } from '../store/useGameStore'
import type { AttributeId, HeroState, SkillId, TroopStack } from '../types/game'
import type { ItemConfig } from '../types/overworld'

import type { TroopConfig } from '../types/battle'

// 同为骑兵的骑射手按专有标记单列，贵族身份独立显示。
const groups = { infantry: '步兵', archer: '远程', cavalry: '骑兵' }
type EquipmentSlot = keyof HeroState['equipment']

defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const game = useGameStore()
const world = useWorldStore()
const troops = new Map((troopsJson as TroopConfig[]).map(t => [t.id,t]))
const activeTab = ref<'hero' | 'skills' | 'party' | 'prisoners'>('hero')
// 外派成员可查阅配装，归队后才可与本队背包交换实物。
const memberId = ref('hero')
const companion = computed(() => game.companions.find(c => c.id === memberId.value))
const equipment = computed(() => companion.value?.equipment ?? game.hero.equipment)
const away = computed(() => !!companion.value && !game.partyCompanions.includes(companion.value))
watch(companion, member => { if (!member) memberId.value = 'hero' })
const selectedSkill = ref<SkillId>('oneHanded')
const skill = computed(() => game.skillDefinitions.find(s => s.id === selectedSkill.value)!)
const skillState = computed(() => game.skills[selectedSkill.value])
const learning = computed(() => game.getSkillLearning(selectedSkill.value))
// 属性、技能、专长均由配置驱动，红点随选择及行为升级即时消失或出现。
const skillGroups = computed(() => game.attributeDefinitions.map(attr => ({
  id: attr.id as AttributeId, name: attr.name,
  rows: game.skillDefinitions.filter(s => s.attribute === attr.id).map(s => {
    const state = game.skills[s.id]
    return { ...s, state, rate: game.getSkillLearning(s.id).learningRate,
      ready: s.perks.some(p => state.level >= p.level && !state.selectedPerks[p.level]) }
  }),
})))
const hasPerks = computed(() => skillGroups.value.some(group => group.rows.some(row => row.ready)))
// 领主独立于普通俘虏容量，每名领主管理自己的目标地牢。
const dungeons = computed(() => towns.filter(t => t.settlementType !== 'village' && world.townStates[t.id]?.ownerId === 'player'))
const dungeonTargets = ref<Record<string, string>>({})
const execution = ref('')
const freeSlots = computed(() => Math.max(0, game.partyCapacity - game.totalPartySize))
const feedback = ref('')
const portraitUrl = ref(createFallbackPortraitUrl(game.hero.originId))

const slotDefinitions: Array<{ key: EquipmentSlot; label: string }> = [
  { key: 'mainWeaponId', label: '1 · 主手' },
  { key: 'offhandShieldId', label: '2 · 盾牌' },
  { key: 'polearmWeaponId', label: '3 · 长杆' },
  { key: 'rangedWeaponId', label: '4 · 弓弩 / 投掷' },
  { key: 'armorId', label: '护甲' },
  { key: 'horseId', label: '战马' },
]

const equipmentItems = computed(() => game.inventory
  // 主角装备仍计在库存内，给同伴换装时预留主角占用的最后一件。
  .map((entry) => ({ entry: { ...entry, quantity: entry.quantity - Number(!!companion.value && Object.values(game.hero.equipment).includes(entry.itemId)) }, config: game.getItem(entry.itemId) }))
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
  execution.value = ''
  dungeonTargets.value = {}
  emit('update:modelValue', false)
}

function notify(message: string): void {
  feedback.value = message
  window.setTimeout(() => {
    if (feedback.value === message) feedback.value = ''
  }, 2200)
}

function itemById(itemId: string | null): ItemConfig | undefined {
  return itemId ? game.getItem(itemId) : undefined
}

function itemBonus(item: ItemConfig | undefined): string {
  if (!item) return '未装备'
  if (item.isShield) return `耐久 ${120 + (item.armor ?? 0) * 8}`
  const bonuses: string[] = []
  if (item.atk) bonuses.push(`攻击 +${item.atk}`)
  if (item.armor) bonuses.push(`护甲 +${item.armor}`)
  if (item.speedBonus) bonuses.push(`移速 +${Math.round(item.speedBonus * 100)}%`)
  return bonuses.join(' · ') || item.description
}

function equippedSlot(itemId: string): EquipmentSlot | null {
  const entry = slotDefinitions.find((slot) => equipment.value[slot.key] === itemId)
  return entry?.key ?? null
}

function equip(itemId: string): void {
  const success = companion.value ? game.equipCompanionItem(companion.value.id, itemId) : game.equipItem(itemId)
  notify(success ? '装备已穿戴' : '当前无法穿戴这件装备')
}

function unequip(slot: EquipmentSlot): void {
  const success = companion.value ? game.unequipCompanionSlot(companion.value.id, slot) : game.unequipSlot(slot)
  notify(success ? '装备已卸下' : '该装备槽为空')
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

let portraitRequest = 0
watch(() => ({ portraitId: companion.value?.id ?? game.hero.originId, fallbackId: companion.value ? 'commander' : game.hero.originId }), async ({ portraitId, fallbackId }) => {
  // 切换将领时先显示内置立绘，再异步替换成 public/art/portraits 下的 PNG。
  const request = ++portraitRequest
  portraitUrl.value = createFallbackPortraitUrl(fallbackId)
  const url = await assetRegistry.getPortraitUrl(portraitId)
  if (request === portraitRequest) portraitUrl.value = url
}, { immediate: true })
</script>

<template>
  <div v-if="modelValue" class="veil" @click.self="close">
    <section class="scroll-panel max-w-5xl" role="dialog" aria-modal="true" aria-label="部队管理">
      <header class="shrink-0">
        <h2>部队管理</h2>
        <nav class="grid min-w-0 flex-1 grid-cols-4 gap-1 text-xs">
          <button :aria-pressed="activeTab === 'hero'" @click="activeTab = 'hero'; execution = ''">将领与换装</button>
          <button :aria-pressed="activeTab === 'skills'" @click="activeTab = 'skills'; execution = ''">18 技能与专长 <span v-if="hasPerks" class="text-[#ff8a71]" aria-label="有可选专长">●</span></button>
          <button :aria-pressed="activeTab === 'party'" @click="activeTab = 'party'; execution = ''">兵团编组与晋升</button>
          <button :aria-pressed="activeTab === 'prisoners'" @click="activeTab = 'prisoners'">俘虏管理</button>
        </nav>
        <span>{{ game.gold }} 第纳尔</span>
        <button aria-label="关闭部队管理" @click="close">×</button>
      </header>
      <!-- 选中技能后仅重置右侧详情的滚动位置，保持左侧所选属性可见。 -->
      <template v-if="activeTab === 'skills'">
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-[#96703e55] px-3 py-1 text-xs">
          <b>{{ game.hero.name }} · 属性点 {{ game.attributePoints }}　专精点 {{ game.focusPoints }}</b>
          <span>● 可选专长 · 每档二选一，选定后不可更改</span>
        </div>
        <div class="grid min-h-0 flex-1 grid-cols-[39%_minmax(0,1fr)] grid-rows-1 text-xs tabular-nums">
          <div class="scroll-body min-h-0 flex-1 space-y-2 overflow-y-auto border-r border-[#96703e66]">
            <section v-for="group in skillGroups" :key="group.id" class="space-y-1">
              <div class="flex items-center justify-between border-l-4 border-[#8d3026] bg-[#96703e22] pl-2">
                <b class="text-sm">{{ group.name }} {{ game.attributes[group.id] }}/10</b>
                <button class="px-2" :disabled="!game.attributePoints || game.attributes[group.id] >= 10" @click="game.allocateAttribute(group.id)">＋属性</button>
              </div>
              <div v-for="row in group.rows" :key="row.id" class="flex gap-1">
                <button class="flex min-w-0 flex-1 items-center justify-between gap-1 px-2" :aria-pressed="selectedSkill === row.id" @click="selectedSkill = row.id">
                  <b>{{ row.name }} {{ row.state.level }}<span v-if="row.ready" class="ml-1 text-[#ff806f]" aria-label="有可选专长">●</span></b>
                  <span class="flex gap-0.5" :aria-label="`专精 ${row.state.focus}/5`"><i v-for="n in 5" :key="n" class="h-3 w-1.5 border border-[#e5c17b]" :class="{ 'bg-[#efbd62]': row.state.focus >= n }" /></span>
                  <span>×{{ row.rate.toFixed(2) }}</span>
                </button>
                <button class="px-2" :disabled="!game.focusPoints || row.state.focus >= 5" @click="selectedSkill = row.id; game.allocateFocus(row.id)">＋专精</button>
              </div>
            </section>
          </div>
          <div :key="skill.id" class="scroll-body min-h-0 flex-1 space-y-2 overflow-y-auto">
            <div class="ledger">
              <div class="flex items-center justify-between gap-2"><b class="text-base">{{ skill.name }} {{ skillState.level }}</b>
                <span>经验 {{ Math.floor(skillState.xp) }}/{{ learning.xpToNext }}</span>
                <span>倍率 ×{{ learning.learningRate.toFixed(2) }} · 上限 {{ learning.learningLimit }}</span>
              </div>
              <div class="mt-1 h-1.5 bg-[#96703e44]"><div class="h-full bg-[#305748]" :style="{width: `${100 * skillState.xp / learning.xpToNext}%`}" /></div>
              <p v-if="!learning.learningRate" class="mt-1 text-[#8d3026]">{{ skillState.level >= 300 ? '已达最高等级' : '已达学习上限，提升属性或专精后可继续学习。' }}</p>
            </div>
            <div v-for="tier in skill.perks" :key="tier.level" class="grid grid-cols-[3.25rem_1fr_1fr] items-stretch gap-1.5">
              <span class="self-center text-center font-bold" :class="skillState.level >= tier.level ? 'text-[#305748]' : 'text-[#795e36]'">{{ tier.level }} 级<br />{{ skillState.selectedPerks[tier.level] ? '已选' : skillState.level >= tier.level ? '可选' : '未解锁' }}</span>
              <button v-for="(option,i) in tier.options" :key="option.id" class="perk px-1 py-1.5" :aria-pressed="skillState.selectedPerks[tier.level] === option.id"
                :disabled="skillState.level < tier.level || !!skillState.selectedPerks[tier.level]" @click="game.selectPerk(skill.id,tier.level,option.id)">
                <b>{{ skillState.selectedPerks[tier.level] === option.id ? '✓' : i ? 'B' : 'A' }} · {{ option.name }}</b>
                <span class="block">{{ option.description }}</span>
              </button>
            </div>
          </div>
        </div>
      </template>
      <div v-else :key="activeTab" class="scroll-body min-h-0 flex-1 overflow-y-auto">
      <div v-if="activeTab === 'hero'" class="grid items-start gap-3 sm:grid-cols-[30%_1fr]">
        <section class="ledger text-center">
          <select v-model="memberId" class="mb-2 w-full text-xs" aria-label="选择换装成员">
            <option value="hero">主角 · {{ game.hero.name }}</option>
            <option v-for="c in game.companions" :key="c.id" :value="c.id">{{ c.name }} · {{ c.nickname }}</option>
          </select>
          <div v-if="companion" class="space-y-2 text-xs">
            <img class="hero-portrait companion-portrait" :src="portraitUrl" :alt="`${companion.name}立绘`" />
            <h3 class="text-base font-bold">{{ companion.name }} · {{ companion.nickname }}</h3>
            <p>{{ companion.personality }} · {{ away ? '外派中，归队后可换装' : game.woundedCompanionIds.includes(companion.id) ? '负伤休养' : '在队副将' }}</p>
            <p class="text-left">{{ companion.biography }}</p>
            <div class="grid grid-cols-2 gap-1"><span v-for="s in game.skillDefinitions" :key="s.id">{{ s.name }} {{ companion.skills[s.id] }}</span></div>
          </div>
          <template v-else>
          <!-- 立绘与家族战旗同列并排，保留装备与属性的可视空间。 -->
          <div class="flex items-center justify-center gap-3">
            <img class="hero-portrait h-[min(24dvh,150px)] w-1/2 object-contain" :src="portraitUrl" :alt="`${game.hero.name}立绘`" />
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
          <p class="mt-1 text-xs">武力 {{ game.hero.stats.might }} · 统御 {{ game.hero.stats.leadership }} · 体魄 {{ game.hero.stats.vitality }}</p>
          </template>
        </section>
        <div class="space-y-4">
          <section class="border border-[#9C7639]/35 bg-white/35 p-3">
            <h3 class="font-bold tracking-[.1em]">装备槽</h3>
            <div class="mt-3 grid gap-2 sm:grid-cols-3">
              <article v-for="slot in slotDefinitions" :key="slot.key" class="min-w-0 break-all border border-[#9C7639]/25 bg-[#FFF7E8]/50 p-2">
                <p class="text-xs text-[#76613C]">{{ slot.label }}</p>
                <p class="mt-1 font-bold">{{ itemById(equipment[slot.key])?.name ?? '空置' }}</p>
                <p class="mt-1 text-xs text-[#76613C]">{{ itemBonus(itemById(equipment[slot.key])) }}</p>
                <button v-if="equipment[slot.key] && !away" class="mt-2 min-h-12 border border-[#9C7639] px-3 text-xs" @click="unequip(slot.key)">卸下</button>
              </article>
            </div>
          </section>

          <section v-if="!away" class="border border-[#9C7639]/35 bg-white/35 p-3">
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

      <div v-else-if="activeTab === 'party'">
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
      <!-- 招降按兵力余量整批处理，放行和招降都不涉及敌将。 -->
      <div v-else class="space-y-2 text-xs">
        <p>战俘 {{ game.prisonerCount }}/{{ game.prisonerCapacity }} · 每日提升顺从度，达 100% 可招降 · 可入伍 {{ freeSlots }} 人</p>
        <article v-for="stack in game.prisoners" :key="stack.troopId" class="ledger flex items-center gap-2">
          <div class="min-w-0 flex-1">
            <b>{{ troops.get(stack.troopId)?.name }} ×{{ stack.count }}</b> · 顺从度 {{ stack.conformity }}%
            <div class="mt-1 h-2 bg-[#9C7639]/20"><div class="h-full bg-[#305748]" :style="{ width: `${stack.conformity}%` }" /></div>
          </div>
          <button class="primary px-2" :disabled="stack.conformity < 100 || !freeSlots" @click="notify(game.recruitPrisoner(stack.troopId,Math.min(freeSlots, stack.count)) ? '俘虏已招降入伍' : '无法招降')">招降入伍 ×{{ Math.min(freeSlots, stack.count) }}</button>
          <button class="px-2" @click="game.releasePrisoner(stack.troopId,1)">释放 1</button>
          <button class="px-2" @click="game.releasePrisoner(stack.troopId,stack.count)">整组释放</button>
        </article>
        <p v-if="!game.prisoners.length" class="ledger">没有普通战俘</p>
        <h3 class="font-bold">敌国领主 {{ game.capturedLords.length }} 人 · 荣誉 {{ game.honor }} · 魅力历练 {{ game.charmXp }}</h3>
        <article v-for="lord in game.capturedLords" :key="lord.lordId" class="ledger space-y-2">
          <p><b>{{ lord.name }} · {{ world.factions.find(f => f.id === lord.factionId)?.name }} · {{ lord.clanName }}</b>　关系 {{ game.lordRelations[lord.lordId] ?? 0 }} · {{ lord.status === 'dungeon' ? `${world.getTownConfig(lord.dungeonTownId!)?.name}地牢` : '随队关押' }}</p>
          <div class="flex flex-wrap items-center gap-1">
            <select v-model="dungeonTargets[lord.lordId]" aria-label="选择己方城池或城堡" :disabled="!dungeons.length">
              <option :value="undefined">{{ dungeons.length ? '选择己方城池' : '暂无己方城池' }}</option>
              <option v-for="town in dungeons" :key="town.id" :value="town.id">{{ town.name }}</option>
            </select>
            <button class="px-2" :disabled="!dungeonTargets[lord.lordId] || dungeonTargets[lord.lordId] === lord.dungeonTownId" @click="game.disposeCapturedLord(lord.lordId,'dungeon',dungeonTargets[lord.lordId]); execution = ''">关入地牢</button>
            <button class="px-2" @click="game.disposeCapturedLord(lord.lordId,'ransom'); notify(`赎金 +${lord.ransomValue} 第纳尔`)">接受赎金放人 · {{ lord.ransomValue }}</button>
            <button class="px-2" @click="game.disposeCapturedLord(lord.lordId,'release'); notify('关系提升 · 荣誉 +10 · 魅力历练 +10 · 声望 +5')">当场释放</button>
            <button class="primary px-2" @click="execution = lord.lordId">⚠ 处决</button>
          </div>
          <!-- 永久处置须在当前领主行内再次确认，切换页签时撤销待确认状态。 -->
          <div v-if="execution === lord.lordId" class="flex flex-wrap items-center gap-2 border-l-4 border-[#8d3026] bg-red-100 p-2 text-[#8d3026]" role="alert">
            <b class="flex-1">永久除名{{ lord.name }}，荣誉 −40，所属国关系 −35，其他王国 −10。无法撤销！</b>
            <button class="px-2" @click="execution = ''">取消</button>
            <button class="primary px-2" @click="game.disposeCapturedLord(lord.lordId,'execute'); execution = ''; notify('已处决，荣誉与各国关系下降')">确认处决</button>
          </div>
        </article>
        <p v-if="!game.capturedLords.length" class="ledger">没有被俘敌将</p>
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
/* 锁定后保留已选专长的朱印，未解锁选项仍可阅读。 */
.perk:disabled { opacity: .75; }
.perk[aria-pressed=true] { opacity: 1; filter: none; }
.hero-portrait {
  border: 1px solid #e3c27a;
  border-radius: 16px;
  background: linear-gradient(145deg, #f4fbff, #f5e8c8);
  box-shadow: 0 3px 9px rgba(56, 76, 91, .16);
}
.companion-portrait { width: min(44%, 100px); height: 92px; object-fit: cover; }
</style>
