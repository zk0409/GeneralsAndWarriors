<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import townsJson from '../config/towns.json'
import troopsJson from '../config/troops.json'
import type { TroopConfig } from '../types/battle'
import type { TownConfig } from '../types/overworld'
import type { OverworldOverlaySnapshot, OverworldScene } from '../overworld/OverworldScene'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'

const props = defineProps<{
  scene: OverworldScene
  playerFlagHex: string
}>()
const emit = defineEmits<{
  openParty: []
}>()

const game = useGameStore()
const world = useWorldStore()
const towns = townsJson as TownConfig[]
const troops = troopsJson as TroopConfig[]
const mapCanvas = ref<HTMLCanvasElement | null>(null)
const snapshot = shallowRef<OverworldOverlaySnapshot | null>(null)
const timeScale = ref<0 | 1 | 2>(1)
const objectivesCollapsed = ref(true)
const mapCollapsed = ref(false)
const waiting = ref(false)
const moving = ref(false)
const labelArea = ref<HTMLElement | null>(null)
const palette = new Map<string, string>(world.factions.map(f => [f.id, f.primaryColor]))
const townIndex = new Map(towns.map(t => [t.id, t]))
let snapshotTimer = 0

const currentObjective = computed(() => {
  const step = game.quests.tutorialStep
  if (step >= 5) return { title: '自由沙盒 · 逐鹿山河', progress: '随心探索四方' }
  const objectives = [
    { title: '整军备战', progress: `队伍 ${game.totalHealthyTroops}/10` },
    { title: '初试锋芒', progress: '击败一队小股流寇' },
    { title: '锻炼乡勇', progress: '完成一次乡勇晋升' },
    { title: '黑风寨之乱', progress: '前往黑风寨讨伐首领' },
  ]
  return objectives[Math.max(0, Math.min(step - 1, 3))]!
})
const foodDays = computed(() => game.dailyFoodCost > 0 ? game.food / game.dailyFoodCost : Number.POSITIVE_INFINITY)
const timePeriod = computed(() => {
  const hour = game.timeOfDay
  if (hour < 8) return '清晨'
  if (hour < 17) return '正午'
  if (hour < 20) return '黄昏'
  return '月夜'
})
const activeBounty = computed(() => game.quests.activeBounty)
// 日结利润和最近两日的遇袭情报复用世界快照，不向场景添加绘制对象。
const caravanProfit = computed(() => game.playerCaravans.reduce((sum, c) => sum + c.lastDailyProfit, 0))
const latestReport = computed(() => game.caravanReports.find(text =>
  text.startsWith(`第${game.day}天`) || text.startsWith(`第${game.day - 1}天`)))
// 红点与晋升结算一致，合计同兵种健康栈经验后再检查第纳尔。
const hasPromotableTroop = computed(() => {
  const xpByTroop = new Map<string, number>()
  for (const stack of game.party) {
    if (stack.count > 0) xpByTroop.set(stack.troopId, (xpByTroop.get(stack.troopId) ?? 0) + stack.xpPool)
  }
  return [...xpByTroop].some(([troopId, xp]) => {
    const troop = troops.find((entry) => entry.id === troopId)
    if (!troop || xp < Math.ceil((troop.xpToUpgrade || (troop.tier === 1 ? 100 : 260)) * (1 - (game.culturePassives.upgradeXpDiscount ?? 0)))) return false
    return troop.upgradesTo.some((targetId) => {
      const target = troops.find((entry) => entry.id === targetId)
      return Boolean(target) && game.gold >= (target?.upgradeCost || (troop.tier === 1 ? 30 : 80))
    })
  })
})
const showPartyHint = computed(() => game.hero.statPoints > 0 || hasPromotableTroop.value)

// 据点颜色始终取当前领主；建国后玩家领地换用王旗。
function townColor(id: string): string {
  const state = world.townStates[id]
  if (state?.ownerId === 'player') return props.playerFlagHex
  return palette.get(state?.ownerFactionId ?? townIndex.get(id)?.ownerFactionId ?? '') ?? '#48574b'
}

