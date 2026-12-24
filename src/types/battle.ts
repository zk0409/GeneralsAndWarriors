import type { CommandState, SquadType, WeaponType } from './game'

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
