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
let interval = 0
let tutorialTimer = 0
let detachJoystick: (() => void) | undefined
let detachCamera: (() => void) | undefined

// 每 50ms 从非响应式战斗场景读取 HUD 状态，不触碰渲染主循环。
const hero = computed(() => { void refresh.value; return props.scene.getHudSnapshot() })
const weapon = computed(() => { void refresh.value; return props.scene.getHudSnapshot().weapon })
const mounted = computed(() => { void refresh.value; return props.scene.mounted })
const aiming = computed(() => { void refresh.value; return props.scene.isAiming })
const lock = computed(() => { void refresh.value; return props.scene.lockScreen })
const announcement = computed(() => { void refresh.value; return props.scene.announcement })
const announcementTime = computed(() => { void refresh.value; return props.scene.announcementTime })
const joystick = computed(() => {
  void refresh.value
  return props.input.joystickVisual
})
const hint = computed(() => {
  void refresh.value
  return props.joystickMode === 'fixed' ? '固定摇杆 · 滑动空白处转向 · 点击轻击' : '跟随摇杆 · 滑动空白处转向 · 点击轻击'
})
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

// 两次指针事件分别结算同一 pointerId，允许多个技能同时按住。
function setPressed(action: InputAction, pressed: boolean, event: PointerEvent): void {
  event.preventDefault()
  if (pressed && event.currentTarget instanceof HTMLElement) event.currentTarget.setPointerCapture(event.pointerId)
  props.input.setButtonPressed(action, pressed, event.pointerId)
  refresh.value++
}

function pointerUp(event: PointerEvent): void {
  for (const action of ['light', 'heavy', 'block', 'dodge', 'rage', 'weapon', 'mount', 'overview'] as const) {
    props.input.setButtonPressed(action, false, event.pointerId)
  }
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
  }, 50)
  tutorialTimer = window.setTimeout(() => { tutorial.value = false }, 3200)
})

watch(() => props.sensitivity, (value) => { props.input.cameraSensitivity = value }, { immediate: true })
watch(() => props.joystickMode, (value) => { props.input.joystickMode = value })

onBeforeUnmount(() => {
  window.clearInterval(interval)
  window.clearTimeout(tutorialTimer)
  detachJoystick?.()
  detachCamera?.()
})
</script>

