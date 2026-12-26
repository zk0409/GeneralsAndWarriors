<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import GameIcon from './GameIcon.vue'
import type { BattleScene } from '../battle/BattleScene'
import type { SiegeHudSnapshot } from '../battle/SiegeTypes'
import type { DamageFloat, HitDirection } from '../battle/BattleVFX'
import type { InputAction, InputManager } from '../engine/InputManager'
import type { AttackDirection, BattleGroupId, FireOrder, FormationOrder, MoveOrder, WeaponSlotIndex } from '../battle/CombatTypes'

const props = defineProps<{
  input: InputManager
  scene: BattleScene
  sensitivity: number
  joystickMode: 'fixed' | 'floating'
}>()
const refresh = ref(0)
const tutorial = ref(true)
const commandOpen = ref(false)
const selectedGroup = ref<BattleGroupId>(0)
const floats = ref<DamageFloat[]>([])
const mapCanvas = ref<HTMLCanvasElement | null>(null)
const feedEntries = ref<Array<{ id: string; attackerName: string; targetName: string; expiresAt: number }>>([])
const seenFeed = new Set<string>()
const calloutText = ref('')
const calloutKey = ref(0)
let calloutExpiresAt = 0
let previousAnnouncement = ''
let previousAnnouncementTime = 0
let interval = 0
let mapInterval = 0
let tutorialTimer = 0
let detachJoystick: (() => void) | undefined
let detachCamera: (() => void) | undefined

