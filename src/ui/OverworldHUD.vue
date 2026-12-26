<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import townsJson from '../config/towns.json'
import troopsJson from '../config/troops.json'
import type { TroopConfig } from '../types/battle'
import type { TownConfig } from '../types/overworld'
import type { UrgentDefenseAlert } from '../types/game'
import type { OverworldOverlaySnapshot, OverworldScene } from '../overworld/OverworldScene'
import { audioSynth } from '../engine/AudioSynth'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'
import GameIcon from './GameIcon.vue'
import OverworldPoliticsBanner from './OverworldPoliticsBanner.vue'

const props = defineProps<{
  scene: OverworldScene
  playerFlagHex: string
}>()
const emit = defineEmits<{
  openParty: []
  openClan: []
  openKingdom: []
  focusTown: [townId: string]
  respondSiegeAlert: [alert: UrgentDefenseAlert]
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
const stance = { aggressive: '攻', defensive: '守', balanced: '衡' }
const night = computed(() => game.timeOfDay >= 20 || game.timeOfDay < 5)
const waitingCamp = ref('')
let snapshotTimer = 0
let hoofbeatTimer = 0
const activeArmyBanner = computed(() => game.activeArmy?.status === 'active' ? {
  lordCount: game.activeArmy.joinedLords.length,
  totalTroops: game.activeArmy.joinedLords.reduce((sum, lord) => sum + lord.troops.reduce((total, stack) => total + stack.count, 0), 0),
  cohesion: game.activeArmy.cohesion,
  daysAssembled: game.activeArmy.daysAssembled,
} : null)
const rebellionBannerAlerts = computed(() => game.rebellionAlerts.map(alert => ({
  townId: alert.townId,
  townName: alert.townName,
  day: alert.day,
})))
// 按军团和叛乱提醒数量给围城告警预留纵向空间。
const politicsBannerAlertOffset = computed(() => 110
  + (game.activeArmy?.status === 'active' ? 44 : 0)
  + (game.rebellionAlerts.length ? 96 : 0))
const politicalRank = computed(() => game.politicalRank)
const kingdomName = computed(() => game.kingdom?.name ?? null)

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
  if (hour < 5) return '月夜'
  if (hour < 8) return '清晨'
  if (hour < 17) return '正午'
  if (hour < 20) return '黄昏'
  return '月夜'
})
const activeBounty = computed(() => game.quests.activeBounty)
// 动态目标跟随商队或伏兵，静态目标直接指向实际交付地。进度取库存、路程或距离。
const trackedQuests = computed(() => game.activeQuests.slice(0, 3).map(q => {
  const origin = townIndex.get(q.townId)!, town = townIndex.get(q.targetTownId)!
  const camp = game.banditHideouts.find(c => c.id === q.targetId && c.discovered && !c.respawnDay)
  const caravan = game.questCaravans.find(c => c.id === q.targetId)
  const enemy = world.worldEnemies.find(e => e.questId === q.id && !e.defeated)
  const target = camp ?? enemy ?? caravan ?? town
  const distance = Math.hypot(target.x - game.playerMapPos.x, target.z - game.playerMapPos.z)
  const length = Math.max(1, Math.hypot(target.x - origin.x, target.z - origin.z))
  let progress = 1 - distance / length
  let hint = `前往${town.name} · 大厅交差`
  if (camp) hint = distance < 4.2 ? night.value ? '夜间潜入突袭' : '埋伏至 20 时' : '前往匪巢 · 夜间突袭'
  else if (caravan) {
    progress = 1 - Math.hypot(caravan.x - town.x, caravan.z - town.z) / Math.max(1, Math.hypot(town.x - origin.x, town.z - origin.z))
    hint = enemy ? `拦截伏兵 · 护卫 ${caravan.guards}` : `护送至${town.name} · 护卫 ${caravan.guards}`
  } else if (enemy) hint = '前往村口 · 驱逐强盗'
  else if (q.itemId) {
    const count = game.getItem(q.itemId)?.category === 'food' ? game.food : game.inventory.find(item => item.itemId === q.itemId)?.quantity ?? 0
    progress = count / q.required
    hint = `${count}/${q.required} · ${town.name}${progress >= 1 ? '交差' : '交付'}`
  }
  return { ...q, target, hint, progress: Math.min(100, Math.max(0, progress * 100)) }
}))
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
const showPartyHint = computed(() => game.attributePoints > 0 || game.focusPoints > 0 || hasPromotableTroop.value
  || game.skillDefinitions.some(s => s.perks.some(p => game.skills[s.id].level >= p.level && !game.skills[s.id].selectedPerks[p.level])))
