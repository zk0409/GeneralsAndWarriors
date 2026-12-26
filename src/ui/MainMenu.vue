<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSaveStore, type SaveSlotId, type SaveSlotSummary } from '../store/useSaveStore'
import GameIcon from './GameIcon.vue'

const emit = defineEmits<{
  startSkirmish: []
  continueGame: []
  newGame: []
  loadSlot: [slot: SaveSlotId]
  openSettings: []
}>()

const saveStore = useSaveStore()
const menuKeyartUrl = `${import.meta.env.BASE_URL}art/keyart/menu-keyart.png`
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
  <main class="menu-shell safe-frame relative grid h-full place-items-center">
    <img class="menu-keyart" :src="menuKeyartUrl" alt="" fetchpriority="high" decoding="async" />
    <div class="menu-breeze" aria-hidden="true">
      <i v-for="particle in 18" :key="particle" :style="{ '--x': `${(particle * 37) % 101}%`, '--y': `${(particle * 23) % 93}%`, '--delay': `${particle * -.83}s`, '--duration': `${12 + particle % 7}s` }" />
    </div>
    <section class="menu-content relative grid w-full items-center">
      <header class="min-w-0">
        <p class="menu-overline">CHRONICLES OF THE SIX REALMS</p>
        <div class="menu-brand">
        <svg class="crest" viewBox="0 0 160 140" fill="none" aria-hidden="true">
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
        <div><p class="menu-kicker">执起战旗 · 书写你的史诗</p><h1 class="font-black">将领与勇士</h1></div>
        </div>
        <div class="menu-rule"><span /><GameIcon name="crystal" :size="14" /><span /></div>
        <p class="menu-save truncate">最近征程 · {{ latestSave?.heroName ?? '静候新的传奇' }}<span v-if="latestSave">　/　第 {{ latestSave.day }} 日</span></p>
      </header>
      <div class="orders grid grid-cols-2 gap-3">
        <button class="primary menu-skirmish col-span-2" @click="emit('startSkirmish')"><GameIcon name="sword" :size="34" /><span><b>快速演武</b><small>50 × 50 · 六国百人战</small></span><span class="menu-arrow" aria-hidden="true">›</span></button>
        <button :disabled="!hasAnySave" @click="continueLatest"><GameIcon name="map" />继续征程</button>
        <button @click="emit('newGame')"><GameIcon name="banner" />开始新征程</button>
        <button @click="drawerOpen = true"><GameIcon name="fortress" />读取存档</button>
        <button @click="emit('openSettings')"><GameIcon name="crystal" />游戏设置</button>
        <p v-if="feedback && !drawerOpen" class="col-span-2 text-center text-xs" role="status">{{ feedback }}</p>
      </div>
      <p class="menu-caption">群山之间，王旗将再次升起。</p>
    </section>
    <div class="menu-edition" aria-hidden="true"><span />A TALE YET TO BE WRITTEN<span /></div>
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
.menu-shell {
  isolation: isolate;
  overflow: hidden;
  color: #485970;
  background: linear-gradient(145deg, #e4f3ed, #b7d8db 55%, #72a4a1);
}
.menu-keyart { position: absolute; inset: 0; z-index: -3; width: 100%; height: 100%; object-fit: cover; object-position: 65% 50%; }
.menu-shell::before,
.menu-shell::after {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  content: "";
}
.menu-shell::before {
  background: linear-gradient(90deg, rgb(251 251 237 / 92%), rgb(246 250 239 / 80%) 27%, rgb(243 249 239 / 28%) 52%, transparent 75%);
}
.menu-shell::after {
  inset: auto 0 0;
  height: 26%;
  background: linear-gradient(0deg, rgb(33 69 68 / 30%), transparent);
}
.menu-content {
  z-index: 2;
  max-width: 1280px;
  grid-template-columns: minmax(0, 410px);
  justify-content: start;
  padding-left: clamp(18px, 5vw, 72px);
  padding-right: 18px;
  gap: clamp(12px, 2.1dvh, 22px);
}
.menu-overline { color:#72898a; font: 10px/1.5 Georgia,serif; letter-spacing: .25em; text-align:center; margin-bottom:8px; }
.menu-brand { display:flex; align-items:center; justify-content:center; gap:12px; }
.menu-kicker { color:#8a795d; font-size:11px; letter-spacing:.24em; margin-bottom:5px; }
.crest {
  width:68px; height:64px;
  filter: drop-shadow(0 3px 5px rgb(119 87 43 / 18%));
}
.crest path[fill="#411917"] { fill: #64363b; }
.crest path[fill="#8c3227"] { fill: #d76650; }
h1 {
  font-size: clamp(30px, 3.1vw, 45px);
  line-height:1.2; letter-spacing: .1em;
  color: #64523b;
  text-shadow: 0 2px 0 #fffdf5, 0 3px 16px rgb(255 255 255 / 55%);
}
.menu-rule { display:flex; align-items:center; gap:8px; width:76%; margin:9px auto 5px; opacity:.85; }
.menu-rule > span { height:1px; flex:1; background:linear-gradient(90deg,transparent,#bf9b60); }
.menu-rule > span:last-child { transform:rotate(180deg); }
.menu-save { text-align:center; font-size:11px; color:#657b80; letter-spacing:.06em; }
.orders {
  position:relative;
  padding: 18px;
  border: 1px solid rgb(203 174 116 / 82%);
  border-radius: 5px 22px;
  background: linear-gradient(130deg,rgb(255 254 247 / 90%),rgb(239 250 251 / 78%));
  box-shadow:
    0 14px 36px rgb(57 97 102 / 14%), inset 0 1px #fff,
    inset 0 0 0 4px rgb(255 255 255 / 45%);
  backdrop-filter: blur(13px);
}
.orders::before,.orders::after { content:""; position:absolute; width:16px; height:16px; pointer-events:none; border-color:#ba965a; }
.orders::before { left:5px; top:5px; border-left:2px solid; border-top:2px solid; border-color:#ba965a; }
.orders::after { bottom:5px; right:5px; border-right:2px solid; border-bottom:2px solid; border-color:#ba965a; }
.orders button {
  display:flex; align-items:center; justify-content:center; gap:7px;
  height: 52px;
  font-size: 14px;
  letter-spacing:.06em;
}
.orders .primary {
  height: 70px;
  gap:16px;
}
.menu-skirmish > span:first-of-type { display:flex; flex-direction:column; text-align:left; gap:3px; }
.menu-skirmish b { font-size:20px; letter-spacing:.24em; }
.menu-skirmish small { font-size:10px; letter-spacing:.16em; font-weight:400; opacity:.9; }
.menu-arrow { font:28px Georgia,serif; margin-left:16px; opacity:.75; }
.menu-caption { text-align:center; color:#6b817e; font-size:11px; letter-spacing:.22em; }
.menu-edition { position:absolute; bottom:max(18px,var(--safe-area-bottom)); right:5%; display:flex; align-items:center; gap:10px; color:#fffced; text-shadow:0 1px 4px #3b646d; font:9px Georgia,serif; letter-spacing:.24em; opacity:.9; }
.menu-edition span { width:24px; height:1px; background:#f4deb6; }
.menu-breeze { position:absolute; inset:0; overflow:hidden; pointer-events:none; z-index:1; }
.menu-breeze i { position:absolute; left:var(--x); top:var(--y); width:3px; height:3px; background:#fff4c9; border-radius:50%; box-shadow:0 0 7px #fffce1; opacity:0; animation:menu-breeze var(--duration) var(--delay) linear infinite; }
.menu-breeze i:nth-child(3n) { width:8px; height:3px; border-radius:100% 0; background:#e3eed1; box-shadow:none; }
.crest #blade path:first-child { fill: #f8f7ec; stroke: #8e826a; }
.crest #blade path:nth-child(2) { stroke: #697789; }
.crest #blade path:nth-child(3) { stroke: #c79542; }
.crest #blade circle { fill: #e7bd65; }
.crest path[fill="#ffeaba"] { fill: #fff4d2; }
@keyframes menu-breeze {
  0% { opacity:0; transform:translate(-50px,35px) rotate(0); }
  20%,75% { opacity:.72; }
  100% { opacity:0; transform:translate(110px,-45px) rotate(140deg); }
}
@media (orientation: landscape) and (max-height: 430px) {
  .menu-content { grid-template-columns:minmax(0,350px); gap:10px; padding-left:3vw; }
  .menu-overline { font-size:8px; margin-bottom:4px; }
  .menu-kicker { font-size:9px; margin-bottom:2px; }
  .orders { padding:12px 14px; gap:8px; }
  .orders .primary { height:56px; }
  .orders button:not(.primary) { height:44px; font-size:12px; }
  .menu-skirmish b { font-size:17px; }
  .crest { width:54px; height:50px; }
  .menu-save,.menu-caption { font-size:9px; }
  .menu-rule { margin:5px auto 3px; }
  .menu-edition { bottom:12px; font-size:7px; }
}
@media (orientation: portrait) {
  .menu-shell { min-height: 100%; overflow-y: auto; }
  .menu-shell::before { background:linear-gradient(0deg,#f8f9eef5,#f8f9eebf 45%,#f8f9ee14 100%); }
  .menu-keyart { object-position:68% 25%; }
  .menu-content { align-self:end; grid-template-columns:1fr; gap:14px; padding:20px 6px 34px; max-width:410px; }
  .menu-brand { gap:8px; }
  .menu-overline { font-size:8px; }
  .menu-edition { display:none; }
}
@media (prefers-reduced-motion: reduce) {
  .menu-breeze i { animation: none; }
}
</style>