// 优先安排可点击的城门与领主，密集点位沿竖向错开，避开四角常驻操作区。
const labels = computed(() => {
  const data = snapshot.value
  const area = labelArea.value?.getBoundingClientRect()
  if (!data || !area) return []
  const placed: Array<{ id: string; kind: 'town' | 'lord' | 'enemy' | 'villager' | 'caravan'; text: string; flag: string; hostile: boolean; left: number; top: number }> = []
  for (const kind of ['town','caravan','lord','enemy','villager'] as const) {
    const entries = { town: data.towns, caravan: data.caravans, lord: data.lords, villager: data.villagers, enemy: data.enemies }[kind]
    for (const entry of entries) {
      if (!entry.visible || (kind === 'lord' && 'troopCount' in entry && !entry.troopCount)) continue
      const state = world.townStates[entry.id]
      const town = townIndex.get(entry.id)
      const icon = town?.settlementType === 'village' ? '⌂' : town?.settlementType === 'castle' ? '♜' : '♛'
      const raided = state?.raidedUntilDay > game.day
      const hostile = state?.ownerId === 'enemy' || kind === 'enemy' || ('hostile' in entry && !!entry.hostile)
      const text = kind === 'town' ? `${icon} ${entry.name}${raided ? ' · 遭劫' : ''}`
        : kind === 'caravan' ? `◆ ${'troopCount' in entry ? entry.troopCount : 0} 护卫 · ${entry.name}`
        : kind === 'villager' ? `商队 · ${entry.name}` : `${entry.name} · ${'troopCount' in entry ? entry.troopCount : 0}人`
      const flag = kind === 'town' ? townColor(entry.id) : 'bannerColor' in entry && entry.bannerColor ? entry.bannerColor : hostile ? '#cc4736' : '#e4c58a'
      const left = Math.max(area.left, Math.min(area.right - 132, entry.x - 66))
      for (const shift of [0, -46, 46, -92, 92]) {
        const top = entry.y - 49 + shift
        if (top < area.top || top + 44 > area.bottom) continue
        if (left < area.left + 166 && top < area.top + (objectivesCollapsed.value ? 50 : 126)) continue
        if (left + 132 > area.right - 150 && top < area.top + (mapCollapsed.value ? 50 : 140)) continue
        if (left + 132 > area.right - 174 && top + 44 > area.bottom - 100) continue
        if (left < area.left + 132 && top + 44 > area.bottom - 58) continue
        if ((game.playerCaravans.length || latestReport.value) && left < area.right - 174 && left + 132 > area.left + 132 && top + 44 > area.bottom - 54) continue
        if (placed.some(other => Math.abs(left - other.left) < 134 && Math.abs(top - other.top) < 46)) continue
        placed.push({ id: entry.id, kind, text, flag, hostile, left, top })
        break
      }
    }
  }
  return placed
})

function moveToTown(townId: string): void {
  const town = townIndex.get(townId)
  if (!town) return
  props.scene.setWaiting(false)
  props.scene.party.moveTo(town.x, town.z, town.id)
}

