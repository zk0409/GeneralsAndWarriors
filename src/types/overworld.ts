import type { BiomeType, HeroOriginId, TroopStack } from './game'

export interface WorldBounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

// 大地图数据保持纯配置结构，便于流式加载地图与城镇资源。
export interface WorldChunkConfig {
  id: string
  cx: number
  cz: number
  biome: BiomeType
  townIds: string[]
  spawnZoneIds: string[]
  width?: number
  depth?: number
}

export interface RoadNode {
  id: string
  x: number
  z: number
  neighbors: string[]
  kind?: 'town' | 'bridge' | 'pass' | 'boundary' | 'junction'
  river?: boolean
  bridge?: boolean
}

export interface RoadSegment {
  from: string
  to: string
  river?: boolean
  bridge?: boolean
  cost?: number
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
  hasShop?: boolean
  foodPrice?: number
  recruitIds?: string[]
  shopItemIds?: string[]
  tags?: string[]
  innHealHours?: number
  produce?: { itemId: string; buyPrice: number }[]
  demand?: { itemId: string; sellPrice: number }[]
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
  minSize?: number
  maxSize?: number
  troopPools?: Array<{ troopId: string; minCount: number; maxCount: number; weight?: number }>
  objective?: string
  boss?: boolean
}

export interface EncounterAssessment {
  enemyPartyId: string
  estimatedPower: number
  playerPower: number
  outcome: 'favorable' | 'even' | 'dangerous'
  recommended: boolean
  enemyTroops?: TroopStack[]
  playerTroops?: TroopStack[]
  label?: '大优' | '势均力敌' | '极度危险'
}

export interface WorldMapConfig {
  mapVersion: string
  chunkSize: number
  gridResolution: number
  chunks: WorldChunkConfig[]
  roadNodes: RoadNode[]
  roadSegments?: RoadSegment[]
}

export interface ItemConfig {
  id: string
  name: string
  category: 'weapon' | 'armor' | 'horse' | 'food' | 'trade' | 'loot'
  weaponType?: 'dao' | 'spear' | 'bow'
  basePrice: number
  atk?: number
  armor?: number
  speedBonus?: number
  description: string
}

export interface OriginConfig {
  id: HeroOriginId
  name: string
  description: string
  stats: { might: number; leadership: number; vitality: number }
  startingGold: number
  startingFood: number
  equipment: {
    mainWeaponId: string
    rangedWeaponId?: string
    armorId: string
    horseId?: string
  }
  startingParty: TroopStack[]
  theme: { primary: string; accent: string }
}

export interface QuestObjective {
  type: 'recruit' | 'defeat' | 'promote' | 'defeatBoss' | 'hunt' | 'deliver'
  targetId?: string
  required: number
  description: string
}

export interface QuestTemplate {
  id: string
  name: string
  description: string
  kind: 'tutorial' | 'bounty'
  step?: number
  objectives: QuestObjective[]
  rewardGold?: number
  rewardXp?: number
  rewardItems?: Array<{ itemId: string; quantity: number }>
}

export interface BountyTemplate {
  id: string
  name: string
  type: 'hunt' | 'deliver'
  targetIds: string[]
  rewardGoldMin: number
  rewardGoldMax: number
  required: number
  description: string
}

export interface WorldEnemyEntity {
  id: string
  templateId: string
  x: number
  z: number
  troops: TroopStack[]
  spawnZoneId?: string
  defeated?: boolean
  // 普通敌军按击败日跨日补刷，首领始终保留 defeated。
  defeatedDay?: number
}
