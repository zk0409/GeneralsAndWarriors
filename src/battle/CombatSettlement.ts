import { audioSynth } from '../engine/AudioSynth'
import type { BattleKillFeedItem, BattleResultSummary } from '../types/battle'
import { calculateWoundedRatio } from './CombatConfig'
import type { CombatUnit } from './CombatTypes'

// 玩家追击损失只作用于真实部署兵；完整推演仍计入双方后备兵战力。
export type SettlementProjection = 'none' | 'deployed' | 'all'
interface SettlementState {
  units: readonly CombatUnit[]
  playerReserve: readonly string[]
  enemyReserve: readonly string[]
  playerCasualties: Readonly<Record<string, number>>
  enemyCasualties: Readonly<Record<string, number>>
  playerWithdrawn: Readonly<Record<string, number>>
  enemyWithdrawn: Readonly<Record<string, number>>
  playerDeployed: Readonly<Record<string, number>>
  heroLeadership: number
  highestHeroStreak: number
  time: number
  killFeed: readonly BattleKillFeedItem[]
}

// 结算从计数快照生成，不再把英雄槽位或复用过的撤离槽位混入战损。
export function settleBattle(
  state: SettlementState,
  victory: boolean,
  projection: SettlementProjection,
): BattleResultSummary {
  const playerCasualties: Record<string, { wounded: number; killed: number }> = {}
  const enemyCasualties: Record<string, { wounded: number; killed: number }> = {}
  for (const [troopId, count] of Object.entries(state.playerCasualties)) {
    playerCasualties[troopId] = { wounded: 0, killed: count }
  }
  for (const [troopId, count] of Object.entries(state.enemyCasualties)) {
    enemyCasualties[troopId] = { wounded: 0, killed: count }
  }

  let activePlayer = 0
  let activeEnemy = 0
  for (const unit of state.units) {
    if (unit.isHero || unit.hp <= 0 || unit.withdrawn) continue
    if (unit.team === 'ally') activePlayer++
    else activeEnemy++
  }
  let playerSurviving = activePlayer + state.playerReserve.length
  let enemySurviving = activeEnemy + state.enemyReserve.length
  for (const count of Object.values(state.playerWithdrawn)) playerSurviving += count
  for (const count of Object.values(state.enemyWithdrawn)) enemySurviving += count

  const deployedByTroop = { ...state.playerDeployed }
  if (projection !== 'none') {
    const losingSide = victory ? 'enemy' : 'ally'
    const reserves = losingSide === 'ally' ? state.playerReserve : state.enemyReserve
    const casualties = losingSide === 'ally' ? playerCasualties : enemyCasualties
    const exposed = (losingSide === 'ally' ? activePlayer : activeEnemy)
      + (projection === 'all' && losingSide === 'enemy' ? reserves.length : 0)
    const projectedLosses = Math.ceil(exposed * 0.65)
    let left = projectedLosses
    // 已经安全撤离的单位不再承受推演损失。
    for (const unit of state.units) {
      if (left <= 0 || unit.isHero || unit.team !== losingSide || unit.hp <= 0 || unit.withdrawn) continue
      const item = casualties[unit.troopId] ?? (casualties[unit.troopId] = { wounded: 0, killed: 0 })
      item.killed++
      left--
    }
    if (projection === 'all' && losingSide === 'enemy') {
      for (let index = 0; left > 0 && index < reserves.length; index++, left--) {
        const troopId = reserves[index]!
        const item = casualties[troopId] ?? (casualties[troopId] = { wounded: 0, killed: 0 })
        item.killed++
      }
    }
    const appliedLosses = projectedLosses - left
    if (losingSide === 'ally') playerSurviving -= appliedLosses
    else enemySurviving -= appliedLosses
  }

  const woundedRatio = calculateWoundedRatio(state.heroLeadership)
  let playerWounded = 0
  let playerKilled = 0
  let enemyWounded = 0
  let enemyKilled = 0
  for (const item of Object.values(playerCasualties)) {
    const total = item.killed
    item.wounded = Math.floor(total * woundedRatio + 1e-9)
    item.killed = total - item.wounded
    playerWounded += item.wounded
    playerKilled += item.killed
  }
  for (const item of Object.values(enemyCasualties)) {
    const total = item.killed
    item.wounded = Math.floor(total * woundedRatio + 1e-9)
    item.killed = total - item.wounded
    enemyWounded += item.wounded
    enemyKilled += item.killed
  }
  const totalEnemyCasualties = enemyWounded + enemyKilled
  if (victory) audioSynth.playVictory()
  else audioSynth.playDefeat()
  return {
    victory,
    player: {
      wounded: playerWounded,
      killed: playerKilled,
      surviving: Math.max(0, playerSurviving),
      casualtiesByTroop: playerCasualties,
      deployedByTroop,
    },
    enemy: {
      wounded: enemyWounded,
      killed: enemyKilled,
      surviving: Math.max(0, enemySurviving),
      casualtiesByTroop: enemyCasualties,
    },
    experienceGained: totalEnemyCasualties * 10,
    copperGained: totalEnemyCasualties * 12,
    loot: [{ itemId: victory ? 'battleSpoils' : 'fieldSupplies', quantity: Math.max(1, Math.floor(totalEnemyCasualties / 5)) }],
    killStreak: state.highestHeroStreak,
    durationSec: state.time,
    killFeed: state.killFeed.slice(),
  }
}
