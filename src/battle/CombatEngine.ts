export { calculateWoundedRatio } from './CombatConfig'
export { createSkirmish50v50Config } from './CampaignBattleConfig'
export type { BattleLaunchConfig } from './CombatConfig'
export type { CombatUnit } from './CombatTypes'
// 保留原导出入口，具体职责交给拆分后的运行模块。
export { CombatSimulation as CombatEngine } from './CombatSimulation'
