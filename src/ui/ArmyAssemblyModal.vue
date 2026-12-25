<script setup lang="ts">
import { computed } from 'vue'

// 集结弹窗只读取父级状态，并通过事件提交所有军团操作。
const props = defineProps<{
  modelValue: boolean
  kingdomName: string
  playerInfluence: number
  playerFood: number
  activeArmy: {
    id: string
    cohesion: number
    maxCohesion: number
    totalTroops: number
    dailyFoodNeed: number
    members: Array<{
      lordId: string
      name: string
      clanName: string
      troopCount: number
      distance: number
      arrived: boolean
    }>
  } | null
  availableLords: Array<{
    lordId: string
    name: string
    clanName: string
    troopCount: number
    relation: number
    distance: number
    influenceCost: number
    busyReason?: string | null
  }>
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  summonLord: [lordId: string]
  dismissLord: [lordId: string]
  boostCohesion: [influenceAmount: number]
  disbandArmy: []
}>()

// 凝聚力百分比限制在进度条可显示范围内。
const cohesionPct = computed(() => {
  if (!props.activeArmy) return 0
  return Math.max(0, Math.min(100, props.activeArmy.cohesion / Math.max(1, props.activeArmy.maxCohesion) * 100))
})
</script>

<template>
  <div v-if="modelValue" class="veil">
    <section class="scroll-panel max-w-6xl" role="dialog" aria-modal="true" aria-labelledby="army-assembly-title">
      <header class="shrink-0">
        <div class="min-w-0">
          <h2 id="army-assembly-title">大军团集结</h2>
          <p class="truncate text-xs text-[#f3ddb0]">{{ kingdomName }} · 影响力 {{ playerInfluence }} · 粮草 {{ playerFood }}</p>
        </div>
        <span class="hidden text-xs sm:block">诸侯会盟 · 共赴王命</span>
        <button class="min-h-11 min-w-11" aria-label="关闭军团集结" @click="emit('update:modelValue', false)">×</button>
      </header>

      <!-- 左侧维持军团态势，右侧集中展示入阵与召集操作。 -->
      <div class="scroll-body min-h-0 flex-1 overflow-y-auto">
        <div class="grid gap-3 lg:grid-cols-[minmax(15rem,0.8fr)_minmax(0,1.2fr)]">
          <div class="space-y-3">
            <section class="ledger">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <p class="text-xs uppercase tracking-[0.18em] text-[#76613c]">皇家远征军</p>
                  <h3 class="mt-1 text-lg font-extrabold">{{ activeArmy ? '军团已集结' : '尚无集结军团' }}</h3>
                </div>
                <span class="border border-[#b89155] bg-[#fff8e8] px-2 py-1 text-xs font-bold text-[#76522a]">
                  {{ activeArmy ? `${activeArmy.members.length} 位领主` : '待发令' }}
                </span>
              </div>
              <div class="mt-3 grid grid-cols-2 gap-2 text-center">
                <div class="border border-[#96703e]/30 bg-[#fff7e4]/70 px-2 py-2">
                  <b class="block text-xl text-[#792d24]">{{ activeArmy?.totalTroops ?? 0 }}</b>
                  <span class="text-xs text-[#76613c]">军团总兵力</span>
                </div>
                <div class="border border-[#96703e]/30 bg-[#fff7e4]/70 px-2 py-2">
                  <b class="block text-xl text-[#305748]">{{ activeArmy?.dailyFoodNeed ?? 0 }}</b>
                  <span class="text-xs text-[#76613c]">每日粮草消耗</span>
                </div>
              </div>
              <div class="mt-3 flex items-center justify-between gap-2 text-xs">
                <b>军心凝聚</b>
                <span class="tabular-nums">{{ activeArmy?.cohesion ?? 0 }} / {{ activeArmy?.maxCohesion ?? 100 }}</span>
              </div>
              <div class="mt-1.5 h-3 overflow-hidden border border-[#8c6838] bg-[#4b3728]/20" role="progressbar" :aria-valuenow="activeArmy?.cohesion ?? 0" :aria-valuemin="0" :aria-valuemax="activeArmy?.maxCohesion ?? 100" aria-label="军团凝聚力">
                <div class="h-full bg-gradient-to-r from-[#8d3026] via-[#c29649] to-[#426b50] transition-[width]" :style="{ width: `${cohesionPct}%` }" />
              </div>
              <div class="mt-2 grid grid-cols-2 gap-2">
                <button class="min-h-11 px-2 text-xs" :disabled="!activeArmy || playerInfluence < 20" @click="emit('boostCohesion', 20)">
                  凝聚 +20 · 影响力 20
                </button>
                <button class="min-h-11 px-2 text-xs" :disabled="!activeArmy || playerInfluence < 40" @click="emit('boostCohesion', 40)">
                  凝聚 +40 · 影响力 40
                </button>
              </div>
              <p class="mt-2 text-xs text-[#76613c]">远征军每日需粮 {{ activeArmy?.dailyFoodNeed ?? 0 }}，当前储粮 {{ playerFood }}。</p>
            </section>

            <section class="ledger">
              <div class="mb-2 flex items-center justify-between gap-2">
                <h3 class="font-bold">已入阵领主</h3>
                <span class="text-xs text-[#76613c]">{{ activeArmy?.members.length ?? 0 }} / {{ availableLords.length + (activeArmy?.members.length ?? 0) }}</span>
              </div>
              <p v-if="!activeArmy?.members.length" class="py-2 text-xs text-[#76613c]">尚无诸侯应召，向本国领主发出集结令。</p>
              <div v-for="member in activeArmy?.members ?? []" :key="member.lordId" class="flex min-h-12 items-center justify-between gap-2 border-t border-[#96703e]/25 py-1.5">
                <div class="min-w-0">
                  <b class="block truncate text-sm">{{ member.name }} <span class="font-normal text-[#76613c]">· {{ member.clanName }}</span></b>
                  <span class="text-xs text-[#76613c]">{{ member.troopCount }} 人 · {{ member.arrived ? '已抵达军营' : `行军 ${member.distance} 日` }}</span>
                </div>
                <button class="min-h-11 shrink-0 px-3 text-xs" @click="emit('dismissLord', member.lordId)">遣返</button>
              </div>
            </section>
          </div>

          <section class="ledger">
            <div class="mb-2 flex items-end justify-between gap-2 border-b border-[#96703e]/30 pb-2">
              <div>
                <p class="text-xs tracking-[0.16em] text-[#76613c]">王国诸侯名册</p>
                <h3 class="font-bold">可召集领主</h3>
              </div>
              <span class="text-xs text-[#76613c]">{{ availableLords.length }} 位可查</span>
            </div>
            <p v-if="!availableLords.length" class="py-5 text-center text-sm text-[#76613c]">目前没有可响应集结令的领主。</p>
            <div class="grid gap-2 sm:grid-cols-2">
              <article v-for="lord in availableLords" :key="lord.lordId" class="flex min-w-0 flex-col justify-between border border-[#96703e]/35 bg-[#fff8e8]/70 p-2">
                <div class="min-w-0">
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                      <h4 class="truncate font-bold">{{ lord.name }}</h4>
                      <p class="truncate text-xs text-[#76613c]">{{ lord.clanName }}</p>
                    </div>
                    <span class="shrink-0 border border-[#96703e]/40 px-1.5 py-0.5 text-xs">好感 {{ lord.relation }}</span>
                  </div>
                  <div class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#54432f]">
                    <span>兵力 <b>{{ lord.troopCount }}</b></span>
                    <span>距离 <b>{{ lord.distance }}</b> 日</span>
                    <span>影响力 <b>{{ lord.influenceCost }}</b></span>
                  </div>
                  <p v-if="lord.busyReason" class="mt-2 text-xs font-semibold text-[#8d3026]">{{ lord.busyReason }}</p>
                </div>
                <button
                  class="primary mt-2 min-h-11 w-full px-2 text-xs"
                  :disabled="!!lord.busyReason || playerInfluence < lord.influenceCost"
                  @click="emit('summonLord', lord.lordId)"
                >{{ lord.busyReason ? '暂不可召集' : playerInfluence < lord.influenceCost ? '影响力不足' : '发出集结令' }}</button>
              </article>
            </div>
          </section>
        </div>
      </div>

      <footer class="shrink-0">
        <span class="min-w-0 flex-1 truncate text-xs text-[#59462d]">{{ activeArmy ? '诸侯可随时响应，军心将随行军与等待逐渐消磨。' : '集结诸侯后可统领大军远征。' }}</span>
        <button class="min-h-11" :disabled="!activeArmy" @click="emit('disbandArmy')">解散军团</button>
        <button class="primary min-h-11" @click="emit('update:modelValue', false)">返回王庭</button>
      </footer>
    </section>
  </div>
</template>
