import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import worldConfigJson from '../config/worldChunks.json'
import townsJson from '../config/towns.json'
import enemyPartiesJson from '../config/enemyParties.json'
import itemsJson from '../config/items.json'
import troopsJson from '../config/troops.json'
import type { TroopStack } from '../types/game'
import type {
  EncounterAssessment,
  EnemyPartyTemplate,
  ItemConfig,
  TownConfig,
  WorldEnemyEntity,
  WorldMapConfig,
  WorldBounds,
} from '../types/overworld'

interface TownState {
  lastRefreshDay: number
  availableRecruits: string[]
  ownerId: 'player' | 'enemy' | 'neutral'
  diplomacyStatus: 'neutral' | 'war' | 'vassal'
  prosperity: number
  treasury: number
  foodReserve: number
  garrison: TroopStack[]
}

interface TroopPowerConfig {
  id: string
  powerScore: number
}

const defaultWorldConfig = worldConfigJson as WorldMapConfig
const towns = townsJson as TownConfig[]
const enemyTemplates = enemyPartiesJson as EnemyPartyTemplate[]
const items = itemsJson as ItemConfig[]
const troops = troopsJson as TroopPowerConfig[]

function calculateBounds(config: WorldMapConfig): WorldBounds {
  if (config.chunks.length === 0) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }
  return config.chunks.reduce(
    (bounds, chunk) => ({
      minX: Math.min(bounds.minX, chunk.cx * config.chunkSize),
      maxX: Math.max(bounds.maxX, (chunk.cx + 1) * config.chunkSize),
      minZ: Math.min(bounds.minZ, chunk.cz * config.chunkSize),
      maxZ: Math.max(bounds.maxZ, (chunk.cz + 1) * config.chunkSize),
    }),
    {
      minX: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      minZ: Number.POSITIVE_INFINITY,
      maxZ: Number.NEGATIVE_INFINITY,
    },
  )
}

function cloneTroops(troopsToClone: TroopStack[]): TroopStack[] {
  return troopsToClone.map((stack) => ({ ...stack }))
}

function getItem(itemId: string): ItemConfig | undefined {
  return items.find((item) => item.id === itemId)
}

function getTemplatePower(template: EnemyPartyTemplate): number {
  if (template.power > 0) return template.power
  return template.squads.reduce((sum, stack) => {
    const troop = troops.find((entry) => entry.id === stack.troopId)
    return sum + (troop?.powerScore ?? 0) * stack.count
  }, 0)
}

function createEnemyEntity(template: EnemyPartyTemplate, index: number, zoneId: string): WorldEnemyEntity {
  const zoneSeed = [...zoneId].reduce((sum, char) => sum + char.charCodeAt(0), 0)
  const x = 12 + ((zoneSeed * 17 + index * 29) % 176)
  const z = 12 + ((zoneSeed * 31 + index * 11) % 176)
  return {
    id: `${template.id}_${zoneId}_${index}`,
    templateId: template.id,
    x,
    z,
    troops: cloneTroops(template.squads),
    spawnZoneId: zoneId,
  }
}

