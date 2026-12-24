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

export interface TroopStack {
  troopId: string
  count: number
  wounded: number
  xpPool: number
}

export interface HeroState {
  name: string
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

export interface UserSettings {
  quality: QualityLevel
  muted: boolean
  volume: number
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
  townStates: Record<string, { lastRefreshDay: number; availableRecruits: string[] }>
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
}
