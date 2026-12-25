<script setup lang="ts">
import type { SaveSlotId } from '../store/useSaveStore'

// 暂停面板只负责界面与事件，场景切换和存档仍由应用协调。
defineProps<{ campaign: boolean; notice: string }>()
const emit = defineEmits<{
  resume: []
  settings: []
  save: [slot: SaveSlotId]
  export: [slot: SaveSlotId]
  exit: []
  retreat: []
}>()
const manualSaveSlots: SaveSlotId[] = ['slot_1', 'slot_2', 'slot_3']
</script>

<template>
  <div class="veil">
    <section class="scroll-panel max-w-lg" role="dialog" aria-modal="true" aria-labelledby="pause-title">
      <header class="shrink-0">
        <h2 id="pause-title">{{ campaign ? '征程暂停' : '战斗暂停' }}</h2>
        <span class="truncate text-xs" role="status">{{ notice }}</span>
        <button aria-label="关闭暂停菜单" @click="emit('resume')">×</button>
      </header>
      <!-- 将三个存档位并排放置，保留独立的保存与导出入口。 -->
      <div class="scroll-body min-h-0 flex-1 space-y-3 overflow-y-auto">
        <button class="w-full" @click="emit('settings')">游戏设置</button>
        <div v-if="campaign" class="grid grid-cols-3 gap-2">
          <div v-for="(slot,i) in manualSaveSlots" :key="slot" class="grid gap-1 text-center">
            <b>手动存档 {{ i + 1 }}</b>
            <button @click="emit('save',slot)">保存</button>
            <button @click="emit('export',slot)">保存并导出</button>
          </div>
        </div>
        <p v-else class="ledger text-center">撤离战场将按战败结算。</p>
      </div>
      <footer class="shrink-0">
        <button v-if="campaign" @click="emit('exit')">返回主菜单</button>
        <button v-else @click="emit('retreat')">撤离战场</button>
        <button class="primary flex-1" @click="emit('resume')">{{ campaign ? '继续游戏' : '继续战斗' }}</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.scroll-panel { max-height: 350px; }
</style>
