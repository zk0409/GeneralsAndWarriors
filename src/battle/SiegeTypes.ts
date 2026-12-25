// 攻城配置保持可选接入，战役层只需传递已经建造或损坏的器械状态。
export type SiegeMode = 'siege_attack' | 'siege_defense'
export type SiegeSide = 'left' | 'right'
export type SiegeEngineKind = 'onager' | 'trebuchet' | 'ballista'
export interface SiegeEngineSetup {
  kind: SiegeEngineKind
  hp: number
  maxHp: number
}
export interface SiegeBattleSetup {
  hasRam: boolean
  leftTower: boolean
  rightTower: boolean
  leftWallBreached: boolean
  rightWallBreached: boolean
  attackerRangedEngines: SiegeEngineSetup[]
  defenderRangedEngines: Array<SiegeEngineSetup & { kind: 'onager' | 'ballista' }>
  wallLevel?: 1 | 2 | 3
}

// 攀登状态属于单位，阵亡、援军入场和切换场景时必须清空。
export interface SiegeUnitState {
  siegePreviousX?: number
  siegePreviousZ?: number
  siegeClimb?: { x: number; fromZ: number; toZ: number; elapsed: number; duration: number }
}
export interface SiegeActor extends SiegeUnitState {
  id: number
  team: 'ally' | 'enemy'
  isHero: boolean
  hp: number
  withdrawn: boolean
  routed: boolean
  mounted: boolean
  weapon: string
  position: { x: number; y: number; z: number }
  velocity: { x: number; y: number; z: number }
}
export interface SiegeHudSnapshot {
  active: boolean
  mode: SiegeMode
  outerGateHp: number
  outerGateMaxHp: number
  innerGateHp: number
  innerGateMaxHp: number
  ramProgress: number
  ramHp: number
  ramMaxHp: number
  ramDeployed: boolean
  towers: Array<{ side: SiegeSide; progress: number; docked: boolean; hp: number; maxHp: number }>
  ladders: Array<{ side: SiegeSide; raised: boolean; x: number; z: number }>
  breaches: { left: boolean; right: boolean }
  attackerEnginesAlive: number
  defenderEnginesAlive: number
  heroInteractHint: { kind: 'ram' | 'tower' | 'ladder' | 'catapult'; label: string; ready: boolean; cooldown: number } | null
}
