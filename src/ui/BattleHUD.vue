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
const changed = defineEmits<{ toast: [message: string] }>()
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

const battleState = computed(() => { void refresh.value; return props.scene.getBattleHudState() })
const hero = computed(() => { void refresh.value; return props.scene.getHudSnapshot() })
const weapon = computed(() => { void refresh.value; return props.scene.getHudSnapshot().weapon })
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
  return props.input.joystickVisual
})
const hint = computed(() => props.joystickMode === 'fixed'
  ? '固定摇杆 · 右侧拖动转向 · 点击按钮出招'
  : '浮动摇杆 · 右侧拖动转向 · 点击按钮出招')
const heldBlock = computed(() => {
  void refresh.value
  return props.input.state.held.block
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
    <header class="hero-status pointer-events-none absolute left-[max(0.75rem,var(--safe-area-left))] top-[calc(max(.5rem,var(--safe-area-top))+4.8rem)] w-[min(230px,34vw)] rounded-sm border-l-[3px] border-[#D9A441] bg-[#1F1E1C]/72 px-3 py-2 shadow-lg">
      <div class="flex items-baseline justify-between gap-2"><span class="text-sm font-semibold tracking-[0.18em]">先锋将领</span><span class="text-[10px] text-[#D9A441]">{{ mounted ? '马上突击' : '步战前线' }}</span></div>
      <div class="mt-1.5 flex items-center gap-2 text-[10px] text-[#F5EFE2]/75"><span class="w-8">气血</span><div class="h-1.5 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#C83E37] transition-[width]" :style="{ width: `${Math.max(0, hero.hp / hero.maxHp * 100)}%` }" /></div><span>{{ Math.max(0, Math.ceil(hero.hp)) }}</span></div>
      <div class="mt-1 flex items-center gap-2 text-[10px] text-[#F5EFE2]/75"><span class="w-8">体力</span><div class="h-1.5 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#7FA67C]" :style="{ width: `${hero.stamina}%` }" /></div><span>{{ Math.floor(hero.stamina) }}</span></div>
      <div class="mt-1 flex items-center gap-2 text-[10px] text-[#F5EFE2]/75"><span class="w-8">战意</span><div class="h-1.5 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#D9A441] transition-[width]" :style="{ width: `${hero.rage}%` }" /></div><span class="text-[#D9A441]">{{ Math.floor(hero.rage) }}</span></div>
    </header>

    <section class="army-comparison pointer-events-none absolute left-1/2 top-[max(0.5rem,var(--safe-area-top))] w-[min(340px,calc(100vw-250px))] -translate-x-1/2 rounded-sm border border-[#D9A441]/55 bg-[#1F1E1C]/78 px-3 py-2 shadow-lg" aria-label="敌我兵力与士气">
      <div class="flex items-center justify-between gap-2 text-[11px] font-semibold tabular-nums">
        <span class="text-[#F5EFE2]">我军 {{ battleState.playerAlive }}<i v-if="battleState.playerReinforcements > 0" class="ml-1 not-italic text-[#D9A441]">+援</i></span>
        <span class="text-[9px] tracking-[0.16em] text-[#D9A441]">兵力 · 士气</span>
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

    <Transition name="streak-callout">
      <div v-if="streakLabel" class="pointer-events-none absolute left-1/2 top-[calc(max(0.5rem,var(--safe-area-top))+4.25rem)] -translate-x-1/2 rounded-sm border-y border-[#D9A441]/75 bg-[#1F1E1C]/75 px-4 py-1 text-[11px] font-bold tracking-[0.2em] text-[#E2B75F] shadow-lg">连斩 · {{ streakLabel }}</div>
    </Transition>

    <div class="tactical-map pointer-events-auto absolute right-[max(0.75rem,var(--safe-area-right))] top-[max(0.5rem,var(--safe-area-top))]">
      <button class="block overflow-hidden rounded-sm border border-[#C6A45E] bg-[#173F3A] shadow-[0_5px_18px_#1F1E1C66]" :aria-label="scene.camera.isOverview ? '切回3D动作视角' : '切换到2D俯视总览'" @click="toggleOverview">
        <canvas ref="mapCanvas" width="108" height="108" class="block h-[108px] w-[108px] max-[700px]:h-[92px] max-[700px]:w-[92px]" />
        <span class="block min-h-5 border-t border-[#C6A45E]/65 px-1 text-center text-[9px] leading-5 tracking-[0.12em] text-[#E2B75F]">{{ scene.camera.isOverview ? '返回3D' : '俯视总览' }}</span>
      </button>
    </div>

    <div class="kill-feed pointer-events-none absolute left-1/2 top-[calc(max(0.5rem,var(--safe-area-top))+4.8rem)] flex w-[min(220px,34vw)] -translate-x-1/2 flex-col gap-1">
      <div v-for="item in visibleFeed" :key="item.id" class="rounded-sm border-l-2 border-[#D9A441] bg-[#1F1E1C]/76 px-2 py-1 text-right text-[10px] shadow-md" :style="{ opacity: Math.min(1, (item.expiresAt - Date.now()) / 500) }">
        <span class="text-[#E2B75F]">{{ item.attackerName }}</span><span class="px-1 text-[#F5EFE2]/60">斩</span><span>{{ item.targetName }}</span>
      </div>
    </div>

    <div class="pointer-events-none absolute left-1/2 top-[42%] grid -translate-x-1/2 -translate-y-1/2 place-items-center">
      <div class="relative grid h-10 w-10 place-items-center" :class="aiming && lock.visible ? 'text-[#C83E37]' : 'text-[#F5EFE2]'">
        <span class="absolute h-[1px] w-7 bg-current" /><span class="absolute h-7 w-[1px] bg-current" /><span class="h-1.5 w-1.5 rounded-full border border-current" />
      </div>
      <span v-if="aiming" class="mt-1 text-[10px] tracking-[.2em]" :class="lock.visible ? 'text-[#C83E37]' : 'text-[#F5EFE2]'">{{ lock.visible ? '锁定目标 · 可放箭' : '拉弓瞄准' }}</span>
    </div>
    <span v-if="aiming && lock.visible" class="pointer-events-none absolute h-[58px] w-[58px] -translate-x-1/2 -translate-y-1/2 rounded-sm border border-[#C83E37]/85" :style="{ left: `${lock.x}px`, top: `${lock.y}px` }" />

    <Transition name="battle-callout">
      <div v-if="announcement && announcementTime > 0" class="pointer-events-none absolute left-1/2 top-[24%] -translate-x-1/2 rounded border-y border-[#D9A441]/70 bg-[#1F1E1C]/65 px-5 py-2 text-sm tracking-[.35em] text-[#F5EFE2]">{{ announcement }}</div>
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

    <div v-if="!battleState.heroDown" class="pointer-events-none absolute bottom-[max(1rem,var(--safe-area-bottom))] right-[max(1rem,var(--safe-area-right))] h-[194px] w-[min(310px,52vw)]">
      <button class="battle-control absolute bottom-0 right-0 h-[72px] w-[72px] border-[#D9A441] bg-[#C83E37]/95 text-base font-bold shadow-[0_0_22px_#D9A44155]" aria-label="轻击，按住连续攻击" @pointerdown="setPressed('light', true, $event)" @pointerup="setPressed('light', false, $event)" @pointercancel="setPressed('light', false, $event)" @lostpointercapture="pointerUp">轻击</button>
      <button class="battle-control absolute top-[58px] right-0 w-[54px]" aria-label="重击破防" @pointerdown="setPressed('heavy', true, $event)" @pointerup="setPressed('heavy', false, $event)" @pointercancel="setPressed('heavy', false, $event)" @lostpointercapture="pointerUp">重击</button>
      <button class="battle-control absolute top-[58px] right-[64px] w-[54px]" :class="heldBlock ? 'border-[#D9A441] text-[#D9A441]' : ''" aria-label="按住防御" @pointerdown="setPressed('block', true, $event)" @pointerup="setPressed('block', false, $event)" @pointercancel="setPressed('block', false, $event)" @lostpointercapture="pointerUp">防</button>
      <button class="battle-control absolute top-[58px] right-[128px] w-[58px]" aria-label="闪避或冲锋突围" @pointerdown="setPressed('dodge', true, $event)" @pointerup="setPressed('dodge', false, $event)" @pointercancel="setPressed('dodge', false, $event)" @lostpointercapture="pointerUp">{{ mounted ? '冲锋' : '闪避' }}</button>
      <button class="battle-control absolute top-0 right-0 w-12" :class="hero.rage >= 100 ? 'rage-ready' : ''" aria-label="战意爆发" @pointerdown="setPressed('rage', true, $event)" @pointerup="setPressed('rage', false, $event)" @pointercancel="setPressed('rage', false, $event)" @lostpointercapture="pointerUp">战意</button>
      <button class="battle-control absolute top-0 right-[58px] w-16" aria-label="切换刀枪弓" @pointerdown="setPressed('weapon', true, $event)" @pointerup="setPressed('weapon', false, $event)" @pointercancel="setPressed('weapon', false, $event)" @lostpointercapture="pointerUp">{{ weapon === 'dao' ? '单手刀' : weapon === 'spear' ? '长枪' : '弓箭' }}</button>
      <button class="battle-control absolute top-0 right-[132px] w-14" aria-label="上下马" @pointerdown="setPressed('mount', true, $event)" @pointerup="setPressed('mount', false, $event)" @pointercancel="setPressed('mount', false, $event)" @lostpointercapture="pointerUp">{{ mounted ? '下马' : '上马' }}</button>
      <button class="battle-control absolute top-0 right-[198px] w-14" aria-label="切换战场视角" @pointerdown="setPressed('overview', true, $event)" @pointerup="setPressed('overview', false, $event)" @pointercancel="setPressed('overview', false, $event)" @lostpointercapture="pointerUp">3D / 2D</button>
    </div>

    <span v-if="tutorial && !battleState.heroDown" class="pointer-events-none absolute bottom-[max(1.1rem,var(--safe-area-bottom))] left-1/2 max-w-[70vw] -translate-x-1/2 rounded-full border border-[#D9A441]/40 bg-[#1F1E1C]/55 px-4 py-2 text-center text-[10px] tracking-[.08em] text-[#F5EFE2]/90 max-md:bottom-[calc(max(1.1rem,var(--safe-area-bottom))+50px)]">{{ hint }} · WASD 移动 · 空格防御 · Shift 闪避 · R 切换武器</span>
  </section>
</template>

<style scoped>
.battle-control{pointer-events:auto;display:grid;min-height:48px;min-width:48px;place-items:center;touch-action:none;border:1px solid rgba(217,164,65,.72);border-radius:999px;background:rgba(31,30,28,.78);padding:0 6px;color:#f5efe2;font-size:10px;letter-spacing:.08em;box-shadow:0 4px 16px rgba(31,30,28,.27);transition:background 120ms,transform 120ms,border-color 120ms}
.battle-control:active{transform:scale(.92);background:rgba(200,62,55,.95)}
.battle-control.rage-ready{border-color:#ffe3a3;color:#ffe3a3;background:rgba(145,91,23,.8);animation:rage-pulse 1.1s ease-in-out infinite}
.morale-critical{animation:morale-warning .75s ease-in-out infinite alternate}
.battle-callout-enter-active,.battle-callout-leave-active,.streak-callout-enter-active,.streak-callout-leave-active{transition:opacity .14s,transform .14s}
.battle-callout-enter-from,.battle-callout-leave-to{opacity:0;transform:translate(-50%,-6px)}
.streak-callout-enter-from,.streak-callout-leave-to{opacity:0;transform:translate(-50%,-6px)}
.hero-status,.army-comparison,.tactical-map,.kill-feed{z-index:11}
@media (max-width:700px){.hero-status{width:min(220px,36vw)}}
@keyframes rage-pulse{50%{box-shadow:0 0 22px rgba(217,164,65,.8)}}
@keyframes morale-warning{to{opacity:.35}}
</style>
