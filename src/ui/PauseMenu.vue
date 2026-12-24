<script setup lang="ts">
import type { SaveSlotId } from '../store/useSaveStore'

// 暂停面板只负责界面与事件，场景切换和存档仍由应用协调。
defineProps<{ campaign: boolean }>()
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
  <div class="absolute inset-0 z-30 grid place-items-center overflow-y-auto bg-[#1F1E1C]/75 px-6 py-8 text-[#F5EFE2] backdrop-blur-sm">
    <section class="w-full max-w-md rounded-lg border border-[#D9A441] bg-[#1F1E1C]/95 p-6 text-center" role="dialog" aria-modal="true" aria-labelledby="pause-title">
      <h1 id="pause-title" class="mb-6 text-3xl font-bold tracking-[.25em]">暂歇片刻</h1>
      <button class="mb-3 min-h-12 w-full rounded-lg bg-[#3A8C7D] font-bold" @click="emit('resume')">
        {{ campaign ? '继续游戏' : '继续战斗' }}
      </button>
      <button class="mb-3 min-h-12 w-full rounded-lg border border-[#D9A441] font-semibold" @click="emit('settings')">游戏设置</button>
      <template v-if="campaign">
        <div class="mt-3 border-t border-[#D9A441]/35 pt-4">
          <h2 class="mb-2 text-sm font-bold text-[#D9A441]">保存进度 · 手动三槽</h2>
          <div v-for="slot in manualSaveSlots" :key="slot" class="mb-2 grid grid-cols-[1fr_auto] gap-2">
            <button class="min-h-12 rounded border border-[#D9A441]/60 px-3 text-left text-sm" @click="emit('save', slot)">
              {{ slot === 'slot_1' ? '手动存档一' : slot === 'slot_2' ? '手动存档二' : '手动存档三' }}
            </button>
            <button class="min-h-12 rounded border border-[#D9A441]/40 px-3 text-xs" @click="emit('export', slot)">导出 JSON</button>
          </div>
        </div>
        <button class="mt-2 min-h-12 w-full rounded-lg border border-[#C83E37] text-[#F07469]" @click="emit('exit')">返回主菜单</button>
      </template>
      <button v-else class="mt-2 min-h-12 w-full rounded-lg border border-[#C83E37] text-[#F07469]" @click="emit('retreat')">撤离返回</button>
    </section>
  </div>
</template>
