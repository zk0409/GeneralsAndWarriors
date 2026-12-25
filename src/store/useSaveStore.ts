import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { useGameStore } from './useGameStore'
import { useWorldStore } from './useWorldStore'
import type { LordAction, VillagerParty, WorldLordEntity } from '../types/overworld'
import factionsJson from '../config/factions.json'
import settlementsJson from '../config/settlements.json'
import troopsJson from '../config/troops.json'
import type {
  ClanBanner,
  CultureId,
  HeroOriginId,
  HeroState,
  KingdomFlagColor,
  KingdomState,
  QuestProgress,
  SaveData,
  TroopStack,
  WorldFactionId,
} from '../types/game'

// 旧兵种和四座旧据点在归一化时迁移，玩家、驻军、野怪及任务共用映射。
const legacyTroops: Record<string, string> = {
  militia: 'empire_recruit', shieldman: 'empire_infantry', heavy_inf: 'empire_legionary',
  archer: 'empire_archer', crossbow: 'empire_palatine_archer',
  light_cav: 'empire_horseman', heavy_cav: 'empire_elite_cataphract',
}
const legacyTowns: Record<string, string> = {
  yunjing: 'zeonica', yanmen: 'nevyansk', heifeng: 'thorios', qingxi: 'quyaz',
}
const troopIds = new Set(troopsJson.map((troop) => troop.id))
const factionIds = new Set([...factionsJson.map((faction) => faction.id), 'player'])

export type SaveSlotId = 'auto' | 'slot_1' | 'slot_2' | 'slot_3'

export interface SaveSlotSummary {
  slot: SaveSlotId
  exists: boolean
  timestamp: number | null
  day: number | null
  heroName: string
  originId: HeroOriginId | null
  gold: number | null
  troopCount: number | null
  mapVersion: string | null
}

const SAVE_SLOTS: SaveSlotId[] = ['auto', 'slot_1', 'slot_2', 'slot_3']
const STORAGE_KEYS: Record<SaveSlotId, string> = {
  auto: 'gw_save_auto_v1',
  slot_1: 'gw_save_slot_1_v1',
  slot_2: 'gw_save_slot_2_v1',
  slot_3: 'gw_save_slot_3_v1',
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function cloneStack(stack: TroopStack): TroopStack {
  return {
    troopId: stack.troopId,
    count: stack.count,
    wounded: stack.wounded,
    xpPool: stack.xpPool,
  }
}

function normalizeStacks(value: unknown): TroopStack[] | null {
  if (!Array.isArray(value)) return null
  const stacks: TroopStack[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.troopId !== 'string') return null
    stacks.push({
      troopId: legacyTroops[item.troopId] ?? (troopIds.has(item.troopId) ? item.troopId : 'empire_recruit'),
      count: Math.max(0, Math.floor(finiteNumber(item.count, 0))),
      wounded: Math.max(0, Math.floor(finiteNumber(item.wounded, 0))),
      xpPool: Math.max(0, Math.floor(finiteNumber(item.xpPool, 0))),
    })
  }
  return stacks
}

function isOriginId(value: unknown): value is HeroOriginId {
  return value === 'commander' || value === 'ranger' || value === 'noble'
}

