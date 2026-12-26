<script setup lang="ts">
import GameIcon from './GameIcon.vue'
// 封地面板仅消费封地数据，任命和日常决策都交由父级处理。
const props = defineProps<{
  fiefName: string
  fiefType: 'town' | 'castle'
  cultureName: string
  governorName?: string | null
  governorSameCulture?: boolean
  availableGovernors: Array<{
    id: string
    name: string
    cultureName: string
    sameCulture: boolean
    stewardLevel: number
  }>
  stats: {
    prosperity: number
    loyalty: number
    security: number
    foodSurplus: number
    loyaltyDelta: number
    prosperityDelta: number
    rebellionRisk: boolean
  }
  buildings: Array<{
    id: string
    name: string
    description: string
    level: number
    maxLevel: number
    nextCost: number
    buildDays: number
    isQueued: boolean
    progressPct: number
  }>
  dailyProjects: Array<{
    id: string
    name: string
    description: string
    effectLabel: string
  }>
  activeDailyProjectId: string
  playerGold: number
}>()
const emit = defineEmits<{
  assignGovernor: [memberId: string | null]
  queueBuilding: [buildingId: string]
  selectDailyProject: [projectId: string]
}>()

// 总督选项使用名字匹配当前值，未任命时保留空选项。
function governorValue(): string {
  return props.availableGovernors.find((governor) => governor.name === props.governorName)?.id ?? ''
}
</script>

