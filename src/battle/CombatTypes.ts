import type * as THREE from 'three'
import type { Lod0UnitRig, UnitVisualSpec } from '../engine/ProceduralModels'
import type { LodLevel } from '../types/battle'
import type { CommandState, SquadType, WeaponType } from '../types/game'
import type { VFXUnit } from './BattleVFX'
import type { AIState } from './UnitAI'

// 战斗槽位独立记录撤离状态，不能把撤离士兵计作阵亡。
export interface CombatUnit extends VFXUnit {
  id: number
  faction: 'player' | 'enemy'
  troopId: string
  troopName: string
  squadType: SquadType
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
  primaryWeapon: WeaponType
  hasBow: boolean
  canMount: boolean
  freeWeaponSwap: boolean
  primaryWeaponBaseAtk: number
  bowWeaponBaseAtk: number
  accentColor?: string
  hasShield: boolean
  armor: number
  weaponBaseAtk: number
  might: number
  stagger: number
  invincible: number
  blocking: boolean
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
