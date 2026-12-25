import type * as THREE from 'three'
import type { Lod0UnitRig, UnitVisualSpec } from '../engine/ProceduralModels'
import type { WeaponSubType } from '../engine/UnitRigTypes'
import type { LodLevel } from '../types/battle'
import type { CommandState, SquadType, WeaponType } from '../types/game'
import type { VFXUnit } from './BattleVFX'
import type { AIState } from './UnitAI'
import type { SiegeUnitState } from './SiegeTypes'

export type { WeaponSubType } from '../engine/UnitRigTypes'

// 战役层合并技能等级与专长，倍率以 1 为基准，加值与概率增量以 0 为基准。
export interface BattleSkillModifiers {
  oneHandedDamageMul?: number
  oneHandedSpeedMul?: number
  twoHandedDamageMul?: number
  twoHandedSpeedMul?: number
  polearmDamageMul?: number
  polearmChargeMul?: number
  bowDamageMul?: number
  bowDrawSpeedMul?: number
  crossbowDamageMul?: number
  throwingDamageMul?: number
  extraAmmo?: number
  heroBonusHp?: number
  shieldHpMul?: number
  ridingSpeedMul?: number
  chargeKnockbackMul?: number
  athleticsSpeedMul?: number
  staminaRegenMul?: number
  partyMoraleBonus?: number
  allyDamageMul?: number
  allyArmorBonus?: number
  tacticsAutoResolveMul?: number
  surgeonWoundedRatioBonus?: number
  rogueryLootMul?: number
  rogueryPrisonerChanceBonus?: number
  engineeringSiegeBonus?: number
}

// 按实际扣血量和命中目标数分别计量，距离单位为米，动作次数不混入距离。
export interface BattleSkillUsageStats {
  oneHandedDamageDealt?: number
  twoHandedDamageDealt?: number
  polearmDamageDealt?: number
  bowDamageDealt?: number
  crossbowDamageDealt?: number
  throwingDamageDealt?: number
  oneHandedHits?: number
  twoHandedHits?: number
  polearmHits?: number
  bowHits?: number
  crossbowHits?: number
  throwingHits?: number
  mountedCombatDist?: number
  footCombatDist?: number
  chargeHits?: number
  footDodges?: number
  footBlocks?: number
  tacticalOrdersIssued?: number
  formationKills?: number
}

// 副将独立配置，不占用士兵栈；未提供装备时按近卫配装。
export interface CompanionBattleProfile {
  id?: string
  name?: string
  weapon?: WeaponType
  weaponSubType?: WeaponSubType
  weaponSlots?: WeaponSlots
  hasShield?: boolean
  shieldHp?: number
  mounted?: boolean
  hasHorse?: boolean
  hp?: number
  maxHp?: number
  might?: number
  attack?: number
  weaponBonusAtk?: number
  armor?: number
  armorBonus?: number
  accentColor?: string
}

// 四向攻防共用屏幕方向；盾牌占副手槽，不能作为主手武器挥击。
export type AttackDirection = 'up' | 'left' | 'right' | 'down'
export type WeaponSlotIndex = 0 | 1 | 2 | 3
export interface WeaponSlotItem {
  itemId: string
  name: string
  weapon: WeaponType | 'shield'
  weaponSubType?: WeaponSubType
  attack: number
  ammo?: number
  maxAmmo?: number
}
export type WeaponSlots = [WeaponSlotItem | null, WeaponSlotItem | null, WeaponSlotItem | null, WeaponSlotItem | null]
export type TournamentRound = 1 | 2 | 3
export type TournamentLoadout = WeaponType

// 零号用于全军广播，士兵只归属一个实际兵组。
export type BattleGroupId = 0 | 1 | 2 | 3 | 4
export type TroopGroupId = Exclude<BattleGroupId, 0>
export type MoveOrder = CommandState
export type FormationOrder = 'LINE' | 'SHIELD_WALL' | 'LOOSE' | 'CIRCLE' | 'SKEIN'
export type FireOrder = 'FIRE_AT_WILL' | 'HOLD_FIRE'
export interface OrderPosition { x: number; z: number; facing?: number }
export interface TacticalGroupSnapshot {
  groupId: TroopGroupId
  type: 'infantry' | 'archer' | 'cavalry' | 'horse_archer'
  alive: number
  moveOrder: MoveOrder
  formation: FormationOrder
  fireOrder: FireOrder
  holdX: number
  holdZ: number
  holdFacing: number
}

// 战斗槽位独立记录撤离状态，不能把撤离士兵计作阵亡。
export interface CombatUnit extends VFXUnit, SiegeUnitState {
  // 攻守城系统临时指定的推进点，普通战斗不使用。
  siegeWaypoint?: { x: number; z: number } | null
  id: number
  faction: 'player' | 'enemy'
  troopId: string
  troopName: string
  squadType: SquadType
  // 首轮混战每人独立敌对，阵营仍供原有 HUD 着色。
  combatSide: number
  groupId: TroopGroupId
  slotX: number
  slotZ: number
  slotFacing: number
  tier: UnitVisualSpec['tier']
  inFrustum: boolean
  lod: LodLevel
  aiState: AIState
  command: CommandState
  offscreenAccum: number
  antiCavalry: boolean
  armorPierce: number
  attackRange: number
  attackCooldownBase: number
  moveSpeedBase: number
  powerScore: number
  isGeneral: boolean
  // 副将身份随本场槽位保留，负伤后不参与援军替换。
  companionId?: string
  routed: boolean
  withdrawn: boolean
  updateLod0?: (rig: Lod0UnitRig, deltaSeconds: number) => void
  velocity: THREE.Vector3
  spawn: THREE.Vector3
  facing: number
  maxHp: number
  stamina: number
  rage: number
  weapon: WeaponType
  weaponSubType?: WeaponSubType
  weaponSlots: WeaponSlots
  activeWeaponSlot: WeaponSlotIndex
  ammo: number
  maxAmmo: number
  primaryWeapon: WeaponType
  hasBow: boolean
  canMount: boolean
  freeWeaponSwap: boolean
  primaryWeaponBaseAtk: number
  bowWeaponBaseAtk: number
  accentColor?: string
  hasShield: boolean
  shieldHp: number
  maxShieldHp: number
  shieldBroken: boolean
  armor: number
  weaponBaseAtk: number
  might: number
  stagger: number
  invincible: number
  blocking: boolean
  attackDir: AttackDirection
  blockDir: AttackDirection
  blockAt: number
  cooldown: number
  combo: number
  comboWindow: number
  attackTime: number
  attackDuration: number
  windup: number
  attackKind: 'light' | 'heavy' | 'shot'
  hitPending: boolean
  respawnTime: number
  speed: number
  maxSpeed: number
  charging: boolean
  couchedLance: boolean
  couchedCooldown: number
  chargeContactCooldown: number
  dodgeTime: number
  dodgeX: number
  dodgeZ: number
  bowCharge: number
  buffTime: number
  morale: number
  gait: number
  reinforcementTime: number
}