// 引擎原地更新战场与英雄对象，浅拷贝使兵力变化、冷却和摇杆都能触发重绘。
const battleState = computed(() => { void refresh.value; return { ...props.scene.getBattleHudState() } })
const hero = computed(() => { void refresh.value; return { ...props.scene.getHudSnapshot() } })
const mounted = computed(() => { void refresh.value; return props.scene.mounted })
// 读取攻守城门、器械和英雄交互提示的战场快照。
const siege = computed<SiegeHudSnapshot>(() => { void refresh.value; return props.scene.getSiegeHudSnapshot() })
const aiming = computed(() => { void refresh.value; return props.scene.isAiming })
const lock = computed(() => { void refresh.value; return props.scene.lockScreen })
const calloutOpacity = computed(() => { void refresh.value; return Math.min(1, Math.max(0, calloutExpiresAt - Date.now()) / 450) })
const timeScale = computed(() => { void refresh.value; return props.scene.combat.timeScale })
const playerRatio = computed(() => {
  const total = battleState.value.playerAlive + battleState.value.enemyAlive
  return total > 0 ? battleState.value.playerAlive / total * 100 : 50
})
const streakLabel = computed(() => {
  const streak = battleState.value.heroStreak
  if (streak < 2) return ''
  if (streak >= 5) return '破阵无双'
  return ({ 2: '双斩', 3: '三连斩', 4: '四连斩' } as Record<number, string>)[streak] ?? '破阵无双'
})
const visibleFeed = computed(() => {
  void refresh.value
  const now = Date.now()
  return feedEntries.value
    .filter((item) => item.expiresAt > now)
    .slice(-2)
    .reverse()
})
const joystick = computed(() => {
  void refresh.value
  return { ...props.input.joystickVisual }
})
const hint = computed(() => `${props.joystickMode === 'fixed' ? '左侧摇杆移动' : '左侧触控移动'} · 右侧转向 · 按住攻防滑动选向`)
const heldBlock = computed(() => {
  void refresh.value
  return props.input.state.held.block
})
// 只在打开号令时查询编组；全军只高亮各组一致执行的指令。
const groups = computed(() => {
  void refresh.value
  return props.scene.getTacticalGroupsSnapshot()
})
const targets = computed(() => groups.value.filter(entry => !selectedGroup.value || entry.groupId === selectedGroup.value))
const groupNames = ['全军', '步兵', '远程', '骑兵', '骑射']
const groupButtons = computed(() => [
  { id: 0 as const, alive: groups.value.reduce((sum, entry) => sum + entry.alive, 0) },
  ...groups.value.map(entry => ({ id: entry.groupId, alive: entry.alive })),
])
// 输入管理器在触点滑动 9px 后写入方向，前摇和格挡中优先显示最新指向。
const directions: AttackDirection[] = ['up', 'right', 'down', 'left']
const directionNames = { up: '上劈', left: '左斩', right: '右斩', down: '突刺' }
const direction = computed(() => {
  void refresh.value
  return heldBlock.value ? props.input.state.blockDir ?? hero.value.blockDir : props.input.state.attackDir ?? hero.value.attackDir
})
const selectingDirection = computed(() => {
  void refresh.value
  return heldBlock.value
    ? props.input.state.blockDir !== undefined
    : (props.input.state.held.light || props.input.state.held.heavy) && props.input.state.attackDir !== undefined
})
const reticleExpanded = computed(() => aiming.value || selectingDirection.value)
const siegeSummary = computed(() => {
  const state = siege.value
  const gate = (hp: number, maxHp: number) => hp <= 0 ? '破' : `${Math.round(hp / Math.max(1, maxHp) * 100)}%`
  const towers = state.towers.map(tower => `${tower.side === 'left' ? '左' : '右'}塔${tower.docked ? '就位' : `${Math.round(tower.progress * 100)}%`}`)
  return [
    state.mode === 'siege_attack' ? '攻城' : '守城',
    `外门${gate(state.outerGateHp, state.outerGateMaxHp)}`,
    `内门${gate(state.innerGateHp, state.innerGateMaxHp)}`,
    `冲车${state.ramHp <= 0 ? '—' : `${Math.round(state.ramProgress * 100)}%`}`,
    ...towers,
    `器械${state.attackerEnginesAlive}/${state.defenderEnginesAlive}`,
  ].join(' · ')
})
const lanceReady = computed(() => hero.value.mounted && hero.value.weapon === 'spear')
const weaponSlots = computed(() => hero.value.weaponSlots.map((slot, index) => ({ slot, index: index as WeaponSlotIndex })))
const moveOrders: Array<{ id: MoveOrder; label: string }> = [
  { id: 'CHARGE', label: '冲锋' }, { id: 'FOLLOW', label: '跟随我' },
  { id: 'HOLD', label: '坚守此地' }, { id: 'RETREAT', label: '撤退' },
]
const formationOrders: Array<{ id: FormationOrder; label: string }> = [
  { id: 'LINE', label: '横列' }, { id: 'SHIELD_WALL', label: '盾墙' },
  { id: 'LOOSE', label: '散阵' }, { id: 'CIRCLE', label: '圆阵' }, { id: 'SKEIN', label: '楔形阵' },
]
const fireOrders: Array<{ id: FireOrder; label: string }> = [
  { id: 'FIRE_AT_WILL', label: '自由射击' }, { id: 'HOLD_FIRE', label: '停火' },
]
// 按命令类别路由到当前兵组，并共用场景的短播报计时。
function issueOrder(order: { id: MoveOrder | FormationOrder | FireOrder; label: string }): void {
  const group = selectedGroup.value
  const id = order.id
  if (id === 'FIRE_AT_WILL' || id === 'HOLD_FIRE') props.scene.issueGroupFireOrder(group, id)
  else if (id === 'CHARGE' || id === 'FOLLOW' || id === 'HOLD' || id === 'RETREAT') props.scene.issueGroupMoveOrder(group, id)
  else props.scene.issueGroupFormationOrder(group, id)
  props.scene.combat.announce(`${groupNames[group]} · ${order.label}`)
  refresh.value++
}
// 每个动作都有独立轮廓，攻击、闪避、弓弦与战意直接使用战场计时。
const icons: Record<InputAction, string> = {
  light: 'M7 17 4 20l-1 2 3-1 3-3M5 12l7 7M8 14 18 3l4-1-1 5-11 9M12 12l5-5',
  heavy: 'M3 22 18 5M10 6l6 6M9 6l3-4 9 2 1 9-4 2-2-6Z M5 15l4 4',
  block: 'M12 2 3 5v6q1 7 9 11 8-4 9-11V5ZM12 5 6 7v4q1 5 6 8 5-3 6-8V7ZM12 5v14',
  dodge: 'M2 8h6M1 12h5M2 16h6M8 5l7 7-7 7M15 5l7 7-7 7',
  rage: 'M13 2Q5 8 9 13L5 10Q1 18 11 22Q8 18 13 14L15 21Q24 17 18 7L16 11Z',
  mount: 'M5 22Q5 16 12 12L6 14 2 11 8 5 7 2 13 4Q21 5 22 20L15 16 17 22M9 8h1M4 10l3 3M13 4q4 3 4 8',
  weapon: 'M3 10Q5 3 13 3l-2-2m2 2-2 3M21 14q-2 7-10 7l2 2m-2-2 2-3M4 20 20 4M14 6l6-2-2 6M5 15l4 4',
  overview: 'M2 5l6-2 8 3 6-2v15l-6 2-8-3-6 2ZM8 3v15M16 6v15M5 13l7-4 7 4M17 10l2 3-3 1',
}
const actions = computed(() => {
  const unit = hero.value
  const bow = unit.weapon === 'bow'
  const cooldown = Math.max(unit.cooldown, unit.attackTime)
  const attack = cooldown / Math.max(.01, unit.attackKind === 'shot' ? .4 : unit.attackDuration)
  const dodge = unit.dodgeTime / (unit.mounted ? .4 : .3)
  const busy = unit.dodgeTime > 0 || unit.blocking
  return [
    { id: 'overview', label: props.scene.camera.isOverview ? '近战' : '俯视', mask: 0, disabled: false },
    { id: 'mount', label: unit.mounted ? '下马' : '上马', mask: 0, disabled: !unit.canMount },
    { id: 'weapon', label: '换装', mask: 0, disabled: !unit.hasBow && !unit.weaponSlots[2] },
    { id: 'rage', label: unit.rage >= 100 ? '爆发' : '战意', mask: 1 - unit.rage / 100, disabled: unit.rage < 100 || dodge > 0 },
    { id: 'dodge', label: unit.mounted ? '冲锋' : '闪避', mask: Math.max(dodge, 1 - unit.stamina / 20), disabled: unit.stamina < 20 || unit.stagger > 0 || dodge > 0 },
    { id: 'block', label: '格挡', mask: Math.max(attack, dodge), disabled: unit.stamina <= 1 || unit.stagger > 0 || dodge > 0 || unit.attackTime > 0 },
    { id: 'heavy', label: '重击', mask: attack, disabled: bow || unit.stamina < 18 || busy || cooldown > 0 },
    { id: 'light', label: bow ? '拉弓' : '轻击', mask: aiming.value ? 1 - unit.bowCharge / 1.1 : attack, disabled: busy || cooldown > 0 || (!bow && unit.stamina < 6) },
  ] as const
})
const edgeStyle = (direction: HitDirection) => ({
  opacity: props.scene.vfx.hitEdges[direction],
  background: direction === 'top'
    ? 'linear-gradient(to bottom, rgba(200,62,55,.7),transparent)'
    : direction === 'bottom'
      ? 'linear-gradient(to top, rgba(200,62,55,.7),transparent)'
      : direction === 'left'
        ? 'linear-gradient(to right, rgba(200,62,55,.7),transparent)'
        : 'linear-gradient(to left, rgba(200,62,55,.7),transparent)',
})

function setPressed(action: InputAction, pressed: boolean, event: PointerEvent): void {
  event.preventDefault()
  if (pressed && event.currentTarget instanceof HTMLElement) {
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 触点失效时仍交给输入管理器处理全局释放事件。
    }
  }
  props.input.setButtonPressed(action, pressed, event.pointerId)
  refresh.value++
}

function pointerUp(event: PointerEvent): void {
  for (const action of ['light', 'heavy', 'block', 'dodge', 'rage', 'weapon', 'mount', 'overview'] as const) {
    props.input.setButtonPressed(action, false, event.pointerId)
  }
  refresh.value++
}

function dismissTutorial(): void {
  tutorial.value = false
  window.clearTimeout(tutorialTimer)
}

