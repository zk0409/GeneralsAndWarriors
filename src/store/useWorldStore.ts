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
  const worldEnemies = ref<WorldEnemyEntity[]>([])
  const retreatImmunityRemaining = ref(0)
  const worldDay = ref(1)

  function initializeTownStates(currentDay = 1): void {
    const next: Record<string, TownState> = {}
    for (const town of towns) {
      next[town.id] = {
        lastRefreshDay: currentDay,
        availableRecruits: [...(town.recruitIds ?? [])],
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
    savedTownStates: Record<string, { lastRefreshDay: number; availableRecruits: string[] }>,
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
      }
    }
    for (const town of towns) {
      if (nextTownStates[town.id]) continue
      nextTownStates[town.id] = {
        lastRefreshDay: currentDay,
        availableRecruits: [...(town.recruitIds ?? [])],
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
    if (!town || !item || town.hasShop === false) return 0
    if (item.category === 'food') return town.foodPrice ?? item.basePrice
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
    worldEnemies,
    retreatImmunityRemaining,
    initializeTownStates,
    refreshTownStates,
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