function normalizeHero(value: unknown): HeroState | null {
  if (!isRecord(value) || !isOriginId(value.originId) || typeof value.name !== 'string') return null
  if (!isRecord(value.stats) || !isRecord(value.equipment)) return null
  const equipment = value.equipment
  const equipmentId = (key: string): string | null => (
    typeof equipment[key] === 'string' ? equipment[key] as string : null
  )
  const cultureIds: CultureId[] = ['empire', 'vlandia', 'sturgia', 'khuzait', 'aserai', 'battania']
  const cultureId = cultureIds.includes(value.cultureId as CultureId) ? value.cultureId as CultureId : 'empire'
  const bannerValue = isRecord(value.banner) ? value.banner : {}
  const banner: ClanBanner = {
    bgColor: typeof bannerValue.bgColor === 'string' ? bannerValue.bgColor : '#6B2D5C',
    sigilColor: typeof bannerValue.sigilColor === 'string' ? bannerValue.sigilColor : '#D9A441',
    iconId: typeof bannerValue.iconId === 'string' ? bannerValue.iconId : 'eagle',
  }
  return {
    name: value.name,
    originId: value.originId,
    cultureId,
    clanName: typeof value.clanName === 'string' && value.clanName.length > 0 ? value.clanName : `${value.name}家族`,
    banner,
    lifeBackgroundIds: Array.isArray(value.lifeBackgroundIds)
      ? value.lifeBackgroundIds.filter((entry): entry is string => typeof entry === 'string')
      : [],
    level: Math.max(1, Math.floor(finiteNumber(value.level, 1))),
    xp: Math.max(0, Math.floor(finiteNumber(value.xp, 0))),
    statPoints: Math.max(0, Math.floor(finiteNumber(value.statPoints, 0))),
    stats: {
      might: Math.max(0, Math.floor(finiteNumber(value.stats.might, 0))),
      leadership: Math.max(0, Math.floor(finiteNumber(value.stats.leadership, 0))),
      vitality: Math.max(0, Math.floor(finiteNumber(value.stats.vitality, 0))),
    },
    hp: Math.max(0, finiteNumber(value.hp, 100)),
    maxHp: Math.max(1, finiteNumber(value.maxHp, 100)),
    equipment: {
      mainWeaponId: equipmentId('mainWeaponId'),
      rangedWeaponId: equipmentId('rangedWeaponId'),
      armorId: equipmentId('armorId'),
      horseId: equipmentId('horseId'),
    },
  }
}

function normalizeQuest(value: unknown): QuestProgress | null {
  if (!isRecord(value)) return null
  const active = value.activeBounty
  if (active === null || active === undefined) {
    return { tutorialStep: Math.max(1, Math.floor(finiteNumber(value.tutorialStep, 1))), activeBounty: null }
  }
  if (!isRecord(active) || typeof active.id !== 'string' || typeof active.townId !== 'string') return null
  if (active.type !== 'hunt' && active.type !== 'deliver') return null
  if (typeof active.targetId !== 'string') return null
  return {
    tutorialStep: Math.max(1, Math.floor(finiteNumber(value.tutorialStep, 1))),
    activeBounty: {
      id: active.id,
      townId: legacyTowns[active.townId] ?? active.townId,
      type: active.type,
      targetId: active.type === 'deliver' ? legacyTowns[active.targetId] ?? active.targetId : active.targetId,
      current: Math.max(0, Math.floor(finiteNumber(active.current, 0))),
      required: Math.max(1, Math.floor(finiteNumber(active.required, 1))),
      rewardGold: Math.max(0, Math.floor(finiteNumber(active.rewardGold, 0))),
    },
  }
}

function normalizeKingdom(value: unknown): KingdomState | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value) || typeof value.name !== 'string') return null
  const colors: KingdomFlagColor[] = ['vermilion', 'jade', 'ink', 'gold']
  if (!colors.includes(value.flagColor as KingdomFlagColor)) return null
  const defaults: KingdomState['generals'] = [
    { id: 'liang-hu', name: '梁虎', trait: 'warrior', appointment: null, townId: null },
    { id: 'shen-ce', name: '沈策', trait: 'strategist', appointment: null, townId: null },
    { id: 'gao-shou', name: '高守', trait: 'warden', appointment: null, townId: null },
  ]
  const generals: KingdomState['generals'] = []
  if (value.generals !== undefined && !Array.isArray(value.generals)) return null
  for (const general of (value.generals as unknown[] | undefined) ?? []) {
    if (!isRecord(general) || typeof general.id !== 'string' || typeof general.name !== 'string') continue
    if (general.trait !== 'warrior' && general.trait !== 'strategist' && general.trait !== 'warden') continue
    const appointment = general.appointment === 'governor' || general.appointment === 'companion'
      ? general.appointment
      : null
    generals.push({
      id: general.id,
      name: general.name,
      trait: general.trait,
      appointment,
      townId: typeof general.townId === 'string' ? legacyTowns[general.townId] ?? general.townId : null,
    })
  }
  for (const general of defaults) {
    if (generals.length >= defaults.length) break
    if (!generals.some((entry) => entry.id === general.id)) generals.push(general)
  }
  return {
    name: value.name.slice(0, 4),
    flagColor: value.flagColor as KingdomFlagColor,
    foundedDay: Math.max(1, Math.floor(finiteNumber(value.foundedDay, 1))),
    ...(value.coronationHeld === true ? { coronationHeld: true } : {}),
    generals,
  }
}

