<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import enemyPartiesJson from './config/enemyParties.json'
import { RendererManager } from './engine/RendererManager'
import { InputManager } from './engine/InputManager'
import { BattleScene } from './battle/BattleScene'
import { createSkirmish50v50Config, type BattleLaunchConfig } from './battle/CombatEngine'
import { OverworldScene } from './overworld/OverworldScene'
import { useGameStore } from './store/useGameStore'
import { useWorldStore } from './store/useWorldStore'
import { useSettingsStore } from './store/useSettingsStore'
import type { AppSceneState, TroopStack } from './types/game'
import type { BattleDebugStats, BattleResultSummary } from './types/battle'
import type { EncounterAssessment, EnemyPartyTemplate } from './types/overworld'
import BattleHUD from './ui/BattleHUD.vue'
import BattleResultModal from './ui/BattleResultModal.vue'
import DebugOverlay from './ui/DebugOverlay.vue'
import EncounterModal from './ui/EncounterModal.vue'
import OverworldHUD from './ui/OverworldHUD.vue'
import SettingsModal from './ui/SettingsModal.vue'
import TownModal from './ui/TownModal.vue'

const settings = useSettingsStore()
const game = useGameStore()
const world = useWorldStore()
const enemyTemplates = enemyPartiesJson as EnemyPartyTemplate[]
const canvas = ref<HTMLCanvasElement | null>(null)
const appState = ref<AppSceneState>('OVERWORLD')
const isPortrait = ref(false)
const showPause = ref(false)
const showSettings = ref(false)
const showTown = ref(false)
const townId = ref<string | null>(null)
const showEncounter = ref(false)
const encounterEnemyId = ref<string | null>(null)
const encounterAssessment = ref<EncounterAssessment | null>(null)
const showBattleResult = ref(false)
const battleResult = ref<BattleResultSummary | null>(null)
const toast = ref('')
const stats = ref<BattleDebugStats>({
  fps: 0, drawCalls: 0, triangles: 0, lod0: 0, lod1: 0, lod2: 0, culled: 0, activeChunks: 0,
})

let manager: RendererManager | null = null
const scene = shallowRef<OverworldScene | BattleScene | null>(null)
let inputs: InputManager | null = null
let statsTimer = 0
let toastTimer = 0
let battleResultTimer = 0
let presentedResult: BattleResultSummary | null = null
let activeEnemyTemplateId: string | null = null
let activeBattleIsSkirmish = false

const overworldScene = computed(() => scene.value instanceof OverworldScene ? scene.value : null)
const battleScene = computed(() => scene.value instanceof BattleScene ? scene.value : null)
const enemyName = computed(() => {
  const enemy = world.worldEnemies.find((entry) => entry.id === encounterEnemyId.value)
  return enemyTemplates.find((template) => template.id === enemy?.templateId)?.name ?? '野外敌军'
})
const modalOpen = computed(() => showTown.value || showEncounter.value)

function notify(message: string): void {
  toast.value = message
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { toast.value = '' }, 2200)
}

function buildBattleConfig(enemyId: string | null): BattleLaunchConfig {
  // 将健康兵力和野外敌军栈展开为战场单位列表，伤兵不重复投入战斗。
  const playerTroops: string[] = []
  for (const stack of game.party as TroopStack[]) {
    for (let index = 0; index < Math.max(0, stack.count); index++) playerTroops.push(stack.troopId)
  }
  const enemy = world.worldEnemies.find((entry) => entry.id === enemyId)
  const enemyTroops: string[] = []
  for (const stack of enemy?.troops ?? []) {
    for (let index = 0; index < Math.max(0, stack.count); index++) enemyTroops.push(stack.troopId)
  }
  return {
    playerTroops: playerTroops.length > 0 ? playerTroops : ['militia'],
    enemyTroops: enemyTroops.length > 0 ? enemyTroops : ['militia'],
    heroLeadership: game.hero.stats.leadership,
  }
}

function setupOverworld(sceneInstance: OverworldScene): void {
  sceneInstance.onEnterTown = (id) => {
    townId.value = id
    showTown.value = true
    inputs?.resetTransientInputs()
  }
  sceneInstance.onEncounter = (id) => {
    if (showEncounter.value || showTown.value) return
    encounterEnemyId.value = id
    encounterAssessment.value = world.assessEncounter(id, game.playerPowerScore)
    showEncounter.value = true
    inputs?.resetTransientInputs()
  }
}

function switchToOverworld(): void {
  // 先释放战场和输入，再创建大地图，确保 WebGL 资源不会跨场景残留。
  inputs?.resetTransientInputs()
  inputs?.dispose()
  scene.value?.dispose()
  scene.value = null
  if (!manager || !canvas.value) return
  const next = new OverworldScene(manager, window.innerWidth, window.innerHeight)
  setupOverworld(next)
  scene.value = next
  appState.value = 'OVERWORLD'
  inputs = new InputManager(canvas.value)
  inputs.enabled = false
  inputs.cameraSensitivity = settings.cameraSensitivity
  inputs.joystickMode = settings.joystickMode
  showPause.value = false
}

