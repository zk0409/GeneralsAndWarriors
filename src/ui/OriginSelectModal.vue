<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import itemsJson from '../config/items.json'
import originsJson from '../config/origins.json'
import troopsJson from '../config/troops.json'
import { assetRegistry, createFallbackPortraitUrl } from '../engine/AssetRegistry'
import type { HeroOriginId } from '../types/game'
import type { ItemConfig, OriginConfig } from '../types/overworld'
import type { TroopConfig } from '../types/battle'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  confirm: [originId: HeroOriginId, heroName: string]
  cancel: []
}>()

const origins = originsJson as OriginConfig[]
const items = itemsJson as ItemConfig[]
const troops = troopsJson as TroopConfig[]
const selectedOriginId = ref<HeroOriginId>('commander')
const heroName = ref('沈长风')
const portraitUrls = ref<Record<string, string>>({})
const defaultNames: Record<HeroOriginId, string> = {
  commander: '沈长风',
  ranger: '谢青衣',
  noble: '顾明远',
}
const displayNames: Record<HeroOriginId, string> = {
  commander: '边军校尉',
  ranger: '游侠剑客',
  noble: '名门少主',
}

const selectedOrigin = computed(() => origins.find((origin) => origin.id === selectedOriginId.value) ?? origins[0])

function troopName(troopId: string): string {
  // 出身配置保留稳定 ID，卡片改用兵种中文名展示。
  return troops.find((troop) => troop.id === troopId)?.name ?? troopId
}

function equipmentNames(origin: OriginConfig): string[] {
  // 只展示已配置的装备槽，并从物品配置读取中文名称。
  return Object.values(origin.equipment)
    .filter((itemId): itemId is string => Boolean(itemId))
    .map((itemId) => items.find((item) => item.id === itemId)?.name ?? itemId)
}

function selectOrigin(originId: HeroOriginId): void {
  selectedOriginId.value = originId
  heroName.value = defaultNames[originId]
}

function confirmOrigin(): void {
  const name = heroName.value.trim() || defaultNames[selectedOriginId.value]
  emit('confirm', selectedOriginId.value, name)
}

function cancel(): void {
  emit('update:modelValue', false)
  emit('cancel')
}

onMounted(() => {
  for (const origin of origins) {
    void assetRegistry.getPortraitUrl(origin.id).then((url) => {
      portraitUrls.value[origin.id] = url
    })
  }
})
</script>

