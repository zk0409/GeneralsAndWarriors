<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BattleDebugStats } from '../types/battle'

const props = defineProps<{ stats: BattleDebugStats }>()
const emit = defineEmits<{
  spawnSkirmish: []
  gatherUnits: []
  addCopper: []
  maxMorale: []
}>()
const debugEnabled = computed(() => new URLSearchParams(window.location.search).get('debug') === '1')
const expanded = ref(false)
</script>

<template>
  <aside v-if="debugEnabled" class="fixed right-[max(.5rem,var(--safe-area-right))] top-[max(.5rem,var(--safe-area-top))] z-50 max-w-[calc(100vw-1rem)] rounded-lg border border-[#D9A441]/70 bg-[#1F1E1C]/90 p-2 font-mono text-[10px] text-[#F5EFE2] shadow-lg sm:p-3 sm:text-xs">
    <div class="flex items-center gap-2">
      <div class="grid min-w-0 flex-1 grid-cols-6 gap-x-2">
        <span>FPS {{ stats.fps }}</span>
        <span>Draw Calls {{ stats.drawCalls }}</span>
        <span>Triangles {{ stats.triangles }}</span>
        <span>LOD0/1/2 {{ stats.lod0 }}/{{ stats.lod1 }}/{{ stats.lod2 }}</span>
        <span>Culled {{ stats.culled }}</span>
        <span>Active Chunks {{ stats.activeChunks }}</span>
      </div>
      <button class="min-h-10 shrink-0 border border-[#D9A441]/70 px-2 text-[#D9A441]" @click="expanded = !expanded">
        {{ expanded ? '收起' : '展开' }}
      </button>
    </div>
    <div v-if="expanded" class="mt-2 grid grid-cols-2 gap-1">
      <button class="min-h-10 rounded bg-[#3A8C7D] px-2 text-left" @click="emit('spawnSkirmish')">一键生成 50v50 混战</button>
      <button class="min-h-10 rounded bg-[#3A8C7D] px-2 text-left" @click="emit('gatherUnits')">100 人聚拢主角压测</button>
      <button class="min-h-10 rounded bg-[#3A8C7D] px-2 text-left" @click="emit('addCopper')">+1000 铜钱</button>
      <button class="min-h-10 rounded bg-[#3A8C7D] px-2 text-left" @click="emit('maxMorale')">一键满战意</button>
    </div>
  </aside>
</template>
