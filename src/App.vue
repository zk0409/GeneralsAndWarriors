<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import enemyPartiesJson from './config/enemyParties.json'
import townsJson from './config/towns.json'
import { bgmManager } from './audio/BgmManager'
import { BattleScene } from './battle/BattleScene'
import { battleModifiers, buildBattleConfig } from './battle/CampaignBattleConfig'
import { createSkirmish50v50Config, createTournamentConfig, simulateSendTroops, type BattleLaunchConfig } from './battle/CombatEngine'
import { audioSynth } from './engine/AudioSynth'
import KingdomModal from './ui/KingdomModal.vue'
import ClanModal from './ui/ClanModal.vue'
import { InputManager } from './engine/InputManager'
import { RendererManager } from './engine/RendererManager'
import { OverworldScene } from './overworld/OverworldScene'
import { useGameStore } from './store/useGameStore'
import { prepareBattleResult, type CampaignResult } from './store/gameProgression'
import { useSaveStore, type SaveSlotId } from './store/useSaveStore'
import { useSettingsStore } from './store/useSettingsStore'
import { useWorldStore } from './store/useWorldStore'
import type { BattleDebugStats, BattleResultSummary } from './types/battle'
import type { AppSceneState, CharacterCreationPayload, KingdomFlagColor, TroopStack } from './types/game'
import type { EncounterAssessment, EnemyPartyTemplate, TownConfig } from './types/overworld'
import BattleHUD from './ui/BattleHUD.vue'
import BattleResultModal from './ui/BattleResultModal.vue'
import DebugOverlay from './ui/DebugOverlay.vue'
import EncounterModal from './ui/EncounterModal.vue'
import MainMenu from './ui/MainMenu.vue'
import OriginSelectModal from './ui/OriginSelectModal.vue'
import OverworldHUD from './ui/OverworldHUD.vue'
import PartyModal from './ui/PartyModal.vue'
import PauseMenu from './ui/PauseMenu.vue'
import SettingsModal from './ui/SettingsModal.vue'
import TownModal from './ui/TownModal.vue'

const settings = useSettingsStore()
const game = useGameStore()
const saveStore = useSaveStore()
const world = useWorldStore()
const enemyTemplates = enemyPartiesJson as EnemyPartyTemplate[]
const towns = townsJson as TownConfig[]
const debugEnabled = new URLSearchParams(window.location.search).get('debug') === '1'
const flagHexByColor: Record<KingdomFlagColor, string> = {
  vermilion: '#B8322A',
  jade: '#438A78',
  ink: '#393B3A',
  gold: '#BE913E',
}
const canvas = ref<HTMLCanvasElement | null>(null)
const appState = ref<AppSceneState>('MAIN_MENU')
const isPortrait = ref(false)
const showPause = ref(false)
const showSettings = ref(false)
const showKingdom = ref(false)
const showClan = ref(false)
const showTown = ref(false)
const showParty = ref(false)
const townId = ref<string | null>(null)
const showEncounter = ref(false)
type EncounterMode = 'field' | 'siege_attack' | 'siege_defense' | 'hideout'
const encounterMode = ref<EncounterMode>('field')
const siegeTownId = ref<string | null>(null)
const encounterEnemyId = ref<string | null>(null)
const encounterAssessment = ref<EncounterAssessment | null>(null)
const showBattleResult = ref(false)
const battleResult = ref<CampaignResult | null>(null)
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
let activeBattleMode: EncounterMode = 'field'
let activeSiegeTownId: string | null = null
let partyCountsBeforeBattle: Record<string, number> = {}
let activeBattleIsSkirmish = false
// 比武独立结算，保留入场时的战役血量和返城提示。
let activeBattleIsTournament = false
let campaignHpBeforeTournament = 0
const arenaNotice = ref('')