watch(moving, (isMoving) => {
  window.clearInterval(hoofbeatTimer)
  if (!isMoving) return
  audioSynth.playHoofbeat()
  hoofbeatTimer = window.setInterval(() => audioSynth.playHoofbeat(), 620)
})

// 据点颜色始终取当前领主；建国后玩家领地换用王旗。
function townColor(id: string): string {
  const state = world.townStates[id]
  if (state?.ownerId === 'player') return props.playerFlagHex
  return palette.get(state?.ownerFactionId ?? townIndex.get(id)?.ownerFactionId ?? '') ?? '#48574b'
}

function iconForTown(id: string): string {
  const settlement = townIndex.get(id)?.settlementType
  return settlement === 'village' ? 'village' : settlement === 'castle' ? 'fortress' : 'crown'
}

// 优先安排可点击的城门与领主，密集点位沿竖向错开，避开四角常驻操作区。
const labels = computed(() => {
  const data = snapshot.value
  const area = labelArea.value?.getBoundingClientRect()
  if (!data || !area) return []
  const placed: Array<{ id: string; kind: 'town' | 'lord' | 'enemy' | 'villager' | 'caravan' | 'hideout' | 'escort'; text: string; flag: string; hostile: boolean; left: number; top: number; width: number; height: number }> = []
  const cameraDistance = Math.max(18, props.scene.camera.distance)
  const townFootprints = data.towns.flatMap((town) => {
    if (town.footprint) return [town.footprint]
    const settlementType = townIndex.get(town.id)?.settlementType
    const footprintScale = settlementType === 'village' ? 0.56 : settlementType === 'castle' ? 1.08 : 1
    const width = Math.min(360, Math.max(96, 6000 / cameraDistance * footprintScale))
    const height = Math.min(300, Math.max(72, 5000 / cameraDistance * footprintScale))
    if (!Number.isFinite(town.x) || !Number.isFinite(town.y)
      || town.x < -width || town.x > window.innerWidth + width
      || town.y < -height || town.y > window.innerHeight + height) return []
    return [{ left: town.x - width / 2, right: town.x + width / 2, top: town.y - 4, bottom: town.y + height }]
  })
  // 按实际屏幕尺寸收集所有常驻HUD占用区；政治横幅里的摘要、军团和每条民变提醒分别计算。
  const hudObstacles = [
    ...document.querySelectorAll<HTMLElement>(
      '.world-hud > header, .politics-banner > *, .siege-alert, .missions, .world-map > button, .world-map > canvas, .clan-entry, .map-tools > *, .world-hud > aside.gilt-bar, [aria-label="暂停游戏"], .world-hud ~ button, .debug-strip',
    ),
  ].flatMap((element) => {
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
      ? [{ left: rect.left - 6, right: rect.right + 6, top: rect.top - 6, bottom: rect.bottom + 6 }]
      : []
  })
  // 任务实体优先排位，防止匪巢或护送商队被同处城门的普通铭牌挤掉。
  const entriesByKind = {
    hideout: data.enemies.filter(e => e.tierLabel === '夜袭'),
    escort: data.caravans.filter(c => game.questCaravans.some(q => q.id === c.id)),
    town: data.towns, lord: data.lords, caravan: data.caravans.filter(c => !game.questCaravans.some(q => q.id === c.id)),
    enemy: data.enemies.filter(e => e.tierLabel !== '夜袭'), villager: data.villagers,
  }
  for (const kind of Object.keys(entriesByKind) as (keyof typeof entriesByKind)[]) {
    const entries = entriesByKind[kind]
    for (const entry of entries) {
      if (!entry.visible || entry.x < 0 || entry.x > window.innerWidth || (kind === 'lord' && 'troopCount' in entry && !entry.troopCount)) continue
      if (cameraDistance > 100 && ['villager', 'caravan', 'enemy'].includes(kind)) continue
      const group = kind === 'lord' ? game.clanParties.find(g => g.id === entry.id) : undefined
      const state = world.townStates[entry.id]
      const raided = state?.raidedUntilDay > game.day
      const hostile = state?.ownerId === 'enemy' || kind === 'enemy' || ('hostile' in entry && !!entry.hostile)
      const text = kind === 'town' ? `${entry.name}${raided ? ' · 遭劫' : ''}`
        : kind === 'hideout' ? `匪巢 · ${entry.name}`
        : kind === 'escort' ? `护送 · ${entry.name}`
        : group ? `${stance[group.stance]} · ${entry.name}`
        : kind === 'caravan' ? `${'troopCount' in entry ? entry.troopCount : 0} 护卫 · ${entry.name}`
        : kind === 'villager' ? `商队 · ${entry.name}` : `${entry.name} · ${'troopCount' in entry ? entry.troopCount : 0}人`
      const flag = kind === 'town' ? townColor(entry.id) : 'bannerColor' in entry && entry.bannerColor ? entry.bannerColor : hostile ? '#cc4736' : '#e4c58a'
      const width = Math.min(kind === 'town' ? 168 : 144, Math.max(76,
        42 + Array.from(text).length * (kind === 'town' ? 11 : 10) + (kind === 'town' && state?.hasTournament ? 18 : 0)))
      const height = kind === 'hideout' ? 40 : 24
      const baseLeft = Math.max(area.left, Math.min(area.right - width, entry.x - width / 2))
      const leftCandidates = [baseLeft]
      for (const footprint of townFootprints) {
        if (baseLeft + width <= footprint.left || baseLeft >= footprint.right) continue
        leftCandidates.push(footprint.left - width - 8, footprint.right + 8)
      }
      const uniqueLeftCandidates = [...new Set(leftCandidates)]
        .map((left) => Math.max(area.left, Math.min(area.right - width, left)))
      const step = height + 4
      const verticalShifts = [0, -step, step, -2 * step, 2 * step, 3 * step, 4 * step, 5 * step, -3 * step, -4 * step]
      let labelPlaced = false
      for (const left of uniqueLeftCandidates) {
        for (const shift of verticalShifts) {
          const top = entry.y - height + shift
          if (top < area.top || top + height > area.bottom) continue
          if (hudObstacles.some(rect => left < rect.right && left + width > rect.left
            && top < rect.bottom && top + height > rect.top)) continue
          if (townFootprints.some(footprint =>
            left < footprint.right && left + width > footprint.left
            && top < footprint.bottom && top + height > footprint.top)) continue
          if (placed.some(other => left < other.left + other.width + 8 && left + width + 8 > other.left
            && top < other.top + other.height + 4 && top + height + 4 > other.top)) continue
          placed.push({ id: entry.id, kind, text, flag, hostile, left, top, width, height })
          labelPlaced = true
          break
        }
        if (labelPlaced) break
      }
    }
  }
  return placed
})

