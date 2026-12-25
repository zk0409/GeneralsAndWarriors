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
  <!-- 双栏共用一片晴空山脊，操作区高度只取决于三排按钮。 -->
  <main class="menu-shell safe-frame relative grid h-full place-items-center">
    <svg class="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1000 450" preserveAspectRatio="none" aria-hidden="true">
      <path fill="#bed9d7" opacity=".72" d="M0 265 86 194 112 213 190 105 243 161 262 152 310 210 377 185 420 222 493 151 515 157 555 103 634 175 681 162 700 176 835 89 893 151 913 132 1000 221V450H0Z"/>
      <path fill="#83b6aa" opacity=".94" d="M0 236 56 265 99 239 191 310 267 227 298 258 311 251 381 316 476 242 571 311 638 290 719 332 824 249 877 269 1000 177V450H0Z"/>
      <path fill="#5d9582" d="M0 282 64 302V236L52 238 76 192 101 238 89 236V283H119V258H129V265H139V258H149V323L260 355 378 328 537 385 789 333 843 360 1000 282V450H0Z"/>
      <g fill="#fffdf2" stroke="#c99b50" stroke-width="2" opacity=".96">
        <path d="M427 220v-31h15v31h19v-45h34v45h16v-28h17v28h18v11H427Z"/>
        <path d="M425 187h19l-9.5-17Zm40-15h36l-18-20Zm46 15h19l-9.5-17Z"/>
        <path d="M480 194h8v12h-8zm-23 10h8v8h-8zm48 0h8v8h-8z"/>
      </g>
      <g fill="#fff7da" opacity=".82">
        <circle cx="96" cy="99" r="2.4"/><circle cx="301" cy="83" r="1.8"/>
        <circle cx="699" cy="108" r="2.2"/><circle cx="920" cy="76" r="2.8"/>
      </g>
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
/* 高空、远山与城堡剪影衬托磨砂菜单卡片。 */
.menu-shell {
  isolation: isolate;
  overflow: hidden;
  color: #34465b;
  background:
    radial-gradient(ellipse at 16% 14%, rgba(255, 255, 255, .95) 0 1%, transparent 21%),
    radial-gradient(ellipse at 74% 18%, rgba(255, 255, 255, .74) 0 1%, transparent 20%),
    linear-gradient(180deg, #8fd5f1 0%, #c4ecf7 43%, #ebf6df 77%, #c6e3cf 100%);
}
.menu-shell::before,
.menu-shell::after {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  content: "";
}
.menu-shell::before {
  opacity: .65;
  background-image:
    radial-gradient(circle, rgba(255, 255, 255, .92) 0 1.3px, transparent 2.1px),
    radial-gradient(circle, rgba(255, 221, 145, .9) 0 1.4px, transparent 2.2px);
  background-size: 103px 87px, 151px 129px;
  background-position: 17px 21px, 61px 52px;
  animation: menu-glints 9s ease-in-out infinite alternate;
}
.menu-shell::after {
  inset: auto 0 0;
  height: 32%;
  background: linear-gradient(0deg, rgba(73, 135, 112, .14), transparent);
}
.menu-content {
  z-index: 2;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
  padding-inline: clamp(16px, 3vw, 38px);
  gap: clamp(20px, 4vw, 54px);
}
.crest {
  height: clamp(74px, 24dvh, 150px);
  filter: drop-shadow(0 5px 7px rgba(119, 87, 43, .24));
}
.crest path[fill="#411917"] { fill: #64363b; }
.crest path[fill="#8c3227"] { fill: #d76650; }
h1 {
  font-size: clamp(28px, 4.6vw, 60px);
  letter-spacing: .12em;
  color: #684d31;
  text-shadow: 0 2px 0 rgba(255, 255, 255, .62), 0 5px 16px rgba(255, 255, 255, .35);
}
.menu-content header > div {
  border-color: rgba(175, 137, 70, .5);
  color: #465b70;
}
.menu-content header > div > p:first-child { color: #946523; }
.orders {
  padding: clamp(14px, 2.4vw, 30px);
  border: 1px solid rgba(227, 194, 122, .94);
  border-radius: 24px;
  background: rgba(252, 248, 240, .88);
  box-shadow:
    0 14px 32px rgba(61, 104, 124, .18),
    inset 0 1px 0 rgba(255, 255, 255, .96),
    inset 0 0 0 3px rgba(255, 255, 255, .58);
  backdrop-filter: blur(10px);
}
.orders button {
  height: clamp(46px, 12dvh, 62px);
  font-size: clamp(14px, 1.9vw, 19px);
}
.orders .primary {
  height: clamp(52px, 14dvh, 70px);
  font-size: clamp(15px, 2vw, 22px);
}
.crest #blade path:first-child { fill: #f8f7ec; stroke: #8e826a; }
.crest #blade path:nth-child(2) { stroke: #697789; }
.crest #blade path:nth-child(3) { stroke: #c79542; }
.crest #blade circle { fill: #e7bd65; }
.crest path[fill="#ffeaba"] { fill: #fff4d2; }
@keyframes menu-glints {
  from { opacity: .35; transform: translateY(0); }
  to { opacity: .78; transform: translateY(-5px); }
}
@media (orientation: landscape) and (max-height: 430px) {
  .menu-content { gap: 22px; }
  .orders { padding: 10px 14px; border-radius: 18px; }
  .orders { gap: 8px; }
  .orders .primary { height: 50px; }
  .orders button:not(.primary) { height: 44px; }
  .crest { height: 76px; }
  .menu-content header > div { margin-top: 4px; padding-top: 3px; line-height: 1.35; }
}
@media (orientation: portrait) {
  .menu-shell { min-height: 100%; overflow-y: auto; }
  .menu-content { grid-template-columns: 1fr; gap: 16px; padding-block: 12px; }
  .crest { height: 18dvh; }
  .orders { width: min(100%, 440px); margin-inline: auto; }
}
@media (prefers-reduced-motion: reduce) {
  .menu-shell::before { animation: none; }
}
</style>
