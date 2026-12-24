<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RendererManager } from './engine/RendererManager'
import { InputManager } from './engine/InputManager'
import { BattleScene } from './battle/BattleScene'
import { useSettingsStore } from './store/useSettingsStore'
import type { BattleDebugStats, BattleResultSummary } from './types/battle'
import BattleHUD from './ui/BattleHUD.vue'
import BattleResultModal from './ui/BattleResultModal.vue'
import DebugOverlay from './ui/DebugOverlay.vue'
import SettingsModal from './ui/SettingsModal.vue'

const settings = useSettingsStore()
const canvas = ref<HTMLCanvasElement | null>(null)
const isPortrait = ref(false)
const showPause = ref(false)
const showSettings = ref(false)
const showBattleResult = ref(false)
const battleResult = ref<BattleResultSummary | null>(null)
const toast = ref('')
const stats = ref<BattleDebugStats>({
  fps: 0, drawCalls: 0, triangles: 0, lod0: 0, lod1: 0, lod2: 0, culled: 0, activeChunks: 0,
})

let manager: RendererManager | null = null
const scene = shallowRef<BattleScene | null>(null)
let inputs: InputManager | null = null
let statsTimer = 0
let toastTimer = 0
let battleResultTimer = 0
let presentedResult: BattleResultSummary | null = null

// 单一管理器持有渲染时钟，战场和输入在同一帧按固定顺序更新。
function startBattle(): void {
  if (!canvas.value) return
  manager = new RendererManager(canvas.value, settings.dprMultiplier)
  scene.value = new BattleScene(manager, window.innerWidth, window.innerHeight, settings.outlineEnabled, settings.particleDensity)
  scene.value.setQuality(settings.quality)
  inputs = new InputManager(canvas.value)
  inputs.cameraSensitivity = settings.cameraSensitivity
  inputs.joystickMode = settings.joystickMode
  manager.onOrientationChange = (portrait) => {
    if (portrait) inputs?.resetTransientInputs()
    isPortrait.value = portrait
    if (!portrait && !manager?.isPaused) showPause.value = false
  }
  manager.onResize = (width, height) => scene.value?.camera.resize(width, height)
  manager.onAutoPause = () => {
    inputs?.resetTransientInputs()
    showPause.value = true
  }
  manager.onUpdate = (dt) => {
    if (!scene.value || !inputs) return
    scene.value.update(dt, inputs.sample(), window.innerWidth, window.innerHeight)
    inputs.endFrame()
  }
  manager.onRender = () => {
    if (scene.value && manager) manager.renderer.render(scene.value.scene, scene.value.camera.camera)
  }
  manager.start()
  isPortrait.value = manager.isPortrait
  startStatsRefresh()
  startBattleResultRefresh()
}

// 面板低频同步性能数据，不将渲染帧绑定到 Vue 响应式系统。
function startStatsRefresh(): void {
  const refresh = () => {
    if (!manager) return
    stats.value = manager.getStats()
    statsTimer = window.setTimeout(refresh, 250)
  }
  refresh()
}

// 低频检测结算边沿，弹窗打开时清空所有触控和键盘状态。
function startBattleResultRefresh(): void {
  battleResultTimer = window.setInterval(() => {
    const state = scene.value?.getBattleHudState()
    if (!state?.battleEnded || !state.result || state.result === presentedResult) return
    presentedResult = state.result
    battleResult.value = state.result
    showBattleResult.value = true
    inputs?.resetTransientInputs()
    if (inputs) inputs.enabled = false
  }, 100)
}

function rematchBattle(): void {
  showBattleResult.value = false
  battleResult.value = null
  presentedResult = null
  inputs?.resetTransientInputs()
  if (inputs) inputs.enabled = true
  scene.value?.startSkirmish50v50()
  showPause.value = false
}

function notify(message: string): void {
  toast.value = message
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { toast.value = '' }, 1900)
}

function continueGame(): void {
  inputs?.resetTransientInputs()
  showPause.value = false
  manager?.resume()
}

function pauseGame(): void {
  inputs?.resetTransientInputs()
  manager?.pause()
  showPause.value = true
}

