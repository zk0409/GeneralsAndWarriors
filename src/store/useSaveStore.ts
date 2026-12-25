import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { useGameStore } from './useGameStore'
import { useWorldStore } from './useWorldStore'
import type {
  HeroOriginId,
  HeroState,
  KingdomFlagColor,
  KingdomState,
  QuestProgress,
  SaveData,
  TroopStack,
} from '../types/game'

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
      troopId: item.troopId,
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
  return {
    name: value.name,
    originId: value.originId,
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
      townId: active.townId,
      type: active.type,
      targetId: active.targetId,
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
      townId: typeof general.townId === 'string' ? general.townId : null,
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
    if (!isRecord(state) || !Array.isArray(state.availableRecruits)) continue
    townStates[townId] = {
      lastRefreshDay: Math.floor(finiteNumber(state.lastRefreshDay, 1)),
      availableRecruits: state.availableRecruits.filter((id): id is string => typeof id === 'string'),
      ownerId: state.ownerId === 'player' || state.ownerId === 'enemy' || state.ownerId === 'neutral'
        ? state.ownerId
        : undefined,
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

  return {
    version: typeof value.version === 'string' && value.version !== '1.0.0' ? value.version : '2.0.0',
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
  }
}

function cloneHero(hero: HeroState): HeroState {
  return {
    ...hero,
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
      version: '2.0.0',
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
    game.playerMapPos = { ...data.playerMapPos }
    game.battlesWon = data.battlesWon ?? 0
    game.renown = data.renown ?? game.battlesWon * 10
    game.kingdom = data.kingdom ? {
      ...data.kingdom,
      generals: data.kingdom.generals.map((general) => ({ ...general })),
    } : null
    game.originSelected = data.hero.originId
    world.hydrateState(data.townStates, data.worldEnemies, data.day)
    const heifengState = data.townStates.heifeng
    const legacyBossDefeated = world.worldEnemies.some((enemy) => enemy.templateId === 'heifeng_boss' && enemy.defeated)
    if (heifengState?.ownerId === undefined && (data.quests.tutorialStep >= 5 || legacyBossDefeated)) {
      world.setTownOwnership('heifeng', 'player')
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
    writeSlot(slot, data)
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
        writeSlot(targetSlot, data)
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