function drawMinimap(): void {
  // 缩略图完全使用世界边界计算比例，新增区块时不需要调整固定尺寸。
  const canvas = mapCanvas.value
  const data = snapshot.value
  if (!canvas || !data) return
  const context = canvas.getContext('2d')
  if (!context) return
  const width = canvas.width
  const height = canvas.height
  const padding = 16
  const bounds = data.worldBounds
  const spanX = Math.max(1, bounds.maxX - bounds.minX)
  const spanZ = Math.max(1, bounds.maxZ - bounds.minZ)
  const scale = Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanZ)
  const mapWidth = spanX * scale
  const mapHeight = spanZ * scale
  const offsetX = (width - mapWidth) / 2
  const offsetY = (height - mapHeight) / 2
  // 默认镜头朝负 Z 方向，舆图与主视野保持上北下南。
  const toPoint = (x: number, z: number) => ({
    x: offsetX + (x - bounds.minX) * scale,
    y: offsetY + (z - bounds.minZ) * scale,
  })
  context.clearRect(0, 0, width, height)
  context.fillStyle = '#E8DFC9'
  context.fillRect(0, 0, width, height)
  context.strokeStyle = '#9C763955'
  context.lineWidth = 1
  for (const chunk of data.chunks) {
    const size = world.worldConfig.chunkSize
    const topLeft = toPoint(chunk.cx * size, chunk.cz * size)
    context.strokeRect(topLeft.x, topLeft.y, size * scale, size * scale)
  }
  const roadNodes = new Map(world.worldConfig.roadNodes.map((node) => [node.id, node]))
  context.strokeStyle = '#B6986A'
  context.lineWidth = 2
  for (const road of data.roads) {
    const from = roadNodes.get(road.from)
    const to = roadNodes.get(road.to)
    if (!from || !to) continue
    const a = toPoint(from.x, from.z)
    const b = toPoint(to.x, to.z)
    context.beginPath()
    context.moveTo(a.x, a.y)
    context.lineTo(b.x, b.y)
    context.stroke()
  }
  for (const town of towns) {
    const point = toPoint(town.x, town.z)
    // 城堡与城镇用方印、村庄用小方点；领主用带描边的圆点。
    const size = town.settlementType === 'village' ? 5 : 9
    context.fillStyle = townColor(town.id)
    context.fillRect(point.x - size / 2, point.y - size / 2, size, size)
  }
  for (const lord of world.worldLords) {
    if (lord.action === 'resting') continue
    const point = toPoint(lord.x, lord.z)
    context.fillStyle = palette.get(lord.factionId) ?? '#4b4341'
    context.strokeStyle = '#fff2c8'
    context.lineWidth = 1.3
    context.beginPath()
    context.arc(point.x, point.y, 3.5, 0, Math.PI * 2)
    context.fill()
    context.stroke()
  }
  for (const enemy of data.enemyPositions) {
    const point = toPoint(enemy.x, enemy.z)
    context.fillStyle = '#C83E37'
    context.beginPath()
    context.arc(point.x, point.y, 2.5, 0, Math.PI * 2)
    context.fill()
  }
  // 黄底深边方标表示家族商队，离开主镜头后仍可追踪路线。
  for (const team of game.playerCaravans) {
    const point = toPoint(team.x, team.z)
    context.fillStyle = '#ffbf37'
    context.strokeStyle = '#55310d'
    context.fillRect(point.x - 3, point.y - 3, 6, 6)
    context.strokeRect(point.x - 3, point.y - 3, 6, 6)
  }
  const player = toPoint(data.player.x, data.player.z)
  context.fillStyle = '#D9A441'
  context.strokeStyle = '#1F1E1C'
  context.lineWidth = 2
  context.beginPath()
  context.arc(player.x, player.y, 5, 0, Math.PI * 2)
  context.fill()
  context.stroke()
}

function centerFromMap(event: MouseEvent): void {
  // 将缩略图点击位置反算为世界坐标，再交给大地图镜头限界定位。
  const canvas = mapCanvas.value
  const data = snapshot.value
  if (!canvas || !data) return
  const rect = canvas.getBoundingClientRect()
  const bounds = data.worldBounds
  const spanX = Math.max(1, bounds.maxX - bounds.minX)
  const spanZ = Math.max(1, bounds.maxZ - bounds.minZ)
  const padding = 16
  const scale = Math.min((canvas.width - padding * 2) / spanX, (canvas.height - padding * 2) / spanZ)
  const mapWidth = spanX * scale
  const mapHeight = spanZ * scale
  const offsetX = (canvas.width - mapWidth) / 2
  const offsetY = (canvas.height - mapHeight) / 2
  const x = ((event.clientX - rect.left) * canvas.width / rect.width - offsetX) / scale + bounds.minX
  const z = ((event.clientY - rect.top) * canvas.height / rect.height - offsetY) / scale + bounds.minZ
  props.scene.camera.centerOn(x, z)
}

