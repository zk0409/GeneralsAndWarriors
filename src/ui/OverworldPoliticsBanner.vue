<script lang="ts">
export interface ActiveArmyBannerState {
  lordCount: number
  totalTroops: number
  cohesion: number
  daysAssembled: number
}

export interface RebellionAlertItem {
  townId: string
  townName: string
  day: number
}
</script>

<script setup lang="ts">
import GameIcon from './GameIcon.vue'
const props = defineProps<{
  politicalRank: 'independent' | 'mercenary' | 'vassal' | 'ruler'
  kingdomName: string | null
  influence: number
  dailyTributeNet: number
  activeArmy: ActiveArmyBannerState | null
  rebellionAlerts: RebellionAlertItem[]
  canBoostCohesion: boolean
}>()

const emit = defineEmits<{
  openKingdom: []
  boostCohesion: []
  disbandArmy: []
  focusTown: [townId: string]
  dismissRebellionAlert: [townId: string]
}>()

// 将政治身份映射为短标签，保持横屏状态条紧凑。
const rankLabel = {
  independent: '独立势力',
  mercenary: '雇佣军',
  vassal: '附庸',
  ruler: '君主',
} as const
</script>

<template>
  <div class="politics-banner pointer-events-none absolute z-20 flex flex-col items-start gap-1.5 text-xs">
    <div class="flex flex-wrap items-center gap-1.5">
      <button
        class="politics-summary pointer-events-auto flex min-h-11 items-center gap-2 rounded-2xl border border-[#e3c27a] bg-[#fffaf0]/95 px-3 text-left text-[#42536a]"
        :aria-label="`${rankLabel[politicalRank]}，影响力 ${influence.toFixed(1)}，打开王国事务`"
        @click="emit('openKingdom')"
      >
        <span class="font-bold text-[#946319]">{{ kingdomName && politicalRank === 'ruler' ? kingdomName : rankLabel[politicalRank] }}</span>
        <span class="tabular-nums">影响力 {{ influence.toFixed(1) }}</span>
        <span
          v-if="dailyTributeNet !== 0"
          class="rounded border px-1.5 py-0.5 font-bold tabular-nums"
          :class="dailyTributeNet > 0 ? 'border-emerald-500/40 bg-emerald-50 text-emerald-700' : 'border-red-400/40 bg-red-50 text-red-700'"
        >日贡 {{ dailyTributeNet > 0 ? '+' : '-' }}{{ Math.round(Math.abs(dailyTributeNet)) }}</span>
      </button>

      <section
        v-if="activeArmy"
        class="army-summary pointer-events-auto flex min-h-11 flex-wrap items-center gap-1.5 rounded-2xl border border-[#e3c27a] bg-[#fffaf0]/95 px-2 text-[#42536a]"
        aria-label="大军团凝聚力管理"
        :title="`已集结 ${activeArmy.daysAssembled} 天`"
      >
        <div class="min-w-0">
          <p class="truncate tabular-nums">
            大军团 {{ activeArmy.lordCount }}将/{{ activeArmy.totalTroops }}兵 · 凝聚力 {{ Math.round(activeArmy.cohesion) }}%
          </p>
          <div class="mt-0.5 h-1 overflow-hidden rounded bg-slate-200">
            <i
              class="block h-full transition-[width] duration-200"
              :class="activeArmy.cohesion < 25 ? 'bg-[#dc4937]' : 'bg-[#69b88a]'"
              :style="{ width: `${Math.min(100, Math.max(0, activeArmy.cohesion))}%` }"
            />
          </div>
        </div>
        <button class="min-h-11 px-2" :disabled="!canBoostCohesion" @click="emit('boostCohesion')">+凝聚</button>
        <button class="min-h-11 px-2" @click="emit('disbandArmy')">解散</button>
      </section>
    </div>

    <div
      v-if="rebellionAlerts.length"
      class="pointer-events-auto flex max-h-24 w-full flex-col overflow-y-auto rounded-2xl border border-[#e6b29f] bg-[#fff2e8]/95 text-[#a54c3f] shadow-lg"
      role="alert"
      aria-live="assertive"
    >
      <!-- 每个据点独立提供定位与忽略操作，避免批量清除提醒。 -->
      <div
        v-for="alert in rebellionAlerts"
        :key="alert.townId"
        class="rebellion-row flex min-h-11 items-center gap-1.5 border-b border-[#e6a344]/30 px-2 last:border-b-0"
      >
        <span class="min-w-0 flex-1 truncate font-bold"><GameIcon name="warning" :size="14" /> {{ alert.townName }} 爆发民变叛乱！</span>
        <button class="min-h-11 shrink-0 px-2" @click="emit('focusTown', alert.townId)">查看据点</button>
        <button class="min-h-11 shrink-0 px-2" @click="emit('dismissRebellionAlert', alert.townId)">知道了</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.politics-banner {
  top: calc(max(8px, var(--safe-area-top)) + 58px);
  left: calc(max(10px, var(--safe-area-left)) + 218px);
  right: calc(max(10px, var(--safe-area-right)) + 154px);
}

.politics-summary, .army-summary {
  backdrop-filter: blur(10px);
  box-shadow: inset 0 1px #fff, 0 4px 12px rgb(65 83 105 / 12%);
}

.politics-summary { background: linear-gradient(110deg, #fffdf6f2, #edf8fcf2); }

.rebellion-row {
  animation: alert-glow 1.25s ease-in-out infinite alternate;
}

@keyframes alert-glow {
  from { background-color: #ffe2d92b; }
  to { background-color: #ffe5b678; }
}

@media (prefers-reduced-motion: reduce) {
  .rebellion-row { animation: none; }
}
</style>
