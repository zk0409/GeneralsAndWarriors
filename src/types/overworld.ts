import type { BiomeType, HeroOriginId, TroopStack } from './game'

// 大地图数据保持纯配置结构，便于流式加载地图与城镇资源。
export interface WorldChunkConfig {
  id: string
  cx: number
  cz: number
  biome: BiomeType
  townIds: string[]
  spawnZoneIds: string[]
}

export interface RoadNode {
  id: string
  x: number
  z: number
  neighbors: string[]
}

export interface TownConfig {
  id: string
  name: string
  x: number
  z: number
  biome: BiomeType
  faction: 'player' | 'enemy' | 'neutral'
  isVisited: boolean
  style?: 'town' | 'city' | 'fortress' | 'pass' | 'banditCamp' | 'bandit' | 'village'
  chunkId?: string
  level?: number
  ownerId?: string | null
}

export interface EnemyPartyTemplate {
  id: string
  name: string
  origin: HeroOriginId
  squads: TroopStack[]
  power: number
  faction?: 'enemy' | 'bandit'
  biome?: BiomeType
  spawnZoneIds?: string[]
}

export interface EncounterAssessment {
  enemyPartyId: string
  estimatedPower: number
  playerPower: number
  outcome: 'favorable' | 'even' | 'dangerous'
  recommended: boolean
  enemyTroops?: TroopStack[]
  playerTroops?: TroopStack[]
}
