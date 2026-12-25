<script setup lang="ts">
import { ref } from 'vue'
import type { BattleDebugStats } from '../types/battle'

defineProps<{ stats: BattleDebugStats; overworld: boolean }>()
const emit = defineEmits<{ spawnSkirmish: []; gatherUnits: []; addCopper: []; maxMorale: [] }>()
const expanded = ref(false)
</script>

<template>
  <!-- 地图让出资源栏，战斗让出两侧状态区；调试操作始终保持单行。 -->
  <aside class="debug-strip fixed left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap text-[10px] text-[#42536a]" :class="{ overworld }">
    <button class="shrink-0 px-1" :aria-expanded="expanded" @click="expanded = !expanded">{{ stats.fps }} FPS · {{ stats.drawCalls }} 批 {{ expanded ? '−' : '＋' }}</button>
    <template v-if="expanded">
      <span class="rounded-lg border border-[#d6e0e0] bg-[#fffaf0]/95 p-1 font-mono" :title="`三角形 ${stats.triangles} · 剔除 ${stats.culled} · 区块 ${stats.activeChunks}`">{{ (stats.triangles / 1000).toFixed(1) }}k · {{ stats.lod0 }}/{{ stats.lod1 }}/{{ stats.lod2 }} · {{ stats.culled }}/{{ stats.activeChunks }}</span>
      <button @click="emit('spawnSkirmish')">演武</button>
      <button v-if="!overworld" @click="emit('gatherUnits')">聚拢</button>
      <button v-else @click="emit('addCopper')">+1000 第纳尔</button>
      <button @click="emit('maxMorale')">战意</button>
    </template>
  </aside>
</template>

<style scoped>
.debug-strip { top: max(8px,var(--safe-area-top)); max-width: min(50vw, calc(100vw - var(--safe-area-left) - var(--safe-area-right) - 348px)); overflow-x: auto; scrollbar-width: none; }
.debug-strip.overworld { top: calc(max(8px,var(--safe-area-top)) + 60px); }
.debug-strip button { flex: none; }
@media (max-width: 600px) { .debug-strip { max-width: 40vw; } }
</style>
