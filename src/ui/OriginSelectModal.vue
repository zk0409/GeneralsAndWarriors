<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import culturesJson from '../config/cultures.json'
import items from '../config/items.json'
import towns from '../config/towns.json'
import troops from '../config/troops.json'
import quests from '../config/quests.json'
import { assetRegistry, createFallbackPortraitUrl } from '../engine/AssetRegistry'
import type { CharacterCreationPayload, ClanBanner, CultureId } from '../types/game'
import type { CultureConfig, LifeBackgroundOption } from '../types/overworld'

defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ confirm: [payload: CharacterCreationPayload]; cancel: [] }>()
const cultures = culturesJson.cultures as CultureConfig[]
const { stages, bannerIcons, bannerPresets } = culturesJson.characterCreation
const steps = ['文化', '经历', '姓名', '战旗']
const step = ref(0)
const stageIndex = ref(0)
const culture = ref(cultures[0]!)
const culturePortraitUrl = ref(createFallbackPortraitUrl(culture.value.id))
const backgrounds = ref<LifeBackgroundOption[]>(stages.map(stage => stage.options[0]!))
const heroName = ref('')
const clanName = ref('')
const banner = ref<ClanBanner>({ bgColor: culture.value.primaryColor, sigilColor: culture.value.secondaryColor, iconId: culture.value.bannerIconId })
const colorRows = [{ key: 'bgColor', name: '底色' }, { key: 'sigilColor', name: '纹章' }] as const
const home = computed(() => towns.find(town => town.id === culture.value.startingSettlementId)?.name)
const champions = computed(() => troops.filter(t => t.culture === culture.value.id && !('legacyAliasFor' in t) && !t.upgradesTo.length && (t.isNoble || t.squadType !== 'cavalry')).map(t => t.name).join('、'))
// 加成数值取自文化配置，避免说明与实际效果脱节。
const passives: Record<keyof CultureConfig['passives'], string> = {
  garrisonWageDiscount: '驻军军饷 −', siegeBuildBonus: '攻城建造 +', battleRenownBonus: '战斗声望 +',
  upgradeXpDiscount: '晋升经验需求 −', snowForestSpeedBonus: '雪林行军 +', recruitCostDiscount: '步兵招募费 −',
  mountedMapSpeedBonus: '骑乘行军 +', desertSpeedBonus: '沙漠行军 +', tradePenaltyReduction: '贸易惩罚 −',
  forestSpeedBonus: '森林行军 +', visionBonus: '视野 +',
}
const names: Record<CultureId, [string[], string[]]> = {
  empire: [['奥伦','尤莉娅','塞维鲁'], ['金桂','阿奎拉','赤隼']],
  vlandia: [['阿尔诺','伊莎贝尔','罗兰'], ['白隼堡','红狮','蒙特尔']],
  sturgia: [['伊戈尔','薇拉','柳德米拉'], ['霜狼','白桦','雪松']],
  khuzait: [['阿勒坦','萨仁','巴图'], ['苍鹰','银鬃','逐风']],
  aserai: [['法里德','莱拉','哈桑'], ['金沙','星泉','月牙湾']],
  battania: [['布兰','艾琳','凯尔'], ['黑荆','长弓','青橡']],
}
function suggestName(): void {
  // 连续摇名时避开上一次结果。
  const [heroes, clans] = names[culture.value.id]
  const pick = (pool: string[], current: string) => {
    const choices = pool.filter(name => name !== current)
    return choices[Math.floor(Math.random() * choices.length)]!
  }
  heroName.value = pick(heroes, heroName.value)
  clanName.value = pick(clans, clanName.value)
}
function chooseCulture(next: CultureConfig): void {
  if (culture.value.id === next.id) return
  culture.value = next
  banner.value = { bgColor: next.primaryColor, sigilColor: next.secondaryColor, iconId: next.bannerIconId }
}
let portraitRequest = 0
watch(() => culture.value.id, async (cultureId) => {
  const request = ++portraitRequest
  culturePortraitUrl.value = createFallbackPortraitUrl(cultureId)
  const portraitUrl = await assetRegistry.getPortraitUrl(cultureId)
  if (request === portraitRequest) culturePortraitUrl.value = portraitUrl
}, { immediate: true })
// 按实际穿戴顺序覆盖同槽装备，并计入达到初次募兵目标后自动发放的赏金。
const preview = computed(() => {
  const base = culture.value
  const stats = { might: 4, leadership: 4, vitality: 4 }
  const gear = { ...base.startingEquipment }
  const party = base.startingParty.map(stack => ({ ...stack }))
  let gold = base.startingGold
  let food = base.startingFood
  for (const option of backgrounds.value) {
    for (const key of ['might','leadership','vitality'] as const) stats[key] += option.stats[key] ?? 0
    gold += option.goldBonus
    food += option.foodBonus
    if (party[0]) party[0].count += option.cultureTroopBonus
    for (const id of option.equipmentIds) {
      const item = items.find(entry => entry.id === id)
      if (item?.category === 'horse') gear.horseId = id
      else if (item?.category === 'armor') gear.armorId = id
      else if (item?.weaponType === 'bow') gear.rangedWeaponId = id
      else if (item?.category === 'weapon') gear.mainWeaponId = id
    }
  }
  const quest = quests.tutorial[0]
  if (quest && party.reduce((sum, stack) => sum + stack.count, 0) >= quest.objectives[0]!.required) gold += quest.rewardGold
  const equipment = Object.values(gear).map(id => items.find(item => item.id === id)?.name).filter(Boolean).join('、')
  const army = party.map(stack => `${troops.find(t => t.id === stack.troopId)?.name} ×${stack.count}`).join('、')
  return { stats, gold, food, equipment, army }
})
function nextStep(): void {
  if (step.value === 1 && !heroName.value && !clanName.value) suggestName()
  if (step.value < 3) {
    step.value++
    return
  }
  // 只提交四阶段各自的选项编号，开局结算统一交由游戏商店。
  emit('confirm', { heroName: heroName.value.trim(), clanName: clanName.value.trim(), cultureId: culture.value.id,
    backgroundIds: backgrounds.value.map(option => option.id), banner: { ...banner.value } })
}
</script>
<template>
  <div v-if="modelValue" class="veil">
    <section class="scroll-panel max-w-4xl" role="dialog" aria-modal="true" aria-label="创建角色">
      <header class="shrink-0">
        <h2>建立家族</h2>
        <ol class="flex gap-2 text-xs sm:gap-5">
          <li v-for="(title,i) in steps" :key="title" :aria-current="step === i ? 'step' : undefined" :class="step === i ? 'origin-step-current font-bold' : step < i ? 'opacity-55' : ''">{{ i + 1 }} · {{ title }}</li>
        </ol>
        <button aria-label="取消创建" @click="emit('cancel')">×</button>
      </header>
      <!-- 切换步骤时重建滚动容器，避免沿用上一步的滚动位置。 -->
      <div :key="step" class="scroll-body min-h-0 flex-1 overflow-y-auto">
        <div class="creation-grid grid min-h-full items-center gap-4" :class="{ 'banner-step': step === 3 }">
          <template v-if="step === 0">
            <div class="grid grid-cols-2 gap-2">
              <button v-for="entry in cultures" :key="entry.id" class="flex min-h-14 items-center gap-2 px-2 font-bold" :aria-pressed="entry.id === culture.id" @click="chooseCulture(entry)">
                <svg viewBox="0 0 64 76" class="w-9" aria-hidden="true"><path d="M2 2H62V53L32 74 2 53Z" :fill="entry.primaryColor" :stroke="entry.secondaryColor" stroke-width="2"/><use :href="`#clan-${entry.bannerIconId}`" :fill="entry.secondaryColor" transform="translate(8 8) scale(.75)"/></svg>
                {{ entry.name }}
              </button>
            </div>
            <article class="ledger culture-preview leading-relaxed">
              <img class="origin-portrait" :src="culturePortraitUrl" :alt="`${culture.name}将领立绘`" />
              <div class="min-w-0 space-y-2">
                <h3 class="text-lg font-bold" :style="{ color: culture.primaryColor }">{{ culture.name }} · {{ home }}</h3>
                <p>{{ culture.description }}</p>
                <p class="text-xs"><b>特色兵种</b>　{{ champions }}</p>
                <div class="flex flex-wrap gap-2 text-xs font-bold text-[#76401b]">
                  <span v-for="(value, key) in culture.passives" :key="key">{{ passives[key] }}{{ Math.round((value ?? 0) * 100) }}%</span>
                </div>
              </div>
            </article>
          </template>
          <template v-else-if="step === 1">
            <div>
              <nav class="grid grid-cols-4 gap-1">
                <button v-for="(stage,i) in stages" :key="stage.id" class="text-xs" :aria-pressed="i === stageIndex" @click="stageIndex = i">{{ stage.title }}</button>
              </nav>
              <div class="mt-2 grid grid-cols-2 gap-1.5">
                <button v-for="option in stages[stageIndex].options" :key="option.id" class="px-2 py-1.5 text-left" :aria-pressed="backgrounds[stageIndex].id === option.id" @click="backgrounds[stageIndex] = option">
                  <b>{{ option.title }}</b><span class="block text-xs leading-4">{{ option.description }}</span>
                </button>
              </div>
            </div>
            <article class="ledger space-y-2 text-[13px]" aria-live="polite">
              <h3 class="font-bold">{{ culture.name }} · 起行行装</h3>
              <p class="text-xs">{{ backgrounds.map(option => option.title).join(' / ') }}</p>
              <p class="border-y border-[#96703e66] py-2 font-bold">武力 {{ preview.stats.might }}　统御 {{ preview.stats.leadership }}　体魄 {{ preview.stats.vitality }}</p>
              <p>{{ preview.gold }} 第纳尔　粮草 {{ preview.food }}</p>
              <p>装备 · {{ preview.equipment }}</p><p>随从 · {{ preview.army }}</p>
            </article>
          </template>
          <template v-else-if="step === 2">
            <div class="grid gap-2">
              <label>主角姓名<input v-model="heroName" class="mt-1 block w-full" maxlength="24" autocomplete="off" /></label>
              <label>家族名称<input v-model="clanName" class="mt-1 block w-full" maxlength="24" autocomplete="off" /></label>
              <button @click="suggestName">随机推荐 · {{ culture.name }}</button>
            </div>
            <article class="ledger space-y-3 text-center break-all">
              <p>第 1 日 · {{ home }}</p>
              <h3 class="text-xl font-bold">{{ heroName.trim() || '无名旅人' }}</h3>
              <p>{{ clanName.trim() || '未命名' }} 家族 · {{ culture.name }}</p>
              <p class="text-xs">{{ preview.army }} 将在城门外等候你的号令。</p>
            </article>
          </template>
          <template v-else>
            <div class="grid gap-2">
              <div v-for="row in colorRows" :key="row.key" class="swatches">
                <b>{{ row.name }}</b>
                <button v-for="preset in bannerPresets.slice(0,8)" :key="preset.id" :aria-label="`${row.name}：${preset.name}`" :aria-pressed="banner[row.key] === preset[row.key]" @click="banner[row.key] = preset[row.key]">
                  <span class="mx-auto grid size-8 place-items-center border border-[#dfc38f]" :style="{ backgroundColor: preset[row.key] }">{{ banner[row.key] === preset[row.key] ? '✓' : '' }}</span>
                </button>
              </div>
              <div class="swatches">
                <b>图腾</b>
                <button v-for="icon in bannerIcons" :key="icon.id" :aria-label="icon.name" :title="icon.name" :aria-pressed="banner.iconId === icon.id" @click="banner.iconId = icon.id">
                  <svg class="mx-auto size-7 fill-current" viewBox="0 0 64 64" aria-hidden="true"><use :href="`#clan-${icon.id}`"/></svg>
                </button>
              </div>
            </div>
            <figure class="min-w-0 text-center">
              <svg viewBox="0 0 144 170" class="mx-auto h-[min(43dvh,240px)] drop-shadow-lg" role="img" aria-label="家族战旗预览">
                <path d="M12 8H132V133L72 166 12 133Z" :fill="banner.bgColor" stroke="#704b27" stroke-width="3"/>
                <path d="M20 14H124V128L72 156 20 128Z" fill="none" :stroke="banner.sigilColor" stroke-width="2"/>
                <use :href="`#clan-${banner.iconId}`" transform="translate(29 32) scale(1.34)" :fill="banner.sigilColor"/>
                <path d="M2 7H142" stroke="#ad8042" stroke-width="7"/>
              </svg>
              <figcaption class="mt-1 truncate font-bold">{{ clanName }} · {{ bannerIcons.find(icon => icon.id === banner.iconId)?.name }}</figcaption>
            </figure>
          </template>
        </div>
      </div>
      <footer class="shrink-0">
        <button @click="step ? step-- : emit('cancel')">{{ step ? '上一步' : '返回' }}</button>
        <span class="truncate text-xs">{{ culture.name }} · {{ home }}</span>
        <button class="primary" :disabled="step >= 2 && (!heroName.trim() || !clanName.trim())" @click="nextStep">{{ step === 3 ? '踏入卡拉迪亚' : '下一步' }}</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