<template>
  <section class="scroll-panel mx-auto h-full max-h-[40rem] max-w-6xl" role="region" :aria-label="`${fiefName}封地管理`">
    <header class="shrink-0">
      <div class="min-w-0">
        <h2 class="truncate">{{ fiefName }} · 封地治理</h2>
        <p class="truncate text-xs text-[#69798d]">{{ fiefType === 'town' ? '繁荣城镇' : '边境城堡' }} · {{ cultureName }}文化</p>
      </div>
      <span class="hidden text-xs sm:block">政务与工程簿</span>
      <span class="shrink-0 text-xs text-[#946319]">{{ playerGold }} 第纳尔</span>
    </header>

    <!-- 仪表与政务置于上方，建筑队列位于可独立滚动的正文中。 -->
    <div class="scroll-body min-h-0 flex-1 overflow-y-auto">
      <div class="space-y-3">
        <section class="grid grid-cols-2 gap-2 xl:grid-cols-4">
          <article class="ledger min-w-0 py-2">
            <div class="flex items-center justify-between gap-1"><b class="text-xs text-[#76613c]">繁荣</b><span class="text-xs text-[#305748]">日变化 {{ stats.prosperityDelta >= 0 ? '+' : '' }}{{ stats.prosperityDelta }}</span></div>
            <strong class="mt-1 block text-xl text-[#8a5c28]">{{ stats.prosperity }}</strong>
            <div class="mt-1 h-1.5 bg-[#96703e]/20"><div class="h-full bg-[#c39850]" :style="{ width: `${Math.max(0, Math.min(100, stats.prosperity))}%` }" /></div>
          </article>
          <article class="ledger min-w-0 py-2" :class="stats.loyalty < 25 ? 'border-[#a52f25] bg-[#fff0e8]' : ''">
            <div class="flex items-center justify-between gap-1"><b class="text-xs text-[#76613c]">民心忠诚</b><span class="text-xs" :class="stats.loyaltyDelta < 0 ? 'text-[#a52f25]' : 'text-[#305748]'">日变化 {{ stats.loyaltyDelta >= 0 ? '+' : '' }}{{ stats.loyaltyDelta }}</span></div>
            <strong class="mt-1 block text-xl" :class="stats.loyalty < 25 ? 'text-[#a52f25]' : 'text-[#305748]'">{{ stats.loyalty }}</strong>
            <div class="mt-1 h-1.5 bg-[#96703e]/20"><div class="h-full" :class="stats.loyalty < 25 ? 'bg-[#b8322a]' : 'bg-[#50805d]'" :style="{ width: `${Math.max(0, Math.min(100, stats.loyalty))}%` }" /></div>
          </article>
          <article class="ledger min-w-0 py-2">
            <div class="flex items-center justify-between gap-1"><b class="text-xs text-[#76613c]">治安</b><span class="text-xs text-[#76613c]">巡防与驻军</span></div>
            <strong class="mt-1 block text-xl text-[#305748]">{{ stats.security }}</strong>
            <div class="mt-1 h-1.5 bg-[#96703e]/20"><div class="h-full bg-[#52796b]" :style="{ width: `${Math.max(0, Math.min(100, stats.security))}%` }" /></div>
          </article>
          <article class="ledger min-w-0 py-2">
            <div class="flex items-center justify-between gap-1"><b class="text-xs text-[#76613c]">粮食盈余</b><span class="text-xs text-[#76613c]">每旬结算</span></div>
            <strong class="mt-1 block text-xl" :class="stats.foodSurplus < 0 ? 'text-[#a52f25]' : 'text-[#305748]'">{{ stats.foodSurplus > 0 ? '+' : '' }}{{ stats.foodSurplus }}</strong>
            <p class="mt-1 text-xs text-[#76613c]">封地储备变化</p>
          </article>
        </section>

        <div v-if="stats.loyalty < 25 || stats.rebellionRisk" class="flex min-h-12 items-center gap-2 rounded-xl border border-[#e6b29f] bg-gradient-to-r from-[#ffeadf] to-[#fff6ed] px-3 py-2 font-extrabold text-[#a54c3f] shadow-sm" role="alert">
        <GameIcon name="warning" :size="22" />
          <span class="text-sm">民变叛乱高危：建议任命同文化总督并开启集市日</span>
        </div>

        <div class="grid gap-3 lg:grid-cols-[minmax(15rem,0.8fr)_minmax(0,1.2fr)]">
          <section class="ledger">
            <div class="mb-2 flex items-center justify-between gap-2">
              <div>
                <p class="text-xs tracking-[0.14em] text-[#76613c]">封地内政</p>
                <h3 class="font-bold">任命总督</h3>
              </div>
              <span v-if="governorName" class="text-xs" :class="governorSameCulture ? 'text-[#305748]' : 'text-[#8d3026]'">{{ governorSameCulture ? '同文化治理' : '异文化治理' }}</span>
            </div>
            <select
              class="w-full"
              :value="governorValue()"
              :aria-label="`${fiefName}总督`"
              @change="emit('assignGovernor', ($event.target as HTMLSelectElement).value || null)"
            >
              <option value="">暂不任命总督</option>
              <option v-for="governor in availableGovernors" :key="governor.id" :value="governor.id">
                {{ governor.name }} · {{ governor.cultureName }} · 管理 {{ governor.stewardLevel }}{{ governor.sameCulture ? ' · 同文化' : '' }}
              </option>
            </select>
            <p class="mt-2 text-xs text-[#76613c]">封地文化：{{ cultureName }}。同文化总督更易平息民怨。</p>

            <div class="mt-3 border-t border-[#96703e]/30 pt-2">
              <h3 class="mb-2 font-bold">今日工程与市集</h3>
              <div class="grid grid-cols-2 gap-2">
                <button
                  v-for="project in dailyProjects"
                  :key="project.id"
                  class="min-h-12 px-2 py-1 text-left text-xs"
                  :class="activeDailyProjectId === project.id
                    ? 'ring-2 ring-[#d7ae67] ring-offset-1'
                    : project.name.includes('集市') ? 'border-[#a9d2bc] bg-gradient-to-br from-[#f5fff7] to-[#bce6cf] text-[#35654f]' : ''"
                  :aria-pressed="activeDailyProjectId === project.id"
                  @click="emit('selectDailyProject', project.id)"
                >
                  <b class="block">
                    {{ project.name }}
                    <span v-if="project.name.includes('集市')" class="ml-1 font-extrabold text-[#35654f]">+3 忠诚</span>
                  </b>
                  <span class="mt-0.5 block text-[#526b7d]">{{ project.effectLabel }}</span>
                </button>
              </div>
              <p v-if="dailyProjects.some((project) => project.name.includes('集市') || project.effectLabel.includes('忠诚'))" class="mt-2 text-xs font-bold text-[#305748]">
                集市日 · 提升民心忠诚 +3
              </p>
            </div>
          </section>

          <section class="ledger">
            <div class="mb-2 flex items-end justify-between gap-2 border-b border-[#96703e]/30 pb-2">
              <div>
                <p class="text-xs tracking-[0.14em] text-[#76613c]">工匠与征发簿</p>
                <h3 class="font-bold">建筑升级队列 <span class="text-xs font-normal text-[#76613c]">Lv0 → Lv3</span></h3>
              </div>
              <span class="text-xs text-[#76613c]">{{ buildings.filter((building) => building.isQueued).length }} 项在建</span>
            </div>
            <div class="grid gap-2 sm:grid-cols-2">
              <article v-for="building in buildings" :key="building.id" class="min-w-0 border border-[#96703e]/35 bg-[#fff8e8]/70 p-2">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <h4 class="truncate font-bold">{{ building.name }}</h4>
                    <p class="mt-0.5 line-clamp-2 text-xs text-[#76613c]">{{ building.description }}</p>
                  </div>
                  <span class="shrink-0 border border-[#b89155] px-1.5 py-0.5 text-xs font-bold">Lv{{ building.level }} / {{ building.maxLevel }}</span>
                </div>
                <div v-if="building.isQueued" class="mt-2">
                  <div class="flex justify-between gap-2 text-xs"><span>工程进度</span><span>{{ Math.round(building.progressPct) }}%</span></div>
                  <div class="mt-1 h-2 bg-[#96703e]/20"><div class="h-full bg-gradient-to-r from-[#8d3026] to-[#d2a75c]" :style="{ width: `${Math.max(0, Math.min(100, building.progressPct))}%` }" /></div>
                </div>
                <div class="mt-2 flex items-center justify-between gap-2">
                  <span class="text-xs text-[#76613c]">{{ building.level >= building.maxLevel ? '已达最高级' : `${building.nextCost} 金 · ${building.buildDays} 日` }}</span>
                  <button
                    class="min-h-11 shrink-0 px-3 text-xs"
                    :disabled="building.isQueued || building.level >= building.maxLevel || playerGold < building.nextCost"
                    @click="emit('queueBuilding', building.id)"
                  >{{ building.isQueued ? '建造中' : building.level >= building.maxLevel ? '已满级' : playerGold < building.nextCost ? '金钱不足' : '排入队列' }}</button>
                </div>
              </article>
            </div>
          </section>
        </div>
      </div>
    </div>

    <footer class="shrink-0">
      <span class="min-w-0 flex-1 truncate text-xs text-[#59462d]">忠诚低于 25 时，优先任命同文化总督并举行集市日。</span>
      <span class="shrink-0 text-xs text-[#76613c]">封地金库 {{ playerGold }} 第纳尔</span>
    </footer>
  </section>
</template>