function refreshSnapshot(): void {
  // 低频读取投影快照，避免把铭牌同步绑定到 Three.js 每帧主循环。
  // 场景复用快照对象，浅拷贝外壳使静止时拖动镜头也会触发铭牌更新。
  snapshot.value = { ...props.scene.getOverlaySnapshot(window.innerWidth, window.innerHeight) }
  timeScale.value = props.scene.timeScale
  moving.value = props.scene.party.isMoving
  waiting.value = props.scene.isWaiting
  if (!mapCollapsed.value) drawMinimap()
  snapshotTimer = window.setTimeout(refreshSnapshot, 90)
}

onMounted(refreshSnapshot)
onBeforeUnmount(() => window.clearTimeout(snapshotTimer))
</script>
<template>
  <div class="world-hud pointer-events-none absolute inset-0 z-10 overflow-hidden text-xs text-[#fff1db]">
    <!-- 资源分两行，时间与等待按钮不随数值长度换行。 -->
    <header class="gilt-bar pointer-events-auto absolute flex items-center gap-1 px-1">
      <div class="grid min-w-0 flex-1 grid-cols-2 gap-x-1 pl-1 leading-5 tabular-nums">
        <b class="truncate text-[#f4ca7d]">{{ game.gold }} 第纳尔</b><span class="truncate" :class="{ 'text-red-300': foodDays < 1 }">粮草 {{ game.food }} · {{ foodDays.toFixed(1) }} 日</span>
        <span class="truncate">士气 {{ game.commandMorale }}</span><span class="truncate">兵力 {{ game.totalHealthyTroops }}/{{ game.partyCapacity }} <small v-if="game.totalWoundedTroops">伤 {{ game.totalWoundedTroops }}</small></span>
      </div>
      <div class="mr-1 text-center leading-5">
        <p>第 {{ game.day }} 日 · {{ timePeriod }} {{ Math.floor(game.timeOfDay) }} 时</p>
        <b class="text-[#f4ca7d]">{{ !timeScale ? '时间暂停' : waiting ? '等待中' : moving ? '行军中' : '静止暂停' }}</b>
      </div>
      <button class="px-2" :aria-pressed="waiting" @click="scene.setWaiting(!scene.isWaiting); if (scene.isWaiting && !scene.timeScale) scene.togglePause()">{{ waiting ? '停止等待' : '原地等待' }}</button>
      <button :aria-pressed="!timeScale" @click="scene.togglePause()">{{ timeScale ? '暂停' : '继续' }}</button>
      <button v-for="rate in [1,2] as const" :key="rate" :aria-pressed="timeScale === rate" @click="scene.setMoveSpeedScale(rate)">{{ rate }}×</button>
    </header>
    <section class="missions gilt-bar pointer-events-auto absolute w-40">
      <button class="flex w-full items-center justify-between px-2" :aria-expanded="!objectivesCollapsed" @click="objectivesCollapsed = !objectivesCollapsed">
        <span class="truncate text-[#ffdc96]">{{ currentObjective.title }}</span><span>{{ objectivesCollapsed ? '＋' : '−' }}</span>
      </button>
      <div v-if="!objectivesCollapsed" class="p-2 leading-5">
        <p>{{ currentObjective.progress }}</p>
        <p v-if="activeBounty">悬赏 · {{ activeBounty.type === 'hunt' ? '清剿' : '运粮' }} {{ activeBounty.current }}/{{ activeBounty.required }}</p>
      </div>
    </section>
    <aside class="world-map gilt-bar pointer-events-auto absolute w-36">
      <button class="flex w-full items-center justify-between px-2 text-[#ffdc96]" :aria-expanded="!mapCollapsed" @click="mapCollapsed = !mapCollapsed">大陆舆图 <span>{{ mapCollapsed ? '展开' : '收起' }}</span></button>
      <canvas v-show="!mapCollapsed" ref="mapCanvas" width="288" height="176" class="block h-[88px] w-full cursor-crosshair" aria-label="点击定位战略地图" @click="centerFromMap" />
    </aside>
    <div ref="labelArea" class="label-area absolute" aria-hidden="true" />
    <template v-for="label in labels" :key="label.id">
      <button v-if="label.kind === 'town' || label.kind === 'lord'" class="pointer-events-auto absolute w-[132px] truncate px-1 text-[11px]" :class="{ primary: label.hostile }" :style="{ left: `${label.left}px`, top: `${label.top}px` }" @click="label.kind === 'lord' ? scene.approachLord(label.id) : moveToTown(label.id)">
        <i class="mr-1 inline-block size-2.5 rounded-full border border-[#f6deab]" :style="{ backgroundColor: label.flag }" />{{ label.hostile ? '⚔ ' : '' }}{{ label.text }}
        <b v-if="label.kind === 'town' && world.townStates[label.id]?.hasTournament" class="block text-[#ffd56c]">🏆 比武</b>
      </button>
      <span v-else-if="label.kind === 'caravan'" class="gilt-bar absolute w-[132px] truncate px-1 py-1 text-center text-[11px] text-[#ffda7b]" :style="{ left: `${label.left}px`, top: `${label.top + 10}px` }">{{ label.text }}</span>
      <span v-else class="gilt-bar absolute w-[132px] truncate px-1 py-1 text-center text-[11px]" :class="{ 'text-[#ff9f8a]': label.hostile }" :style="{ left: `${label.left}px`, top: `${label.top + 10}px` }">{{ label.kind === 'enemy' ? '盗匪 · ' : '' }}{{ label.text }}</span>
    </template>
    <aside v-if="game.playerCaravans.length || latestReport" class="gilt-bar absolute bottom-[var(--b)] left-[calc(var(--l)+132px)] right-[calc(var(--r)+174px)] px-2 py-1 text-center text-[11px]" role="status">
      <p class="text-[#ffda7b]">家族商队 {{ game.playerCaravans.length }} 支 · 昨日汇入 +{{ caravanProfit }} 第纳尔</p>
      <p v-if="latestReport" class="truncate text-[#ffac8f]">{{ latestReport }}</p>
    </aside>
    <nav class="map-tools pointer-events-auto absolute grid grid-cols-2 gap-1.5">
      <button @click="scene.camera.centerOn(game.playerMapPos.x, game.playerMapPos.z)">回中主角</button>
      <button @click="scene.camera.rotateBy(-0.45)">↶ 左旋</button>
      <button @click="scene.camera.rotateBy(0.45)">右旋 ↷</button>
      <button class="primary relative" @click="emit('openParty')">部队与养成<span v-if="showPartyHint" class="absolute -top-1 -right-1 size-3 rounded-full border border-[#fff5d6] bg-[#f2ba47]" aria-label="可加点或晋升" /></button>
    </nav>
  </div>
</template>

<style scoped>
/* 844×390 时舆图占右上 144×134，右下操作区仅高 94。 */
.world-hud { --l: max(10px,var(--safe-area-left)); --r: max(10px,var(--safe-area-right)); --t: max(8px,var(--safe-area-top)); --b: max(12px,var(--safe-area-bottom)); }
header { top: var(--t); left: var(--l); right: calc(var(--r) + 154px); height: 52px; }
.missions { top: calc(var(--t) + 60px); left: var(--l); }
.world-map { right: var(--r); top: var(--t); }
.map-tools { right: var(--r); bottom: var(--b); width: 168px; }
.label-area { inset: calc(var(--t) + 60px + var(--debug-space,0px)) var(--r) var(--b) var(--l); }
@media (max-width: 675px) {
  header { right: var(--r); font-size: 10px; }
  .world-map { top: calc(var(--t) + 60px); }
}
</style>
