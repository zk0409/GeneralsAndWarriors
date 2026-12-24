<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import enemyPartiesJson from './config/enemyParties.json'
import itemsJson from './config/items.json'
import originsJson from './config/origins.json'
import { BattleScene } from './battle/BattleScene'
import { createSkirmish50v50Config, type BattleLaunchConfig } from './battle/CombatEngine'
import { audioSynth } from './engine/AudioSynth'
import { InputManager } from './engine/InputManager'
import { RendererManager } from './engine/RendererManager'
import { OverworldScene } from './overworld/OverworldScene'
import { useGameStore } from './store/useGameStore'
import { useSaveStore, type SaveSlotId } from './store/useSaveStore'
import { useSettingsStore } from './store/useSettingsStore'
import { useWorldStore } from './store/useWorldStore'
import type { BattleDebugStats, BattleResultSummary } from './types/battle'
import type { AppSceneState, TroopStack } from './types/game'
import type { EncounterAssessment, EnemyPartyTemplate, ItemConfig, OriginConfig } from './types/overworld'
import BattleHUD from './ui/BattleHUD.vue'
import BattleResultModal from './ui/BattleResultModal.vue'
import DebugOverlay from './ui/DebugOverlay.vue'
import EncounterModal from './ui/EncounterModal.vue'
import MainMenu from './ui/MainMenu.vue'
import OriginSelectModal from './ui/OriginSelectModal.vue'
import OverworldHUD from './ui/OverworldHUD.vue'
import PartyModal from './ui/PartyModal.vue'
import SettingsModal from './ui/SettingsModal.vue'
import TownModal from './ui/TownModal.vue'

const settings = useSettingsStore()
const game = useGameStore()
const saveStore = useSaveStore()
const world = useWorldStore()
const enemyTemplates = enemyPartiesJson as EnemyPartyTemplate[]
const origins = originsJson as OriginConfig[]
const items = itemsJson as ItemConfig[]
const canvas = ref<HTMLCanvasElement | null>(null)
const appState = ref<AppSceneState>('MAIN_MENU')
const isPortrait = ref(false)
const showPause = ref(false)
const showSettings = ref(false)
const showTown = ref(false)
const showParty = ref(false)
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
const modalOpen = computed(() => showTown.value || showParty.value || showEncounter.value)
const manualSaveSlots: SaveSlotId[] = ['slot_1', 'slot_2', 'slot_3']

function notify(message: string): void {
  toast.value = message
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { toast.value = '' }, 2200)
}

function buildBattleConfig(enemyId: string | null): BattleLaunchConfig {
  // 将健康兵力与敌军编制展开，并把装备和加点数值传给战场主将。
  const playerTroops: string[] = []
  for (const stack of game.party as TroopStack[]) {
    for (let index = 0; index < Math.max(0, stack.count); index++) playerTroops.push(stack.troopId)
  }
  const enemy = world.worldEnemies.find((entry) => entry.id === enemyId)
  const enemyTroops: string[] = []
  for (const stack of enemy?.troops ?? []) {
    for (let index = 0; index < Math.max(0, stack.count); index++) enemyTroops.push(stack.troopId)
  }
  const equipment = game.hero.equipment
  const mainWeapon = items.find((item) => item.id === equipment.mainWeaponId)
  const rangedWeapon = items.find((item) => item.id === equipment.rangedWeaponId)
  const armor = items.find((item) => item.id === equipment.armorId)
  const origin = origins.find((entry) => entry.id === game.hero.originId)
  const primaryWeapon = mainWeapon?.weaponType ?? (rangedWeapon?.weaponType === 'bow' ? 'bow' : 'dao')
  return {
    playerTroops: playerTroops.length > 0 ? playerTroops : ['militia'],
    enemyTroops: enemyTroops.length > 0 ? enemyTroops : ['militia'],
    heroLeadership: game.hero.stats.leadership,
    heroProfile: {
      might: game.hero.stats.might,
      leadership: game.hero.stats.leadership,
      vitality: game.hero.stats.vitality,
      maxHp: game.hero.maxHp,
      hp: game.hero.hp,
      weapon: primaryWeapon,
      hasBow: mainWeapon?.weaponType === 'bow' || rangedWeapon?.weaponType === 'bow',
      weaponBonusAtk: mainWeapon?.atk ?? rangedWeapon?.atk ?? 0,
      bowWeaponBonusAtk: rangedWeapon?.weaponType === 'bow'
        ? rangedWeapon.atk ?? 0
        : mainWeapon?.weaponType === 'bow' ? mainWeapon.atk ?? 0 : 0,
      armorBonus: armor?.armor ?? 0,
      hasHorse: Boolean(items.find((item) => item.id === equipment.horseId && item.category === 'horse')),
      accentColor: origin?.theme.primary,
      originId: game.hero.originId,
    },
  }
}