// 独立使用 1.8 秒真实时间，慢动作和观战倍速都不会缩短顶部播报。
function updateAnnouncement(): void {
  const text = props.scene.announcement
  const remaining = props.scene.announcementTime
  if (text && remaining > 0 && (text !== previousAnnouncement || remaining > previousAnnouncementTime + 0.05)) {
    calloutText.value = text
    calloutExpiresAt = Date.now() + 1800
    calloutKey.value++
  }
  previousAnnouncement = text
  previousAnnouncementTime = remaining
  if (Date.now() >= calloutExpiresAt) calloutText.value = ''
}

// 播报使用真实时间淡出，避免 3 倍速观战时过早消失。
function updateKillFeed(): void {
  const now = Date.now()
  const items = battleState.value.killFeed
  for (const item of items) {
    const id = `${item.attackerId}:${item.targetId}:${item.timestamp}`
    if (seenFeed.has(id)) continue
    seenFeed.add(id)
    feedEntries.value.push({
      id,
      attackerName: item.attackerName,
      targetName: item.targetName,
      expiresAt: now + 2000,
    })
  }
  if (items.length === 0) seenFeed.clear()
  feedEntries.value = feedEntries.value.filter((item) => item.expiresAt > now).slice(-2)
}

// 小地图每次重绘都复用固定画布和战场快照，不参与 WebGL 帧循环。
function drawTacticalMap(): void {
  const canvas = mapCanvas.value
  const context = canvas?.getContext('2d')
  if (!canvas || !context) return

  const size = canvas.width
  const inset = 4
  const fieldSize = size - inset * 2
  const mapX = (worldX: number) => inset + (worldX + 80) / 160 * fieldSize
  const mapY = (worldZ: number) => inset + (worldZ + 80) / 160 * fieldSize
  context.clearRect(0, 0, size, size)
  context.fillStyle = '#9edbb8'
  context.fillRect(0, 0, size, size)
  context.fillStyle = '#f2dcae'
  context.fillRect(mapX(-5.5), inset, 11 / 160 * fieldSize, fieldSize)
  context.strokeStyle = '#e3b75f'
  context.lineWidth = 1.5
  context.strokeRect(inset + 0.75, inset + 0.75, fieldSize - 1.5, fieldSize - 1.5)

  for (let index = 0; index < battleState.value.unitPositions.length; index++) {
    const unit = battleState.value.unitPositions[index]!
    if (unit.hp <= 0 || index === 0) continue
    context.beginPath()
    context.fillStyle = unit.team === 'ally' ? '#e85d5d' : '#348bd0'
    context.arc(mapX(unit.x), mapY(unit.z), 1.55, 0, Math.PI * 2)
    context.fill()
  }

  const heroUnit = props.scene.combat.hero
  const heroX = mapX(heroUnit.position.x)
  const heroY = mapY(heroUnit.position.z)
  const arrowLength = 5
  context.save()
  context.translate(heroX, heroY)
  context.rotate(heroUnit.facing + Math.PI)
  context.beginPath()
  context.moveTo(0, -arrowLength)
  context.lineTo(3.2, 3.1)
  context.lineTo(0, 1.8)
  context.lineTo(-3.2, 3.1)
  context.closePath()
  context.fillStyle = '#f0a92d'
  context.fill()
  context.restore()

  if (props.scene.camera.isOverview) {
    context.fillStyle = '#f0a92d'
    context.font = 'bold 9px sans-serif'
    context.fillText('俯', size - 15, 14)
  }
}

function toggleOverview(): void {
  props.scene.camera.toggleOverview()
  refresh.value++
}

function toggleTimeScale(): void {
  props.scene.setTimeScale(timeScale.value === 1 ? 3 : 1)
  refresh.value++
}

onMounted(() => {
  const joystickElement = document.querySelector<HTMLElement>('[data-joystick-zone]')
  const cameraElement = document.querySelector<HTMLElement>('[data-camera-zone]')
  if (joystickElement) detachJoystick = props.input.bindJoystickZone(joystickElement)
  if (cameraElement) detachCamera = props.input.bindCameraZone(cameraElement)
  interval = window.setInterval(() => {
    refresh.value++
    floats.value = props.scene.vfx.damageFloats.filter((item) => item.active && item.opacity > 0.02)
    updateKillFeed()
    updateAnnouncement()
  }, 50)
  mapInterval = window.setInterval(drawTacticalMap, 100)
  drawTacticalMap()
  updateAnnouncement()
  tutorialTimer = window.setTimeout(dismissTutorial, 2000)
  window.addEventListener('pointerdown', dismissTutorial, { once: true, capture: true })
})

watch(() => props.sensitivity, (value) => { props.input.cameraSensitivity = value }, { immediate: true })
watch(() => props.joystickMode, (value) => { props.input.joystickMode = value })

onBeforeUnmount(() => {
  window.clearInterval(interval)
  window.clearInterval(mapInterval)
  window.clearTimeout(tutorialTimer)
  window.removeEventListener('pointerdown', dismissTutorial, true)
  detachJoystick?.()
  detachCamera?.()
})
</script>