export const useWorldStore = defineStore('world', () => {
  const worldConfig = ref<WorldMapConfig>({
    ...defaultWorldConfig,
    chunks: [...defaultWorldConfig.chunks],
    roadNodes: [...defaultWorldConfig.roadNodes],
    roadSegments: [...(defaultWorldConfig.roadSegments ?? [])],
  })
  const worldBounds = computed(() => calculateBounds(worldConfig.value))
  const townStates = ref<Record<string, TownState>>({})
  const playerTownCount = computed(() => Object.values(townStates.value).filter((state) => state.ownerId === 'player').length)
  const worldEnemies = ref<WorldEnemyEntity[]>([])
  const retreatImmunityRemaining = ref(0)
  const worldDay = ref(1)

  function initializeTownStates(currentDay = 1): void {
    const next: Record<string, TownState> = {}
    for (const town of towns) {
      next[town.id] = {
        lastRefreshDay: currentDay,
        availableRecruits: [...(town.recruitIds ?? [])],
        ownerId: town.faction,
        diplomacyStatus: town.faction === 'enemy' ? 'war' : 'neutral',
        prosperity: 50,
        treasury: 0,
        foodReserve: 0,
        garrison: [],
      }
    }
    townStates.value = next
  }

  function refreshTownStates(currentDay: number): void {
    if (Object.keys(townStates.value).length === 0) initializeTownStates(currentDay)
    for (const town of towns) {
      const state = townStates.value[town.id]
      if (!state || currentDay - state.lastRefreshDay < 3) continue
      state.lastRefreshDay = currentDay
      state.availableRecruits = [...(town.recruitIds ?? [])]
    }
  }

  // 每个新游戏日累计领地税粮，并应用太守与谋士特质的税收加成。
  function processDailyKingdomEconomy(governorTownIds: string[] = [], strategistTownIds: string[] = []): void {
    for (const town of towns) {
      const state = townStates.value[town.id]
      if (!state || state.ownerId !== 'player') continue
      const level = Math.max(1, town.level ?? 1)
      const isStrategist = strategistTownIds.includes(town.id)
      const governorBonus = isStrategist ? 1.45 : governorTownIds.includes(town.id) ? 1.3 : 1
      state.treasury += Math.max(1, Math.floor(level * (10 + state.prosperity * 0.2) * governorBonus))
      state.foodReserve += level * 2 + (isStrategist ? level : 0)
    }
  }

  // 征收后清零城池库存，避免重复领取。
  function collectKingdomTaxes(): { gold: number; food: number } {
    let gold = 0
    let food = 0
    for (const state of Object.values(townStates.value)) {
      if (state.ownerId !== 'player') continue
      gold += state.treasury
      food += state.foodReserve
      state.treasury = 0
      state.foodReserve = 0
    }
    return { gold, food }
  }

  // 归属写入统一入口，供存档和大地图旗色同步使用。
  function setTownOwnership(townId: string, ownerId: TownState['ownerId']): boolean {
    const state = townStates.value[townId]
    if (!state) return false
    const changed = state.ownerId !== ownerId
    state.ownerId = ownerId
    state.diplomacyStatus = ownerId === 'enemy' ? 'war' : ownerId === 'player' ? 'vassal' : 'neutral'
    if (changed && ownerId === 'player') {
      state.garrison = []
      state.prosperity = Math.max(45, state.prosperity)
    }
    return true
  }

  // 生成据点默认城防部队；若已有驻军则直接返回驻军编制。
  function getTownDefenseTroops(townId: string): TroopStack[] {
    const state = townStates.value[townId]
    if (state && state.garrison.some((stack) => stack.count > 0)) {
      return cloneTroops(state.garrison.filter((stack) => stack.count > 0))
    }
    const town = towns.find((entry) => entry.id === townId)
    if (townId === 'heifeng') {
      const boss = worldEnemies.value.find((enemy) => enemy.templateId === 'heifeng_boss' && !enemy.defeated)
      if (boss) return cloneTroops(boss.troops)
      return [
        { troopId: 'shieldman', count: 12, wounded: 0, xpPool: 0 },
        { troopId: 'archer', count: 8, wounded: 0, xpPool: 0 },
        { troopId: 'militia', count: 10, wounded: 0, xpPool: 0 },
      ]
    }
    if ((town?.level ?? 2) >= 3) {
      return [
        { troopId: 'heavy_inf', count: 14, wounded: 0, xpPool: 0 },
        { troopId: 'crossbow', count: 10, wounded: 0, xpPool: 0 },
        { troopId: 'light_cav', count: 8, wounded: 0, xpPool: 0 },
      ]
    }
    return [
      { troopId: 'shieldman', count: 14, wounded: 0, xpPool: 0 },
      { troopId: 'archer', count: 10, wounded: 0, xpPool: 0 },
    ]
  }

  // 检索正逼近我方城池的野外敌军，用于触发或主动迎击守城战。
  function findThreateningEnemyForTown(townId: string, radius = 32): WorldEnemyEntity | undefined {
    const town = towns.find((entry) => entry.id === townId)
    const state = townStates.value[townId]
    if (!town || !state || state.ownerId !== 'player') return undefined
    let nearest: WorldEnemyEntity | undefined
    let bestDist = radius
    for (const enemy of worldEnemies.value) {
      if (enemy.defeated) continue
      const dist = Math.hypot(enemy.x - town.x, enemy.z - town.z)
      if (dist <= bestDist) {
        bestDist = dist
        nearest = enemy
      }
    }
    return nearest
  }

  function assessSiegeEncounter(
    townId: string,
    mode: 'siege_attack' | 'siege_defense',
    playerPower: number,
    attackerEnemyId?: string,
    wardenBonus = false,
  ): EncounterAssessment {
    const state = townStates.value[townId]
    const enemyStacks = mode === 'siege_attack'
      ? getTownDefenseTroops(townId)
      : cloneTroops(worldEnemies.value.find((entry) => entry.id === attackerEnemyId)?.troops ?? [])
    const estimatedPower = enemyStacks.reduce((sum, stack) => {
      const power = troops.find((entry) => entry.id === stack.troopId)?.powerScore ?? 0
      return sum + power * stack.count
    }, 0)
    const garrisonBonusPower = mode === 'siege_defense'
      ? (state?.garrison ?? []).reduce((sum, stack) => {
        const power = troops.find((entry) => entry.id === stack.troopId)?.powerScore ?? 0
        return sum + power * stack.count
      }, 0) + (wardenBonus ? 24 * 4 : 0)
      : 0
    const totalAllyPower = playerPower + garrisonBonusPower
    const ratio = estimatedPower > 0 ? totalAllyPower / estimatedPower : Number.POSITIVE_INFINITY
    const outcome = ratio >= 1.35 ? 'favorable' : ratio >= 0.75 ? 'even' : 'dangerous'
    const label = outcome === 'favorable' ? '大优' : outcome === 'even' ? '势均力敌' : '极度危险'
    return {
      enemyPartyId: attackerEnemyId ?? `siege_${townId}`,
      estimatedPower,
      playerPower: totalAllyPower,
      outcome,
      label,
      recommended: outcome !== 'dangerous',
      enemyTroops: enemyStacks,
    }
  }

  // 守城战后扣除超出随身部队的驻军战损，避免驻军无损刷战。
  function applyGarrisonCasualties(
    townId: string,
    casualtiesByTroop: Record<string, { killed: number; wounded: number }>,
    partyCountsBefore: Record<string, number>,
  ): void {
    const state = townStates.value[townId]
    if (!state || state.garrison.length === 0) return
    for (const stack of state.garrison) {
      const totalCasualty = casualtiesByTroop[stack.troopId]
      if (!totalCasualty) continue
      const partyAbsorbed = partyCountsBefore[stack.troopId] ?? 0
      const garrisonKilled = Math.max(0, totalCasualty.killed - partyAbsorbed)
      stack.count = Math.max(0, stack.count - garrisonKilled)
    }
    state.garrison = state.garrison.filter((stack) => stack.count > 0 || stack.wounded > 0)
  }

  function setTownDiplomacy(townId: string, status: TownState['diplomacyStatus']): boolean {
    const state = townStates.value[townId]
    if (!state) return false
    state.diplomacyStatus = status
    return true
  }

  // 击败记录先保留到次日，首领墓碑不移除，防止读档或每帧维护立即补刷。
  function maintainWorldEnemies(currentDay = worldDay.value): void {
    if (Number.isFinite(currentDay)) worldDay.value = Math.max(worldDay.value, Math.floor(currentDay))
    for (const enemy of worldEnemies.value) {
      if (!enemy.defeated || enemy.defeatedDay !== undefined) continue
      enemy.defeatedDay = worldDay.value
    }
    const expiredIds = new Set(worldEnemies.value.filter((enemy) => {
      const template = enemyTemplates.find((entry) => entry.id === enemy.templateId)
      return enemy.defeated && !template?.boss
        && worldDay.value - (enemy.defeatedDay ?? worldDay.value) >= 1
    }).map((enemy) => enemy.id))
    if (expiredIds.size > 0) {
      worldEnemies.value = worldEnemies.value.filter((enemy) => !expiredIds.has(enemy.id))
    }
    const existingZones = new Set(worldEnemies.value.map((enemy) => enemy.spawnZoneId))
    for (const chunk of worldConfig.value.chunks) {
      for (const zoneId of chunk.spawnZoneIds) {
        if (existingZones.has(zoneId)) continue
        const template = enemyTemplates.find((entry) => entry.spawnZoneIds?.includes(zoneId))
        if (!template) continue
        const defeatedBoss = template.boss
          && worldEnemies.value.some((enemy) => enemy.templateId === template.id && enemy.defeated)
        if (defeatedBoss) continue
        worldEnemies.value.push(createEnemyEntity(template, 0, zoneId))
        existingZones.add(zoneId)
      }
    }
  }

  function hydrateState(
    savedTownStates: Record<string, {
      lastRefreshDay: number
      availableRecruits: string[]
      ownerId?: 'player' | 'enemy' | 'neutral'
      diplomacyStatus?: 'neutral' | 'war' | 'vassal'
      prosperity?: number
      treasury?: number
      foodReserve?: number
      garrison?: TroopStack[]
    }>,
    savedEnemies: Array<WorldEnemyEntity & { spawnZoneId?: string }>,
    currentDay = 1,
  ): void {
    worldDay.value = Number.isFinite(currentDay) ? Math.max(1, Math.floor(currentDay)) : 1
    // 保留旧存档中的城镇状态，再为当前地图新增的据点填入默认招募列表。
    const nextTownStates: Record<string, TownState> = {}
    for (const [townId, state] of Object.entries(savedTownStates ?? {})) {
      if (!state || !Array.isArray(state.availableRecruits)) continue
      nextTownStates[townId] = {
        lastRefreshDay: Number.isFinite(state.lastRefreshDay) ? state.lastRefreshDay : currentDay,
        availableRecruits: [...state.availableRecruits],
        ownerId: state.ownerId ?? towns.find((town) => town.id === townId)?.faction ?? 'neutral',
        diplomacyStatus: state.diplomacyStatus
          ?? (state.ownerId === 'enemy' || towns.find((town) => town.id === townId)?.faction === 'enemy' ? 'war' : 'neutral'),
        prosperity: Math.min(100, Math.max(0, Number.isFinite(state.prosperity) ? state.prosperity! : 50)),
        treasury: Math.max(0, Math.floor(Number.isFinite(state.treasury) ? state.treasury! : 0)),
        foodReserve: Math.max(0, Math.floor(Number.isFinite(state.foodReserve) ? state.foodReserve! : 0)),
        garrison: cloneTroops(Array.isArray(state.garrison) ? state.garrison : []),
      }
    }
    for (const town of towns) {
      if (nextTownStates[town.id]) continue
      nextTownStates[town.id] = {
        lastRefreshDay: currentDay,
        availableRecruits: [...(town.recruitIds ?? [])],
        ownerId: town.faction,
        diplomacyStatus: town.faction === 'enemy' ? 'war' : 'neutral',
        prosperity: 50,
        treasury: 0,
        foodReserve: 0,
        garrison: [],
      }
    }
    townStates.value = nextTownStates

    // 旧版本可能没有保存 spawnZoneId，按实体 ID 反推，避免补刷出重复敌军。
    const zoneIds = worldConfig.value.chunks.flatMap((chunk) => chunk.spawnZoneIds)
    worldEnemies.value = (savedEnemies ?? []).map((enemy) => ({
      id: enemy.id,
      templateId: enemy.templateId,
      x: enemy.x,
      z: enemy.z,
      troops: cloneTroops(enemy.troops ?? []),
      ...(enemy.spawnZoneId
        ? { spawnZoneId: enemy.spawnZoneId }
        : { spawnZoneId: zoneIds.find((zoneId) => enemy.id.includes(`_${zoneId}_`) || enemy.id.endsWith(`_${zoneId}`)) }),
      ...(enemy.defeated ? { defeated: true } : {}),
      ...(typeof enemy.defeatedDay === 'number' && Number.isFinite(enemy.defeatedDay)
        ? { defeatedDay: Math.max(1, Math.floor(enemy.defeatedDay)) }
        : enemy.defeated ? { defeatedDay: worldDay.value } : {}),
    }))
    maintainWorldEnemies(worldDay.value)
  }

  // 记录敌军击败日，普通敌军次日刷新，首领则永久保留击败状态。
  function markEnemyDefeated(enemyId: string, defeatedDay = worldDay.value): void {
    const enemy = worldEnemies.value.find((entry) => entry.id === enemyId)
    if (!enemy) return
    enemy.defeated = true
    enemy.defeatedDay = Number.isFinite(defeatedDay) ? Math.max(1, Math.floor(defeatedDay)) : worldDay.value
  }

  function setWorldConfig(config: WorldMapConfig): void {
    worldConfig.value = {
      ...config,
      chunks: [...config.chunks],
      roadNodes: [...config.roadNodes],
      roadSegments: [...(config.roadSegments ?? [])],
    }
    initializeTownStates(1)
    worldDay.value = 1
    worldEnemies.value = []
    maintainWorldEnemies()
  }

  function getItemTownPrice(townId: string, itemId: string, mode: 'buy' | 'sell'): number {
    const town = towns.find((entry) => entry.id === townId)
    const item = getItem(itemId)
    const ownerId = townStates.value[townId]?.ownerId ?? town?.faction
    if (!town || !item || ownerId === 'enemy' || (town.hasShop === false && ownerId !== 'player')) return 0
    if (item.category === 'food') return town.foodPrice && town.foodPrice > 0 ? town.foodPrice : item.basePrice
    const produced = town.produce?.find((entry) => entry.itemId === itemId)
    const demanded = town.demand?.find((entry) => entry.itemId === itemId)
    if (mode === 'buy') return produced?.buyPrice ?? item.basePrice
    return demanded?.sellPrice ?? Math.floor(item.basePrice * 0.7)
  }

  function assessEncounter(enemyId: string, playerPower: number): EncounterAssessment {
    const enemy = worldEnemies.value.find((entry) => entry.id === enemyId)
    const template = enemyTemplates.find((entry) => entry.id === enemy?.templateId || entry.id === enemyId)
    const estimatedPower = template ? getTemplatePower(template) : 0
    const ratio = estimatedPower > 0 ? playerPower / estimatedPower : Number.POSITIVE_INFINITY
    const outcome = ratio >= 1.35 ? 'favorable' : ratio >= 0.75 ? 'even' : 'dangerous'
    const label = outcome === 'favorable' ? '大优' : outcome === 'even' ? '势均力敌' : '极度危险'
    return {
      enemyPartyId: enemy?.id ?? enemyId,
      estimatedPower,
      playerPower,
      outcome,
      label,
      recommended: outcome !== 'dangerous',
      enemyTroops: enemy ? cloneTroops(enemy.troops) : template ? cloneTroops(template.squads) : [],
    }
  }

  function startRetreatImmunity(seconds = 3): void {
    retreatImmunityRemaining.value = Math.max(retreatImmunityRemaining.value, seconds)
  }

  function tickRetreatImmunity(deltaSeconds: number): void {
    retreatImmunityRemaining.value = Math.max(0, retreatImmunityRemaining.value - Math.max(0, deltaSeconds))
  }

  initializeTownStates()
  maintainWorldEnemies()

  return {
    worldConfig,
    worldBounds,
    townStates,
    playerTownCount,
    worldEnemies,
    retreatImmunityRemaining,
    initializeTownStates,
    refreshTownStates,
    processDailyKingdomEconomy,
    collectKingdomTaxes,
    setTownOwnership,
    setTownDiplomacy,
    getTownDefenseTroops,
    findThreateningEnemyForTown,
    assessSiegeEncounter,
    applyGarrisonCasualties,
    maintainWorldEnemies,
    markEnemyDefeated,
    hydrateState,
    setWorldConfig,
    getItemTownPrice,
    assessEncounter,
    startRetreatImmunity,
    tickRetreatImmunity,
  }
})
