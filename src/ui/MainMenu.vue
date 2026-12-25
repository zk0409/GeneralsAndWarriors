<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSaveStore, type SaveSlotId, type SaveSlotSummary } from '../store/useSaveStore'

const emit = defineEmits<{
  startSkirmish: []
  continueGame: []
  newGame: []
  loadSlot: [slot: SaveSlotId]
  openSettings: []
}>()

const saveStore = useSaveStore()
const drawerOpen = ref(false)
const feedback = ref('')
const importTarget = ref<SaveSlotId>('slot_1')
const fileInput = ref<HTMLInputElement | null>(null)
const slots = ref<SaveSlotSummary[]>(saveStore.listSlots())

const latestSave = computed(() => slots.value
  .filter((slot) => slot.exists)
  .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))[0] ?? null)
const hasAnySave = computed(() => Boolean(latestSave.value))

const slotNames: Record<SaveSlotId, string> = {
  auto: '自动存档',
  slot_1: '手动存档一',
  slot_2: '手动存档二',
  slot_3: '手动存档三',
}

function refreshSlots(): void {
  slots.value = saveStore.listSlots()
}

function notify(message: string): void {
  feedback.value = message
  window.setTimeout(() => {
    if (feedback.value === message) feedback.value = ''
  }, 2400)
}

function continueLatest(): void {
  const latest = latestSave.value
  if (!latest || !saveStore.loadFromSlot(latest.slot)) {
    notify('暂无可读取的征程')
    return
  }
  emit('continueGame')
}

function loadSlot(slot: SaveSlotId): void {
  if (!saveStore.loadFromSlot(slot)) {
    notify('该槽位没有有效存档')
    return
  }
  drawerOpen.value = false
  emit('loadSlot', slot)
}

function deleteSlot(slot: SaveSlotId): void {
  saveStore.deleteSlot(slot)
  refreshSlots()
  notify(`${slotNames[slot]}已删除`)
}

function formatTime(timestamp: number | null): string {
  if (!timestamp) return '空'
  return new Date(timestamp).toLocaleString('zh-CN', { hour12: false })
}

function exportSlot(slot: SaveSlotId): void {
  const json = saveStore.exportSlotJson(slot)
  if (!json) {
    notify('该槽位没有可备份的存档')
    return
  }
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `generals-and-warriors-${slot}.json`
  anchor.click()
  URL.revokeObjectURL(url)
}

function chooseImportFile(): void {
  fileInput.value?.click()
}

async function importFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const result = saveStore.importSaveJson(await file.text(), importTarget.value)
  if (!result.ok) {
    notify(result.error ?? '存档导入失败')
    return
  }
  refreshSlots()
  drawerOpen.value = false
  emit('loadSlot', importTarget.value)
}
</script>