function normalizeSaveData(value: unknown): SaveData | null {
  if (!isRecord(value)) return null
  const hero = normalizeHero(value.hero)
  const party = normalizeStacks(value.party)
  const quests = normalizeQuest(value.quests)
  const kingdom = normalizeKingdom(value.kingdom)
  if (!hero || !party || !quests || !Array.isArray(value.inventory)) return null
  if (!isRecord(value.playerMapPos)) return null

  const inventory: SaveData['inventory'] = []
  for (const item of value.inventory) {
    if (!isRecord(item) || typeof item.itemId !== 'string') return null
    inventory.push({
      itemId: item.itemId,
      quantity: Math.max(0, Math.floor(finiteNumber(item.quantity, 0))),
    })
  }

  const townStates: SaveData['townStates'] = {}
  if (value.townStates !== undefined && !isRecord(value.townStates)) return null
  for (const [townId, state] of Object.entries((value.townStates as JsonRecord | undefined) ?? {})) {
    if (!isRecord(state)) continue
    const id = legacyTowns[townId] ?? townId
    const town = settlementsJson.find((entry) => entry.id === id)
    if (!town) continue
    const recruitIds = Array.isArray(state.availableRecruits) ? state.availableRecruits : town.recruitIds
    townStates[id] = {
      lastRefreshDay: Math.floor(finiteNumber(state.lastRefreshDay, 1)),
      availableRecruits: recruitIds.filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => legacyTroops[entry] ?? entry).filter((entry) => troopIds.has(entry)),
      ownerId: state.ownerId === 'player' || state.ownerId === 'enemy' || state.ownerId === 'neutral'
        ? state.ownerId
        : undefined,
      ownerFactionId: state.ownerId === 'player' ? 'player'
        : typeof state.ownerFactionId === 'string' && factionIds.has(state.ownerFactionId)
          ? state.ownerFactionId as WorldFactionId : town.ownerFactionId as WorldFactionId,
      raidedUntilDay: Math.max(0, Math.floor(finiteNumber(state.raidedUntilDay, 0))),
      lastVillagerDay: Math.max(0, Math.floor(finiteNumber(state.lastVillagerDay, 0))),
      marketStock: isRecord(state.marketStock)
        ? Object.fromEntries(Object.entries(state.marketStock)
          .filter(([, quantity]) => typeof quantity === 'number' && Number.isFinite(quantity))
          .map(([itemId, quantity]) => [itemId, quantity as number]))
        : {},
      recruitStock: isRecord(state.recruitStock)
        ? Object.fromEntries(Object.entries(state.recruitStock).map(([troopId, count]) => [
          legacyTroops[troopId] ?? troopId, Math.max(0, Math.floor(finiteNumber(count, 0))),
        ])) : undefined,
      diplomacyStatus: state.diplomacyStatus === 'war' || state.diplomacyStatus === 'vassal' || state.diplomacyStatus === 'neutral'
        ? state.diplomacyStatus
        : undefined,
      prosperity: Math.min(100, Math.max(0, finiteNumber(state.prosperity, 50))),
      treasury: Math.max(0, Math.floor(finiteNumber(state.treasury, 0))),
      foodReserve: Math.max(0, Math.floor(finiteNumber(state.foodReserve, 0))),
      garrison: normalizeStacks(state.garrison) ?? [],
    }
  }

  const worldEnemies: SaveData['worldEnemies'] = []
  if (value.worldEnemies !== undefined && !Array.isArray(value.worldEnemies)) return null
  for (const enemy of (value.worldEnemies as unknown[] | undefined) ?? []) {
    if (!isRecord(enemy) || typeof enemy.id !== 'string' || typeof enemy.templateId !== 'string') return null
    const troops = normalizeStacks(enemy.troops)
    if (!troops) return null
    // 敌军来源、击败状态与冷却日必须往返保存，首领才不会在读档后复活。
    worldEnemies.push({
      id: enemy.id,
      templateId: enemy.templateId,
      x: finiteNumber(enemy.x, 0),
      z: finiteNumber(enemy.z, 0),
      troops,
      ...(typeof enemy.spawnZoneId === 'string' ? { spawnZoneId: enemy.spawnZoneId } : {}),
      ...(enemy.defeated === true ? { defeated: true } : {}),
      ...(typeof enemy.defeatedDay === 'number' && Number.isFinite(enemy.defeatedDay)
        ? { defeatedDay: Math.max(1, Math.floor(enemy.defeatedDay)) }
        : {}),
    })
  }

  // 世界生态逐字段校验，旧存档缺少这些数组时由世界商店生成默认实体。
  const worldLords: WorldLordEntity[] = []
  const actions: LordAction[] = ['patrol', 'recruit', 'hunt_bandits', 'attack_lord', 'raid_village', 'resting']
  for (const lord of Array.isArray(value.worldLords) ? value.worldLords : []) {
    if (!isRecord(lord) || typeof lord.id !== 'string') continue
    const faction = factionsJson.find((entry) => entry.lords.some((config) => config.id === lord.id))
    const config = faction?.lords.find((entry) => entry.id === lord.id)
    const troops = normalizeStacks(lord.troops)
    if (!faction || !config || !troops) continue
    worldLords.push({
      id: lord.id, name: config.name, clanName: config.clanName,
      factionId: faction.id as WorldFactionId, troops,
      x: finiteNumber(lord.x, 175), z: finiteNumber(lord.z, 178),
      action: actions.includes(lord.action as LordAction) ? lord.action as LordAction : 'patrol',
      targetId: typeof lord.targetId === 'string' ? lord.targetId : undefined,
      recoveryUntilDay: Math.max(0, Math.floor(finiteNumber(lord.recoveryUntilDay, 0))),
      actionProgress: Math.max(0, finiteNumber(lord.actionProgress, 0)),
    })
  }
  const villagerParties: VillagerParty[] = []
  for (const party of Array.isArray(value.villagerParties) ? value.villagerParties : []) {
    if (!isRecord(party) || typeof party.id !== 'string' || typeof party.villageId !== 'string'
      || typeof party.destinationId !== 'string' || !isRecord(party.cargo) || typeof party.cargo.itemId !== 'string') continue
    const village = settlementsJson.find((town) => town.id === party.villageId && town.settlementType === 'village')
    if (!village) continue
    villagerParties.push({
      id: party.id, name: `${village.name}村民`, villageId: party.villageId, destinationId: party.destinationId,
      factionId: (townStates[party.villageId]?.ownerFactionId ?? village.ownerFactionId) as WorldFactionId,
      x: finiteNumber(party.x, village.x), z: finiteNumber(party.z, village.z), returning: party.returning === true,
      cargo: { itemId: party.cargo.itemId, quantity: Math.max(0, Math.floor(finiteNumber(party.cargo.quantity, 0))) },
    })
  }
  const factionWars: Record<string, string[]> = {}
  if (isRecord(value.factionWars)) {
    for (const [id, wars] of Object.entries(value.factionWars)) {
      if (!factionIds.has(id) || !Array.isArray(wars)) continue
      factionWars[id] = wars.filter((entry): entry is string => typeof entry === 'string' && factionIds.has(entry) && entry !== id)
    }
  }

  return {
    version: '2.1.0',
    mapVersion: typeof value.mapVersion === 'string' ? value.mapVersion : '',
    timestamp: Math.max(0, Math.floor(finiteNumber(value.timestamp, Date.now()))),
    day: Math.max(1, Math.floor(finiteNumber(value.day, 1))),
    timeOfDay: Math.min(23.999, Math.max(0, finiteNumber(value.timeOfDay, 8))),
    gold: Math.max(0, Math.floor(finiteNumber(value.gold, 0))),
    food: Math.max(0, Math.floor(finiteNumber(value.food, 0))),
    morale: Math.min(100, Math.max(0, finiteNumber(value.morale, 100))),
    hero,
    party,
    inventory,
    quests,
    playerMapPos: {
      x: finiteNumber(value.playerMapPos.x, 42),
      z: finiteNumber(value.playerMapPos.z, 44),
    },
    battlesWon: Math.max(0, Math.floor(finiteNumber(value.battlesWon, quests.tutorialStep >= 3 ? 1 : 0))),
    renown: Math.max(0, Math.floor(finiteNumber(value.renown, finiteNumber(value.battlesWon, 0) * 10))),
    kingdom,
    townStates,
    worldEnemies,
    worldLords,
    villagerParties,
    factionWars,
    playerFactionId: typeof value.playerFactionId === 'string' && factionIds.has(value.playerFactionId)
      ? value.playerFactionId as WorldFactionId : null,
    lastDiplomacyDay: Math.max(1, Math.floor(finiteNumber(value.lastDiplomacyDay, finiteNumber(value.day, 1)))),
  }
}