function switchToBattle(config: BattleLaunchConfig, isSkirmish = false): void {
  // 先释放大地图，再按当前编组构建战场，避免同时持有两套显存资源。
  inputs?.resetTransientInputs()
  inputs?.dispose()
  scene.value?.dispose()
  scene.value = null
  if (!manager || !canvas.value) return
  const next = new BattleScene(manager, window.innerWidth, window.innerHeight, settings.outlineEnabled, settings.particleDensity)
  next.setQuality(settings.quality)
  next.startBattle(config)
  scene.value = next
  appState.value = 'BATTLE_ACTIVE'
  activeBattleIsSkirmish = isSkirmish
  inputs = new InputManager(canvas.value)
  inputs.cameraSensitivity = settings.cameraSensitivity
  inputs.joystickMode = settings.joystickMode
  inputs.enabled = true
  showPause.value = false
}

function engageEncounter(): void {
  if (!encounterEnemyId.value) return
  activeEnemyTemplateId = world.worldEnemies.find((enemy) => enemy.id === encounterEnemyId.value)?.templateId ?? null
  showEncounter.value = false
  switchToBattle(buildBattleConfig(encounterEnemyId.value))
}

function retreatEncounter(): void {
  const current = overworldScene.value
  const enemyId = encounterEnemyId.value
  if (current && enemyId) current.ai.pushEnemyAwayAfterRetreat(enemyId, current.party.position.x, current.party.position.z)
  showEncounter.value = false
  encounterAssessment.value = null
  notify('撤退成功（3 秒遇敌保护）')
}

function finishBattleResult(): void {
  // 结算确认只执行一次，并在释放战场后回到大地图。
  const result = battleResult.value
  if (!result) {
    showBattleResult.value = false
    return
  }
  if (!activeBattleIsSkirmish) {
    const goldBefore = game.gold
    game.applyPostBattleResult(result, activeEnemyTemplateId ?? 'bandit_small')
    if (result.victory && encounterEnemyId.value) {
      const enemy = world.worldEnemies.find((entry) => entry.id === encounterEnemyId.value)
      if (enemy) enemy.defeated = true
      world.maintainWorldEnemies()
    }
    if (!result.victory && game.gold > goldBefore + result.copperGained) notify('官府赈济：已补给铜钱与乡勇')
  }
  battleResult.value = null
  presentedResult = null
  activeEnemyTemplateId = null
  encounterEnemyId.value = null
  switchToOverworld()
}

function showBattleResultIfNeeded(): void {
  const current = battleScene.value
  const state = current?.getBattleHudState()
  if (!state?.battleEnded || !state.result || state.result === presentedResult) return
  presentedResult = state.result
  battleResult.value = state.result
  showBattleResult.value = true
  inputs?.resetTransientInputs()
  if (inputs) inputs.enabled = false
}

function rematchBattle(): void {
  if (!activeBattleIsSkirmish) {
    finishBattleResult()
    return
  }
  showBattleResult.value = false
  battleResult.value = null
  presentedResult = null
  battleScene.value?.startSkirmish50v50()
  inputs?.resetTransientInputs()
  if (inputs) inputs.enabled = true
}

function startStatsRefresh(): void {
  const refresh = () => {
    if (!manager) return
    stats.value = manager.getStats()
    statsTimer = window.setTimeout(refresh, 250)
  }
  refresh()
}

function startBattleResultRefresh(): void {
  battleResultTimer = window.setInterval(showBattleResultIfNeeded, 100)
}

function startApp(): void {
  if (!canvas.value) return
  if (game.originSelected === null) game.initFromOrigin('commander')
  manager = new RendererManager(canvas.value, settings.dprMultiplier)
  inputs = new InputManager(canvas.value)
  manager.onOrientationChange = (portrait) => {
    if (portrait) inputs?.resetTransientInputs()
    isPortrait.value = portrait
    if (!portrait && !manager?.isPaused) showPause.value = false
  }
  manager.onResize = (width, height) => {
    if (scene.value instanceof OverworldScene) scene.value.camera.resize(width, height)
    else if (scene.value instanceof BattleScene) scene.value.camera.resize(width, height)
  }
  manager.onAutoPause = () => {
    inputs?.resetTransientInputs()
    showPause.value = true
  }
  manager.onUpdate = (dt) => {
    if (scene.value instanceof OverworldScene) {
      scene.value.update(dt, modalOpen.value, scene.value.timeScale)
      manager!.stats.activeChunks = scene.value.chunkManager.getActiveChunkCount()
    } else if (scene.value instanceof BattleScene && inputs) {
      scene.value.update(dt, inputs.sample(), window.innerWidth, window.innerHeight)
      inputs.endFrame()
    }
  }
  manager.onRender = () => {
    if (scene.value && manager) manager.renderer.render(scene.value.scene, scene.value.camera.camera)
  }
  manager.start()
  isPortrait.value = manager.isPortrait
  const next = new OverworldScene(manager, window.innerWidth, window.innerHeight)
  setupOverworld(next)
  scene.value = next
  inputs.enabled = false
  startStatsRefresh()
  startBattleResultRefresh()
}