function setupOverworld(sceneInstance: OverworldScene): void {
  sceneInstance.onEnterTown = (id) => {
    townId.value = id
    showTown.value = true
    inputs?.resetTransientInputs()
  }
  sceneInstance.onEncounter = (id) => {
    if (showEncounter.value || showTown.value || showParty.value) return
    encounterEnemyId.value = id
    encounterAssessment.value = world.assessEncounter(id, game.playerPowerScore)
    showEncounter.value = true
    inputs?.resetTransientInputs()
  }
}

function startStatsRefresh(): void {
  // 渲染器释放后停止统计轮询，重新进入场景时再启动。
  const refresh = () => {
    if (!manager) return
    stats.value = manager.getStats()
    statsTimer = window.setTimeout(refresh, 250)
  }
  refresh()
}

function initializeRenderer(): boolean {
  // 主菜单与出身选择不创建 WebGL，进入场景后才初始化唯一渲染器。
  if (!canvas.value) return false
  if (!manager) {
    manager = new RendererManager(canvas.value, settings.dprMultiplier)
    audioSynth.attachRendererManager(manager)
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
    startStatsRefresh()
  } else {
    manager.resume()
  }
  return true
}

function disposeActiveScene(): void {
  // 切换场景前清空输入并释放当前场景持有的 GPU 资源。
  inputs?.resetTransientInputs()
  inputs?.dispose()
  inputs = null
  scene.value?.dispose()
  scene.value = null
}

function openOverworld(): void {
  // 每次读档或战后重建大地图，使镜头和棋子从存档坐标同步居中。
  if (!initializeRenderer() || !manager) return
  disposeActiveScene()
  const next = new OverworldScene(manager, window.innerWidth, window.innerHeight)
  setupOverworld(next)
  scene.value = next
  appState.value = 'OVERWORLD'
  showPause.value = false
  showTown.value = false
  showParty.value = false
  showEncounter.value = false
}

function startNewGame(originId: OriginConfig['id'], heroName: string): void {
  // 新征程重置世界状态并先写自动档，再进入大地图。
  game.initFromOrigin(originId, heroName)
  world.setWorldConfig(world.worldConfig)
  saveStore.autoSave()
  openOverworld()
}

function switchToBattle(config: BattleLaunchConfig, isSkirmish = false): void {
  // 战场装载时先释放大地图，再构建当前编制对应的单位模型。
  appState.value = 'BATTLE_LOADING'
  disposeActiveScene()
  if (!initializeRenderer() || !manager || !canvas.value) return
  const next = new BattleScene(
    manager,
    window.innerWidth,
    window.innerHeight,
    settings.outlineEnabled,
    settings.particleDensity,
    config,
  )
  next.setQuality(settings.quality)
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
  // 只结算一次；战役结果回写世界后立即自动存档。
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
    saveStore.autoSave()
  }
  battleResult.value = null
  presentedResult = null
  activeEnemyTemplateId = null
  encounterEnemyId.value = null
  if (activeBattleIsSkirmish) returnToMainMenu()
  else openOverworld()
}

function showBattleResultIfNeeded(): void {
  const current = battleScene.value
  const state = current?.getBattleHudState()
  if (!state?.battleEnded || !state.result || state.result === presentedResult) return
  presentedResult = state.result
  battleResult.value = state.result
  appState.value = 'BATTLE_RESULT'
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
  appState.value = 'BATTLE_ACTIVE'
  inputs?.resetTransientInputs()
  if (inputs) inputs.enabled = true
}

function startBattleResultRefresh(): void {
  // 低频检查结算状态，避免把弹窗状态绑定到战斗帧循环。
  battleResultTimer = window.setInterval(showBattleResultIfNeeded, 100)
}

