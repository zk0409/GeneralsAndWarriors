<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import townsJson from '../config/towns.json'
import troopsJson from '../config/troops.json'
import type { BattleDebugStats, TroopConfig } from '../types/battle'
import type { TownConfig } from '../types/overworld'
import type { OverworldOverlaySnapshot, OverworldScene } from '../overworld/OverworldScene'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'

const props = defineProps<{
  scene: OverworldScene
  stats: BattleDebugStats
}>()
const emit = defineEmits<{
  openTown: [townId: string]
  openParty: []
}>()

const game = useGameStore()
const world = useWorldStore()
const towns = townsJson as TownConfig[]
const troops = troopsJson as TroopConfig[]
const mapCanvas = ref<HTMLCanvasElement | null>(null)
const snapshot = ref<OverworldOverlaySnapshot | null>(null)
const timeScale = ref<0 | 1 | 2>(1)
const objectivesCollapsed = ref(false)
let snapshotTimer = 0

const currentObjective = computed(() => {
  const step = game.quests.tutorialStep
  if (step >= 5) return { title: '自由沙盒 · 逐鹿山河', progress: '随心探索四方' }
  const objectives = [
    { title: '整军备战', progress: `队伍 ${game.totalHealthyTroops}/10` },
    { title: '初试锋芒', progress: `击败流寇 ${game.battlesWon}/1` },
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
const visibleTowns = computed(() => (snapshot.value?.towns ?? []).filter((town) => town.visible))
const visibleEnemies = computed(() => (snapshot.value?.enemies ?? []).filter((enemy) => enemy.visible))
const activeBounty = computed(() => game.quests.activeBounty)
// 红点与晋升结算一致，合计同兵种健康栈经验后再检查铜钱。
const hasPromotableTroop = computed(() => {
  const xpByTroop = new Map<string, number>()
  for (const stack of game.party) {
    if (stack.count > 0) xpByTroop.set(stack.troopId, (xpByTroop.get(stack.troopId) ?? 0) + stack.xpPool)
  }
  return [...xpByTroop].some(([troopId, xp]) => {
    const troop = troops.find((entry) => entry.id === troopId)
    if (!troop || xp < (troop.xpToUpgrade || (troop.tier === 1 ? 100 : 260))) return false
    return troop.upgradesTo.some((targetId) => {
      const target = troops.find((entry) => entry.id === targetId)
      return Boolean(target) && game.gold >= (target?.upgradeCost || (troop.tier === 1 ? 30 : 80))
    })
  })
})
const showPartyHint = computed(() => game.hero.statPoints > 0 || hasPromotableTroop.value)

function cycleTimeScale(): void {
  // 时间按钮按暂停、1 倍、2 倍循环，并同步大地图控制器。
  timeScale.value = timeScale.value === 1 ? 2 : timeScale.value === 2 ? 0 : 1
  props.scene.timeScale = timeScale.value
}

function townTags(townId: string): string[] {
  const town = towns.find((entry) => entry.id === townId)
  const tags = town?.tags ?? []
  const result = tags.slice(0, 2)
  if ((world.townStates[townId]?.ownerId ?? town?.faction) === 'enemy') result.unshift('敌对')
  return result
}

function moveToTown(townId: string): void {
  const town = towns.find((entry) => entry.id === townId)
  if (!town) return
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
  const toPoint = (x: number, z: number) => ({
    x: offsetX + (x - bounds.minX) * scale,
    y: height - offsetY - (z - bounds.minZ) * scale,
  })
  context.clearRect(0, 0, width, height)
  context.fillStyle = '#E8DFC9'
  context.fillRect(0, 0, width, height)
  context.strokeStyle = '#9C763955'
  context.lineWidth = 1
  for (const chunk of data.chunks) {
    const size = world.worldConfig.chunkSize
    const topLeft = toPoint(chunk.cx * size, (chunk.cz + 1) * size)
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
    const ownerId = world.townStates[town.id]?.ownerId ?? town.faction
    const color = ownerId === 'player' ? '#C83E37' : ownerId === 'neutral' ? '#3A8C7D' : '#51545A'
    context.fillStyle = color
    context.beginPath()
    context.arc(point.x, point.y, 4, 0, Math.PI * 2)
    context.fill()
    context.font = '10px serif'
    context.fillText(town.name, point.x + 6, point.y - 5)
  }
  for (const enemy of data.enemyPositions) {
    const point = toPoint(enemy.x, enemy.z)
    context.fillStyle = '#C83E37'
    context.beginPath()
    context.arc(point.x, point.y, 2.5, 0, Math.PI * 2)
    context.fill()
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
  const z = ((canvas.height - (event.clientY - rect.top) * canvas.height / rect.height - offsetY) / scale) + bounds.minZ
  props.scene.camera.centerOn(x, z)
}

function refreshSnapshot(): void {
  // 低频读取投影快照，避免把铭牌同步绑定到 Three.js 每帧主循环。
  snapshot.value = props.scene.getOverlaySnapshot(window.innerWidth, window.innerHeight)
  drawMinimap()
  snapshotTimer = window.setTimeout(refreshSnapshot, 90)
}

onMounted(refreshSnapshot)
onBeforeUnmount(() => window.clearTimeout(snapshotTimer))
watch(snapshot, drawMinimap)
</script>

<template>
  <div class="pointer-events-none absolute inset-0 z-10 overflow-hidden text-[#F5EFE2]">
    <header class="pointer-events-auto absolute left-[max(.5rem,var(--safe-area-left))] right-[max(.5rem,var(--safe-area-right))] top-[max(.5rem,var(--safe-area-top))] flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border border-[#D9A441]/55 bg-[#1F1E1C]/80 px-3 py-2 text-[11px] shadow-lg backdrop-blur-sm sm:gap-x-5 sm:px-4 sm:text-sm">
      <span class="font-semibold text-[#D9A441]">铜钱 {{ game.gold }}</span>
      <span :class="foodDays < 1 ? 'text-[#E06458]' : ''">粮草 {{ game.food }} · {{ Number.isFinite(foodDays) ? `${foodDays.toFixed(1)}日` : '充足' }}</span>
      <span>士气 {{ game.commandMorale }}</span>
      <span>兵力 {{ game.totalHealthyTroops }}/{{ game.partyCapacity }}<small v-if="game.totalWoundedTroops" class="ml-1 text-[#D9A441]">伤 {{ game.totalWoundedTroops }}</small></span>
      <span class="ml-auto">{{ `第 ${game.day} 日 · ${timePeriod}` }}</span>
      <button class="min-h-12 min-w-12 rounded border border-[#D9A441]/65 px-3 font-bold text-[#D9A441]" @click="cycleTimeScale">
        {{ timeScale === 0 ? '暂停' : `${timeScale}x` }}
      </button>
    </header>

    <section class="pointer-events-auto absolute left-[max(.5rem,var(--safe-area-left))] top-[calc(max(.5rem,var(--safe-area-top))+4.2rem)] w-[min(18rem,58vw)] border border-[#D9A441]/45 bg-[#1F1E1C]/75 px-3 py-2 shadow-md">
      <button class="flex min-h-12 w-full items-center justify-between text-left" @click="objectivesCollapsed = !objectivesCollapsed">
        <span class="font-semibold text-[#D9A441]">{{ currentObjective.title }}</span>
        <span>{{ objectivesCollapsed ? '展开' : '收起' }}</span>
      </button>
      <div v-if="!objectivesCollapsed" class="pb-2 text-xs text-[#F5EFE2]/85">
        <p>{{ currentObjective.progress }}</p>
        <div v-if="activeBounty" class="mt-2 border-t border-[#D9A441]/35 pt-2">
          <div class="flex justify-between gap-2"><span>悬赏 {{ activeBounty.type === 'hunt' ? '清剿' : '运粮' }}</span><span>{{ activeBounty.current }}/{{ activeBounty.required }}</span></div>
          <div class="mt-1 h-1.5 bg-[#F5EFE2]/20"><div class="h-full bg-[#D9A441]" :style="{ width: `${Math.min(100, activeBounty.current / activeBounty.required * 100)}%` }" /></div>
        </div>
      </div>
    </section>

    <aside class="pointer-events-auto absolute right-[max(.5rem,var(--safe-area-right))] top-[calc(max(.5rem,var(--safe-area-top))+4.2rem)] w-[min(12.5rem,27vw)] border border-[#D9A441]/60 bg-[#1F1E1C]/85 p-1.5 shadow-xl">
      <div class="mb-1 flex items-center justify-between px-1 text-[10px] text-[#D9A441]"><span>山河舆图</span><span>活动区块 {{ stats.activeChunks }}</span></div>
      <canvas ref="mapCanvas" width="320" height="220" class="block aspect-[16/11] w-full cursor-crosshair" aria-label="点击定位战略地图" @click="centerFromMap" />
      <div class="px-1 pt-1 text-[9px] text-[#F5EFE2]/70">玄金：主角 · 朱红：敌军</div>
    </aside>

    <div
      v-for="town in visibleTowns"
      :key="town.id"
      class="pointer-events-auto absolute -translate-x-1/2 -translate-y-full"
      :style="{ left: `${town.x}px`, top: `${town.y}px` }"
    >
      <button class="flex min-h-12 min-w-12 flex-col items-center justify-center border border-[#D9A441]/70 bg-[#1F1E1C]/78 px-2 py-1 text-center shadow-lg" @click="moveToTown(town.id)">
        <span class="whitespace-nowrap text-xs font-bold">{{ town.name }}</span>
        <span class="flex gap-1 text-[9px] text-[#D9A441]"><i v-for="tag in townTags(town.id)" :key="tag" class="not-italic">{{ tag }}</i></span>
      </button>
      <span class="mx-auto block h-3 w-px bg-[#D9A441]/75" />
    </div>
    <div
      v-for="enemy in visibleEnemies"
      :key="enemy.id"
      class="pointer-events-none absolute -translate-x-1/2 -translate-y-full border border-[#C83E37]/70 bg-[#1F1E1C]/85 px-2 py-1 text-center shadow-lg"
      :style="{ left: `${enemy.x}px`, top: `${enemy.y}px` }"
    >
      <span class="block whitespace-nowrap text-[10px] font-bold text-[#F07469]">{{ enemy.name }} · {{ enemy.troopCount }}人</span>
      <span class="block text-[9px] text-[#F5EFE2]/75">{{ enemy.tierLabel }}</span>
    </div>

    <div class="pointer-events-auto absolute bottom-[max(.75rem,var(--safe-area-bottom))] right-[max(.75rem,var(--safe-area-right))] grid grid-cols-2 gap-2">
      <button class="min-h-12 rounded border border-[#D9A441]/70 bg-[#1F1E1C]/80 px-3 text-xs font-semibold" @click="scene.camera.centerOn(game.playerMapPos.x, game.playerMapPos.z)">回中主角</button>
      <button class="min-h-12 rounded border border-[#D9A441]/70 bg-[#1F1E1C]/80 px-3 text-xs font-semibold" @click="scene.camera.rotateBy(-0.45)">左旋</button>
      <button class="min-h-12 rounded border border-[#D9A441]/70 bg-[#1F1E1C]/80 px-3 text-xs font-semibold" @click="scene.camera.rotateBy(0.45)">右旋</button>
      <button class="relative min-h-12 rounded border border-[#D9A441] bg-[#C83E37]/90 px-3 text-xs font-bold" @click="emit('openParty')">
        部队与养成
        <span v-if="showPartyHint" class="absolute -right-1 -top-1 h-3 w-3 rounded-full border border-[#F5EFE2] bg-gradient-to-br from-[#D9A441] to-[#C83E37] shadow-[0_0_8px_#C83E37]" aria-label="有可分配属性点或可晋升兵种" />
      </button>
    </div>
  </div>
</template>