function pauseGame(): void {
  inputs?.resetTransientInputs()
  manager?.pause()
  showPause.value = true
}

function continueGame(): void {
  showPause.value = false
  manager?.resume()
}

function debugSkirmish(): void {
  if (appState.value === 'OVERWORLD') {
    activeEnemyTemplateId = null
    switchToBattle(createSkirmish50v50Config(), true)
  } else {
    battleScene.value?.startSkirmish50v50()
    notify('已重置 50v50 演武')
  }
}

function debugGather(): void {
  battleScene.value?.runCrowdStressTest()
}

function debugCopper(): void {
  game.gold += 1000
  notify('已增加 1000 铜钱')
}

function debugMorale(): void {
  game.morale = 100
  battleScene.value?.fillHeroRage()
  notify('士气与战意已满')
}

watch(() => settings.dprMultiplier, (value) => manager?.setDprMultiplier(value))
watch(() => settings.cameraSensitivity, (value) => { if (inputs) inputs.cameraSensitivity = value })
watch(() => settings.joystickMode, (value) => { if (inputs) inputs.joystickMode = value })
watch(() => settings.outlineEnabled, (value) => battleScene.value?.setOutlineEnabled(value))
watch(() => settings.particleDensity, (value) => battleScene.value?.setParticleDensity(value))
watch(() => settings.quality, (value) => battleScene.value?.setQuality(value))
watch(showSettings, (visible) => { if (visible) inputs?.resetTransientInputs() })

onMounted(startApp)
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
    <canvas ref="canvas" class="absolute inset-0 block h-full w-full" aria-label="将领与勇士三维战略地图" />
    <OverworldHUD v-if="overworldScene" :scene="overworldScene" :stats="stats" @skirmish="debugSkirmish" />
    <BattleHUD
      v-if="battleScene && inputs"
      :input="inputs"
      :scene="battleScene"
      :sensitivity="settings.cameraSensitivity"
      :joystick-mode="settings.joystickMode"
      @toast="notify"
    />
    <div class="pause-placement pointer-events-none absolute right-[max(.75rem,var(--safe-area-right))] z-20">
      <button class="pointer-events-auto grid min-h-12 min-w-12 place-items-center rounded-full border border-[#D9A441] bg-[#1F1E1C]/75 text-lg text-[#F5EFE2]" aria-label="暂停游戏" @click="pauseGame">Ⅱ</button>
    </div>
    <div v-if="isPortrait" class="absolute inset-0 z-30 grid place-items-center bg-[#1F1E1C]/90 px-8 text-center text-[#F5EFE2]">
      <div><div class="mb-4 text-6xl text-[#D9A441]">↻</div><h1 class="text-2xl font-bold tracking-[.2em]">请旋转至横屏游玩</h1><p class="mt-3 text-sm opacity-80">山河辽阔，请横持设备进入战场</p></div>
    </div>
    <div v-else-if="showPause" class="absolute inset-0 z-30 grid place-items-center bg-[#1F1E1C]/75 px-6 text-[#F5EFE2] backdrop-blur-sm">
      <section class="w-full max-w-sm rounded-xl border border-[#D9A441] bg-[#1F1E1C]/90 p-6 text-center">
        <h1 class="mb-6 text-3xl font-bold tracking-[.25em]">暂歇片刻</h1>
        <button class="mb-3 min-h-12 w-full rounded-lg bg-[#3A8C7D] font-bold" @click="continueGame">继续游戏</button>
        <button class="min-h-12 w-full rounded-lg border border-[#D9A441] font-semibold" @click="showSettings = true">游戏设置</button>
      </section>
    </div>
    <Transition name="notice">
      <div v-if="toast" role="status" class="pointer-events-none absolute bottom-[max(1.5rem,var(--safe-area-bottom))] left-1/2 z-50 -translate-x-1/2 rounded border border-[#D9A441]/70 bg-[#1F1E1C]/85 px-5 py-3 text-center text-sm text-[#F5EFE2] shadow-xl">{{ toast }}</div>
    </Transition>
    <TownModal v-model="showTown" :town-id="townId" />
    <EncounterModal v-model="showEncounter" :assessment="encounterAssessment" :enemy-name="enemyName" @engage="engageEncounter" @retreat="retreatEncounter" />
    <SettingsModal v-model="showSettings" @toggle-fullscreen="manager?.toggleFullscreen()" />
    <BattleResultModal v-model="showBattleResult" :result="battleResult" :primary-action-label="activeBattleIsSkirmish ? '再来一战（50v50）' : '返回大地图'" @rematch="rematchBattle" @close="finishBattleResult" />
    <DebugOverlay :stats="stats" @spawn-skirmish="debugSkirmish" @gather-units="debugGather" @add-copper="debugCopper" @max-morale="debugMorale" />
  </main>
</template>

<style scoped>
.notice-enter-active,.notice-leave-active{transition:opacity .15s,transform .15s}
.notice-enter-from,.notice-leave-to{opacity:0;transform:translate(-50%,6px)}
.pause-placement{top:calc(max(.5rem,var(--safe-area-top)) + 4.2rem)}
</style>