function startSkirmish(): void {
  // 演武不写入战役存档，结算后回到主菜单。
  activeEnemyTemplateId = null
  switchToBattle(createSkirmish50v50Config(), true)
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

function saveManualSlot(slot: SaveSlotId): void {
  // 手动槽位写入当前完整世界快照。
  saveStore.saveToSlot(slot)
  notify(`进度已保存至${slot === 'slot_1' ? '手动存档一' : slot === 'slot_2' ? '手动存档二' : '手动存档三'}`)
}

function exportManualSlot(slot: SaveSlotId): void {
  // 导出前先保存当前进度，保证 JSON 与界面显示一致。
  saveManualSlot(slot)
  const json = saveStore.exportSlotJson(slot)
  if (!json) return
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `generals-and-warriors-${slot}.json`
  anchor.click()
  URL.revokeObjectURL(url)
}

function returnToMainMenu(): void {
  // 返回菜单前保存战役并销毁场景、渲染器以归还显存。
  if (appState.value === 'OVERWORLD') saveStore.autoSave()
  disposeActiveScene()
  manager?.dispose()
  manager = null
  window.clearTimeout(statsTimer)
  stats.value = { fps: 0, drawCalls: 0, triangles: 0, lod0: 0, lod1: 0, lod2: 0, culled: 0, activeChunks: 0 }
  appState.value = 'MAIN_MENU'
  showPause.value = false
  showBattleResult.value = false
  showSettings.value = false
}

function retreatFromBattle(): void {
  // 撤离生成战败结果，沿用普通战斗结算与赈济逻辑。
  battleScene.value?.retreatBattle()
  showPause.value = false
  showBattleResultIfNeeded()
}

function debugSkirmish(): void {
  if (appState.value === 'OVERWORLD') startSkirmish()
  else if (appState.value === 'BATTLE_ACTIVE') {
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
watch(() => [game.hero.originId, game.hero.equipment.horseId], () => {
  // 出身主题或战马槽变化时即时刷新大地图主角棋子。
  overworldScene.value?.party.refreshHeroVisual()
})
watch([showTown, showParty, showEncounter], ([townOpen, partyOpen, encounterOpen], [wasTownOpen, wasPartyOpen]) => {
  // 模态打开时暂停世界并清空地图触点，城镇或军帐关闭后自动存档。
  if (townOpen || partyOpen || encounterOpen) inputs?.resetTransientInputs()
  const current = overworldScene.value
  if (current) current.camera.enabled = !(townOpen || partyOpen || encounterOpen)
  if (appState.value === 'OVERWORLD' && ((wasTownOpen && !townOpen) || (wasPartyOpen && !partyOpen))) saveStore.autoSave()
})

onMounted(startBattleResultRefresh)
onBeforeUnmount(() => {
  window.clearTimeout(statsTimer)
  window.clearTimeout(toastTimer)
  window.clearInterval(battleResultTimer)
  disposeActiveScene()
  manager?.dispose()
  manager = null
  audioSynth.dispose()
})
</script>

<template>
  <main class="relative h-full w-full overflow-hidden bg-[#3A8C7D]">
    <canvas ref="canvas" class="absolute inset-0 block h-full w-full" aria-label="将领与勇士三维战略地图" />
    <MainMenu
      v-if="appState === 'MAIN_MENU'"
      @start-skirmish="startSkirmish"
      @continue-game="openOverworld"
      @new-game="appState = 'ORIGIN_SELECT'"
      @load-slot="openOverworld"
      @open-settings="showSettings = true"
    />
    <OriginSelectModal
      v-if="appState === 'ORIGIN_SELECT'"
      :model-value="true"
      @confirm="startNewGame"
      @cancel="appState = 'MAIN_MENU'"
    />
    <OverworldHUD v-if="overworldScene" :scene="overworldScene" :stats="stats" @open-party="showParty = true" />
    <BattleHUD
      v-if="battleScene && inputs && appState === 'BATTLE_ACTIVE'"
      :input="inputs"
      :scene="battleScene"
      :sensitivity="settings.cameraSensitivity"
      :joystick-mode="settings.joystickMode"
      @toast="notify"
    />
    <div v-if="appState === 'OVERWORLD' || appState === 'BATTLE_ACTIVE'" class="pause-placement pointer-events-none absolute right-[max(.75rem,var(--safe-area-right))] z-20">
      <button class="pointer-events-auto grid min-h-12 min-w-12 place-items-center rounded-full border border-[#D9A441] bg-[#1F1E1C]/75 text-lg text-[#F5EFE2]" aria-label="暂停游戏" @click="pauseGame">Ⅱ</button>
    </div>
    <div v-if="appState === 'BATTLE_LOADING'" class="absolute inset-0 z-30 grid place-items-center bg-[#1F1E1C]/75 text-xl font-bold tracking-[.2em] text-[#F5EFE2]">
      正在整军布阵
    </div>
    <div v-if="isPortrait && appState !== 'MAIN_MENU' && appState !== 'ORIGIN_SELECT'" class="absolute inset-0 z-30 grid place-items-center bg-[#1F1E1C]/90 px-8 text-center text-[#F5EFE2]">
      <div><div class="mb-4 text-6xl text-[#D9A441]">↻</div><h1 class="text-2xl font-bold tracking-[.2em]">请旋转至横屏游玩</h1><p class="mt-3 text-sm opacity-80">山河辽阔，请横持设备进入战场</p></div>
    </div>
    <div v-else-if="showPause" class="absolute inset-0 z-30 grid place-items-center overflow-y-auto bg-[#1F1E1C]/75 px-6 py-8 text-[#F5EFE2] backdrop-blur-sm">
      <section class="w-full max-w-md rounded-xl border border-[#D9A441] bg-[#1F1E1C]/95 p-6 text-center">
        <h1 class="mb-6 text-3xl font-bold tracking-[.25em]">暂歇片刻</h1>
        <button class="mb-3 min-h-12 w-full rounded-lg bg-[#3A8C7D] font-bold" @click="continueGame">
          {{ appState === 'BATTLE_ACTIVE' ? '继续战斗' : '继续游戏' }}
        </button>
        <button class="mb-3 min-h-12 w-full rounded-lg border border-[#D9A441] font-semibold" @click="showSettings = true">游戏设置</button>
        <template v-if="appState === 'OVERWORLD'">
          <div class="mt-3 border-t border-[#D9A441]/35 pt-4">
            <h2 class="mb-2 text-sm font-bold text-[#D9A441]">保存进度 · 手动三槽</h2>
            <div v-for="slot in manualSaveSlots" :key="slot" class="mb-2 grid grid-cols-[1fr_auto] gap-2">
              <button class="min-h-12 rounded border border-[#D9A441]/60 px-3 text-left text-sm" @click="saveManualSlot(slot)">
                {{ slot === 'slot_1' ? '手动存档一' : slot === 'slot_2' ? '手动存档二' : '手动存档三' }}
              </button>
              <button class="min-h-12 rounded border border-[#D9A441]/40 px-3 text-xs" @click="exportManualSlot(slot)">导出 JSON</button>
            </div>
          </div>
          <button class="mt-2 min-h-12 w-full rounded-lg border border-[#C83E37] text-[#F07469]" @click="returnToMainMenu">返回主菜单</button>
        </template>
        <button v-else class="mt-2 min-h-12 w-full rounded-lg border border-[#C83E37] text-[#F07469]" @click="retreatFromBattle">撤离返回</button>
      </section>
    </div>
    <Transition name="notice">
      <div v-if="toast" role="status" class="pointer-events-none absolute bottom-[max(1.5rem,var(--safe-area-bottom))] left-1/2 z-50 -translate-x-1/2 rounded border border-[#D9A441]/70 bg-[#1F1E1C]/85 px-5 py-3 text-center text-sm text-[#F5EFE2] shadow-xl">{{ toast }}</div>
    </Transition>
    <TownModal v-model="showTown" :town-id="townId" />
    <PartyModal v-model="showParty" />
    <EncounterModal v-model="showEncounter" :assessment="encounterAssessment" :enemy-name="enemyName" @engage="engageEncounter" @retreat="retreatEncounter" />
    <SettingsModal v-model="showSettings" @toggle-fullscreen="manager?.toggleFullscreen()" />
    <BattleResultModal
      v-model="showBattleResult"
      :result="battleResult"
      :primary-action-label="activeBattleIsSkirmish ? '再来一战（50v50）' : '返回大地图'"
      :secondary-action-label="activeBattleIsSkirmish ? '返回主菜单' : '关闭结算'"
      @rematch="rematchBattle"
      @close="finishBattleResult"
    />
    <DebugOverlay v-if="scene" :stats="stats" @spawn-skirmish="debugSkirmish" @gather-units="debugGather" @add-copper="debugCopper" @max-morale="debugMorale" />
  </main>
</template>

<style scoped>
.notice-enter-active,.notice-leave-active{transition:opacity .15s,transform .15s}
.notice-enter-from,.notice-leave-to{opacity:0;transform:translate(-50%,6px)}
.pause-placement{top:calc(max(.5rem,var(--safe-area-top)) + 4.2rem)}
</style>