<template>
  <div v-if="modelValue" class="fixed inset-0 z-40 flex items-start justify-center overflow-hidden bg-[#1F1E1C]/75 p-[max(1rem,var(--safe-area-left))] pt-[max(.75rem,var(--safe-area-top))] pb-[max(.75rem,var(--safe-area-bottom))] text-[#1F1E1C]" @click.self="cancel">
    <section class="relative my-auto flex max-h-[calc(100dvh-max(1.5rem,var(--safe-area-top))-max(1.5rem,var(--safe-area-bottom)))] w-full max-w-6xl flex-col overflow-hidden border-2 border-[#9C7639] bg-[#F5EFE2] p-4 shadow-2xl sm:p-6" role="dialog" aria-modal="true" aria-label="选择出身">
      <div class="pointer-events-none absolute inset-1 border border-[#9C7639]/35" />
      <header class="relative shrink-0 text-center">
        <div class="text-[10px] tracking-[.4em] text-[#76613C]">开局 · 三军点将</div>
        <h2 class="mt-2 text-2xl font-black tracking-[.16em] sm:text-3xl">选择你的出身</h2>
        <p class="mt-2 text-sm text-[#76613C]">不同出身将决定初始兵马、装备与行军底蕴</p>
      </header>

      <div class="relative min-h-0 flex-1 overflow-y-auto">
      <div class="mt-3 grid snap-x grid-flow-col auto-cols-[82%] gap-3 overflow-x-auto pb-2 sm:grid-flow-row sm:grid-cols-3 sm:auto-cols-auto sm:overflow-visible">
        <button
          v-for="origin in origins"
          :key="origin.id"
          class="origin-card snap-center border-2 bg-white/45 p-3 text-left"
          :class="selectedOriginId === origin.id ? 'border-[#C83E37] shadow-lg' : 'border-[#9C7639]/35'"
          :style="{ '--origin-primary': origin.theme.primary }"
          :aria-pressed="selectedOriginId === origin.id"
          @click="selectOrigin(origin.id)"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-lg font-black" :style="{ color: origin.theme.primary }">{{ displayNames[origin.id] }}</h3>
            <span class="border border-[#9C7639]/50 px-2 py-1 text-[10px] tracking-[.15em]">出身</span>
          </div>
          <img class="portrait mt-3 h-24 w-full object-contain sm:h-48" :src="portraitUrls[origin.id] ?? createFallbackPortraitUrl(origin.id)" :alt="`${displayNames[origin.id]}立绘`" />
          <p class="mt-3 min-h-12 text-xs leading-5 text-[#514C43]">{{ origin.description }}</p>
          <div class="mt-3 grid grid-cols-3 gap-1 text-center text-xs">
            <span class="border border-[#9C7639]/25 bg-[#FFF7E8]/60 p-2">武力<strong class="mt-1 block text-lg">{{ origin.stats.might }}</strong></span>
            <span class="border border-[#9C7639]/25 bg-[#FFF7E8]/60 p-2">统御<strong class="mt-1 block text-lg">{{ origin.stats.leadership }}</strong></span>
            <span class="border border-[#9C7639]/25 bg-[#FFF7E8]/60 p-2">体魄<strong class="mt-1 block text-lg">{{ origin.stats.vitality }}</strong></span>
          </div>
          <div class="mt-3 space-y-1 text-xs text-[#76613C]">
            <p><b class="text-[#1F1E1C]">{{ origin.startingGold }}</b> 铜 · 初始粮草 {{ origin.startingFood }}</p>
            <p>初始兵力 {{ origin.startingParty.reduce((sum, stack) => sum + stack.count, 0) }} · {{ origin.startingParty.map((stack) => troopName(stack.troopId)).join('、') }}</p>
            <p>初始装备 {{ equipmentNames(origin).join('、') }}</p>
          </div>
        </button>
      </div>

      <section v-if="selectedOrigin" class="relative mt-3 border border-[#9C7639]/45 bg-white/35 p-3">
        <label class="block text-sm font-bold">
          <span class="mb-2 block tracking-[.12em]">将领姓名</span>
          <input v-model="heroName" class="min-h-12 w-full border border-[#9C7639] bg-[#FFF7E8]/75 px-3 outline-none focus:border-[#C83E37]" maxlength="12" :placeholder="defaultNames[selectedOriginId]" />
        </label>
        <p class="mt-2 text-xs text-[#76613C]">当前出身：{{ displayNames[selectedOriginId] }} · 点击点将后正式启程</p>
      </section>

      </div>
      <footer class="relative mt-3 grid shrink-0 gap-2 border-t border-[#9C7639]/35 pt-3 sm:grid-cols-[1fr_2fr]">
        <button class="min-h-12 border border-[#9C7639] bg-white/50 px-5 font-semibold" @click="cancel">返回</button>
        <button class="min-h-12 border border-[#8E2925] bg-[#C83E37] px-5 font-black tracking-[.18em] text-[#FFF7E8]" @click="confirmOrigin">点将出征</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.origin-card {
  min-height: 100%;
  transition: transform .16s ease, box-shadow .16s ease, border-color .16s ease;
}

.origin-card:hover,
.origin-card:focus-visible {
  transform: translateY(-2px);
}

.portrait {
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--origin-primary) 16%, transparent), transparent),
    #efe7d7;
}
</style>
