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
  <!-- 双栏共用一片山脊，操作区高度只取决于三排按钮。 -->
  <main class="menu-shell safe-frame relative grid h-full place-items-center">
    <svg class="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1000 450" preserveAspectRatio="none" aria-hidden="true">
      <path fill="#b9895a" opacity=".28" d="M0 265 86 194 112 213 190 105 243 161 262 152 310 210 377 185 420 222 493 151 515 157 555 103 634 175 681 162 700 176 835 89 893 151 913 132 1000 221V450H0Z"/>
      <path fill="#202329" d="M0 236 56 265 99 239 191 310 267 227 298 258 311 251 381 316 476 242 571 311 638 290 719 332 824 249 877 269 1000 177V450H0Z"/>
      <path fill="#12161e" d="M0 282 64 302V236L52 238 76 192 101 238 89 236V283H119V258H129V265H139V258H149V323L260 355 378 328 537 385 789 333 843 360 1000 282V450H0Z"/>
    </svg>
    <section class="menu-content relative grid w-full max-w-5xl items-center">
      <header class="min-w-0 text-center">
        <svg class="crest mx-auto" viewBox="0 0 160 140" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="gilding" x2="0.25" y2="1"><stop stop-color="#fff3ce"/><stop offset=".4" stop-color="#bd8743"/><stop offset=".7" stop-color="#f3ce84"/><stop offset="1" stop-color="#835023"/></linearGradient>
            <g id="blade"><path fill="#ddd6be" stroke="#9d9077" d="m16 10 16 6 94 96-8 8-96-94Z"/><path stroke="#696666" d="m16 10 105 105"/><path stroke="url(#gilding)" stroke-width="7" d="m118 111 18 18m-35-2 32-32"/><circle cx="138" cy="131" r="6" fill="url(#gilding)"/></g>
          </defs>
          <use href="#blade"/><use href="#blade" transform="translate(160 0) scale(-1 1)"/>
          <path fill="#411917" stroke="url(#gilding)" stroke-width="6" d="M80 6Q53 21 32 21V66Q32 100 80 130Q128 100 128 66V21Q107 21 80 6Z"/>
          <path fill="#8c3227" stroke="#e2b770" stroke-width="1.5" d="M80 16Q55 29 41 29V66Q41 95 80 119Q119 95 119 66V29Q105 29 80 16Z"/>
          <path fill="url(#gilding)" d="m80 28 9 19-5 31h15l6-4v12l-21-3v12l4 5-8 8-8-8 4-5V83l-21 3V74l6 4h15l-5-31Z"/>
          <path fill="#ffeaba" d="m54 43 5 9-5 9-5-9zm52 0 5 9-5 9-5-9Z"/>
        </svg>
        <h1 class="font-black">将领与勇士</h1>
        <div class="mx-auto mt-3 max-w-72 border-t border-[#d7af6c88] pt-2 text-xs leading-5">
          <p class="truncate text-[#f6d494]">最近存档 · {{ latestSave?.heroName ?? '暂无征程' }}</p>
          <p v-if="latestSave" class="truncate">第 {{ latestSave.day }} 日 · {{ latestSave.troopCount }} 兵 · {{ latestSave.gold }} 第纳尔</p>
        </div>
      </header>
      <div class="orders grid grid-cols-2 gap-3">
        <button class="primary col-span-2 tracking-wider" @click="emit('startSkirmish')">⚔ 快速演武 · 50v50 六国百人战</button>
        <button :disabled="!hasAnySave" @click="continueLatest">继续征程</button>
        <button @click="emit('newGame')">开始新征程</button>
        <button @click="drawerOpen = true">读取存档</button>
        <button @click="emit('openSettings')">游戏设置</button>
        <p v-if="feedback && !drawerOpen" class="col-span-2 text-center text-xs" role="status">{{ feedback }}</p>
      </div>
    </section>
    <!-- 导入目标与文件入口常驻底栏，存档列表独立滚动。 -->
    <div v-if="drawerOpen" class="veil" @click.self="drawerOpen = false">
      <section class="scroll-panel max-w-2xl" role="dialog" aria-modal="true" aria-label="读取存档">
        <header class="shrink-0">
          <h2>读取存档</h2><span role="status" class="text-xs">{{ feedback }}</span>
          <button aria-label="关闭存档" @click="drawerOpen = false">×</button>
        </header>
        <div class="scroll-body min-h-0 flex-1 space-y-2 overflow-y-auto">
          <article v-for="slot in slots" :key="slot.slot" class="ledger flex flex-wrap items-center justify-between gap-2">
            <div class="min-w-0 flex-1">
              <h3 class="truncate font-bold">{{ slotNames[slot.slot] }} · {{ slot.heroName || '空槽位' }}</h3>
              <p v-if="slot.exists" class="text-xs">第 {{ slot.day }} 日 · {{ slot.troopCount }} 兵 · {{ slot.gold }} 第纳尔 · {{ formatTime(slot.timestamp) }}</p>
            </div>
            <div class="flex gap-2">
              <button class="primary px-3" :disabled="!slot.exists" @click="loadSlot(slot.slot)">读取</button>
              <button class="px-3" :disabled="!slot.exists" @click="exportSlot(slot.slot)">导出</button>
              <button class="px-3" :disabled="!slot.exists" @click="deleteSlot(slot.slot)">删除</button>
            </div>
          </article>
        </div>
        <footer class="shrink-0">
          <select v-model="importTarget" aria-label="导入槽位" class="flex-1">
            <option v-for="(name,id) in slotNames" :key="id" :value="id">导入到{{ name }}</option>
          </select>
          <button class="primary" @click="chooseImportFile">导入 JSON 备份</button>
          <input ref="fileInput" class="hidden" type="file" accept="application/json,.json" @change="importFile" />
        </footer>
      </section>
    </div>
  </main>
</template>

<style scoped>
/* 战旗与档案共用铜色天光，山麓压暗以衬托文字。 */
.menu-shell { background: radial-gradient(ellipse at 24% 36%,#ab7944 0,#48352c 39%,#151921 83%); color: #fff1d7; }
.menu-content { grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); padding-inline: 3vw; gap: 4vw; text-shadow: 0 2px 5px #140d06; }
.crest { height: clamp(80px,30dvh,190px); filter: drop-shadow(0 6px 5px #110a05aa); }
h1 { font-size: clamp(28px,4.6vw,60px); letter-spacing: .14em; color: #ffdfa1; }
.orders { padding: clamp(14px, 2.4vw, 36px); border: 1px solid #ad8957; outline: 1px solid #b78a4e77; outline-offset: -6px; background: #17191de8; box-shadow: 0 10px 34px #08070688; }
.orders button { height: clamp(48px,14dvh,68px); font-size: clamp(14px,1.9vw,19px); }
.orders .primary { height: clamp(54px,17dvh,80px); font-size: clamp(15px,2vw,22px); }
@media (orientation: portrait) { .menu-content { grid-template-columns: 1fr; } .crest { height: 18dvh; } .menu-shell { overflow-y: auto; } }
</style>