<template>
  <section class="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none text-slate-700" aria-label="战场状态界面">
    <div data-joystick-zone class="pointer-events-auto absolute bottom-[var(--safe-area-bottom)] left-0 h-[78%] w-[46%] touch-none" aria-label="移动摇杆" />
    <div data-camera-zone class="pointer-events-auto absolute bottom-[var(--safe-area-bottom)] left-[46%] right-0 top-[18%] touch-none" aria-label="拖动旋转或平移视角" />

    <div
      v-if="joystickMode === 'fixed' || joystick.active"
      class="pointer-events-none absolute z-10 grid h-[120px] w-[120px] place-items-center rounded-full border-2 border-[#D9A441]/75 bg-[#fffaf0]/55 shadow-[0_0_26px_#1F1E1C22] transition-opacity"
      :style="{ left: `${joystick.baseX - 60}px`, top: `${joystick.baseY - 60}px`, opacity: joystick.active ? 1 : 0.24 }"
    >
      <span class="grid h-14 w-14 place-items-center rounded-full border border-white/90 bg-[#f5bf60]/75 shadow-lg" :style="{ transform: `translate(${joystick.offsetX}px, ${joystick.offsetY}px)` }">
        <span class="h-2 w-2 rounded-full bg-white" />
      </span>
    </div>

    <!-- 状态栏位于暂停键右侧，底部为军令与移动摇杆留白。 -->
    <header class="hero-status pointer-events-none absolute w-[min(192px,24vw)] rounded-2xl border-l-[3px] border-[#D9A441] bg-[#fffaf0]/95 shadow-lg">
      <div class="flex items-baseline justify-between gap-2"><span class="text-sm font-semibold tracking-[0.18em]">先锋将领</span><span class="text-[10px] text-[#9a681f]">{{ mounted ? '马上突击' : '步战前线' }}</span></div>
      <div class="mt-1.5 flex items-center gap-2 text-[10px] text-slate-500"><span class="w-8">气血</span><div class="h-1.5 flex-1 rounded-full bg-slate-200"><i class="block h-full rounded-full bg-[#C83E37] transition-[width]" :style="{ width: `${Math.max(0, hero.hp / hero.maxHp * 100)}%` }" /></div><span>{{ Math.max(0, Math.ceil(hero.hp)) }}</span></div>
      <div class="mt-1 flex items-center gap-2 text-[10px] text-slate-500"><span class="w-8">体力</span><div class="h-1.5 flex-1 rounded-full bg-slate-200"><i class="block h-full rounded-full bg-[#67B783]" :style="{ width: `${hero.stamina}%` }" /></div><span>{{ Math.floor(hero.stamina) }}</span></div>
      <div v-if="hero.maxShieldHp" class="mt-1 flex items-center gap-2 text-[10px] text-slate-500"><span class="w-8">盾牌</span><div class="h-1.5 flex-1 rounded-full bg-slate-200"><i class="block h-full rounded-full transition-[width]" :class="hero.shieldBroken ? 'bg-[#C83E37]' : 'bg-[#7198B7]'" :style="{ width: `${hero.shieldHp / hero.maxShieldHp * 100}%` }" /></div><span>{{ hero.shieldBroken ? '破盾' : `${Math.ceil(hero.shieldHp)}/${hero.maxShieldHp}` }}</span></div>
      <div class="mt-1 flex items-center gap-2 text-[10px] text-slate-500"><span class="w-8">战意</span><div class="h-1.5 flex-1 rounded-full bg-slate-200"><i class="block h-full rounded-full bg-[#D9A441] transition-[width]" :style="{ width: `${hero.rage}%` }" /></div><span class="text-[#9a681f]">{{ Math.floor(hero.rage) }}</span></div>
    </header>
    <!-- 骑枪按钮独占小地图下方，实际命中后显示重整遮罩。 -->
    <button v-if="lanceReady && !siege.heroInteractHint && !battleState.heroDown" class="lance-control pointer-events-auto absolute z-20 overflow-hidden px-3 text-xs font-bold"
      :aria-pressed="hero.couchedLance" :disabled="hero.couchedCooldown > 0 || hero.attackTime > 0 || hero.blocking || hero.stagger > 0 || hero.dodgeTime > 0" @click="scene.couchLance()">
      <GameIcon name="spear" :size="19" />{{ hero.couchedLance ? '已架枪' : '架枪冲刺' }}
      <span v-if="hero.couchedCooldown > 0" class="relative z-10 ml-1">{{ hero.couchedCooldown.toFixed(1) }}s 重整</span>
      <i v-if="hero.couchedCooldown > 0" class="lance-cooldown" :style="{ transform: `scaleX(${hero.couchedCooldown / 3.5})` }" />
    </button>
    <div v-if="!battleState.heroDown" class="weapon-quickbar pointer-events-auto absolute z-20 flex gap-1">
      <button v-for="{ slot, index } in weaponSlots" :key="index" class="weapon-slot relative flex min-w-12 flex-col items-center justify-center px-1 text-[9px]"
        :aria-pressed="hero.activeWeaponSlot === index" :disabled="!slot || (slot.weapon === 'shield' && hero.shieldBroken)" :title="slot?.name"
        @click="scene.selectWeaponSlot(index)">
        <span class="absolute left-1 top-0 text-[8px] text-[#895f20]">{{ index + 1 }}</span>
        <GameIcon v-if="slot" :name="slot.weapon === 'bow' ? 'bow' : slot.weapon === 'spear' ? 'spear' : slot.weapon === 'shield' ? 'shield' : 'sword'" :size="18" />
        <GameIcon v-else name="empty" :size="18" />
        <span class="max-w-full truncate">{{ slot?.weapon === 'shield' && hero.shieldBroken ? '破盾' : slot?.name ?? '空槽' }}</span>
        <span v-if="slot?.weapon === 'bow'" class="text-[#895f20]">{{ slot.ammo ?? 0 }}/{{ slot.maxAmmo ?? 0 }}箭</span>
      </button>
    </div>
    <!-- 三排军令不侵入下方固定摇杆，展开后原位收起。 -->
    <aside v-if="scene.combat.battleType !== 'tournament'" class="command-panel pointer-events-auto absolute z-20 text-[11px]" :class="{ expanded: commandOpen }" aria-label="兵团战术指挥">
      <button class="flex items-center justify-center gap-1" :aria-expanded="commandOpen" @click="commandOpen = !commandOpen"><GameIcon name="banner" :size="17" />号令<br v-if="commandOpen" />{{ commandOpen ? '收起' : '' }}</button>
      <template v-if="commandOpen">
        <button v-for="entry in groupButtons" :key="entry.id" :aria-pressed="selectedGroup === entry.id" @click="selectedGroup = entry.id">{{ entry.id }} {{ groupNames[entry.id] }}<br /><b>{{ entry.alive }}</b></button>
        <button v-for="order in moveOrders" :key="order.id" :aria-pressed="targets.every(g => g.moveOrder === order.id)" @click="issueOrder(order)">{{ order.label }}</button>
        <button v-for="order in fireOrders" :key="order.id" class="text-[#9cdbcf]" :aria-pressed="targets.every(g => g.fireOrder === order.id)" @click="issueOrder(order)">{{ order.label }}</button>
        <span class="grid place-content-center text-[#dfbd7d]">阵型</span>
        <button v-for="order in formationOrders" :key="order.id" :aria-pressed="targets.every(g => g.formation === order.id)" @click="issueOrder(order)">{{ order.label }}</button>
      </template>
    </aside>

    <!-- 播报在兵力条下按文档流排布，调试栏出现时整组下移。 -->
    <div class="battle-center pointer-events-none absolute left-1/2 z-[11] w-[min(310px,39vw)] -translate-x-1/2" :class="{ 'command-open': commandOpen }">
    <section class="army-comparison gilt-bar px-2 py-1" aria-label="敌我兵力与士气">
      <div class="flex items-center justify-between gap-2 text-[11px] font-semibold tabular-nums">
        <span class="text-slate-700">我军 {{ battleState.playerAlive }}<i v-if="battleState.playerReinforcements > 0" class="ml-1 not-italic text-[#9a681f]">+援</i></span>
        <span class="text-[9px] tracking-[0.16em] text-[#9a681f]">{{ streakLabel || '兵力 · 士气' }}</span>
        <span class="text-slate-700">敌军 {{ battleState.enemyAlive }}<i v-if="battleState.enemyReinforcements > 0" class="ml-1 not-italic text-[#9a681f]">+援</i></span>
      </div>
      <div class="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-slate-200">
        <i class="h-full bg-[#C83E37] transition-[width]" :style="{ width: `${playerRatio}%` }" />
        <i class="h-full bg-[#2B4C7E] transition-[width]" :style="{ width: `${100 - playerRatio}%` }" />
      </div>
      <div class="mt-1.5 grid grid-cols-2 gap-3 text-[9px] tabular-nums">
        <div class="flex items-center gap-1.5"><span class="text-[#a94d46]">我军士气</span><div class="h-1 flex-1 bg-slate-200"><i class="block h-full bg-[#C83E37]" :class="battleState.playerMorale < 20 ? 'morale-critical' : ''" :style="{ width: `${Math.min(100, battleState.playerMorale)}%` }" /></div><span>{{ Math.round(battleState.playerMorale) }}</span></div>
        <div class="flex items-center gap-1.5"><span class="text-[#426a9c]">敌军士气</span><div class="h-1 flex-1 bg-slate-200"><i class="block h-full bg-[#2B4C7E]" :class="battleState.enemyMorale < 20 ? 'morale-critical' : ''" :style="{ width: `${battleState.enemyMorale}%` }" /></div><span>{{ Math.round(battleState.enemyMorale) }}</span></div>
      </div>
    </section>

    <Transition name="battle-callout">
      <div v-if="calloutText" :key="calloutKey" class="battle-announcement" :style="{ opacity: calloutOpacity }" aria-live="polite">{{ calloutText }}</div>
    </Transition>

    <section v-if="siege.active" class="siege-hud" :title="siegeSummary" aria-label="攻城状态">{{ siegeSummary }}</section>

    <div class="kill-feed mx-auto mt-1 flex max-w-[230px] flex-col gap-0.5" aria-live="polite">
      <div v-for="item in visibleFeed" :key="item.id" class="truncate border-l-2 border-[#e7be74] bg-[#17191dc2] px-2 text-center text-[11px] leading-[18px]" :style="{ opacity: Math.min(1, (item.expiresAt - Date.now()) / 500) }">
        <span class="text-[#a66c1d]">{{ item.attackerName }}</span>　斩　{{ item.targetName }}
      </div>
    </div>
    </div>
    <div class="tactical-map pointer-events-auto absolute right-[max(0.75rem,var(--safe-area-right))] top-[max(0.5rem,var(--safe-area-top))]">
      <button class="block overflow-hidden rounded-2xl border border-[#e3c27a] bg-[#fffaf0] shadow-[0_5px_18px_#1F1E1C22]" :aria-label="scene.camera.isOverview ? '切回3D动作视角' : '切换到2D俯视总览'" @click="toggleOverview">
        <canvas ref="mapCanvas" width="108" height="108" class="block size-[clamp(78px,23dvh,108px)]" />
        <span class="block min-h-5 border-t border-[#C6A45E]/65 px-1 text-center text-[9px] leading-5 tracking-[0.12em] text-[#815819]">{{ scene.camera.isOverview ? '返回3D' : '俯视总览' }}</span>
      </button>
    </div>

    <div class="combat-reticle" :class="{ expanded: reticleExpanded, aiming, locked: aiming && lock.visible, guarding: heldBlock }">
      <span class="reticle-glimmer" />
      <div class="reticle-expansion">
        <span v-if="aiming" class="reticle-crosshair"><i /><i /></span>
        <svg v-else class="reticle-arcs" viewBox="0 0 48 48" fill="none" stroke-width="2">
          <path v-for="(dir,i) in directions" :key="dir" d="M11 9 Q24 -1 37 9" :transform="`rotate(${i * 90} 24 24)`"
            :stroke="direction !== dir ? '#ffffff61' : heldBlock ? '#7cddff' : '#ffc856'" />
        </svg>
        <span class="reticle-label">{{ aiming ? lock.visible ? '锁定 · 可放箭' : '拉弓瞄准' : `${heldBlock ? '格挡' : '攻击'} · ${directionNames[direction]}` }}</span>
      </div>
    </div>
    <span v-if="aiming && lock.visible" class="pointer-events-none absolute h-[58px] w-[58px] -translate-x-1/2 -translate-y-1/2 rounded-sm border border-[#C83E37]/85" :style="{ left: `${lock.x}px`, top: `${lock.y}px` }" />

    <div v-for="float in floats" :key="float.id" class="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tabular-nums drop-shadow-[0_2px_2px_#1F1E1C]" :class="float.critical ? 'text-xl text-[#b37916]' : 'text-base text-slate-700'" :style="{ left: `${float.x}px`, top: `${float.y}px`, opacity: float.opacity }">
      <span v-if="float.label">{{ float.label }}</span><template v-else>{{ float.amount }}<span v-if="float.critical" class="ml-0.5 text-[9px]">破甲</span></template>
    </div>

    <div class="pointer-events-none absolute inset-x-0 top-0 h-20" :style="edgeStyle('top')" />
    <div class="pointer-events-none absolute inset-x-0 bottom-0 h-20" :style="edgeStyle('bottom')" />
    <div class="pointer-events-none absolute inset-y-0 left-0 w-20" :style="edgeStyle('left')" />
    <div class="pointer-events-none absolute inset-y-0 right-0 w-20" :style="edgeStyle('right')" />

    <div v-if="battleState.heroDown && !battleState.battleEnded" class="pointer-events-auto absolute bottom-[calc(max(1.5rem,var(--safe-area-bottom))+10vh)] left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-[#e3c27a]/75 bg-[#fffaf0]/94 p-2 text-slate-700 shadow-xl">
      <button class="min-h-12 rounded-full border border-[#d2b464] px-4 text-xs font-semibold tracking-[0.08em]" :class="timeScale === 3 ? 'bg-[#efa943] text-white' : 'bg-[#eaf3f7] text-slate-700'" @click="toggleTimeScale">{{ timeScale === 3 ? '3x 加速观战 · 恢复1x' : '3x 加速观战' }}</button>
      <button class="min-h-12 rounded-full border border-[#df9e3c] bg-gradient-to-b from-[#ffcf70] to-[#e88b28] px-4 text-xs font-bold tracking-[0.08em] text-[#684417] shadow-md" @click="scene.simulateToResult()">直接模拟结算</button>
    </div>
    <button
      v-if="siege.active && siege.heroInteractHint && !battleState.heroDown"
      class="siege-interact pointer-events-auto absolute z-20 rounded-full border border-[#df9e3c] bg-gradient-to-b from-[#ffcf70] to-[#e88b28] px-3 text-[10px] font-bold text-[#684417] shadow-lg"
      :disabled="!siege.heroInteractHint.ready"
      @click="scene.triggerHeroSiegeInteract(); refresh++"
    >{{ siege.heroInteractHint.label }} [G]{{ siege.heroInteractHint.ready ? '' : ` · ${siege.heroInteractHint.cooldown.toFixed(1)}秒` }}</button>

    <!-- 按住连击或格挡期间保留指针捕获，冷却只阻止新按下的触点。 -->
    <div v-if="!battleState.heroDown" class="action-grid pointer-events-none absolute z-20" aria-label="弧形战斗操作">
      <button v-for="action in actions" :key="action.id" class="battle-control pointer-events-auto grid touch-none place-items-center content-center"
        :data-action="action.id"
        :class="{ primary: action.id === 'light', guarding: action.id === 'block' && heldBlock, auxiliary: ['weapon', 'mount', 'overview'].includes(action.id), 'rage-ready': action.id === 'rage' && hero.rage >= 100 }"
        :disabled="action.disabled && !input.state.held[action.id]" :aria-label="action.label"
        @pointerdown="setPressed(action.id, true, $event)" @pointerup="setPressed(action.id, false, $event)" @pointercancel="setPressed(action.id, false, $event)" @lostpointercapture="pointerUp">
        <span class="control-glass" aria-hidden="true" />
        <span v-if="action.id === 'rage' && hero.rage >= 100" class="rage-orbit" aria-hidden="true"><GameIcon name="crystal" :size="14" /></span>
        <i v-if="action.mask > 0" class="control-cooldown" :style="{ background: `conic-gradient(rgba(36,62,83,.38) ${Math.min(1,action.mask) * 360}deg, transparent 0deg)` }" aria-hidden="true" />
        <svg class="control-icon fill-none stroke-current" viewBox="0 0 24 24" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="icons[action.id]"/></svg>
        <span class="control-label">{{ action.label }}<small v-if="action.id === 'rage' && hero.rage < 100">{{ Math.floor(hero.rage) }}%</small></span>
      </button>
    </div>
    <Transition name="tutorial-hint"><span v-if="tutorial && !battleState.heroDown" class="battle-tutorial">{{ hint }}</span></Transition>
  </section>
