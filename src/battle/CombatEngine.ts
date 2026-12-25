export { calculateWoundedRatio } from './CombatConfig'
export { createSkirmish50v50Config, createTournamentConfig } from './CampaignBattleConfig'
export type { BattleLaunchConfig } from './CombatConfig'
export type { SiegeBattleSetup, SiegeHudSnapshot } from './SiegeTypes'
export type { AttackDirection, BattleGroupId, CombatUnit, FireOrder, FormationOrder, MoveOrder, OrderPosition, TacticalGroupSnapshot, TournamentLoadout, TournamentRound, TroopGroupId, WeaponSlotIndex, WeaponSlotItem, WeaponSlots } from './CombatTypes'
export type { BattleOutcome, SendTroopsParams } from './CombatSettlement'
// 保留原导出入口，具体职责交给拆分后的运行模块。
export { CombatSimulation as CombatEngine, simulateSendTroops } from './CombatSimulation'