/* 纹章选择器每格保留完整触摸热区，窄屏时整列换行。 */
.creation-grid { grid-template-columns: minmax(0,1.1fr) minmax(0,1fr); }
.banner-step { grid-template-columns: minmax(420px,1.7fr) minmax(0,1fr); }
.origin-step-current { color: #a36d22; text-shadow: 0 1px rgba(255,255,255,.9); }
.culture-preview { display: flex; align-items: center; gap: 12px; }
.origin-portrait {
  width: clamp(64px, 10vw, 96px);
  height: clamp(82px, 16dvh, 126px);
  flex: none;
  border: 1px solid #e3c27a;
  border-radius: 14px;
  object-fit: cover;
  background: linear-gradient(145deg, #f4fbff, #f5e8c8);
  box-shadow: 0 3px 8px rgba(56, 76, 91, .16);
}
.swatches { display: grid; grid-template-columns: 32px repeat(8,minmax(44px,1fr)); gap: 4px; align-items: center; }
@media (max-width: 620px) { .creation-grid { grid-template-columns: 1fr; } .swatches { grid-template-columns: repeat(4,1fr); } .swatches b { grid-column: 1/-1; } }
@media (orientation: landscape) and (max-height: 430px) {
  .creation-grid { gap: 8px; }
  .banner-step { grid-template-columns: minmax(400px,1.7fr) minmax(0,1fr); }
  .origin-portrait { width: 58px; height: 76px; }
  .culture-preview { gap: 8px; }
  .swatches { gap: 2px; }
}
</style>