const overworldScene = computed(() => scene.value instanceof OverworldScene ? scene.value : null)
const battleScene = computed(() => scene.value instanceof BattleScene ? scene.value : null)
const campaignModifiers = computed(() => battleModifiers(game.activeSkillModifiers))
const playerFlagHex = computed(() => game.kingdom ? flagHexByColor[game.kingdom.flagColor] : game.hero.banner.bgColor)
const enemyName = computed(() => {
  if (encounterMode.value === 'hideout') return game.banditHideouts.find(c => c.id === encounterEnemyId.value)?.name ?? '强盗藏身处'
  if (encounterMode.value === 'siege_attack' && siegeTownId.value) {
    const targetTown = towns.find((entry) => entry.id === siegeTownId.value)
    return `${targetTown?.name ?? '敌方据点'}守军`
  }
  const enemy = world.worldEnemies.find((entry) => entry.id === encounterEnemyId.value)
  const lord = world.worldLords.find((entry) => entry.id === encounterEnemyId.value)
  const baseName = lord?.name ?? enemyTemplates.find((template) => template.id === enemy?.templateId)?.name ?? '野外敌军'
  if (encounterMode.value === 'siege_defense' && siegeTownId.value) {
    const targetTown = towns.find((entry) => entry.id === siegeTownId.value)
    return `${targetTown?.name ?? '城池'}守城战 · ${baseName}`
  }
  return baseName
})
const modalOpen = computed(() => showTown.value || showParty.value || showClan.value || showEncounter.value || showSettings.value || showKingdom.value || showBattleResult.value)

function notify(message: string): void {
  toast.value = message
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { toast.value = '' }, 2200)
}

// 铭牌、任务追踪与地面点击共用夜袭判定，白天到达时留在营地外等候玩家决定。
function openHideout(id: string): void {
  if (modalOpen.value || !overworldScene.value) return
  const assessment = game.startHideoutRaid(id)
  if (!assessment) return notify('夜袭时段为 20 时至次日 5 时，请在匪巢附近等待')
  overworldScene.value.setWaiting(false)
  encounterMode.value = 'hideout'
  encounterEnemyId.value = id
  siegeTownId.value = null
  encounterAssessment.value = game.companionPower ? world.assessEncounter(id, assessment.playerPower + game.companionPower) : assessment
  showEncounter.value = true
}

function setupOverworld(sceneInstance: OverworldScene): void {
  sceneInstance.onEnterTown = (id) => {
    // 行军控制器按目标编号回调抵达事件，匪巢不打开城镇设施。
    if (game.banditHideouts.some(c => c.id === id)) return openHideout(id)
    arenaNotice.value = ''
    townId.value = id
    showTown.value = true
    inputs?.resetTransientInputs()
  }
  sceneInstance.onEncounter = (id) => {
    if (modalOpen.value) return
    if (game.banditHideouts.some(c => c.id === id)) return openHideout(id)
    // 主动拜访领主时，即使身处己方城门也保留交谈选项。
    const lord = world.worldLords.find((entry) => entry.id === id)
    if (lord && (lord.action === 'resting' || !lord.troops.some(stack => stack.count > 0))) return
    const nearbyOwnedTown = !lord && towns.find((town) => (
      town.settlementType !== 'village' && world.townStates[town.id]?.ownerId === 'player'
      && Math.hypot(game.playerMapPos.x - town.x, game.playerMapPos.z - town.z) <= 7.5
    ))
    if (nearbyOwnedTown) {
      openSiegeDefenseEncounter(nearbyOwnedTown.id, id)
      return
    }
    encounterMode.value = 'field'
    siegeTownId.value = null
    encounterEnemyId.value = id
    encounterAssessment.value = world.assessEncounter(id, game.playerPowerScore)
    showEncounter.value = true
    inputs?.resetTransientInputs()
  }
}

function openSiegeAttackEncounter(targetTownId: string): void {
  const targetTown = towns.find((entry) => entry.id === targetTownId)
  if (!targetTown) return
  // 从王国列表调兵时同时清掉旧路线，撤围后不会继续走向上一处目标。
  overworldScene.value?.setWaiting(false)
  overworldScene.value?.party.resetPosition(targetTown.x, targetTown.z + 3.2)
  overworldScene.value?.camera.centerOn(targetTown.x, targetTown.z)
  encounterMode.value = 'siege_attack'
  siegeTownId.value = targetTownId
  encounterEnemyId.value = targetTownId === 'heifeng'
    ? (world.worldEnemies.find((enemy) => enemy.templateId === 'heifeng_boss' && !enemy.defeated)?.id ?? null)
    : null
  encounterAssessment.value = world.assessSiegeEncounter(targetTownId, 'siege_attack', game.playerPowerScore)
  showEncounter.value = true
  inputs?.resetTransientInputs()
}