</template>

<style scoped>
/* 中央只保留顶部战况；战斗操作沿右下边缘展开。 */
.battle-center { top: calc(max(8px,var(--safe-area-top)) + var(--debug-space,0px)); }
.battle-center .kill-feed { max-width: min(230px, 100%); }
.army-comparison,
.kill-feed > div {
  border: 1px solid rgb(227 194 122 / 78%);
  border-radius: 12px;
  color: #334155;
  background: rgb(252 248 240 / 94%);
  box-shadow: 0 8px 20px rgb(67 78 99 / 16%);
}
.army-comparison { padding: 4px 9px; background: rgb(252 248 240 / 84%); }
.army-comparison > div + div { margin-top: 4px; }
.siege-hud {
  height: 22px;
  max-height: 24px;
  margin-top: 3px;
  padding: 0 5px;
  overflow: hidden;
  border-block: 1px solid rgb(209 169 90 / 50%);
  border-radius: 3px;
  color: #5e583e;
  background: rgb(255 252 241 / 69%);
  font-size: 9px;
  line-height: 20px;
  text-align: center;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.battle-announcement {
  height: 23px;
  margin: 3px auto 0;
  padding: 0 12px;
  overflow: hidden;
  border-block: 1px solid rgb(214 177 103 / 55%);
  border-radius: 3px;
  color: #795821;
  background: linear-gradient(90deg, transparent, rgb(255 251 235 / 88%) 16% 84%, transparent);
  font-size: 11px;
  line-height: 21px;
  letter-spacing: .08em;
  text-align: center;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.kill-feed > div { border-left: 3px solid #e3b75f; }
.command-panel {
  padding: 5px;
  border: 1px solid #e3c27a;
  border-radius: 16px;
  background: rgb(252 248 240 / 96%);
  box-shadow: 0 10px 24px rgb(67 78 99 / 18%);
  backdrop-filter: blur(10px);
}
.command-panel.expanded { grid-template-columns: repeat(6, minmax(44px, 1fr)); }
.command-panel button {
  border: 1px solid #d8c697;
  border-radius: 11px;
  color: #42536a;
  background: linear-gradient(180deg, #fffefa, #f1eadb);
  box-shadow: 0 2px 5px rgb(65 79 100 / 10%);
}
.command-panel button[aria-pressed="true"],
.command-panel > button:first-child[aria-expanded="true"] {
  border-color: #d89435;
  color: #fff;
  background: linear-gradient(145deg, #f4b84f, #e88b28);
}
.command-panel button:focus-visible,
.tactical-map button:focus-visible {
  outline: 2px solid #338fc2;
  outline-offset: 2px;
}
/* 军令占三行 44px，短屏将状态卡与暂停键并排。 */
.command-panel { left:max(12px,var(--safe-area-left)); top:max(32dvh,calc(max(8px,var(--safe-area-top)) + 128px)); }
.command-panel:not(.expanded) { top:36dvh; }
.command-panel.expanded { display:grid; width:clamp(280px,38vw,354px); gap:3px; }
.command-panel button { min-height:44px; font-weight:bold; }
.command-panel button:not([aria-pressed=true]) { --face:linear-gradient(#fffefa,#f1eadb); }
.lance-control {
  right:max(12px,var(--safe-area-right));
  top:calc(max(8px,var(--safe-area-top)) + clamp(78px,23dvh,108px) + 22px);
  min-height:42px;
  border:1px solid #e3c27a;
  border-radius:999px;
  color:#7a511b;
  background:rgb(252 248 240 / 94%);
  box-shadow:0 6px 16px rgb(67 78 99 / 16%);
}
.lance-cooldown { position:absolute; inset:0; transform-origin:left; background:#e9786c55; }
.weapon-quickbar {
  left:max(10px,var(--safe-area-left));
  top:calc(max(8px,var(--safe-area-top)) + 82px);
  bottom:auto;
  transform:none;
}
.weapon-slot {
  flex-shrink:0;
  min-width:44px;
  width:44px;
  height:44px;
  padding-top:7px;
  border:1px solid #e3c27a;
  border-radius:13px;
  color:#42536a;
  background:rgb(252 248 240 / 92%);
  box-shadow:0 5px 14px rgb(67 78 99 / 14%);
  font-size:9px;
}
.weapon-slot[aria-pressed=true] { border-color:#e19b38; box-shadow:inset 0 0 0 1px #f0ce8366, 0 0 12px #f0ce8355; }
.weapon-slot:disabled { color:#8390a0; background:rgb(237 241 245 / 92%); }
.action-grid {
  right:max(12px,var(--safe-area-right));
  bottom:max(12px,var(--safe-area-bottom));
  width:236px;
  height:214px;
}
.battle-control {
  position:absolute;
  isolation:isolate;
  touch-action: none;
  min-width:48px;
  width:48px;
  min-height:48px;
  height:48px;
  padding:0;
  border:1px solid rgb(183 220 237 / 92%);
  border-radius:50%;
  color:#345975;
  background:transparent;
  box-shadow:0 4px 12px rgb(56 101 127 / 19%), inset 0 1px 1px #fff;
  text-shadow:0 1px 1px rgb(255 255 255 / 75%);
  backdrop-filter:blur(5px);
  transition:scale .2s cubic-bezier(.2,1.8,.5,1),box-shadow .2s,filter .2s;
}
.control-glass {
  position:absolute;
  inset:0;
  z-index:-1;
  overflow:hidden;
  border-radius:inherit;
  background:
    radial-gradient(ellipse at 31% 17%,rgb(255 255 255 / 95%),transparent 43%),
    radial-gradient(ellipse at 66% 89%,rgb(168 225 246 / 74%),transparent 57%),
    linear-gradient(145deg,rgb(243 253 255 / 91%),rgb(126 192 223 / 76%));
  box-shadow:inset 0 2px 3px #fff,inset 0 -4px 7px rgb(65 139 175 / 22%),inset 0 0 0 3px rgb(255 255 255 / 28%);
}
.control-glass::after {
  content:"";
  position:absolute;
  inset:4px 9px 53% 7px;
  border-radius:50%;
  background:linear-gradient(180deg,rgb(255 255 255 / 95%),rgb(255 255 255 / 7%));
  transform:rotate(-22deg);
}
.battle-control[data-action="light"] { right:0; bottom:0; }
.battle-control[data-action="heavy"] { right:78px; bottom:0; }
.battle-control[data-action="block"] { right:128px; bottom:42px; }
.battle-control[data-action="dodge"] { right:102px; bottom:103px; }
.battle-control[data-action="rage"] { right:40px; bottom:111px; }
.battle-control[data-action="weapon"] { right:180px; bottom:70px; }
.battle-control[data-action="mount"] { right:156px; bottom:126px; }
.battle-control[data-action="overview"] { right:98px; bottom:164px; }
.battle-control.auxiliary {
  min-width:44px;
  width:44px;
  min-height:44px;
  height:44px;
  border-color:rgb(228 215 178 / 90%);
  color:#5d6c76;
}
.battle-control.auxiliary .control-glass { opacity:.84; }
.control-icon { position:relative; z-index:1; width:22px; height:22px; }
.control-label { position:relative; z-index:1; font-size:10px; line-height:12px; white-space:nowrap; }
.control-label small { padding-left:1px; font-size:8px; }
.auxiliary .control-icon { width:18px; height:18px; }
.auxiliary .control-label { font-size:9px; }
.control-cooldown { position:absolute; inset:1px; border-radius:inherit; pointer-events:none; }
.battle-control.primary {
  width:64px;
  height:64px;
  border-color:#f2d58b;
  color:#fffdf0;
  text-shadow:0 1px 2px #9b651a;
  box-shadow:0 4px 17px rgb(219 154 47 / 34%),0 0 11px rgb(255 224 137 / 22%),inset 0 1px 3px #fff7d6;
}
.primary .control-glass {
  background:
    radial-gradient(ellipse at 31% 15%,#fffceb,transparent 42%),
    radial-gradient(ellipse at 65% 94%,#f7da7c,transparent 50%),
    linear-gradient(145deg,#ffe9a9,#edb94d 58%,#d8902d);
  box-shadow:inset 0 3px 5px #fff4ce,inset 0 -5px 9px rgb(156 93 18 / 27%),inset 0 0 0 4px rgb(255 244 206 / 25%);
}
.primary .control-icon { width:28px; height:28px; }
.primary .control-label { font-size:11px; line-height:15px; }
.battle-control:enabled:active { scale:.86; }
.battle-control:disabled { opacity:.61; color:#718799; background:transparent; box-shadow:inset 0 1px 2px #ffffffaa; }
.battle-control:disabled .control-glass { filter:saturate(.45); }
.battle-control.guarding { border-color:#baf0ff; color:#217ba1; box-shadow:0 0 16px #7ad7ff77; }
.battle-control.rage-ready { border-color:#ffe2a0; color:#96601c; background:transparent; animation:rage-pulse 1.5s ease-in-out infinite; }
.rage-ready .control-glass { background:radial-gradient(ellipse at 30% 16%,#fff,transparent 45%),linear-gradient(145deg,#fff5d5,#f6ce76); }
.rage-orbit {
  position:absolute;
  inset:-7px;
  border:1px solid rgb(252 220 146 / 65%);
  border-radius:50%;
  color:#fff3ba;
  font-size:14px;
  line-height:9px;
  text-shadow:0 0 5px #db9b25;
  animation:rage-orbit 4s linear infinite;
}
.siege-interact {
  right:max(12px,var(--safe-area-right));
  top:calc(max(8px,var(--safe-area-top)) + clamp(78px,23dvh,108px) + 22px);
  min-height:42px;
  max-width:min(210px,29vw);
}
.combat-reticle {
  position:absolute;
  left:50%;
  top:47%;
  width:0;
  height:0;
  pointer-events:none;
  color:#fff7d8;
}
.reticle-glimmer {
  position:absolute;
  left:-2px;
  top:-2px;
  width:4px;
  height:4px;
  border-radius:50%;
  opacity:.52;
  background:#fffbed;
  box-shadow:0 0 5px 2px rgb(255 246 204 / 36%);
  transition:opacity .22s,box-shadow .22s;
}
.reticle-expansion {
  position:absolute;
  left:-28px;
  top:-28px;
  width:56px;
  height:56px;
  opacity:0;
  transform:scale(.36);
  transition:opacity .2s,transform .25s cubic-bezier(.2,1.3,.5,1);
}
.combat-reticle.expanded .reticle-expansion { opacity:1; transform:scale(1); }
.combat-reticle.expanded .reticle-glimmer { opacity:.95; }
.reticle-arcs { width:56px; height:56px; filter:drop-shadow(0 1px 2px #3c4e6766); }
.reticle-crosshair { position:absolute; inset:9px; border:1px solid rgb(255 246 207 / 70%); border-radius:50%; }
.reticle-crosshair i { position:absolute; left:50%; top:50%; width:28px; height:1px; background:currentColor; transform:translate(-50%,-50%); }
.reticle-crosshair i + i { transform:translate(-50%,-50%) rotate(90deg); }
.reticle-label {
  position:absolute;
  top:61px;
  left:50%;
  transform:translateX(-50%);
  color:#fffbed;
  font-size:10px;
  line-height:16px;
  white-space:nowrap;
  text-shadow:0 1px 3px #273c54,0 0 6px #273c5488;
}
.combat-reticle.locked { color:#ffb993; }
.combat-reticle.guarding { color:#a0e8ff; }
.battle-tutorial {
  position:absolute;
  left:50%;
  bottom:max(3px,var(--safe-area-bottom));
  max-width:calc(100vw - 290px);
  overflow:hidden;
  transform:translateX(-50%);
  padding:0 9px;
  border-radius:2px;
  border-bottom:1px solid #e3c27a77;
  color:#4d6474;
  background:rgb(255 252 242 / 66%);
  font-size:9px;
  line-height:17px;
  white-space:nowrap;
  text-overflow:ellipsis;
}
.morale-critical { animation:morale-warning .75s ease-in-out infinite alternate; }
.battle-callout-enter-active,.battle-callout-leave-active { transition:opacity .18s,transform .18s; }
.battle-callout-enter-from,.battle-callout-leave-to { opacity:0; }
.battle-callout-enter-from { transform:translateY(-4px); }
.tutorial-hint-enter-active,.tutorial-hint-leave-active { transition:opacity .35s; }
.tutorial-hint-enter-from,.tutorial-hint-leave-to { opacity:0; }
.hero-status,.tactical-map { z-index:11; }
.hero-status {
  top:max(8px,var(--safe-area-top));
  left:calc(max(12px,var(--safe-area-left)) + 54px);
  max-width:calc(30.5vw - max(12px,var(--safe-area-left)) - 58px);
  padding:4px 8px;
  border:1px solid #e3c27a;
  border-left-width:3px;
  color:#42536a;
  backdrop-filter:blur(10px);
}
.hero-status > div { margin-top:0; line-height:14px; }
.hero-status > div:not(:first-child) { color:#63748a; }
.tactical-map button {
  border-radius:16px;
  border-color:#e3c27a;
  background:rgb(252 248 240 / 96%);
  box-shadow:0 8px 20px rgb(67 78 99 / 18%);
}
.tactical-map button > span { border-color:#e3c27a; color:#815819; }
@media (max-height:430px) {
  .hero-status > div:first-child { display:none; }
  .weapon-quickbar { top:calc(max(8px,var(--safe-area-top)) + 70px); }
  .command-panel.expanded { top:calc(max(8px,var(--safe-area-top)) + 126px); }
  .tactical-map canvas { width:78px; height:78px; }
}
@media (max-width:640px) {
  .battle-center { width:min(260px,43vw); }
  .battle-center .army-comparison { padding-inline:5px; }
  .army-comparison > div:last-child { gap:5px; font-size:8px; }
  .siege-hud { font-size:8px; }
  .action-grid { right:max(8px,var(--safe-area-right)); }
  .weapon-slot { width:44px; min-width:44px; }
  .weapon-quickbar { gap:2px; }
  .battle-tutorial { max-width:calc(100vw - 270px); font-size:8px; }
}
@keyframes rage-pulse { 50% { box-shadow:0 0 19px #f4c5589c,inset 0 1px 3px #fff6d4; } }
@keyframes rage-orbit { to { transform:rotate(360deg); } }
@keyframes morale-warning { to { opacity:.35; } }
@media (prefers-reduced-motion:reduce) {
  .rage-orbit,.battle-control.rage-ready { animation:none; }
  .reticle-expansion,.battle-control { transition:none; }
}
</style>
