// 游戏主流程、战斗配置与存档使用的稳定类型定义。
export type AppSceneState =
  | 'MAIN_MENU'
  | 'ORIGIN_SELECT'
  | 'OVERWORLD'
  | 'BATTLE_LOADING'
  | 'BATTLE_ACTIVE'
  | 'BATTLE_RESULT'

export type BattleMode = 'campaign' | 'skirmish'
export type WeaponType = 'dao' | 'spear' | 'bow'
export type SquadType = 'infantry' | 'archer' | 'cavalry'
export type CommandState = 'FOLLOW' | 'CHARGE' | 'HOLD' | 'RETREAT'
export type HeroOriginId = 'commander' | 'ranger' | 'noble'
export type QualityLevel = 'low' | 'medium' | 'high'
export type BiomeType = 'plains' | 'watertown' | 'highland' | 'desert'
export type JoystickMode = 'fixed' | 'floating'
export type KingdomFlagColor = 'vermilion' | 'jade' | 'ink' | 'gold'
// 文化与王国使用独立 ID，战场阵营仍沿用 player/enemy。
export type CultureId = 'empire' | 'vlandia' | 'sturgia' | 'khuzait' | 'aserai' | 'battania'
export type WorldFactionId = `${CultureId}_kingdom` | 'player'
export interface ClanBanner {
  bgColor: string
  sigilColor: string
  iconId: string
}
export interface CharacterCreationPayload {
  heroName: string
  clanName: string
  cultureId: CultureId
  backgroundIds: string[]
  banner: ClanBanner
}

export interface TroopStack {
  troopId: string
  count: number
  wounded: number
  xpPool: number
}

export interface HeroState {
  name: string
  cultureId: CultureId
  clanName: string
  banner: ClanBanner
  lifeBackgroundIds?: string[]
  originId: HeroOriginId
  level: number
  xp: number
  statPoints: number
  stats: {
    might: number
    leadership: number
    vitality: number
  }
  hp: number
  maxHp: number
  equipment: {
    mainWeaponId: string | null
    rangedWeaponId: string | null
    armorId: string | null
    horseId: string | null
  }
}

export interface QuestProgress {
  tutorialStep: number
  activeBounty: {
    id: string
    townId: string
    type: 'hunt' | 'deliver'
    targetId: string
    current: number
    required: number
    rewardGold: number
  } | null
}

export interface KingdomState {
  name: string
  flagColor: KingdomFlagColor
  foundedDay: number
  coronationHeld?: boolean
  generals: Array<{
    id: string
    name: string
    trait: 'warrior' | 'strategist' | 'warden'
    appointment: 'governor' | 'companion' | null
    townId: string | null
  }>
}

export interface UserSettings {
  quality: QualityLevel
  muted: boolean
  volume: number
  bgmVolume?: number
  sfxVolume?: number
  cameraSensitivity: number
  joystickMode: JoystickMode
}

export interface SaveData {
  version: string
  mapVersion: string
  timestamp: number
  day: number
  timeOfDay: number
  gold: number
  food: number
  morale: number
  hero: HeroState
  party: TroopStack[]
  inventory: Array<{ itemId: string; quantity: number }>
  quests: QuestProgress
  playerMapPos: { x: number; z: number }
  // 可选字段兼容未记录胜场的旧存档。
  battlesWon?: number
  renown?: number
  kingdom?: KingdomState | null
  townStates: Record<string, {
    lastRefreshDay: number
    availableRecruits: string[]
    ownerId?: 'player' | 'enemy' | 'neutral'
    diplomacyStatus?: 'neutral' | 'war' | 'vassal'
    prosperity?: number
    treasury?: number
    foodReserve?: number
    garrison?: TroopStack[]
    ownerFactionId?: WorldFactionId
    raidedUntilDay?: number
    lastVillagerDay?: number
    marketStock?: Record<string, number>
    recruitStock?: Record<string, number>
  }>
  worldEnemies: Array<{
    id: string
    templateId: string
    x: number
    z: number
    troops: TroopStack[]
    // 可选字段支持旧地图存档按实体 ID 补全刷新区与冷却信息。
    spawnZoneId?: string
    defeated?: boolean
    defeatedDay?: number
  }>
  // 可选字段使旧版存档可先解析，再由世界商店补全生态。
  worldLords?: import('./overworld').WorldLordEntity[]
  villagerParties?: import('./overworld').VillagerParty[]
  factionWars?: Record<string, string[]>
  playerFactionId?: WorldFactionId | null
  lastDiplomacyDay?: number
}