<template>
  <!-- 左手区与镜头区不响应布局按钮，独立触点可并行操作。 -->
  <section class="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none text-[#F5EFE2]" aria-label="战斗触控界面">
    <div data-joystick-zone class="pointer-events-auto absolute bottom-[var(--safe-area-bottom)] left-0 h-[78%] w-[46%] touch-none" aria-label="移动摇杆" />
    <div data-camera-zone class="pointer-events-auto absolute bottom-[var(--safe-area-bottom)] left-[46%] right-0 top-[18%] touch-none" aria-label="滑动转动视角" />

    <div
      v-if="joystickMode === 'fixed' || joystick.active"
      class="pointer-events-none absolute z-10 grid h-[120px] w-[120px] place-items-center rounded-full border-2 border-[#D9A441]/75 bg-[#1F1E1C]/30 shadow-[0_0_26px_#1F1E1C55] transition-opacity"
      :style="{ left: `${joystick.baseX - 60}px`, top: `${joystick.baseY - 60}px`, opacity: joystick.active ? 1 : 0.24 }"
    >
      <span class="grid h-14 w-14 place-items-center rounded-full border border-[#F5EFE2]/75 bg-[#D9A441]/45 shadow-lg" :style="{ transform: `translate(${joystick.offsetX}px, ${joystick.offsetY}px)` }">
        <span class="h-2 w-2 rounded-full bg-[#F5EFE2]" />
      </span>
    </div>

    <header class="pointer-events-none absolute left-[max(1rem,var(--safe-area-left))] top-[max(1rem,var(--safe-area-top))] w-[min(290px,44vw)] rounded-sm border-l-[3px] border-[#D9A441] bg-[#1F1E1C]/72 px-3 py-2.5 shadow-lg">
      <div class="flex items-baseline justify-between gap-2"><span class="text-sm font-semibold tracking-[0.18em]">先锋将领</span><span class="text-[10px] text-[#D9A441]">{{ mounted ? '策马持阵' : '步战临敌' }}</span></div>
      <div class="mt-2 flex items-center gap-2 text-[10px] text-[#F5EFE2]/75"><span class="w-8">气血</span><div class="h-1.5 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#C83E37] transition-[width]" :style="{ width: `${Math.max(0, hero.hp / hero.maxHp * 100)}%` }" /></div><span>{{ Math.max(0, Math.ceil(hero.hp)) }}</span></div>
      <div class="mt-1.5 flex items-center gap-2 text-[10px] text-[#F5EFE2]/75"><span class="w-8">体力</span><div class="h-1.5 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#7FA67C]" :style="{ width: `${hero.stamina}%` }" /></div><span>{{ Math.floor(hero.stamina) }}</span></div>
      <div class="mt-1.5 flex items-center gap-2 text-[10px] text-[#F5EFE2]/75"><span class="w-8">战意</span><div class="h-1.5 flex-1 bg-[#F5EFE2]/15"><i class="block h-full bg-[#D9A441] transition-[width]" :style="{ width: `${hero.rage}%` }" /></div><span class="text-[#D9A441]">{{ Math.floor(hero.rage) }}</span></div>
    </header>

    <div class="pointer-events-none absolute left-1/2 top-[42%] grid -translate-x-1/2 -translate-y-1/2 place-items-center">
      <div class="relative grid h-10 w-10 place-items-center" :class="aiming && lock.visible ? 'text-[#C83E37]' : 'text-[#F5EFE2]'">
        <span class="absolute h-[1px] w-7 bg-current" /><span class="absolute h-7 w-[1px] bg-current" /><span class="h-1.5 w-1.5 rounded-full border border-current" />
      </div>
      <span v-if="aiming" class="mt-1 text-[10px] tracking-[.2em]" :class="lock.visible ? 'text-[#C83E37]' : 'text-[#F5EFE2]'">{{ lock.visible ? '已锁敌 · 松手放箭' : '蓄势瞄准' }}</span>
    </div>
    <span v-if="aiming && lock.visible" class="pointer-events-none absolute h-[58px] w-[58px] -translate-x-1/2 -translate-y-1/2 rounded-sm border border-[#C83E37]/85" :style="{ left: `${lock.x}px`, top: `${lock.y}px` }" />

    <Transition name="battle-callout">
      <div v-if="announcement && announcementTime > 0" class="pointer-events-none absolute left-1/2 top-[24%] -translate-x-1/2 rounded border-y border-[#D9A441]/70 bg-[#1F1E1C]/65 px-5 py-2 text-sm tracking-[.35em] text-[#F5EFE2]">{{ announcement }}</div>
    </Transition>

    <div v-for="float in floats" :key="float.id" class="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tabular-nums drop-shadow-[0_2px_2px_#1F1E1C]" :class="float.critical ? 'text-xl text-[#D9A441]' : 'text-base text-[#F5EFE2]'" :style="{ left: `${float.x}px`, top: `${float.y}px`, opacity: float.opacity }">
      <span v-if="float.label">{{ float.label }}</span><template v-else>{{ float.amount }}<span v-if="float.critical" class="ml-0.5 text-[9px]">重击</span></template>
    </div>

    <div class="pointer-events-none absolute inset-x-0 top-0 h-20" :style="edgeStyle('top')" />
    <div class="pointer-events-none absolute inset-x-0 bottom-0 h-20" :style="edgeStyle('bottom')" />
    <div class="pointer-events-none absolute inset-y-0 left-0 w-20" :style="edgeStyle('left')" />
    <div class="pointer-events-none absolute inset-y-0 right-0 w-20" :style="edgeStyle('right')" />

    <!-- 按钮按角色触控扇面排布，拇指热区保留完整 48px。 -->
    <div class="pointer-events-none absolute bottom-[max(1rem,var(--safe-area-bottom))] right-[max(1rem,var(--safe-area-right))] h-[194px] w-[min(310px,52vw)]">
      <button class="battle-control absolute bottom-0 right-0 h-[72px] w-[72px] border-[#D9A441] bg-[#C83E37]/95 text-base font-bold shadow-[0_0_22px_#D9A44155]" aria-label="轻击；弓箭按住蓄力" @pointerdown="setPressed('light', true, $event)" @pointerup="setPressed('light', false, $event)" @pointercancel="setPressed('light', false, $event)" @lostpointercapture="pointerUp">轻击</button>
      <button class="battle-control absolute top-[58px] right-0 w-[54px]" aria-label="重击破防" @pointerdown="setPressed('heavy', true, $event)" @pointerup="setPressed('heavy', false, $event)" @pointercancel="setPressed('heavy', false, $event)" @lostpointercapture="pointerUp">重击</button>
      <button class="battle-control absolute top-[58px] right-[64px] w-[54px]" :class="heldBlock ? 'border-[#D9A441] text-[#D9A441]' : ''" aria-label="按住格挡" @pointerdown="setPressed('block', true, $event)" @pointerup="setPressed('block', false, $event)" @pointercancel="setPressed('block', false, $event)" @lostpointercapture="pointerUp">格挡</button>
      <button class="battle-control absolute top-[58px] right-[128px] w-[58px]" aria-label="闪避或策马突围" @pointerdown="setPressed('dodge', true, $event)" @pointerup="setPressed('dodge', false, $event)" @pointercancel="setPressed('dodge', false, $event)" @lostpointercapture="pointerUp">{{ mounted ? '突围' : '闪避' }}</button>
      <button class="battle-control absolute top-0 right-0 w-12" :class="hero.rage >= 100 ? 'rage-ready' : ''" aria-label="战意爆发" @pointerdown="setPressed('rage', true, $event)" @pointerup="setPressed('rage', false, $event)" @pointercancel="setPressed('rage', false, $event)" @lostpointercapture="pointerUp">战意</button>
      <button class="battle-control absolute top-0 right-[58px] w-16" aria-label="切换刀枪弓" @pointerdown="setPressed('weapon', true, $event)" @pointerup="setPressed('weapon', false, $event)" @pointercancel="setPressed('weapon', false, $event)" @lostpointercapture="pointerUp">{{ weapon === 'dao' ? '环首刀' : weapon === 'spear' ? '长枪' : '长弓' }}</button>
      <button class="battle-control absolute top-0 right-[132px] w-14" aria-label="上下马" @pointerdown="setPressed('mount', true, $event)" @pointerup="setPressed('mount', false, $event)" @pointercancel="setPressed('mount', false, $event)" @lostpointercapture="pointerUp">{{ mounted ? '下马' : '上马' }}</button>
      <button class="battle-control absolute top-0 right-[198px] w-14" aria-label="切换战场俯视图" @pointerdown="setPressed('overview', true, $event)" @pointerup="setPressed('overview', false, $event)" @pointercancel="setPressed('overview', false, $event)" @lostpointercapture="pointerUp">3D / 2D</button>
    </div>

    <span v-if="tutorial" class="pointer-events-none absolute bottom-[max(1.1rem,var(--safe-area-bottom))] left-1/2 max-w-[70vw] -translate-x-1/2 rounded-full border border-[#D9A441]/40 bg-[#1F1E1C]/55 px-4 py-2 text-center text-[10px] tracking-[.08em] text-[#F5EFE2]/90 max-md:bottom-[calc(max(1.1rem,var(--safe-area-bottom))+50px)]">{{ hint }} · WASD 移动 · 空格格挡 · Shift 闪避 · R 切武器</span>
  </section>
</template>

<style scoped>
.battle-control{pointer-events:auto;display:grid;min-height:48px;min-width:48px;place-items:center;touch-action:none;border:1px solid rgba(217,164,65,.72);border-radius:999px;background:rgba(31,30,28,.78);padding:0 6px;color:#f5efe2;font-size:10px;letter-spacing:.08em;box-shadow:0 4px 16px rgba(31,30,28,.27);transition:background 120ms,transform 120ms,border-color 120ms}
.battle-control:active{transform:scale(.92);background:rgba(200,62,55,.95)}
.battle-control.rage-ready{border-color:#ffe3a3;color:#ffe3a3;background:rgba(145,91,23,.8);animation:rage-pulse 1.1s ease-in-out infinite}
.battle-callout-enter-active,.battle-callout-leave-active{transition:opacity .14s,transform .14s}
.battle-callout-enter-from,.battle-callout-leave-to{opacity:0;transform:translate(-50%,-6px)}
@keyframes rage-pulse{50%{box-shadow:0 0 22px rgba(217,164,65,.8)}}
</style>
