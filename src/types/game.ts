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
// 战斗动画沿用三类武器，熟练度按装备的真实用途细分。
export type WeaponSkill = 'oneHanded' | 'twoHanded' | 'polearm' | 'bow' | 'crossbow' | 'throwing'
export type AttributeId = 'vigor' | 'control' | 'endurance' | 'cunning' | 'social' | 'intelligence'
export type SkillId = WeaponSkill | 'riding' | 'athletics' | 'smithing' | 'scouting' | 'tactics' | 'roguery'
  | 'charm' | 'leadership' | 'trade' | 'steward' | 'medicine' | 'engineering'
export type PerkLevel = 25 | 50 | 100 | 150
export interface SkillState {
  level: number
  xp: number
  focus: number
  selectedPerks: Partial<Record<PerkLevel, string>>
}
export interface HeroDevelopment {
  attributes: Record<AttributeId, number>
  skills: Record<SkillId, SkillState>
  attributePoints: number
  focusPoints: number
}
// 容量、顺从、护甲与生命为点数，其余修正均为增量比例。
export type SkillModifier = `${WeaponSkill}${'Damage' | 'Speed'}` | 'armor' | 'maxHp' | 'shieldDurability'
  | 'mountedSpeed' | 'chargeDamage' | 'mapSpeed' | 'vision' | 'tradeDiscount' | 'workshopIncome' | 'caravanIncome'
  | 'partyWageReduction' | 'garrisonWageReduction' | 'partyCapacity' | 'prisonerCapacity' | 'conformity'
  | 'survival' | 'healing' | 'tacticsPower' | 'siegeBonus' | 'relationBonus' | 'smithingStaminaReduction'
export type SkillModifiers = Record<SkillModifier, number>
export interface SkillDefinition {
  id: SkillId
  name: string
  attribute: AttributeId
  perks: Array<{ level: PerkLevel; options: Array<{
    id: string; name: string; description: string; modifiers: Partial<SkillModifiers>
  }> }>
}
export type PoliticalRank = 'independent' | 'mercenary' | 'vassal' | 'ruler'
export type ClanRole = 'quartermasterId' | 'scoutId' | 'surgeonId' | 'engineerId'
export type ClanRoles = Record<ClanRole, string>
export interface Companion {
  id: string
  name: string
  nickname: string
  cultureId: CultureId
  townId: string
  personality: string
  biography: string
  hireCost: number
  attributes: HeroDevelopment['attributes']
  skills: Record<SkillId, number>
  perks: string[]
  equipment: Required<HeroState['equipment']>
  governorTownId: string | null
}
export interface DailyFinanceBreakdown {
  mainPartyWage: number
  clanPartiesWage: number
  garrisonWage: number
  workshopIncome: number
  caravanIncome: number
  fiefTaxIncome: number
  mercenaryWage?: number
  fiefMaintenance?: number
  dailyTributeNet?: number
  netDailyChange: number
}
export type SquadType = 'infantry' | 'archer' | 'cavalry'
export type CommandState = 'FOLLOW' | 'CHARGE' | 'HOLD' | 'RETREAT'
export type HeroOriginId = 'commander' | 'ranger' | 'noble'
export type QualityLevel = 'low' | 'medium' | 'high'
export type BiomeType = 'plains' | 'watertown' | 'highland' | 'desert'
export type JoystickMode = 'fixed' | 'floating'
export type KingdomFlagColor = 'vermilion' | 'jade' | 'ink' | 'gold'
// 文化与王国使用独立 ID，战场阵营仍沿用 player/enemy。
export type CultureId = 'empire' | 'vlandia' | 'sturgia' | 'khuzait' | 'aserai' | 'battania'
export type WorldFactionId = `${CultureId}_kingdom` | 'player' | `rebel_${string}`

// 大地图围城的器械、营地与 AI 围攻状态均写入 v2.4.0 存档。
export type SiegeEngineType = 'onager' | 'trebuchet' | 'ballista'
export type SiegeSlotStatus = 'building' | 'active' | 'reserved' | 'destroyed'
export interface SiegeEngineSlot {
  slotIndex: number
  type: SiegeEngineType | null
  status: SiegeSlotStatus
  progress: number
  hp: number
}
export interface ActiveSiegeCamp {
  townId: string
  attackerFactionId: WorldFactionId
  startedDay: number
  elapsedHours: number
  ramProgress: number
  leftTowerProgress: number
  rightTowerProgress: number
  attackerEngines: SiegeEngineSlot[]
  defenderEngines: SiegeEngineSlot[]
  leftWallHp: number
  rightWallHp: number
  leftWallBreached: boolean
  rightWallBreached: boolean
  starving: boolean
  log: string[]
}
export interface ActiveAiSiege {
  id: string
  townId: string
  attackerLordId: string
  factionId: WorldFactionId
  startDay: number
  progress: number
  defenderFoodDays: number
}
export interface PendingSiegeOutcome {
  townId: string
  townName: string
  prevFactionId: WorldFactionId
}
export interface UrgentDefenseAlert extends ActiveAiSiege {
  townName: string
  besiegerName: string
}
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