<template>
  <main class="menu-shell relative flex min-h-full w-full items-center justify-center overflow-y-auto px-[max(1rem,var(--safe-area-left))] py-[max(1rem,var(--safe-area-top))] pb-[max(1rem,var(--safe-area-bottom))] text-[#1F1E1C]">
    <div class="pointer-events-none absolute inset-0 opacity-45" aria-hidden="true">
      <div class="absolute -left-20 top-12 h-72 w-72 rounded-full bg-[#3A8C7D]/25 blur-3xl" />
      <div class="absolute -right-20 bottom-10 h-80 w-80 rounded-full bg-[#D9A441]/20 blur-3xl" />
      <div class="absolute inset-x-0 bottom-0 h-40 bg-[#3A8C7D]/15 [clip-path:polygon(0_75%,18%_32%,30%_64%,46%_18%,62%_62%,81%_24%,100%_70%,100%_100%,0_100%)]" />
    </div>

    <section class="menu-panel relative z-10 w-full max-w-3xl border-2 border-[#9C7639] bg-[#F5EFE2]/95 p-5 shadow-[0_18px_70px_rgba(31,30,28,.32)] sm:p-8">
      <div class="pointer-events-none absolute inset-1 border border-[#9C7639]/45" />
      <div class="menu-content relative">
        <header class="menu-header text-center">
          <div class="text-[10px] tracking-[.5em] text-[#76613C] sm:text-xs">山河万里 · 群雄并起</div>
          <div class="mx-auto mt-4 h-px max-w-xs bg-[#9C7639]/55" />
          <h1 class="mt-5 text-4xl font-black tracking-[.2em] text-[#1F1E1C] sm:text-6xl">将领与勇士</h1>
          <p class="mt-3 text-sm tracking-[.24em] text-[#76613C]">一骑一枪，定山河</p>
        </header>

        <section class="menu-skirmish mt-8 border border-[#9C7639]/55 bg-[#C83E37]/8 p-3 sm:p-4">
          <button class="vermilion-button min-h-14 w-full px-5 py-3 text-base font-black tracking-[.14em] sm:text-lg" @click="emit('startSkirmish')">
            ⚔ 快速演武 · 50v50 百人战
          </button>
          <p class="mt-2 text-center text-xs text-[#76613C]">零门槛一键体验百人同屏厮杀</p>
        </section>

        <div class="menu-actions mt-5 grid gap-3 sm:grid-cols-2">
          <button
            class="menu-button min-h-14 border-[#9C7639] bg-[#3A8C7D] font-bold text-[#FFF7E8]"
            :disabled="!hasAnySave"
            @click="continueLatest"
          >
            继续征程
            <span v-if="latestSave" class="mt-1 block text-xs font-normal opacity-90">
              {{ latestSave.heroName }} · 第 {{ latestSave.day }} 日 · {{ latestSave.troopCount }} 兵 · {{ latestSave.gold }} 铜
            </span>
            <span v-else class="mt-1 block text-xs font-normal opacity-70">暂无存档</span>
          </button>
          <button class="menu-button min-h-14 border-[#9C7639] bg-[#FFF7E8] font-bold" @click="emit('newGame')">开始新征程</button>
          <button class="menu-button min-h-14 border-[#9C7639] bg-[#FFF7E8] font-bold" @click="drawerOpen = true">读取存档</button>
          <button class="menu-button min-h-14 border-[#9C7639] bg-[#FFF7E8] font-bold" @click="emit('openSettings')">游戏设置</button>
        </div>

        <p v-if="feedback" class="menu-feedback mt-4 border border-[#C83E37]/45 bg-[#C83E37]/10 px-3 py-2 text-center text-sm text-[#8E2925]" role="status">{{ feedback }}</p>
        <p class="menu-motto mt-7 text-center text-[11px] tracking-[.2em] text-[#76613C]">玄金为骨 · 朱砂为印 · 青绿为魂</p>
      </div>
    </section>

    <div v-if="drawerOpen" class="fixed inset-0 z-30 flex items-start justify-center overflow-hidden bg-[#1F1E1C]/65 p-[max(.75rem,var(--safe-area-left))] pt-[max(.75rem,var(--safe-area-top))] pb-[max(.75rem,var(--safe-area-bottom))]" @click.self="drawerOpen = false">
      <section class="my-auto flex max-h-[calc(100dvh-max(1.5rem,var(--safe-area-top))-max(1.5rem,var(--safe-area-bottom)))] w-full max-w-2xl flex-col overflow-hidden border-2 border-[#9C7639] bg-[#F5EFE2] p-4 shadow-2xl sm:p-6" role="dialog" aria-modal="true" aria-label="读取存档">
        <header class="shrink-0 flex items-center justify-between border-b border-[#9C7639]/45 pb-3">
          <div>
            <div class="text-[10px] tracking-[.35em] text-[#76613C]">卷宗 · 存档备份</div>
            <h2 class="mt-1 text-2xl font-bold tracking-[.12em]">读取存档</h2>
          </div>
          <button class="min-h-12 min-w-12 text-2xl text-[#76613C]" aria-label="关闭存档抽屉" @click="drawerOpen = false">×</button>
        </header>

        <div class="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
          <article v-for="slot in slots" :key="slot.slot" class="border border-[#9C7639]/35 bg-white/35 p-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="font-bold">{{ slotNames[slot.slot] }}</h3>
                <p v-if="slot.exists" class="mt-1 text-xs text-[#76613C]">
                  {{ slot.heroName }} · 第 {{ slot.day }} 日 · {{ slot.troopCount }} 兵 · {{ slot.gold }} 铜 · {{ formatTime(slot.timestamp) }}
                </p>
                <p v-else class="mt-1 text-xs text-[#76613C]">空槽位</p>
              </div>
              <div class="flex flex-wrap gap-2">
                <button class="min-h-12 border border-[#C83E37] px-3 text-sm font-semibold text-[#8E2925] disabled:opacity-40" :disabled="!slot.exists" @click="loadSlot(slot.slot)">读取</button>
                <button class="min-h-12 border border-[#9C7639] px-3 text-sm disabled:opacity-40" :disabled="!slot.exists" @click="exportSlot(slot.slot)">导出</button>
                <button class="min-h-12 border border-[#9C7639] px-3 text-sm disabled:opacity-40" :disabled="!slot.exists" @click="deleteSlot(slot.slot)">删除</button>
              </div>
            </div>
          </article>
        </div>

        <div class="mt-3 grid shrink-0 gap-2 border-t border-[#9C7639]/35 pt-3 sm:grid-cols-[1fr_auto]">
          <select v-model="importTarget" class="min-h-12 border border-[#9C7639] bg-white/60 px-3">
            <option value="slot_1">导入到手动存档一</option>
            <option value="slot_2">导入到手动存档二</option>
            <option value="slot_3">导入到手动存档三</option>
            <option value="auto">导入到自动存档</option>
          </select>
          <button class="min-h-12 border border-[#C83E37] bg-[#C83E37] px-4 font-bold text-[#FFF7E8]" @click="chooseImportFile">导入 JSON 备份</button>
          <input ref="fileInput" class="hidden" type="file" accept="application/json,.json" @change="importFile" />
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.menu-shell {
  background:
    radial-gradient(circle at 50% 0%, rgba(255, 247, 232, .96), rgba(245, 239, 226, .82) 48%, rgba(217, 164, 65, .2)),
    linear-gradient(135deg, #d7e1c9 0%, #f5efe2 48%, #e8d6b2 100%);
}

@media (orientation: landscape) and (max-height: 430px) {
  .menu-shell {
    padding-top: max(.5rem, var(--safe-area-top));
    padding-bottom: max(.5rem, var(--safe-area-bottom));
  }

  .menu-panel {
    max-width: 48rem;
    padding: .75rem 1rem;
  }

  .menu-content {
    display: grid;
    grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr);
    column-gap: 1.25rem;
    align-items: center;
  }

  .menu-header {
    grid-column: 1;
    grid-row: 1 / span 2;
  }

  .menu-header > div:nth-child(2) {
    margin-top: .5rem;
  }

  .menu-header h1 {
    margin-top: .75rem;
    font-size: 2.25rem;
  }

  .menu-header p {
    margin-top: .5rem;
  }

  .menu-skirmish {
    grid-column: 2;
    grid-row: 1;
    margin-top: 0;
    padding: .5rem;
  }

  .menu-skirmish button {
    min-height: 2.75rem;
    padding-block: .5rem;
  }

  .menu-skirmish p,
  .menu-motto {
    display: none;
  }

  .menu-actions {
    grid-column: 2;
    grid-row: 2;
    margin-top: .5rem;
    gap: .5rem;
  }

  .menu-actions button {
    min-height: 2.75rem;
  }

  .menu-feedback {
    grid-column: 1 / -1;
    margin-top: .5rem;
  }
}

.menu-button {
  border-width: 1px;
  padding: .65rem 1rem;
  transition: transform .16s ease, box-shadow .16s ease, background-color .16s ease;
}

.menu-button:hover:not(:disabled),
.menu-button:focus-visible:not(:disabled),
.vermilion-button:hover,
.vermilion-button:focus-visible {
  transform: translateY(-1px);
  box-shadow: 0 7px 16px rgba(31, 30, 28, .16);
}

.menu-button:disabled {
  cursor: not-allowed;
  opacity: .6;
}

.vermilion-button {
  border: 1px solid #8e2925;
  background: #c83e37;
  color: #fff7e8;
  transition: transform .16s ease, box-shadow .16s ease;
}
</style>