watch(() => settings.dprMultiplier, (value) => manager?.setDprMultiplier(value))
watch(() => settings.cameraSensitivity, (value) => { if (inputs) inputs.cameraSensitivity = value })
watch(() => settings.joystickMode, (value) => { if (inputs) inputs.joystickMode = value })
watch(() => settings.outlineEnabled, (value) => scene.value?.setOutlineEnabled(value))
watch(() => settings.particleDensity, (value) => scene.value?.setParticleDensity(value))
watch(() => settings.quality, (value) => scene.value?.setQuality(value))
watch(showSettings, (visible) => { if (visible) inputs?.resetTransientInputs() })

onMounted(startBattle)
onBeforeUnmount(() => {
  window.clearTimeout(statsTimer)
  window.clearTimeout(toastTimer)
  window.clearInterval(battleResultTimer)
  inputs?.resetTransientInputs()
  inputs?.dispose()
  scene.value?.dispose()
  manager?.dispose()
  inputs = null
  scene.value = null
  manager = null
})
</script>

<template>
  <main class="relative h-full w-full overflow-hidden bg-[#3A8C7D]">
    <canvas ref="canvas" class="absolute inset-0 block h-full w-full" aria-label="160 米国风青绿战斗测试战场" />

    <BattleHUD
      v-if="scene && inputs"
      :input="inputs"
      :scene="scene"
      :sensitivity="settings.cameraSensitivity"
      :joystick-mode="settings.joystickMode"
      @toast="notify"
    />

    <div class="pause-placement pointer-events-none absolute right-[max(0.75rem,var(--safe-area-right))] z-20">
      <button class="pointer-events-auto grid min-h-12 min-w-12 place-items-center rounded-full border border-[#D9A441] bg-[#1F1E1C]/75 text-lg text-[#F5EFE2]" aria-label="暂停游戏" @click="pauseGame">Ⅱ</button>
    </div>

    <div v-if="isPortrait" class="absolute inset-0 z-30 grid place-items-center bg-[#1F1E1C]/90 px-8 text-center text-[#F5EFE2]">
      <div><div class="mb-4 text-6xl text-[#D9A441]">↻</div><h1 class="text-2xl font-bold tracking-[0.2em]">请旋转至横屏游玩</h1><p class="mt-3 text-sm opacity-80">山河辽阔，请横持设备进入战场</p></div>
    </div>

    <div v-else-if="showPause" class="absolute inset-0 z-30 grid place-items-center bg-[#1F1E1C]/75 px-6 text-[#F5EFE2] backdrop-blur-sm">
      <section class="w-full max-w-sm rounded-xl border border-[#D9A441] bg-[#1F1E1C]/90 p-6 text-center">
        <h1 class="mb-6 text-3xl font-bold tracking-[0.25em]">暂歇片刻</h1>
        <button class="mb-3 min-h-12 w-full rounded-lg bg-[#3A8C7D] font-bold" @click="continueGame">继续游戏</button>
        <button class="min-h-12 w-full rounded-lg border border-[#D9A441] font-semibold" @click="showSettings = true">游戏设置</button>
      </section>
    </div>

    <Transition name="notice">
      <div v-if="toast" role="status" class="pointer-events-none absolute bottom-[max(1.5rem,var(--safe-area-bottom))] left-1/2 z-50 -translate-x-1/2 rounded border border-[#D9A441]/70 bg-[#1F1E1C]/85 px-5 py-3 text-center text-sm text-[#F5EFE2] shadow-xl">{{ toast }}</div>
    </Transition>

    <SettingsModal v-model="showSettings" @toggle-fullscreen="manager?.toggleFullscreen()" />
    <BattleResultModal v-model="showBattleResult" :result="battleResult" @rematch="rematchBattle" />
    <DebugOverlay
      :stats="stats"
      @spawn-skirmish="scene?.startSkirmish50v50()"
      @gather-units="scene?.runCrowdStressTest()"
      @add-copper="notify('大地图资源调试将在后续里程碑开放')"
      @max-morale="scene?.fillHeroRage()"
    />
  </main>
</template>

<style scoped>
.notice-enter-active,.notice-leave-active{transition:opacity .15s,transform .15s}
.notice-enter-from,.notice-leave-to{opacity:0;transform:translate(-50%,6px)}
.pause-placement{top:calc(max(.5rem,var(--safe-area-top)) + 8.75rem)}
@media(max-width:700px){.pause-placement{top:calc(max(.5rem,var(--safe-area-top)) + 7.7rem)}}
</style>