function openSiegeDefenseEncounter(targetTownId: string, attackerId: string): void {
  const targetTown = towns.find((entry) => entry.id === targetTownId)
  if (!targetTown) return
  overworldScene.value?.setWaiting(false)
  overworldScene.value?.party.resetPosition(targetTown.x, targetTown.z)
  overworldScene.value?.camera.centerOn(targetTown.x, targetTown.z)
  encounterMode.value = 'siege_defense'
  siegeTownId.value = targetTownId
  encounterEnemyId.value = attackerId
  encounterAssessment.value = world.assessSiegeEncounter(
    targetTownId,
    'siege_defense',
    game.playerPowerScore,
    attackerId,
    game.hasWardenGovernor(targetTownId),
  )
  showEncounter.value = true
  inputs?.resetTransientInputs()
}

function syncTownOwnership(): void {
  const current = overworldScene.value
  if (!current) return
  for (const [id, state] of Object.entries(world.townStates)) {
    current.chunkManager.setTownFaction(id, state.ownerId, playerFlagHex.value, state.ownerFactionId)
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
    manager.setShadowQuality(settings.quality)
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
        const hero = scene.value.combat.hero
        const previousCooldown = hero.cooldown
        scene.value.update(dt, inputs.sample(), window.innerWidth, window.innerHeight)
        // 引擎内建单手、双手与拉弓速度；其余三种武器仅在动作起始帧缩短一次冷却。
        if (!activeBattleIsSkirmish && !activeBattleIsTournament && hero.cooldown > previousCooldown && hero.attackTime > 0) {
          const m = campaignModifiers.value
          if (hero.weaponSubType === 'polearm' && hero.hitPending) {
            hero.cooldown /= m.polearmSpeedMul
            hero.windup /= m.polearmSpeedMul
            hero.attackDuration /= m.polearmSpeedMul
            hero.attackTime /= m.polearmSpeedMul
          } else if (hero.weaponSubType === 'crossbow') hero.cooldown /= m.crossbowSpeedMul
          else if (hero.weaponSubType === 'throwing') hero.cooldown /= m.throwingSpeedMul
        }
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
  syncTownOwnership()
  appState.value = 'OVERWORLD'
  bgmManager.setScene('overworld')
  showPause.value = false
  showTown.value = false
  showParty.value = false
  showClan.value = false
  showEncounter.value = false
  showKingdom.value = false
}

function startNewGame(payload: CharacterCreationPayload): void {
  // 创建接口已重置沙盒并定位出生城，清掉上一局的临时避战时间。
  game.initFromCharacterCreation(payload)
  world.retreatImmunityRemaining = 0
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
  const isSiegeTrack = config.battleType === 'siege_attack'
    || config.battleType === 'siege_defense'
    || activeEnemyTemplateId === 'heifeng_boss'
  bgmManager.setScene(isSiegeTrack ? 'siege_boss' : 'battle')
  activeBattleIsSkirmish = isSkirmish
  activeBattleIsTournament = config.battleType === 'tournament'
  inputs = new InputManager(canvas.value)
  inputs.cameraSensitivity = settings.cameraSensitivity
  inputs.joystickMode = settings.joystickMode
  inputs.enabled = true
  showPause.value = false
}

// 对阵和押金由城镇保存，竞技场只按本轮指定武器装载临时名册。
function enterTournament(): void {
  const match = game.tournamentState
  if (!showTown.value || match?.status !== 'active' || match.townId !== townId.value) return
  const round = match.rounds[match.round - 1]
  if (!round || !world.isOpenCity(match.townId)) return
  campaignHpBeforeTournament = game.hero.hp
  activeEnemyTemplateId = null
  showTown.value = false
  saveStore.autoSave()
  switchToBattle(createTournamentConfig(match.round as 1 | 2 | 3, world.getItem(round.weaponId)?.weaponType))
}

// 两种出战方式共用宣战、驻军、敌将与战前人数快照。
function engageEncounter(sendTroops = false): void {
  const assessment = encounterAssessment.value
  if (!assessment || appState.value !== 'OVERWORLD') return
  activeBattleMode = encounterMode.value
  activeSiegeTownId = siegeTownId.value
  // 玩家确认开战后才计算架设器械的工期；取消围攻不耗时、不授予工程经验。
  if (activeBattleMode === 'siege_attack' && activeSiegeTownId) game.prepareSiege(activeSiegeTownId)
  partyCountsBeforeBattle = {}
  for (const stack of game.party) {
    partyCountsBeforeBattle[stack.troopId] = (partyCountsBeforeBattle[stack.troopId] ?? 0) + stack.count
  }
  const garrison: TroopStack[] = []
  if (activeBattleMode === 'siege_defense' && activeSiegeTownId) {
    garrison.push(...(world.townStates[activeSiegeTownId]?.garrison ?? []))
    if (game.hasWardenGovernor(activeSiegeTownId)) garrison.push({ troopId: 'shieldman', count: 4, wounded: 0, xpPool: 0 })
  }
  const enemyLordId = world.worldLords.find(entry => entry.id === encounterEnemyId.value)?.id ?? null
  const enemy = world.worldEnemies.find((entry) => entry.id === encounterEnemyId.value)
  if (assessment.encounterType === 'lord' && assessment.factionId && !assessment.hostile) {
    world.setFactionWar(world.playerFactionId ?? 'player', assessment.factionId, true)
  }
  activeEnemyTemplateId = activeBattleMode === 'siege_attack'
    ? activeSiegeTownId === 'heifeng' ? 'heifeng_boss' : 'elite_large'
    : activeBattleMode === 'hideout' ? 'hideout' : enemy?.templateId ?? enemyLordId ?? 'rebel_medium'
  world.encounterLordId = null
  showEncounter.value = false
  // 夜袭始终采用遭遇时的健康精锐快照，亲征和坐镇的后备兵均不得混入。
  const playerStacks = activeBattleMode === 'hideout' ? assessment.playerTroops ?? [] : game.party
  const skillModifiers = campaignModifiers.value
  if (sendTroops) {
    // 保留地图并暂停推进，待玩家确认缴获与收押后统一写回战役。
    activeBattleIsSkirmish = activeBattleIsTournament = false
    battleResult.value = prepareBattleResult(simulateSendTroops({
      playerParty: [...playerStacks, ...garrison], enemyParty: assessment.enemyTroops ?? enemy?.troops ?? [], mode: activeBattleMode, skillModifiers,
      tacticsLevel: game.hero.stats.leadership + (game.kingdom?.generals.some(g => g.appointment === 'companion' && g.trait === 'strategist') ? 3 : 0),
      heroPowerBonus: (game.hero.stats.might + game.companionMightBonus) * 12 + game.hero.stats.vitality * 5 + game.hero.level * 20 + game.companionPower, enemyLordId,
    }), activeBattleMode, true)
    appState.value = 'BATTLE_RESULT'
    showBattleResult.value = true
    return
  }
  const config = buildBattleConfig(game, enemy, {
    battleType: activeBattleMode, playerStacks, enemyStacks: assessment.enemyTroops, allyGarrisonStacks: garrison, skillModifiers,
  })
  switchToBattle({ ...config, enemyLordId })
}

function retreatEncounter(): void {
  const current = overworldScene.value
  const enemyId = encounterEnemyId.value
  world.encounterLordId = null
  // 撤离匪巢仅解散突击队，营地和关联任务仍可再次挑战。
  if (encounterMode.value === 'hideout') {
    world.raidParty = []
    world.raidTargetId = null
    encounterMode.value = 'field'
    encounterEnemyId.value = null
    encounterAssessment.value = null
    showEncounter.value = false
    return
  }
  // 礼貌告辞不驱赶领主，也不会触发撤退保护或守城损失。
  if (encounterAssessment.value?.hostile === false) {
    showEncounter.value = false
    encounterAssessment.value = null
    encounterEnemyId.value = null
    return
  }
  if (encounterMode.value === 'siege_defense' && siegeTownId.value) {
    const state = world.townStates[siegeTownId.value]
    if (state) {
      state.treasury = Math.floor(state.treasury * 0.5)
      state.foodReserve = Math.floor(state.foodReserve * 0.5)
      state.prosperity = Math.max(20, state.prosperity - 10)
    }
  }
  if (current && enemyId) current.ai.pushEnemyAwayAfterRetreat(enemyId, current.party.position.x, current.party.position.z)
  else world.startRetreatImmunity(3)
  showEncounter.value = false
  encounterAssessment.value = null
  encounterMode.value = 'field'
  siegeTownId.value = null
  notify('撤退成功（3 秒遇敌保护）')
}

function finishBattleResult(selection?: CampaignResult): void {
  // 只结算一次；战役结果回写世界后立即自动存档。
  if (!battleResult.value) return
  const result = selection ?? battleResult.value
  showBattleResult.value = false
  let postBattleNotice = ''
  if (!activeBattleIsSkirmish) {
    const goldBefore = game.gold
    // 先保留战场血量；结算升级可能补满血，最后仍回写真实战损。
    const remainingHp = battleScene.value?.combat.hero.hp ?? game.hero.hp
    game.applyPostBattleResult(result, activeEnemyTemplateId ?? 'bandit_small')
    game.hero.hp = Math.max(1, Math.min(game.hero.maxHp, remainingHp))
    if (activeBattleMode === 'siege_defense' && activeSiegeTownId) {
      world.applyGarrisonCasualties(activeSiegeTownId, result.player.casualtiesByTroop, partyCountsBeforeBattle)
      const defendedState = world.townStates[activeSiegeTownId]
      if (result.victory) {
        if (encounterEnemyId.value) world.markEnemyDefeated(encounterEnemyId.value, game.day)
        world.maintainWorldEnemies()
        if (defendedState) defendedState.prosperity = Math.min(100, defendedState.prosperity + 5)
        game.renown += 10
        const defendedName = towns.find((entry) => entry.id === activeSiegeTownId)?.name ?? '城池'
        postBattleNotice = `守城大捷！已击退进犯${defendedName}之敌`
      } else if (defendedState) {
        defendedState.treasury = Math.floor(defendedState.treasury * 0.5)
        defendedState.foodReserve = Math.floor(defendedState.foodReserve * 0.5)
        defendedState.prosperity = Math.max(15, defendedState.prosperity - 12)
      }
    } else if (activeBattleMode === 'siege_attack' && activeSiegeTownId) {
      if (result.victory) {
        world.setTownOwnership(activeSiegeTownId, 'player')
        if (activeSiegeTownId === 'heifeng') {
          const boss = world.worldEnemies.find((enemy) => enemy.templateId === 'heifeng_boss' && !enemy.defeated)
          if (boss) world.markEnemyDefeated(boss.id, game.day)
        } else {
          game.renown += 15
        }
        if (encounterEnemyId.value) world.markEnemyDefeated(encounterEnemyId.value, game.day)
        world.maintainWorldEnemies()
        const capturedName = towns.find((entry) => entry.id === activeSiegeTownId)?.name ?? '据点'
        postBattleNotice = `攻克${capturedName}！已收归麾下领地`
      }
    } else if (activeBattleMode === 'hideout') {
      // 世界商店清除营地后会自动完成同一实体的任务，不再手工发放第二份奖励。
      if (result.victory && encounterEnemyId.value) {
        const quest = game.activeQuests.find(q => q.targetId === encounterEnemyId.value)
        world.markEnemyDefeated(encounterEnemyId.value, game.day)
        postBattleNotice = quest ? `匪巢肃清 · 委托完成 +${quest.rewardGold} 第纳尔` : '匪巢肃清，附近商路恢复平静'
      }
      world.raidParty = []
      world.raidTargetId = null
    } else if (result.victory && encounterEnemyId.value) {
      world.markEnemyDefeated(encounterEnemyId.value, game.day)
      world.maintainWorldEnemies()
      if (activeEnemyTemplateId === 'heifeng_boss') {
        world.setTownOwnership('heifeng', 'player')
        postBattleNotice = '讨平黑风寨！据点已归入麾下'
      }
    }
    if (!result.victory && game.gold > goldBefore + result.copperGained) {
      postBattleNotice = '乡民援助：已补给第纳尔与新兵'
    }
    saveStore.autoSave()
  }
  battleResult.value = null
  presentedResult = null
  activeEnemyTemplateId = null
  activeBattleMode = 'field'
  activeSiegeTownId = null
  encounterMode.value = 'field'
  siegeTownId.value = null
  encounterEnemyId.value = null
  if (activeBattleIsSkirmish) returnToMainMenu()
  else {
    openOverworld()
    if (postBattleNotice) notify(postBattleNotice)
  }
}

function showBattleResultIfNeeded(): void {
  const current = battleScene.value
  const state = current?.getBattleHudState()
  if (!state?.battleEnded || !state.result || state.result === presentedResult) return
  // 比武结束立即返城，跳过战损、战利品和战役胜场结算，撤离亦按淘汰处理。
  if (activeBattleIsTournament) {
    activeBattleIsTournament = false
    const match = game.tournamentState!
    const round = match.round
    game.resolveTournamentRound(!!state.result.victory)
    game.hero.hp = campaignHpBeforeTournament
    townId.value = match.townId
    arenaNotice.value = match.status === 'champion'
      ? `夺冠喜报！${world.getItem(match.prizeItemId)?.name} 已入库 · 奖金 ${match.prizeGold} · 彩金 ${match.pendingPayout} · 声望 +20`
      : match.status === 'eliminated' ? `第 ${round} 轮惜败，本届比武已结束。` : `第 ${round} 轮获胜，晋级第 ${match.round} 轮！`
    saveStore.autoSave()
    openOverworld()
    showTown.value = true
    return
  }
  presentedResult = state.result
  battleResult.value = activeBattleIsSkirmish ? state.result : prepareBattleResult(state.result, activeBattleMode, false)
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
  // 从暂停菜单撤离后发起重赛，也要恢复渲染循环。
  manager?.resume()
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

// 主菜单尚无渲染器，全屏请求仍须在点击事件内直接发起。
async function toggleFullscreen(): Promise<void> {
  if (manager) return manager.toggleFullscreen()
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    notify('当前设备无法切换全屏')
  }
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
  bgmManager.setScene('main_menu')
  showPause.value = false
  showBattleResult.value = false
  showSettings.value = false
  showKingdom.value = false
  showClan.value = false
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
  notify('已增加 1000 第纳尔')
}

function debugMorale(): void {
  game.morale = 100
  battleScene.value?.fillHeroRage()
  notify('士气与战意已满')
}

watch(() => settings.bgmVolume, (value) => bgmManager.setVolume(value), { immediate: true })
watch(() => settings.sfxVolume, (value) => audioSynth.setVolume(value), { immediate: true })
watch(() => settings.muted, (value) => {
  bgmManager.setMuted(value)
  audioSynth.setMuted(value)
}, { immediate: true })
watch([() => Object.values(world.townStates).map((state) => [state.ownerId, state.ownerFactionId]), playerFlagHex], syncTownOwnership)
watch(() => settings.dprMultiplier, (value) => manager?.setDprMultiplier(value))
watch(() => settings.cameraSensitivity, (value) => { if (inputs) inputs.cameraSensitivity = value })
watch(() => settings.joystickMode, (value) => { if (inputs) inputs.joystickMode = value })
watch(() => settings.outlineEnabled, (value) => battleScene.value?.setOutlineEnabled(value))
watch(() => settings.particleDensity, (value) => battleScene.value?.setParticleDensity(value))
watch(() => settings.quality, (value) => {
  manager?.setShadowQuality(value)
  battleScene.value?.setQuality(value)
})
watch(showSettings, (visible) => { if (visible) inputs?.resetTransientInputs() })
watch(() => [game.hero.originId, game.hero.equipment.horseId], () => {
  // 出身主题或战马槽变化时即时刷新大地图主角棋子。
  overworldScene.value?.party.refreshHeroVisual()
})
watch([showTown, showParty, showEncounter, showSettings, showKingdom, showClan, showBattleResult], (open, previous) => {
  // 模态打开时暂停世界并清空地图触点，城镇或军帐关闭后自动存档。
  if (modalOpen.value) inputs?.resetTransientInputs()
  const current = overworldScene.value
  if (current) {
    current.modalOpen = modalOpen.value
    current.camera.enabled = !current.modalOpen
  }
  // 战报由结算流程自行存档，其他面板收起时保存任命、任务和装备。
  if (appState.value === 'OVERWORLD' && previous.slice(0, -1).some((wasOpen, i) => wasOpen && !open[i])) saveStore.autoSave()
})

onMounted(() => {
  startBattleResultRefresh()
  bgmManager.setScene('main_menu')
})
onBeforeUnmount(() => {
  window.clearTimeout(statsTimer)
  window.clearTimeout(toastTimer)
  window.clearInterval(battleResultTimer)
  disposeActiveScene()
  manager?.dispose()
  manager = null
  bgmManager.dispose()
  audioSynth.dispose()
})
</script>

<template>
  <main class="relative h-full w-full overflow-hidden bg-[#181c21]" :class="{ 'debug-layout': debugEnabled }">
    <!-- 八种家徽共用矢量轮廓，创建预览与军帐直接引用存档中的纹章编号。 -->
    <svg class="pointer-events-none absolute h-0 w-0" aria-hidden="true">
      <defs>
        <path id="clan-eagle" d="M32 15 23 6 12 9 23 13 25 23 4 13 7 28 16 31 3 34 13 40 23 37 15 49 27 43 22 55 32 61 42 55 37 43 49 49 41 37 51 40 61 34 48 31 57 28 60 13 39 23 41 13 52 9 41 6Z"/>
        <path id="clan-lion" fill-rule="evenodd" d="M32 2 41 9 55 7 54 18 62 28 55 35 57 48 47 45 42 57 32 62 22 57 17 45 7 48 9 35 2 28 10 18 9 7 23 9ZM14 18 20 35 25 43 32 49 39 43 44 35 50 18 36 23 32 17 28 23ZM19 24 28 27 26 30ZM45 24 36 27 38 30ZM26 35H38L32 41Z"/>
        <path id="clan-wolf" fill-rule="evenodd" d="M5 3 24 16 32 12 40 16 59 3 54 25 62 39 48 34 43 49 32 61 21 49 16 34 2 39 10 25ZM13 14 17 23 21 21ZM51 14 47 23 43 21ZM16 27 29 31 27 36ZM48 27 35 31 37 36ZM26 46H38L32 53Z"/>
        <path id="clan-axe" d="M29 3H35V59L32 63 29 59ZM4 6Q16 14 28 12V26Q14 24 5 35Q-2 21 4 6ZM60 6Q48 14 36 12V26Q50 24 59 35Q66 21 60 6Z"/>
        <path id="clan-crescent" d="M51 9A28 28 0 1 0 59 46 24 24 0 0 1 51 9ZM44 14 47 24 58 24 49 30 53 40 44 34 35 40 39 30 30 24 41 24Z"/>
        <path id="clan-oak" d="M31 2Q42 3 44 14Q57 11 56 24Q67 35 54 41L43 40 36 45 38 54 50 60H14L26 54 28 45 21 40 10 41Q-3 35 8 24Q7 11 20 14Q22 3 31 2ZM29 38 16 29 27 33 32 19 37 33 48 29 35 38 32 43Z" fill-rule="evenodd"/>
        <path id="clan-dragon" d="M5 36 8 13 29 25 17 5 42 13 55 4 53 16 63 24 60 32 46 24 37 29Q65 46 43 58Q25 67 11 50L25 55Q49 57 37 44L26 37 15 46 19 31Z"/>
        <path id="clan-sun" fill-rule="evenodd" d="M32 1 38 16 54 10 48 26 63 32 48 38 54 54 38 48 32 63 26 48 10 54 16 38 1 32 16 26 10 10 26 16ZM20 32a12 12 0 1 0 24 0 12 12 0 1 0-24 0M23 32a9 9 0 1 0 18 0 9 9 0 1 0-18 0"/>
      </defs>
    </svg>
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
    <OverworldHUD v-if="overworldScene" :scene="overworldScene" :player-flag-hex="playerFlagHex" @open-party="showParty = true" @open-clan="showClan = true" />
    <BattleHUD
      v-if="battleScene && inputs && appState === 'BATTLE_ACTIVE'"
      :input="inputs"
      :scene="battleScene"
      :sensitivity="settings.cameraSensitivity"
      :joystick-mode="settings.joystickMode"
    />
    <!-- 大地图入口留在左下；战场入口独占左上，避开地图、摇杆和技能区。 -->
    <div
      v-if="appState === 'OVERWORLD' || appState === 'BATTLE_ACTIVE'"
      class="pointer-events-none absolute left-[max(.75rem,var(--safe-area-left))] z-20"
      :class="appState === 'OVERWORLD'
        ? 'bottom-[max(.75rem,var(--safe-area-bottom))]'
        : 'top-[max(.5rem,var(--safe-area-top))]'"
    >
      <button class="pointer-events-auto grid min-h-12 min-w-12 place-items-center rounded-full border border-[#D9A441] bg-[#1F1E1C]/75 text-lg text-[#F5EFE2]" aria-label="暂停游戏" title="暂停游戏" @click="pauseGame">Ⅱ</button>
    </div>
    <button
      v-if="appState === 'OVERWORLD'"
      class="primary absolute bottom-[max(.75rem,var(--safe-area-bottom))] left-[calc(max(.75rem,var(--safe-area-left))+56px)] z-20 min-h-12 min-w-16 px-3"
      @click="showKingdom = true"
    >朝政</button>
    <div v-if="appState === 'BATTLE_LOADING'" class="absolute inset-0 z-30 grid place-items-center bg-[#1F1E1C]/75 text-xl font-bold tracking-[.2em] text-[#F5EFE2]">
      正在整军布阵
    </div>
    <div v-if="isPortrait && appState !== 'MAIN_MENU' && appState !== 'ORIGIN_SELECT'" class="absolute inset-0 z-30 grid place-items-center bg-[#1F1E1C]/90 px-8 text-center text-[#F5EFE2]">
      <div><div class="mb-4 text-6xl text-[#D9A441]">↻</div><h1 class="text-2xl font-bold tracking-[.2em]">请旋转至横屏游玩</h1><p class="mt-3 text-sm opacity-80">山河辽阔，请横持设备进入战场</p></div>
    </div>
    <PauseMenu
      v-else-if="showPause"
      :notice="toast"
      :campaign="appState === 'OVERWORLD'"
      @resume="continueGame"
      @settings="showSettings = true"
      @save="saveManualSlot"
      @export="exportManualSlot"
      @exit="returnToMainMenu"
      @retreat="retreatFromBattle"
    />
    <Transition name="notice">
      <div v-if="toast && !showPause && !modalOpen && !showBattleResult" role="status" class="pointer-events-none absolute bottom-[max(1.5rem,var(--safe-area-bottom))] left-1/2 z-20 max-w-[34vw] -translate-x-1/2 rounded border border-[#D9A441]/70 bg-[#1F1E1C]/85 px-3 py-2 text-center text-xs text-[#F5EFE2] shadow-xl">{{ toast }}</div>
    </Transition>
    <TownModal v-model="showTown" :town-id="townId" :arena-notice="arenaNotice" @tournament="enterTournament" @siege-attack="openSiegeAttackEncounter" @siege-defense="openSiegeDefenseEncounter"
      @wait="overworldScene?.setMoveSpeedScale(2); overworldScene?.setWaiting(true)"
      @visit-lord="overworldScene?.approachLord($event)" />
    <KingdomModal v-model="showKingdom" @siege-attack="openSiegeAttackEncounter" @siege-defense="openSiegeDefenseEncounter" />
    <ClanModal v-if="showClan" v-model="showClan" />
    <PartyModal v-model="showParty" />
    <EncounterModal v-model="showEncounter" :assessment="encounterAssessment" :enemy-name="enemyName" :mode="encounterMode" @engage="engageEncounter()" @send-troops="engageEncounter(true)" @retreat="retreatEncounter" />
    <SettingsModal v-model="showSettings" :notice="toast" @toggle-fullscreen="toggleFullscreen" />
    <BattleResultModal
      v-model="showBattleResult"
      :result="battleResult"
      :campaign="!activeBattleIsSkirmish"
      :primary-action-label="activeBattleIsSkirmish ? '再来一战（50v50）' : '返回大地图'"
      :secondary-action-label="activeBattleIsSkirmish ? '返回主菜单' : '关闭结算'"
      @rematch="rematchBattle"
      @close="finishBattleResult"
    />
    <DebugOverlay v-if="debugEnabled && scene && !modalOpen && !showPause && !showBattleResult && !isPortrait" :stats="stats" :overworld="!!overworldScene" @spawn-skirmish="debugSkirmish" @gather-units="debugGather" @add-copper="debugCopper" @max-morale="debugMorale" />
  </main>
</template>

<style scoped>
.notice-enter-active,.notice-leave-active{transition:opacity .15s,transform .15s}
.notice-enter-from,.notice-leave-to{opacity:0;transform:translate(-50%,6px)}
</style>
