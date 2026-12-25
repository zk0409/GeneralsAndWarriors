import type { CommandState, CultureId, QualityLevel, SquadType, WeaponType } from './game'
import type * as THREE from 'three'
import type { Lod0UnitRig, UnitVisualSpec } from '../engine/ProceduralModels'

// 战斗运行时状态用于渲染、调试和单位行为协调。
export type LodLevel = 0 | 1 | 2
export type FactionId = 'player' | 'enemy' | 'neutral'
export type UnitAIState = 'IDLE' | 'ADVANCE' | 'ENGAGE' | 'FLANK' | 'RETREAT' | 'DEAD'
export type CombatActionType = 'ATTACK' | 'BLOCK' | 'DODGE' | 'SKILL' | 'COMMAND'

export interface DamageEvent {
  id: string
  attackerId: string
  targetId: string
  action: CombatActionType
  amount: number
  critical: boolean
  timestamp: number
}

export interface BattleDebugStats {
  fps: number
  drawCalls: number
  triangles: number
  lod0: number
  lod1: number
  lod2: number
  culled: number
  activeChunks: number
}

export interface CombatInputState {
  moveX: number
  moveY: number
  lookX: number
  lookY: number
  attack: boolean
  dodge: boolean
  skill: boolean
  command: CommandState | null
}

export interface BattleUnitRuntime {
  id: string
  faction: FactionId
  squadType: SquadType
  weapon: WeaponType
  lod: LodLevel
  aiState: UnitAIState
  position: [number, number, number]
  health: number
  maxHealth: number
  morale: number
}

// 兵种的战斗数值与外观配置。
export interface TroopConfig<Tier extends number = UnitVisualSpec['tier']> {
  id: string
  name: string
  // 模型阶位跟随引擎声明，战役数据可显式使用完整阶位。
  tier: Tier
  culture: CultureId | 'bandit'
  isNoble: boolean
  isHorseArcher?: boolean
  squadType: SquadType
  weapon: WeaponType
  hasShield: boolean
  mounted: boolean
  recruitCost: number
  upgradeCost: number
  dailyWage: number
  xpToUpgrade: number
  upgradesTo: string[]
  maxHp: number
  attack: number
  armor: number
  moveSpeed: number
  attackRange: number
  attackCooldown: number
  powerScore: number
  antiCavalry?: boolean
  armorPierce?: number
}

// 战斗、画质、反制、伤亡和成长所需的集中配置。
export interface BalanceConfig {
  battle: {
    minActiveUnits: number
    defaultSkirmishPerSide: number
    arenaHalfSize: number
    arenaSize: number
  }
  lod: {
    lod0MaxDistance: number
    lod1MaxDistance: number
    lod0BudgetCap: Record<QualityLevel, number>
    lod1UpdateHz: number
    lod2UpdateHz: number
    offscreenLogicHz: number
  }
  combat: {
    mightMultiplier: number
    armorReduction: number
    lightComboMultipliers: [number, number, number]
    heavyMultiplier: number
    rageMultiplier: number
    rageRadius: number
    blockDamageReduction: number
    parryWindowSec: number
    parryStaggerSec: number
    parryRageGain: number
    hitstopSec: { light: number; heavy: number }
  }
  counters: {
    antiCavalryMultiplier: number
    cavalryVsRangedMultiplier: number
    rangedVsUnshieldedMultiplier: number
    rangedVsShieldFrontMultiplier: number
  }
  casualties: {
    baseWoundedRatio: number
    leadershipSurvivalBonus: number
    maxWoundedRatio: number
  }
  progression: {
    tier1To2Xp: number
    tier1To2Cost: number
    tier2To3Xp: number
    tier2To3Cost: number
    heroXpBase: number
    heroXpExponent: number
    heroStatPointsPerLevel: number
    basePartyCap: number
    leadershipCapPerPoint: number
  }
  economyAndMorale: {
    foodPerUnitPerDay: number
    starvationMoralePenaltyPerDay: number
    retreatMoraleThreshold: number
    retreatImmunitySec: number
    playerOverworldSpeedBonus: number
    cavalryOverworldSpeedBonus: number
    roadSpeedBonus: number
    reliefMinGold: number
    reliefMinHealthyTroops: number
    reliefGrantGold: number
    reliefGrantMilitia: number
  }
}

// 战斗记录中的单条击杀播报。
export interface BattleKillFeedItem {
  attackerId: string
  attackerName: string
  targetId: string
  targetName: string
  timestamp: number
}

// 双方伤亡、经验奖励、战利品和战斗用时的结算明细。
export interface BattleResultSummary {
  victory?: boolean
  // 旧战报缺少行为统计时，按装备、参战人数与杀敌记录折算。
  skillUsage?: Partial<Record<import('./game').SkillId, number>>
  autoResolved?: boolean
  battleType?: 'field' | 'siege_attack' | 'siege_defense' | 'tournament' | 'hideout'
  // 结算界面可从敌方伤兵中选择收押；显式空数组或空领主表示放弃。
  capturedPrisoners?: Array<{ troopId: string; count: number }>
  capturedLordId?: string | null
  player: {
    wounded: number
    killed: number
    surviving: number
    casualtiesByTroop: Record<string, { wounded: number; killed: number }>
    // 实际参与战斗的士兵数，不包含英雄及尚未参战的援军。
    deployedByTroop?: Record<string, number>
  }
  enemy: {
    wounded: number
    killed: number
    surviving: number
    casualtiesByTroop: Record<string, { wounded: number; killed: number }>
  }
  experienceGained: number
  copperGained: number
  loot: Array<{ itemId: string; quantity: number }>
  killStreak: number
  durationSec: number
  killFeed: BattleKillFeedItem[]
}

// 大地图围城状态转换为战斗场景可直接消费的攻守器械与城墙快照。
export interface SiegeBattleSetup {
  townId: string
  wallLevel: number
  ramBuilt: boolean
  leftTowerBuilt: boolean
  rightTowerBuilt: boolean
  attackerEngines: Array<{
    slotIndex: number
    type: import('./game').SiegeEngineType
    active: boolean
    reserved: boolean
  }>
  defenderEngines: Array<{
    slotIndex: number
    type: import('./game').SiegeEngineType
    active: boolean
  }>
  leftWallBreached: boolean
  rightWallBreached: boolean
}

// LOD 管理器更新模型、生命值显示和可见性所需的轻量单位接口。
export interface LodManagedUnit {
  id: number | string
  faction: FactionId | 'bandit'
  squadType: SquadType
  weapon: WeaponType
  hasShield: boolean
  mounted: boolean
  isHero: boolean
  tier: UnitVisualSpec['tier']
  position: THREE.Vector3
  hp: number
  maxHp: number
  facing: number
  flashTime?: number
  inFrustum: boolean
  lod: LodLevel
  rig?: Lod0UnitRig
  updateLod0?: (rig: Lod0UnitRig, deltaSeconds: number) => void
}
