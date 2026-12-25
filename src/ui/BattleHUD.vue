<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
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
const announcement = computed(() => { void refresh.value; return props.scene.announcement })
const announcementTime = computed(() => { void refresh.value; return props.scene.announcementTime })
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
const hint = computed(() => props.joystickMode === 'fixed'
  ? '固定摇杆 · 右侧拖动转向 · 点击按钮出招'
  : '浮动摇杆 · 右侧拖动转向 · 点击按钮出招')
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
    { id: 'weapon', label: '换武器', mask: 0, disabled: !unit.hasBow && !unit.weaponSlots[2] },
    { id: 'rage', label: unit.rage >= 100 ? '爆发' : `战意${Math.floor(unit.rage)}%`, mask: 1 - unit.rage / 100, disabled: unit.rage < 100 || dodge > 0 },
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
  }, 50)
  mapInterval = window.setInterval(drawTacticalMap, 100)
  drawTacticalMap()
  tutorialTimer = window.setTimeout(() => { tutorial.value = false }, 3200)
})

watch(() => props.sensitivity, (value) => { props.input.cameraSensitivity = value }, { immediate: true })
watch(() => props.joystickMode, (value) => { props.input.joystickMode = value })

onBeforeUnmount(() => {
  window.clearInterval(interval)
  window.clearInterval(mapInterval)
  window.clearTimeout(tutorialTimer)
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
    <button v-if="lanceReady && !battleState.heroDown" class="lance-control pointer-events-auto absolute z-20 overflow-hidden px-3 text-xs font-bold"
      :aria-pressed="hero.couchedLance" :disabled="hero.couchedCooldown > 0 || hero.attackTime > 0 || hero.blocking || hero.stagger > 0 || hero.dodgeTime > 0" @click="scene.couchLance()">
      {{ hero.couchedLance ? '⚔ 已架枪' : '⚔ 架枪冲刺' }}
      <span v-if="hero.couchedCooldown > 0" class="relative z-10 ml-1">{{ hero.couchedCooldown.toFixed(1) }}s 重整</span>
      <i v-if="hero.couchedCooldown > 0" class="lance-cooldown" :style="{ transform: `scaleX(${hero.couchedCooldown / 3.5})` }" />
    </button>
    <div v-if="!battleState.heroDown" class="weapon-quickbar pointer-events-auto absolute z-20 flex -translate-x-1/2 gap-1">
      <button v-for="{ slot, index } in weaponSlots" :key="index" class="weapon-slot relative flex min-w-12 flex-col items-center justify-center px-1 text-[9px]"
        :aria-pressed="hero.activeWeaponSlot === index" :disabled="!slot || (slot.weapon === 'shield' && hero.shieldBroken)" :title="slot?.name"
        @click="scene.selectWeaponSlot(index)">
        <span class="absolute left-1 top-0 text-[8px] text-[#895f20]">{{ index + 1 }}</span>
        <span class="max-w-full truncate">{{ slot?.weapon === 'shield' && hero.shieldBroken ? '破盾' : slot?.name ?? '空槽' }}</span>
        <span v-if="slot?.weapon === 'bow'" class="text-[#895f20]">{{ slot.ammo ?? 0 }}/{{ slot.maxAmmo ?? 0 }}箭</span>
      </button>
    </div>
    <!-- 三排军令不侵入下方固定摇杆，展开后原位收起。 -->
    <aside v-if="scene.combat.battleType !== 'tournament'" class="command-panel pointer-events-auto absolute z-20 text-[11px]" :class="{ expanded: commandOpen }" aria-label="兵团战术指挥">
      <button :aria-expanded="commandOpen" @click="commandOpen = !commandOpen">⚑ 号令<br v-if="commandOpen" />{{ commandOpen ? '收起' : '' }}</button>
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

    <section v-if="siege.active" class="siege-hud pointer-events-none mt-1 border border-[#C6A45E]/75 px-2 py-1 text-[9px] shadow-md" aria-label="攻城状态">
      <div class="mb-1 flex items-center justify-between gap-2 font-bold text-[#a66c1d]">
        <span>{{ siege.mode === 'siege_attack' ? '攻城战' : '守城战' }}</span>
        <span>攻械 {{ siege.attackerEnginesAlive }} · 守械 {{ siege.defenderEnginesAlive }}</span>
      </div>
      <div class="grid grid-cols-2 gap-x-2 gap-y-1">
        <div v-for="gate in [
          { label: '外门', hp: siege.outerGateHp, maxHp: siege.outerGateMaxHp },
          { label: '内门', hp: siege.innerGateHp, maxHp: siege.innerGateMaxHp },
        ]" :key="gate.label" class="flex items-center gap-1">
          <span class="w-7 shrink-0">{{ gate.hp <= 0 ? `${gate.label}已破` : gate.label }}</span>
          <span class="h-1 min-w-0 flex-1 bg-white/15"><i class="block h-full bg-[#C83E37]" :style="{ width: `${gate.maxHp > 0 ? Math.max(0, gate.hp / gate.maxHp * 100) : 0}%` }" /></span>
          <b class="shrink-0 tabular-nums">{{ Math.max(0, Math.ceil(gate.hp)) }}</b>
        </div>
      </div>
      <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-600">
        <span>冲车 {{ siege.ramDeployed ? `${Math.round(siege.ramProgress * 100)}% · ${Math.ceil(siege.ramHp)}/${siege.ramMaxHp}` : '未部署' }}</span>
        <span v-for="tower in siege.towers" :key="tower.side">{{ tower.side === 'left' ? '左塔' : '右塔' }} {{ tower.docked ? '就位' : `${Math.round(tower.progress * 100)}%` }}</span>
        <span>左缺口 {{ siege.breaches.left ? '已破' : '完整' }}</span>
        <span>右缺口 {{ siege.breaches.right ? '已破' : '完整' }}</span>
      </div>
    </section>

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

    <div class="pointer-events-none absolute left-1/2 top-[47%] grid -translate-x-1/2 -translate-y-1/2 place-items-center">
      <div class="relative grid h-10 w-10 place-items-center" :class="aiming && lock.visible ? 'text-[#C83E37]' : 'text-slate-600'">
        <span class="absolute h-[1px] w-7 bg-current" /><span class="absolute h-7 w-[1px] bg-current" /><span class="h-1.5 w-1.5 rounded-full border border-current" />
        <!-- 准星弧标只读输入，不抢占滑动视角的触点。 -->
        <svg v-if="!aiming" class="absolute size-14 drop-shadow-md" viewBox="0 0 48 48" fill="none" stroke-width="3">
          <path v-for="(dir,i) in directions" :key="dir" d="M11 9 Q24 -1 37 9" :transform="`rotate(${i * 90} 24 24)`"
            :stroke="direction !== dir ? '#ffffff61' : heldBlock ? '#7cddff' : '#ffc856'" />
        </svg>
        <span v-if="!aiming" class="absolute top-12 whitespace-nowrap rounded-md border border-[#e3c27a] bg-[#fffaf0]/95 px-1 text-[10px] text-slate-700 shadow">{{ heldBlock ? '格挡' : '攻击' }} · {{ directionNames[direction] }}</span>
      </div>
      <span v-if="aiming" class="mt-1 text-[10px] tracking-[.2em]" :class="lock.visible ? 'text-[#C83E37]' : 'text-slate-600'">{{ lock.visible ? '锁定目标 · 可放箭' : '拉弓瞄准' }}</span>
    </div>
    <span v-if="aiming && lock.visible" class="pointer-events-none absolute h-[58px] w-[58px] -translate-x-1/2 -translate-y-1/2 rounded-sm border border-[#C83E37]/85" :style="{ left: `${lock.x}px`, top: `${lock.y}px` }" />

    <Transition name="battle-callout">
      <div v-if="announcement && announcementTime > 0" class="pointer-events-none absolute left-1/2 top-[60%] w-[min(32vw,320px)] -translate-x-1/2 rounded-xl border border-[#e3c27a]/70 bg-[#fffaf0]/94 px-2 py-1 text-center text-xs text-slate-700 shadow-lg">{{ announcement }}</div>
    </Transition>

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
      class="pointer-events-auto absolute right-[max(12px,var(--safe-area-right))] z-20 min-h-12 rounded-full border border-[#df9e3c] bg-gradient-to-b from-[#ffcf70] to-[#e88b28] px-4 text-xs font-bold text-[#684417] shadow-lg"
      :style="{ bottom: `calc(max(12px,var(--safe-area-bottom)) + clamp(50px,12dvh,54px) + 8px)` }"
      :disabled="!siege.heroInteractHint.ready"
      @click="scene.triggerHeroSiegeInteract(); refresh++"
    >{{ siege.heroInteractHint.label }} [G]{{ siege.heroInteractHint.ready ? '' : ` · ${siege.heroInteractHint.cooldown.toFixed(1)}秒` }}</button>

    <!-- 按住连击或格挡期间保留指针捕获，冷却只阻止新按下的触点。 -->
    <div v-if="!battleState.heroDown" class="action-grid pointer-events-none absolute z-20 grid grid-cols-4 gap-1.5">
      <button v-for="action in actions" :key="action.id" class="battle-control pointer-events-auto relative grid touch-none place-items-center content-center overflow-hidden active:scale-90"
        :class="{ primary: action.id === 'light' || (action.id === 'block' && heldBlock), 'rage-ready': action.id === 'rage' && hero.rage >= 100 }"
        :disabled="action.disabled && !input.state.held[action.id]" :aria-label="action.label"
        @pointerdown="setPressed(action.id, true, $event)" @pointerup="setPressed(action.id, false, $event)" @pointercancel="setPressed(action.id, false, $event)" @lostpointercapture="pointerUp">
        <svg class="size-6 fill-none stroke-current" viewBox="0 0 24 24" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="icons[action.id]"/></svg>
        <i v-if="action.mask > 0" class="absolute inset-x-0 top-0 border-b border-[#ffe19d99] bg-black/60" :style="{ height: `${Math.min(1,action.mask) * 100}%` }"/>
        <span class="relative text-[11px] leading-4">{{ action.label }}</span>
      </button>
    </div>
    <span v-if="tutorial && !battleState.heroDown" class="pointer-events-none absolute bottom-[calc(max(12px,var(--safe-area-bottom))+54px)] left-[45%] w-[min(34vw,310px)] -translate-x-1/2 rounded-xl border border-[#e3c27a] bg-[#fffaf0]/95 px-2 py-1 text-center text-[10px] text-slate-700 shadow">{{ hint }}<br />按住轻击、重击或格挡向四方滑动 · 数字键 1–4 换装</span>
  </section>
</template>

<style scoped>
/* 右上战术地图和两排技能键独立锚定安全区。 */
.battle-center { top: calc(max(8px,var(--safe-area-top)) + var(--debug-space,0px)); }
.battle-center.command-open {
  left: calc(50% + clamp(36px, 9vw, 76px));
  width: min(250px, 32vw);
}
.battle-center .kill-feed { max-width: min(230px, 100%); }
.army-comparison,
.siege-hud,
.kill-feed > div {
  border: 1px solid rgb(227 194 122 / 78%);
  border-radius: 12px;
  color: #334155;
  background: rgb(252 248 240 / 94%);
  box-shadow: 0 8px 20px rgb(67 78 99 / 16%);
}
.army-comparison { padding: 6px 9px; }
.siege-hud {
  color: #42536a;
  border-color: rgb(227 194 122 / 78%);
  border-radius: 12px;
  background: rgb(252 248 240 / 94%);
  box-shadow: 0 8px 20px rgb(67 78 99 / 16%);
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
.command-panel { left:max(12px,var(--safe-area-left)); top:max(20dvh,calc(max(8px,var(--safe-area-top)) + 90px)); }
.command-panel:not(.expanded) { top:36dvh; }
.command-panel.expanded { display:grid; width:clamp(280px,38vw,354px); gap:3px; }
.command-panel button { min-height:44px; font-weight:bold; }
.command-panel button:not([aria-pressed=true]) { --face:linear-gradient(#fffefa,#f1eadb); }
.lance-control {
  right:max(12px,var(--safe-area-right));
  top:calc(max(8px,var(--safe-area-top)) + clamp(78px,23dvh,108px) + 30px);
  min-height:42px;
  border:1px solid #e3c27a;
  border-radius:999px;
  color:#7a511b;
  background:rgb(252 248 240 / 94%);
  box-shadow:0 6px 16px rgb(67 78 99 / 16%);
}
.lance-cooldown { position:absolute; inset:0; transform-origin:left; background:#e9786c55; }
.weapon-quickbar { left:45%; bottom:max(12px,var(--safe-area-bottom)); }
.weapon-slot {
  height:48px;
  width:clamp(48px,7.7vw,76px);
  padding-top:9px;
  border:1px solid #e3c27a;
  border-radius:13px;
  color:#42536a;
  background:rgb(252 248 240 / 92%);
  box-shadow:0 5px 14px rgb(67 78 99 / 14%);
  font-size:10px;
}
.weapon-slot[aria-pressed=true] { border-color:#e19b38; box-shadow:inset 0 0 0 1px #f0ce8366, 0 0 12px #f0ce8355; }
.weapon-slot:disabled { color:#8390a0; background:rgb(237 241 245 / 92%); }
.action-grid { right: max(12px,var(--safe-area-right)); bottom: max(12px,var(--safe-area-bottom)); }
.battle-control {
  touch-action: none;
  width: clamp(48px,7vw,60px);
  height: clamp(48px,7vw,60px);
  border:1px solid #e3c27a;
  border-radius:50%;
  color:#4b5d74;
  background:linear-gradient(145deg,rgb(255 255 255 / 96%),rgb(238 247 252 / 94%));
  box-shadow:0 6px 16px rgb(67 78 99 / 18%), inset 0 1px 2px #fff;
  backdrop-filter:blur(8px);
}
.battle-control.primary {
  border-color:#efb34d;
  color:#fff;
  background:linear-gradient(145deg,#ffc761,#e88b28);
}
.battle-control:enabled:active { scale: .9; }
.battle-control:disabled { opacity:.72; color:#8592a1; background:linear-gradient(145deg,#f2f5f7,#e2e9ee); }
.battle-control.rage-ready { border-color:#f0b94f; color:#a65a16; background:linear-gradient(145deg,#fff6d2,#ffd27d); animation:rage-pulse 1.1s ease-in-out infinite; }
.morale-critical { animation:morale-warning .75s ease-in-out infinite alternate; }
.battle-callout-enter-active,.battle-callout-leave-active { transition:opacity .14s; }
.battle-callout-enter-from,.battle-callout-leave-to { opacity:0; }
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
  .command-panel { top:calc(max(8px,var(--safe-area-top)) + 68px); }
}
@media (max-width:640px) {
  .battle-center.command-open {
    top:max(170px,calc(max(8px,var(--safe-area-top)) + 154px));
    left:50%;
    width:min(310px,calc(100vw - 30px));
  }
}
@keyframes rage-pulse { 50% { box-shadow:0 0 22px rgba(217,164,65,.8); } }
@keyframes morale-warning { to { opacity:.35; } }
</style>