function cloneHero(hero: HeroState): HeroState {
  return {
    ...hero,
    banner: { ...hero.banner },
    lifeBackgroundIds: [...(hero.lifeBackgroundIds ?? [])],
    stats: { ...hero.stats },
    equipment: { ...hero.equipment },
  }
}

function cloneQuest(quests: QuestProgress): QuestProgress {
  return {
    tutorialStep: quests.tutorialStep,
    activeBounty: quests.activeBounty ? { ...quests.activeBounty } : null,
  }
}

export const useSaveStore = defineStore('save', () => {
  const game = useGameStore()
  const world = useWorldStore()
  const storageVersion = ref(0)

  function collectCurrentSaveData(): SaveData {
    return {
      version: '2.1.0',
      mapVersion: world.worldConfig.mapVersion,
      timestamp: Date.now(),
      day: game.day,
      timeOfDay: game.timeOfDay,
      gold: game.gold,
      food: game.food,
      morale: game.morale,
      hero: cloneHero(game.hero),
      party: game.party.map(cloneStack),
      inventory: game.inventory.map((item) => ({ ...item })),
      quests: cloneQuest(game.quests),
      playerMapPos: { ...game.playerMapPos },
      battlesWon: game.battlesWon,
      renown: game.renown,
      kingdom: game.kingdom ? {
        ...game.kingdom,
        generals: game.kingdom.generals.map((general) => ({ ...general })),
      } : null,
      townStates: Object.fromEntries(
        Object.entries(world.townStates).map(([townId, state]) => [
          townId,
          {
            lastRefreshDay: state.lastRefreshDay,
            availableRecruits: [...state.availableRecruits],
            ownerId: state.ownerId,
            diplomacyStatus: state.diplomacyStatus,
            prosperity: state.prosperity,
            treasury: state.treasury,
            foodReserve: state.foodReserve,
            garrison: state.garrison.map(cloneStack),
            ownerFactionId: state.ownerFactionId,
            raidedUntilDay: state.raidedUntilDay,
            lastVillagerDay: state.lastVillagerDay,
            marketStock: { ...state.marketStock },
            recruitStock: { ...state.recruitStock },
          },
        ]),
      ),
      worldEnemies: world.worldEnemies.map((enemy) => ({
        id: enemy.id,
        templateId: enemy.templateId,
        x: enemy.x,
        z: enemy.z,
        troops: enemy.troops.map(cloneStack),
        ...(enemy.spawnZoneId ? { spawnZoneId: enemy.spawnZoneId } : {}),
        ...(enemy.defeated ? { defeated: true } : {}),
        ...(enemy.defeatedDay !== undefined ? { defeatedDay: enemy.defeatedDay } : {}),
      })),
      worldLords: world.worldLords.map((lord) => ({ ...lord, troops: lord.troops.map(cloneStack) })),
      villagerParties: world.villagerParties.map((party) => ({ ...party, cargo: { ...party.cargo } })),
      factionWars: Object.fromEntries(Object.entries(world.factionWars).map(([id, wars]) => [id, [...wars]])),
      playerFactionId: world.playerFactionId,
      lastDiplomacyDay: world.lastDiplomacyDay,
    }
  }

  function writeSlot(slot: SaveSlotId, data: SaveData): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEYS[slot], JSON.stringify(data))
        storageVersion.value += 1
      }
    } catch {
      // 隐私模式或存储空间不足时仍保留当前内存进度。
    }
  }

  function readSlot(slot: SaveSlotId): SaveData | null {
    try {
      if (typeof localStorage === 'undefined') return null
      const text = localStorage.getItem(STORAGE_KEYS[slot])
      return text ? normalizeSaveData(JSON.parse(text)) : null
    } catch {
      return null
    }
  }

  function saveToSlot(slot: SaveSlotId): SaveData {
    const data = collectCurrentSaveData()
    writeSlot(slot, data)
    return data
  }

  function autoSave(): SaveData {
    return saveToSlot('auto')
  }

  function hydrateSaveData(raw: SaveData): boolean {
    const data = normalizeSaveData(raw)
    if (!data) return false
    data.mapVersion = world.worldConfig.mapVersion

    game.hero = cloneHero(data.hero)
    game.gold = data.gold
    game.food = data.food
    game.morale = data.morale
    game.day = data.day
    game.timeOfDay = data.timeOfDay
    game.party = data.party.map(cloneStack)
    game.inventory = data.inventory.map((item) => ({ ...item }))
    game.quests = cloneQuest(data.quests)
    game.playerMapPos = world.getSafePosition(data.playerMapPos.x, data.playerMapPos.z)
    game.battlesWon = data.battlesWon ?? 0
    game.renown = data.renown ?? game.battlesWon * 10
    game.kingdom = data.kingdom ? {
      ...data.kingdom,
      generals: data.kingdom.generals.map((general) => ({ ...general })),
    } : null
    game.originSelected = data.hero.originId
    world.hydrateState(data.townStates, data.worldEnemies, data.day)
    world.hydrateSandbox(data)
    const heifengState = data.townStates.thorios
    const legacyBossDefeated = world.worldEnemies.some((enemy) => enemy.templateId === 'heifeng_boss' && enemy.defeated)
    if (heifengState?.ownerId === undefined && (data.quests.tutorialStep >= 5 || legacyBossDefeated)) {
      world.setTownOwnership('thorios', 'player')
    }
    // 旧档可能丢失敌军击败字段，已完成主线可证明首领应保持清除。
    for (const enemy of world.worldEnemies) {
      if (enemy.templateId !== 'heifeng_boss') continue
      if (data.quests.tutorialStep >= 5) world.markEnemyDefeated(enemy.id, data.day)
      // 兼容首领已提前击败、但主线仍停在首领步骤的存档。
      else if (enemy.defeated) game.checkTutorialProgress({ type: 'defeatBoss', targetId: enemy.templateId })
    }
    return true
  }

  function loadFromSlot(slot: SaveSlotId): boolean {
    const data = readSlot(slot)
    if (!data || !hydrateSaveData(data)) return false
    data.mapVersion = world.worldConfig.mapVersion
    writeSlot(slot, { ...collectCurrentSaveData(), timestamp: data.timestamp })
    return true
  }

  function listSlots(): SaveSlotSummary[] {
    return SAVE_SLOTS.map((slot) => {
      const data = readSlot(slot)
      if (!data) {
        return {
          slot,
          exists: false,
          timestamp: null,
          day: null,
          heroName: '',
          originId: null,
          gold: null,
          troopCount: null,
          mapVersion: null,
        }
      }
      return {
        slot,
        exists: true,
        timestamp: data.timestamp,
        day: data.day,
        heroName: data.hero.name,
        originId: data.hero.originId,
        gold: data.gold,
        troopCount: data.party.reduce((sum, stack) => sum + stack.count + stack.wounded, 0),
        mapVersion: data.mapVersion,
      }
    })
  }

  function deleteSlot(slot: SaveSlotId): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEYS[slot])
        storageVersion.value += 1
      }
    } catch {
      // 删除失败时不影响当前游戏。
    }
  }

  function exportSlotJson(slot?: SaveSlotId): string {
    const data = slot ? readSlot(slot) : collectCurrentSaveData()
    return data ? JSON.stringify(data, null, 2) : ''
  }

  function importSaveJson(
    jsonText: string,
    targetSlot?: SaveSlotId,
  ): { ok: boolean; error?: string } {
    try {
      const parsed = JSON.parse(jsonText) as unknown
      const data = normalizeSaveData(parsed)
      if (!data) return { ok: false, error: '存档结构无效或版本不受支持' }
      if (!hydrateSaveData(data)) return { ok: false, error: '存档无法载入' }
      if (targetSlot) {
        data.mapVersion = world.worldConfig.mapVersion
        writeSlot(targetSlot, { ...collectCurrentSaveData(), timestamp: data.timestamp })
      }
      return { ok: true }
    } catch {
      return { ok: false, error: '存档 JSON 解析失败' }
    }
  }

  const hasAnySave = computed(() => {
    storageVersion.value
    return listSlots().some((summary) => summary.exists)
  })
  const latestSlot = computed<SaveSlotSummary | null>(() => {
    storageVersion.value
    const existing = listSlots().filter((summary) => summary.exists)
    return existing.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))[0] ?? null
  })

  return {
    saveToSlot,
    autoSave,
    loadFromSlot,
    hydrateSaveData,
    listSlots,
    hasAnySave,
    latestSlot,
    deleteSlot,
    exportSlotJson,
    importSaveJson,
  }
})
