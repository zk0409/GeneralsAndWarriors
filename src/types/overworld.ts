import type { BiomeType, ClanBanner, CultureId, ForgeParams, HeroOriginId, TroopStack, WorldFactionId } from './game'

// 文化被动集中声明，经济、晋升与行军读取同一份配置。
export interface CultureConfig {
  id: CultureId
  name: string
  description: string
  primaryColor: string
  secondaryColor: string
  bannerIconId: string
  passives: {
    garrisonWageDiscount?: number
    siegeBuildBonus?: number
    battleRenownBonus?: number
    upgradeXpDiscount?: number
    snowForestSpeedBonus?: number
    recruitCostDiscount?: number
    mountedMapSpeedBonus?: number
    desertSpeedBonus?: number
    tradePenaltyReduction?: number
    forestSpeedBonus?: number
    visionBonus?: number
  }
  startingSettlementId: string
  startingGold: number
  startingFood: number
  startingEquipment: import('./game').HeroState['equipment']
  startingParty: TroopStack[]
}

export interface LifeBackgroundOption {
  id: string
  title: string
  description: string
  stats: Partial<import('./game').HeroState['stats']>
  goldBonus: number
  foodBonus: number
  equipmentIds: string[]
  cultureTroopBonus: number
}

export interface FactionConfig {
  id: WorldFactionId
  name: string
  cultureId: CultureId
  primaryColor: string
  secondaryColor: string
  banner: ClanBanner
  kingId: string
  atWarWith: string[]
  clans: Array<{ id: string; name: string; leaderId: string }>
  lords: LordConfig[]
}

export interface LordConfig {
  id: string
  name: string
  clanName: string
  clanId: string
  isKing: boolean
  traits: string[]
  territoryPreference: string
  partyCapacity: number
  troopTemplate: TroopStack[]
  initialSettlementId: string
}

export type LordAction = 'patrol' | 'recruit' | 'hunt_bandits' | 'attack_lord' | 'raid_village' | 'besiege' | 'resting'
export interface WorldLordEntity {
  id: string
  factionId: WorldFactionId
  name: string
  clanName: string
  x: number
  z: number
  troops: TroopStack[]
  action: LordAction
  targetId?: string
  recoveryUntilDay: number
  actionProgress: number
}

export interface VillagerParty {
  id: string
  name: string
  villageId: string
  destinationId: string
  factionId: WorldFactionId
  x: number
  z: number
  returning: boolean
  cargo: { itemId: string; quantity: number }
}

// 家族分队直接持有拨出的兵栈，驻地、目标和行军坐标随战役保存。
export interface ClanParty {
  id: string
  name: string
  leaderId: string
  stance: 'aggressive' | 'defensive' | 'balanced'
  troops: TroopStack[]
  x: number
  z: number
  action: 'patrol' | 'defend' | 'hunt_bandits' | 'attack_lord'
  targetId?: string
}
export interface Notable {
  id: string
  townId: string
  name: string
  occupation: string
  influence: number
  relation: number
  slots: Array<{ troopId: string; requiredRelation: number; stock: number }>
}
export type QuestType = 'hideout' | 'escort_caravan' | 'deliver_goods' | 'village_bandits' | 'lord_errand'
export interface QuestOffer {
  id: string
  type: QuestType
  name: string
  description: string
  giverId: string
  townId: string
  targetTownId: string
  itemId?: string
  required: number
  durationDays: number
  rewardGold: number
  rewardRenown: number
  rewardRelation: number
}
export interface ActiveQuest extends QuestOffer {
  expiresDay: number
  targetId?: string
}
export interface QuestCaravan {
  id: string
  questId: string
  name: string
  destinationId: string
  x: number
  z: number
  guards: number
  ambushed: boolean
  attackProgress: number
}
export interface BanditHideout {
  id: string
  name: string
  townId: string
  x: number
  z: number
  troops: TroopStack[]
  discovered: boolean
  respawnDay: number
}

// 商队携带真实货物，装货价和路线一起存档，避免读档重买或重复分红。
export interface PlayerCaravan {
  id: string
  name: string
  leaderName: string
  guards: number
  x: number
  z: number
  originId: string
  destinationId: string
  cargo: { itemId: string; quantity: number; unitCost: number } | null
  lastDailyProfit: number
  totalProfit: number
  pendingProfit: number
  lastTravelDay: number
  lastAttackDay: number
}

export interface ItemPriceInfo {
  price: number
  basePrice: number
  ratio: number
  trend: 'cheap' | 'expensive' | 'normal'
}

export interface TownState {
  lastRefreshDay: number
  availableRecruits: string[]
  ownerId: 'player' | 'enemy' | 'neutral'
  ownerFactionId: WorldFactionId
  diplomacyStatus: 'neutral' | 'war' | 'vassal'
  prosperity: number
  treasury: number
  foodReserve: number
  garrison: TroopStack[]
  raidedUntilDay: number
  lastVillagerDay: number
  marketStock: Record<string, number>
  hasTournament: boolean
  recruitStock: Record<string, number>
  wallLevel: number
  loyalty: number
  siegeFoodReserve: number
}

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
  culture?: CultureId
  name?: string
  terrain?: 'plains' | 'coast' | 'snow_forest' | 'steppe' | 'desert' | 'forest'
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
  settlementType?: 'town' | 'castle' | 'village'
  culture?: CultureId
  ownerFactionId?: WorldFactionId
  boundSettlementId?: string
  production?: { itemId: string; dailyAmount: number }
  facilities?: string[]
  x: number
  z: number
  biome: BiomeType
  faction: 'player' | 'enemy' | 'neutral'
  isVisited: boolean
  style?: 'town' | 'city' | 'fortress' | 'pass' | 'banditCamp' | 'bandit' | 'village' | 'windmill-village'
  chunkId?: string
  level?: number
  ownerId?: string | null
  hasShop?: boolean
  foodPrice?: number
  recruitIds?: string[]
  recruitWeights?: number[]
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
  encounterType?: 'bandit' | 'lord'
  factionId?: WorldFactionId
  hostile?: boolean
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
  weaponSkill?: import('./game').WeaponSkill
  // 盾牌在旧铁匠铺仍属护甲，装备时进入独立副手槽。
  isShield?: boolean
  basePrice: number
  atk?: number
  armor?: number
  speedBonus?: number
  description: string
}

export interface CustomWeapon extends ItemConfig, ForgeParams {
  category: 'weapon'
  weaponType: 'dao' | 'spear'
  atk: number
}

export interface OriginConfig {
  id: HeroOriginId
  cultureId?: CultureId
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
  // 委托追兵与村匪不参与普通地图刷怪，也不能被路过的领主抢先清理。
  questId?: string
  spotted?: boolean
  defeated?: boolean
  // 普通敌军按击败日跨日补刷，首领始终保留 defeated。
  defeatedDay?: number
}
