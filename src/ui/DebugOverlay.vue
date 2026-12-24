<script setup lang="ts">
import { computed } from 'vue'
import type { BattleDebugStats } from '../types/battle'

const props = defineProps<{ stats: BattleDebugStats }>()
const emit = defineEmits<{
  spawnSkirmish: []
  gatherUnits: []
  addCopper: []
  maxMorale: []
}>()
const debugEnabled = computed(() => new URLSearchParams(window.location.search).get('debug') === '1')
</script>

<template>
  <aside v-if="debugEnabled" class="fixed left-2 top-2 z-50 max-w-[calc(100vw-1rem)] rounded-lg border border-[#D9A441]/70 bg-[#1F1E1C]/90 p-2 font-mono text-[10px] text-[#F5EFE2] shadow-lg sm:left-4 sm:top-4 sm:p-3 sm:text-xs">
    <div class="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
      <span>FPS {{ stats.fps }}</span>
      <span>Draw Calls {{ stats.drawCalls }}</span>
      <span>Triangles {{ stats.triangles }}</span>
      <span>LOD0/1/2 {{ stats.lod0 }}/{{ stats.lod1 }}/{{ stats.lod2 }}</span>
      <span>Culled {{ stats.culled }}</span>
      <span>Active Chunks {{ stats.activeChunks }}</span>
    </div>
    <div class="mt-2 grid grid-cols-2 gap-1">
      <button class="min-h-10 rounded bg-[#3A8C7D] px-2 text-left" @click="emit('spawnSkirmish')">一键生成 50v50 混战</button>
      <button class="min-h-10 rounded bg-[#3A8C7D] px-2 text-left" @click="emit('gatherUnits')">100 人聚拢主角压测</button>
      <button class="min-h-10 rounded bg-[#3A8C7D] px-2 text-left" @click="emit('addCopper')">+1000 铜钱</button>
      <button class="min-h-10 rounded bg-[#3A8C7D] px-2 text-left" @click="emit('maxMorale')">一键满战意</button>
    </div>
  </aside>
</template>