// 统一取消旧路线与等待。白天到达后再次点击可主动埋伏，期间世界继续推进。
function travel(id: string): void {
  const camp = game.banditHideouts.find(c => c.id === id && c.discovered && !c.respawnDay)
  const town = townIndex.get(id)
  const target = camp ?? town ?? game.questCaravans.find(c => c.id === id) ?? world.worldEnemies.find(e => e.id === id && !e.defeated)
  if (!target) return
  waitingCamp.value = ''
  props.scene.setWaiting(false)
  if (!props.scene.timeScale) props.scene.togglePause()
  props.scene.camera.centerOn(target.x, target.z)
  if (camp && !night.value && Math.hypot(camp.x - game.playerMapPos.x, camp.z - game.playerMapPos.z) < 4.2) {
    waitingCamp.value = id
    props.scene.setWaiting(true)
  } else props.scene.party.moveTo(target.x, target.z, camp?.id ?? town?.id)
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
  context.fillStyle = '#e3f2e5'
  context.fillRect(0, 0, width, height)
  context.strokeStyle = '#a4c7b66e'
  context.lineWidth = 1
  for (const chunk of data.chunks) {
    const size = world.worldConfig.chunkSize
    const topLeft = toPoint(chunk.cx * size, chunk.cz * size)
    context.strokeRect(topLeft.x, topLeft.y, size * scale, size * scale)
  }
  const roadNodes = new Map(world.worldConfig.roadNodes.map((node) => [node.id, node]))
  context.strokeStyle = '#d7bd85'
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
  // 火色三角、家族旗与青色菱形对应匪巢、独立部队、护送商队。
  for (const camp of game.banditHideouts) {
    if (!camp.discovered || camp.respawnDay) continue
    const { x, y } = toPoint(camp.x, camp.z)
    context.fillStyle = '#d44d18'
    context.strokeStyle = '#59230e'
    context.beginPath()
    context.moveTo(x, y - 5)
    context.lineTo(x - 4, y + 3)
    context.lineTo(x + 4, y + 3)
    context.closePath()
    context.fill()
    context.stroke()
  }
  for (const group of game.clanParties) {
    const { x, y } = toPoint(group.x, group.z)
    context.fillStyle = game.hero.banner.bgColor
    context.strokeStyle = '#38210e'
    context.fillRect(x, y - 7, 10, 8)
    context.strokeRect(x, y - 7, 10, 8)
    context.fillStyle = game.hero.banner.sigilColor
    context.font = 'bold 8px serif'
    context.fillText(stance[group.stance], x + 1, y)
    context.fillRect(x, y, 1, 5)
  }
  for (const caravan of game.questCaravans) {
    const { x, y } = toPoint(caravan.x, caravan.z)
    context.save()
    context.translate(x,y)
    context.rotate(Math.PI / 4)
    context.fillStyle = '#25dccc'
    context.strokeStyle = '#104b47'
    context.fillRect(-3,-3,6,6)
    context.strokeRect(-3,-3,6,6)
    context.restore()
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
  // 遇敌或手动改变行军目标后取消埋伏，防止旧目标误触新遭遇。
  if (waitingCamp.value) {
    if (!waiting.value || props.scene.modalOpen) waitingCamp.value = ''
    else if (night.value) travel(waitingCamp.value)
  }
  if (!mapCollapsed.value) drawMinimap()
  snapshotTimer = window.setTimeout(refreshSnapshot, 90)
}

onMounted(refreshSnapshot)
onBeforeUnmount(() => {
  window.clearTimeout(snapshotTimer)
  window.clearInterval(hoofbeatTimer)
})
</script>
<template>
  <div class="world-hud pointer-events-none absolute inset-0 z-10 overflow-hidden text-xs text-[#42536a]">
    <!-- 资源分两行，时间与等待按钮不随数值长度换行。 -->
    <header class="gilt-bar pointer-events-auto absolute flex items-center gap-1 px-1">
      <div class="grid min-w-0 flex-1 grid-cols-2 gap-x-1 pl-1 leading-5 tabular-nums">
        <b class="flex items-center gap-0.5 truncate text-[#946319]"><GameIcon name="coin" :size="13" />{{ game.gold }} 第纳尔</b><span class="flex items-center gap-0.5 truncate" :class="{ 'text-red-700': foodDays < 1 }"><GameIcon name="food" :size="13" />粮草 {{ game.food }} · {{ foodDays.toFixed(1) }} 日</span>
        <span class="flex items-center gap-0.5 truncate"><GameIcon name="morale" :size="13" />士气 {{ game.commandMorale }}</span><span class="flex items-center gap-0.5 truncate"><GameIcon name="troops" :size="13" />兵力 {{ game.totalHealthyTroops }}/{{ game.partyCapacity }} <small v-if="game.totalWoundedTroops">伤 {{ game.totalWoundedTroops }}</small></span>
      </div>
      <div class="mr-1 text-center leading-5">
        <p>第 {{ game.day }} 日 · {{ timePeriod }} {{ Math.floor(game.timeOfDay) }} 时</p>
        <b class="text-[#946319]">{{ !timeScale ? '时间暂停' : waitingCamp ? '埋伏至 20 时' : waiting ? '等待中' : moving ? '行军中' : '静止暂停' }}</b>
      </div>
      <button class="px-2" :aria-pressed="waiting" @click="scene.setWaiting(!scene.isWaiting); if (scene.isWaiting && !scene.timeScale) scene.togglePause()">{{ waiting ? '停止等待' : '原地等待' }}</button>
      <button :aria-pressed="!timeScale" @click="scene.togglePause()">{{ timeScale ? '暂停' : '继续' }}</button>
      <button v-for="rate in [1,2] as const" :key="rate" :aria-pressed="timeScale === rate" @click="scene.setMoveSpeedScale(rate)">{{ rate }}×</button>
    </header>
    <OverworldPoliticsBanner
      :political-rank="politicalRank"
      :kingdom-name="kingdomName"
      :influence="game.influence"
      :daily-tribute-net="game.dailyTributeNet"
      :active-army="activeArmyBanner"
      :rebellion-alerts="rebellionBannerAlerts"
      :can-boost-cohesion="game.influence >= 15 && (game.activeArmy?.cohesion ?? 100) < 100"
      @open-kingdom="emit('openKingdom')"
      @boost-cohesion="game.boostActiveArmyCohesion()"
      @disband-army="game.disbandPlayerArmy()"
      @focus-town="(id) => { const town = townIndex.get(id); if (town) scene.camera.centerOn(town.x, town.z); emit('focusTown', id) }"
      @dismiss-rebellion-alert="(id) => { game.rebellionAlerts = game.rebellionAlerts.filter(alert => alert.townId !== id) }"
    />
    <section v-if="game.urgentDefenseAlerts.length" class="siege-alert pointer-events-auto absolute z-30 space-y-1" :style="{ top: `calc(var(--t) + ${politicsBannerAlertOffset}px)` }" role="alert" aria-label="紧急守城军情">
      <article v-for="alert in game.urgentDefenseAlerts" :key="alert.id" class="flex min-h-11 items-center gap-2 rounded-xl border border-[#e6b29f] bg-[#fff2e8]/95 px-2 text-[#a54c3f] shadow-lg">
        <span class="min-w-0 flex-1 truncate text-[10px] font-semibold">{{ alert.townName }} 遭 {{ alert.besiegerName }} 围攻！（进度 {{ Math.round(alert.progress * 100) }}% · 断粮倒计时 {{ alert.defenderFoodDays.toFixed(1) }} 天）</span>
        <button class="siege-relief min-h-11 shrink-0 px-2 font-bold" @click="emit('respondSiegeAlert', alert)">驰援解围</button>
      </article>
    </section>
    <section class="missions gilt-bar pointer-events-auto absolute flex w-52 flex-col">
      <button class="flex w-full shrink-0 items-center justify-between px-2" :aria-expanded="!objectivesCollapsed" @click="objectivesCollapsed = !objectivesCollapsed">
        <span class="truncate text-[#795a22]">任务 {{ trackedQuests.length }}/3 · {{ currentObjective.title }}</span><span>{{ objectivesCollapsed ? '＋' : '−' }}</span>
      </button>
      <div v-if="!objectivesCollapsed" class="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-1 leading-5">
        <button v-for="q in trackedQuests" :key="q.id" class="block w-full px-1.5 py-1 text-left leading-4" @click="travel(q.target.id)">
          <span class="flex justify-between gap-1"><b class="min-w-0">{{ q.name }}</b><span class="shrink-0" :class="q.expiresDay - game.day <= 1 ? 'text-red-700' : 'text-[#90651f]'">余 {{ q.expiresDay - game.day }} 日</span></span>
          <span class="my-1 block h-1 overflow-hidden rounded-full bg-slate-200"><i class="block h-full rounded-full bg-[#64b991]" :style="{width: `${q.progress}%`}" /></span>
          <span class="block text-[#527285]">⌖ {{ q.hint }}</span>
        </button>
        <p>{{ currentObjective.progress }}</p>
        <p v-if="activeBounty">悬赏 · {{ activeBounty.type === 'hunt' ? '清剿' : '运粮' }} {{ activeBounty.current }}/{{ activeBounty.required }}</p>
      </div>
    </section>
    <aside class="world-map gilt-bar pointer-events-auto absolute w-36">
      <button class="flex w-full items-center justify-between px-2 text-[#795a22]" :aria-expanded="!mapCollapsed" @click="mapCollapsed = !mapCollapsed">大陆舆图 <span>{{ mapCollapsed ? '展开' : '收起' }}</span></button>
      <canvas v-show="!mapCollapsed" ref="mapCanvas" width="288" height="176" class="block h-[88px] w-full cursor-crosshair" aria-label="点击定位战略地图" @click="centerFromMap" />
    </aside>
    <div ref="labelArea" class="label-area absolute" aria-hidden="true" />
    <template v-for="label in labels" :key="label.id">
      <button v-if="['town','lord','hideout','escort'].includes(label.kind)" class="world-label pointer-events-auto absolute min-h-6 min-w-0 max-w-[168px] px-2 py-0.5 text-[11px] leading-4" :class="{ primary: label.hostile || label.kind === 'hideout', secondary: label.kind !== 'town' }" :style="{ left: `${label.left}px`, top: `${label.top}px`, width: `${label.width}px`, height: `${label.height}px`, '--label-accent': label.flag }" :title="label.text" @click="label.kind === 'lord' ? scene.approachLord(label.id) : travel(label.id)">
        <span class="label-title"><i class="faction-shield mr-1 inline-flex size-3.5 items-center justify-center rounded-[4px] border border-[#fff4ce] text-[8px] leading-none" :style="{ backgroundColor: label.flag }" aria-hidden="true"><GameIcon :name="label.kind === 'town' ? iconForTown(label.id) : label.kind === 'hideout' ? 'camp' : label.kind === 'lord' ? 'banner' : 'troops'" :size="11" /></i><span class="truncate">{{ label.text }}</span></span>
        <b v-if="label.kind === 'town' && world.townStates[label.id]?.hasTournament" class="tournament-mark text-[#795118]" title="正在举办比武"><GameIcon name="trophy" :size="11" /></b>
        <b v-if="label.kind === 'hideout'" class="label-detail text-[#795118]">{{ night ? '夜袭' : '入夜突袭 · 20 时' }}</b>
      </button>
      <span v-else-if="label.kind === 'caravan'" class="world-label secondary absolute max-w-[144px] px-2 py-0.5 text-center text-[10px] text-[#946319]" :style="{ left: `${label.left}px`, top: `${label.top + 2}px`, width: `${label.width}px`, height: `${label.height}px`, '--label-accent': label.flag }"><span class="max-w-full truncate">{{ label.text }}</span></span>
      <span v-else class="world-label secondary absolute max-w-[144px] px-2 py-0.5 text-center text-[10px]" :class="{ 'text-[#a64c40]': label.hostile }" :style="{ left: `${label.left}px`, top: `${label.top + 2}px`, width: `${label.width}px`, height: `${label.height}px`, '--label-accent': label.flag }"><span class="max-w-full truncate">{{ label.kind === 'enemy' ? '盗匪 · ' : '' }}{{ label.text }}</span></span>
    </template>
    <button class="clan-entry pointer-events-auto absolute min-h-12 px-2 font-bold" @click="emit('openClan')">家族 · T{{ game.clanTier }}</button>
    <aside v-if="game.playerCaravans.length || latestReport" class="gilt-bar absolute bottom-[var(--b)] left-[calc(var(--l)+228px)] right-[calc(var(--r)+174px)] px-2 py-1 text-center text-[11px]" role="status">
      <p class="text-[#946319]">家族商队 {{ game.playerCaravans.length }} 支 · 昨日汇入 +{{ caravanProfit }} 第纳尔</p>
      <p v-if="latestReport" class="truncate text-[#a45742]">{{ latestReport }}</p>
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
/* 将红色围城告警留在政治横幅与叛乱提醒下方，避免遮住顶栏信息。 */
.siege-alert { top: calc(var(--t) + 110px); left: 50%; width: min(400px, 48vw); transform: translateX(-50%); max-height: 100px; overflow-y: auto; }
.missions { top: calc(var(--t) + 60px); left: var(--l); max-height: calc(100% - var(--t) - var(--b) - 118px); }
/* 左下依次为暂停、朝政、家族，商队简报从安全区后第 228 像素开始。 */
.clan-entry { left: calc(max(12px,var(--safe-area-left)) + 128px); bottom: var(--b); width: 90px; height: 48px; border-color: #a9d2bc; background: linear-gradient(#f5fff7, #bce6cf); color: #35654f; }
.siege-relief { border-color: #e79a84; background: linear-gradient(#ffb29c, #ed7769); color: #753e32; }
.world-map { overflow: hidden; }
.world-map { right: var(--r); top: var(--t); }
.map-tools { right: var(--r); bottom: var(--b); width: 168px; }
.label-area { inset: calc(var(--t) + 60px + var(--debug-space,0px)) var(--r) var(--b) var(--l); }
.world-label {
  position: absolute;
  z-index: 2;
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 1px;
  min-height: 24px;
  overflow: visible;
  border: 1px solid color-mix(in srgb, var(--label-accent, #d8b86f) 48%, #fff4ce);
  border-radius: 999px;
  background: rgb(255 250 236 / 72%);
  box-shadow: 0 1px 5px rgb(84 65 35 / 12%), inset 0 1px rgb(255 255 255 / 78%);
  backdrop-filter: blur(3px);
  color: #4d5360;
  white-space: nowrap;
  transform: translateZ(0);
}
.world-label::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: -10px -8px;
  border-radius: 999px;
}
.world-label.primary {
  color: #8e443b;
  border-color: #d9ad88;
  background: rgb(255 243 230 / 76%);
}
.world-label.secondary {
  opacity: .68;
  transform: scale(.88);
  transform-origin: center bottom;
}
.label-title { display:flex; min-width:0; max-width:100%; align-items:center; }
.label-detail { display:flex; align-items:center; gap:3px; max-width:100%; font-size:9px; line-height:12px; font-weight:500; }
.tournament-mark { display:inline-flex; flex:0 0 auto; margin-left:4px; }
.faction-shield {
  flex: 0 0 auto;
  color: #fffdf2;
  text-shadow: 0 1px 1px rgb(54 45 30 / 38%);
}
@media (max-width: 675px) {
  header { right: var(--r); font-size: 10px; }
  .world-map { top: calc(var(--t) + 60px); }
  .siege-alert { top: calc(var(--t) + 110px); width: min(400px, 88vw); }
}
</style>
