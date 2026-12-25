<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { BattleScene } from '../battle/BattleScene'
import type { DamageFloat, HitDirection } from '../battle/BattleVFX'
import type { InputAction, InputManager } from '../engine/InputManager'

const props = defineProps<{
  input: InputManager
  scene: BattleScene
  sensitivity: number
  joystickMode: 'fixed' | 'floating'
}>()
const refresh = ref(0)
const tutorial = ref(true)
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
    { id: 'weapon', label: bow ? '弓箭' : unit.weapon === 'spear' ? '长枪' : '单手剑', mask: 0, disabled: !unit.hasBow },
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
  context.fillStyle = '#173F3A'
  context.fillRect(0, 0, size, size)
  context.fillStyle = '#6E795E'
  context.fillRect(mapX(-5.5), inset, 11 / 160 * fieldSize, fieldSize)
  context.strokeStyle = '#C6A45E'
  context.lineWidth = 1.5
  context.strokeRect(inset + 0.75, inset + 0.75, fieldSize - 1.5, fieldSize - 1.5)

  for (let index = 0; index < battleState.value.unitPositions.length; index++) {
    const unit = battleState.value.unitPositions[index]!
    if (unit.hp <= 0 || index === 0) continue
    context.beginPath()
    context.fillStyle = unit.team === 'ally' ? '#C83E37' : '#2B4C7E'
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
  context.fillStyle = '#E2B75F'
  context.fill()
  context.restore()

  if (props.scene.camera.isOverview) {
    context.fillStyle = '#E2B75F'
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
  <section class="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none text-[#F5EFE2]" aria-label="战场状态界面">
    <div data-joystick-zone class="pointer-events-auto absolute bottom-[var(--safe-area-bottom)] left-0 h-[78%] w-[46%] touch-none" aria-label="移动摇杆" />
    <div data-camera-zone class="pointer-events-auto absolute bottom-[var(--safe-area-bottom)] left-[46%] right-0 top-[18%] touch-none" aria-label="拖动旋转或平移视角" />

    <div
      v-if="joystickMode === 'fixed' || joystick.active"
      class="pointer-events-none absolute z-10 grid h-[120px] w-[120px] place-items-center rounded-full border-2 border-[#D9A441]/75 bg-[#1F1E1C]/30 shadow-[0_0_26px_#1F1E1C55] transition-opacity"
      :style="{ left: `${joystick.baseX - 60}px`, top: `${joystick.baseY - 60}px`, opacity: joystick.active ? 1 : 0.24 }"
    >
      <span class="grid h-14 w-14 place-items-center rounded-full border border-[#F5EFE2]/75 bg-[#D9A441]/45 shadow-lg" :style="{ transform: `translate(${joystick.offsetX}px, ${joystick.offsetY}px)` }">
        <span class="h-2 w-2 rounded-full bg-[#F5EFE2]" />
      </span>
    </div>

    <!-- 状态栏与左上暂停入口分行，横屏短视口也不占用摇杆触点。 -->
    <header class="hero-status pointer-events-none absolute left-[max(0.75rem,var(--safe-area-left))] top-[calc(max(.5rem,var(--safe-area-top))+56px)] w-[min(192px,24vw)] rounded-sm border-l-[3px] border-[#D9A441] bg-[#1F1E1C]/72 px-3 py-2 shadow-lg">
      <div class="flex items-baseline justify-between gap-2"><span class="text-sm font-semibold tracking-[0.18em]">先锋将领</span><span class="text-[10px] text-[#D9A441]">{{ mounted ? '马上突击' : '步战前线' }}</span></div>
      <div class="mt-1.5 flex items-center gap-2 text-[10px] text-[#F5EFE2]/75"><span class="w-8">气血</span><div class="h-1.5 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#C83E37] transition-[width]" :style="{ width: `${Math.max(0, hero.hp / hero.maxHp * 100)}%` }" /></div><span>{{ Math.max(0, Math.ceil(hero.hp)) }}</span></div>
      <div class="mt-1 flex items-center gap-2 text-[10px] text-[#F5EFE2]/75"><span class="w-8">体力</span><div class="h-1.5 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#7FA67C]" :style="{ width: `${hero.stamina}%` }" /></div><span>{{ Math.floor(hero.stamina) }}</span></div>
      <div class="mt-1 flex items-center gap-2 text-[10px] text-[#F5EFE2]/75"><span class="w-8">战意</span><div class="h-1.5 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#D9A441] transition-[width]" :style="{ width: `${hero.rage}%` }" /></div><span class="text-[#D9A441]">{{ Math.floor(hero.rage) }}</span></div>
    </header>

    <!-- 播报在兵力条下按文档流排布，调试栏出现时整组下移。 -->
    <div class="battle-center pointer-events-none absolute left-1/2 z-[11] w-[min(310px,39vw)] -translate-x-1/2">
    <section class="army-comparison gilt-bar px-2 py-1" aria-label="敌我兵力与士气">
      <div class="flex items-center justify-between gap-2 text-[11px] font-semibold tabular-nums">
        <span class="text-[#F5EFE2]">我军 {{ battleState.playerAlive }}<i v-if="battleState.playerReinforcements > 0" class="ml-1 not-italic text-[#D9A441]">+援</i></span>
        <span class="text-[9px] tracking-[0.16em] text-[#D9A441]">{{ streakLabel || '兵力 · 士气' }}</span>
        <span class="text-[#F5EFE2]">敌军 {{ battleState.enemyAlive }}<i v-if="battleState.enemyReinforcements > 0" class="ml-1 not-italic text-[#D9A441]">+援</i></span>
      </div>
      <div class="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-[#F5EFE2]/15">
        <i class="h-full bg-[#C83E37] transition-[width]" :style="{ width: `${playerRatio}%` }" />
        <i class="h-full bg-[#2B4C7E] transition-[width]" :style="{ width: `${100 - playerRatio}%` }" />
      </div>
      <div class="mt-1.5 grid grid-cols-2 gap-3 text-[9px] tabular-nums">
        <div class="flex items-center gap-1.5"><span class="text-[#E6B5A6]">我军士气</span><div class="h-1 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#C83E37]" :class="battleState.playerMorale < 20 ? 'morale-critical' : ''" :style="{ width: `${Math.min(100, battleState.playerMorale)}%` }" /></div><span>{{ Math.round(battleState.playerMorale) }}</span></div>
        <div class="flex items-center gap-1.5"><span class="text-[#AFC0D9]">敌军士气</span><div class="h-1 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#2B4C7E]" :class="battleState.enemyMorale < 20 ? 'morale-critical' : ''" :style="{ width: `${battleState.enemyMorale}%` }" /></div><span>{{ Math.round(battleState.enemyMorale) }}</span></div>
      </div>
    </section>

    <div class="kill-feed mx-auto mt-1 flex max-w-[230px] flex-col gap-0.5" aria-live="polite">
      <div v-for="item in visibleFeed" :key="item.id" class="truncate border-l-2 border-[#e7be74] bg-[#17191dc2] px-2 text-center text-[11px] leading-[18px]" :style="{ opacity: Math.min(1, (item.expiresAt - Date.now()) / 500) }">
        <span class="text-[#f2ce84]">{{ item.attackerName }}</span>　斩　{{ item.targetName }}
      </div>
    </div>
    </div>
    <div class="tactical-map pointer-events-auto absolute right-[max(0.75rem,var(--safe-area-right))] top-[max(0.5rem,var(--safe-area-top))]">
      <button class="block overflow-hidden rounded-sm border border-[#C6A45E] bg-[#173F3A] shadow-[0_5px_18px_#1F1E1C66]" :aria-label="scene.camera.isOverview ? '切回3D动作视角' : '切换到2D俯视总览'" @click="toggleOverview">
        <canvas ref="mapCanvas" width="108" height="108" class="block size-[clamp(78px,23dvh,108px)]" />
        <span class="block min-h-5 border-t border-[#C6A45E]/65 px-1 text-center text-[9px] leading-5 tracking-[0.12em] text-[#E2B75F]">{{ scene.camera.isOverview ? '返回3D' : '俯视总览' }}</span>
      </button>
    </div>

    <div class="pointer-events-none absolute left-1/2 top-[47%] grid -translate-x-1/2 -translate-y-1/2 place-items-center">
      <div class="relative grid h-10 w-10 place-items-center" :class="aiming && lock.visible ? 'text-[#C83E37]' : 'text-[#F5EFE2]'">
        <span class="absolute h-[1px] w-7 bg-current" /><span class="absolute h-7 w-[1px] bg-current" /><span class="h-1.5 w-1.5 rounded-full border border-current" />
      </div>
      <span v-if="aiming" class="mt-1 text-[10px] tracking-[.2em]" :class="lock.visible ? 'text-[#C83E37]' : 'text-[#F5EFE2]'">{{ lock.visible ? '锁定目标 · 可放箭' : '拉弓瞄准' }}</span>
    </div>
    <span v-if="aiming && lock.visible" class="pointer-events-none absolute h-[58px] w-[58px] -translate-x-1/2 -translate-y-1/2 rounded-sm border border-[#C83E37]/85" :style="{ left: `${lock.x}px`, top: `${lock.y}px` }" />

    <Transition name="battle-callout">
      <div v-if="announcement && announcementTime > 0" class="pointer-events-none absolute left-1/2 top-[56%] w-[min(32vw,320px)] -translate-x-1/2 rounded border-y border-[#D9A441]/70 bg-[#1F1E1C]/65 px-2 py-1 text-center text-xs text-[#F5EFE2]">{{ announcement }}</div>
    </Transition>

    <div v-for="float in floats" :key="float.id" class="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tabular-nums drop-shadow-[0_2px_2px_#1F1E1C]" :class="float.critical ? 'text-xl text-[#D9A441]' : 'text-base text-[#F5EFE2]'" :style="{ left: `${float.x}px`, top: `${float.y}px`, opacity: float.opacity }">
      <span v-if="float.label">{{ float.label }}</span><template v-else>{{ float.amount }}<span v-if="float.critical" class="ml-0.5 text-[9px]">破甲</span></template>
    </div>

    <div class="pointer-events-none absolute inset-x-0 top-0 h-20" :style="edgeStyle('top')" />
    <div class="pointer-events-none absolute inset-x-0 bottom-0 h-20" :style="edgeStyle('bottom')" />
    <div class="pointer-events-none absolute inset-y-0 left-0 w-20" :style="edgeStyle('left')" />
    <div class="pointer-events-none absolute inset-y-0 right-0 w-20" :style="edgeStyle('right')" />

    <div v-if="battleState.heroDown && !battleState.battleEnded" class="pointer-events-auto absolute bottom-[calc(max(1.5rem,var(--safe-area-bottom))+10vh)] left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-sm border border-[#D9A441]/75 bg-[#1F1E1C]/82 p-2 shadow-xl">
      <button class="min-h-12 rounded-sm border border-[#9C7639] px-4 text-xs font-semibold tracking-[0.08em]" :class="timeScale === 3 ? 'bg-[#9C7639] text-[#FFF4D6]' : 'bg-[#2B3029] text-[#F5EFE2]'" @click="toggleTimeScale">{{ timeScale === 3 ? '3x 加速观战 · 恢复1x' : '3x 加速观战' }}</button>
      <button class="min-h-12 rounded-sm bg-[#C83E37] px-4 text-xs font-bold tracking-[0.08em] text-[#FFF4D6] shadow-md" @click="scene.simulateToResult()">直接模拟结算</button>
    </div>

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
    <span v-if="tutorial && !battleState.heroDown" class="pointer-events-none absolute bottom-[max(1rem,var(--safe-area-bottom))] left-[43%] w-[min(30vw,310px)] -translate-x-1/2 bg-[#16191bbd] px-2 py-1 text-center text-[10px]">{{ hint }}<br />WASD 移动 · 空格防御 · Shift 闪避 · R 换武器</span>
  </section>
</template>

<style scoped>
/* 右上战术地图和两排技能键独立锚定安全区。 */
.battle-center { top: calc(max(8px,var(--safe-area-top)) + var(--debug-space,0px)); }
.action-grid { right: max(12px,var(--safe-area-right)); bottom: max(12px,var(--safe-area-bottom)); }
.battle-control { touch-action: none; width: clamp(48px,7vw,68px); height: clamp(50px,15dvh,68px); color: #ffe1a7; border-radius: 22%; }
.battle-control:enabled:active { scale: .9; }
.battle-control:disabled { opacity: .77; }
.battle-control.rage-ready { border-color:#ffe3a3; color:#ffe3a3; background:#915b17; animation:rage-pulse 1.1s ease-in-out infinite; }
.morale-critical { animation:morale-warning .75s ease-in-out infinite alternate; }
.battle-callout-enter-active,.battle-callout-leave-active { transition:opacity .14s; }
.battle-callout-enter-from,.battle-callout-leave-to { opacity:0; }
.hero-status,.tactical-map { z-index:11; }
@keyframes rage-pulse { 50% { box-shadow:0 0 22px rgba(217,164,65,.8); } }
@keyframes morale-warning { to { opacity:.35; } }
</style>