// 同一兵种合并为一栈，新俘虏按人数摊薄已有顺从度。
export interface PrisonerStack {
  troopId: string
  count: number
  conformity: number
}

export interface CapturedLordEntry {
  lordId: string
  name: string
  factionId: WorldFactionId
  clanName: string
  capturedDay: number
  status: 'party' | 'dungeon'
  dungeonTownId?: string | null
  ransomValue: number
}

// 每轮保留对阵、演武装备和已押金额，读档不重新抽签。
export interface TournamentState {
  townId: string
  round: number
  rounds: Array<{
    format: 'melee' | '2v2' | '1v1'
    opponents: string[]
    ally: string | null
    weaponId: string
    odds: number
    bet: number
  }>
  prizeItemId: string
  prizeGold: number
  pendingPayout: number
  status: 'active' | 'champion' | 'eliminated'
}

export interface TournamentRanking {
  id: string
  name: string
  wins: number
}

// 工坊的资产价值和生产收益分开记录，改建后按新工坊计价。
export interface OwnedWorkshop {
  id: string
  townId: string
  type: string
  lastDailyProfit: number
}

export type SmithingTemplate = 'one_handed' | 'two_handed' | 'polearm'
export interface ForgeParams {
  templateType: SmithingTemplate
  bladeId: string
  guardId: string
  gripId: string
  pommelId: string
  sizeScale: number
  customName: string
}

export interface SmithingOrder {
  id: string
  templateType: SmithingTemplate
  minAttack: number
  rewardGold: number
  rewardRenown: number
  completed: boolean
  expiresDay: number
}

export interface HeroState extends Partial<HeroDevelopment> {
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
    // 运行期统一使用空槽，旧存档缺少的两个栏位由迁移层补齐。
    offhandShieldId?: string | null
    polearmWeaponId?: string | null
    armorId: string | null
    horseId: string | null
  }
}

// 旧角色配置允许省略新增栏位，运行中的角色则始终可按槽位直接索引。
export type EquippedHeroState = HeroState & HeroDevelopment & { equipment: Required<HeroState['equipment']> }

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
  // 2.3 家族、世界委托与商货成本。旧档缺项时由对应模块生成初值。
  clanTier?: number
  politicalRank?: PoliticalRank
  clanRoles?: ClanRoles
  companions?: Companion[]
  dismissedEquipment?: Record<string, Companion['equipment']>
  clanParties?: import('./overworld').ClanParty[]
  notables?: Record<string, import('./overworld').Notable[]>
  activeQuests?: import('./overworld').ActiveQuest[]
  questCooldowns?: Record<string, number>
  banditHideouts?: import('./overworld').BanditHideout[]
  questCaravans?: import('./overworld').QuestCaravan[]
  tradeCosts?: Record<string, { quantity: number; cost: number }>
  kingdom?: KingdomState | null
  politics?: import('../store/gamePolitics').PoliticsSnapshot
  // 2.2 新增字段全部可缺省，导入早期存档时按新战役规则补齐。
  prisoners?: PrisonerStack[]
  capturedLords?: CapturedLordEntry[]
  executedLordIds?: string[]
  honor?: number
  lordRelations?: Record<string, number>
  tournamentState?: TournamentState | null
  tournamentLeaderboard?: TournamentRanking[]
  ownedWorkshops?: OwnedWorkshop[]
  playerCaravans?: import('./overworld').PlayerCaravan[]
  caravanReports?: string[]
  smithingStamina?: number
  unlockedSmithingParts?: string[]
  customWeapons?: Record<string, import('./overworld').CustomWeapon>
  smithingOrders?: Record<string, SmithingOrder[]>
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
    hasTournament?: boolean
    recruitStock?: Record<string, number>
    wallLevel?: number
    loyalty?: number
    siegeFoodReserve?: number
  }>
  activeSiegeCamp?: ActiveSiegeCamp | null
  activeAiSieges?: ActiveAiSiege[]
  pendingSiegeOutcome?: PendingSiegeOutcome | null
  worldEnemies: import('./overworld').WorldEnemyEntity[]
  // 可选字段使旧版存档可先解析，再由世界商店补全生态。
  worldLords?: import('./overworld').WorldLordEntity[]
  villagerParties?: import('./overworld').VillagerParty[]
  factionWars?: Record<string, string[]>
  playerFactionId?: WorldFactionId | null
  lastDiplomacyDay?: number
}
