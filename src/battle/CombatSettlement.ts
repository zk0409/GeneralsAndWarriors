import { audioSynth } from '../engine/AudioSynth'
import type { BattleKillFeedItem, BattleResultSummary } from '../types/battle'
import type { TroopStack } from '../types/game'
import { calculateWoundedRatio, troopById } from './CombatConfig'
import type { BattleSkillModifiers, BattleSkillUsageStats, CombatUnit } from './CombatTypes'

// 玩家追击损失只作用于真实部署兵；完整推演仍计入双方后备兵战力。
export type SettlementProjection = 'none' | 'deployed' | 'all'
export type BattleOutcome = BattleResultSummary & {
  capturedPrisoners: Array<{ troopId: string; count: number }>
  capturedLordId?: string | null
  // 技能成长与副将负伤单独回传，不混入常规兵种扣减。
  usageStats?: BattleSkillUsageStats
  woundedCompanionIds?: string[]
}
export interface SendTroopsParams {
  playerParty: TroopStack[]
  enemyParty: TroopStack[]
  mode?: 'field' | 'siege_attack' | 'siege_defense' | 'hideout'
  skillModifiers?: BattleSkillModifiers
  // 默认沿用平原野战；大地图可显式传入山地。
  terrain?: 'plains' | 'highland'
  tacticsLevel?: number
  heroPowerBonus?: number
  enemyLordId?: string | null
}
interface SettlementState {
  skillModifiers?: BattleSkillModifiers
  usageStats?: BattleSkillUsageStats
  tournament?: boolean
  enemyLordId?: string | null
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

// 两种战斗共用同一收押口径：只统计胜方控制下的敌军重伤者。
function prisoners(enemy: BattleResultSummary['enemy'], victory: boolean): BattleOutcome['capturedPrisoners'] {
  if (!victory) return []
  return Object.entries(enemy.casualtiesByTroop)
    .filter(([, row]) => row.wounded > 0)
    .map(([troopId, row]) => ({ troopId, count: row.wounded }))
}

// 坐镇只读取健康兵数，按兵种合并重复栈。连续战力用于轮间计算，最终一次取整。
export function simulateSendTroops({ playerParty, enemyParty, mode = 'field', terrain = 'plains', tacticsLevel = 0, heroPowerBonus = 0, enemyLordId = null, skillModifiers: skills = {} }: SendTroopsParams): BattleOutcome {
  const tactics = Math.min(0.55, Math.max(0, tacticsLevel) * 0.012)
  // 坐镇专长同时改善有效战力与减损；工程只作用于攻守城，不污染野战。
  const command = Math.max(0.1, skills.tacticsAutoResolveMul ?? 1)
  const engineering = mode === 'siege_attack' || mode === 'siege_defense' ? 1 + (skills.engineeringSiegeBonus ?? 0) : 1
  const support = (skills.allyDamageMul ?? 1) * (1 + (skills.allyArmorBonus ?? 0) / 100)
    * (1 + (skills.partyMoraleBonus ?? 0) / 100)
  const openField = mode === 'field' && terrain === 'plains'
  const mobilize = (party: TroopStack[]) => {
    const counts = new Map<string, number>()
    for (const stack of party) {
      if (!Number.isFinite(stack.count) || stack.count < 1) continue
      counts.set(stack.troopId, (counts.get(stack.troopId) ?? 0) + Math.floor(stack.count))
    }
    return Array.from(counts, ([id, count]) => ({ id, count, alive: count, troop: troopById.get(id) ?? troopById.get('militia')! }))
  }
  const allies = mobilize(playerParty), enemies = mobilize(enemyParty)
  // 不足两成兵力时溃散，单兵对决也保留最后一名胜者。
  const allyLimit = Math.max(0.6, allies.reduce((sum, row) => sum + row.count, 0) * 0.2)
  const enemyLimit = Math.max(0.6, enemies.reduce((sum, row) => sum + row.count, 0) * 0.2)
  const strength = (army: typeof allies, opposing: typeof allies, defending: boolean) => {
    let opposingCount = 0, horses = 0, archers = 0
    for (const row of opposing) {
      opposingCount += row.alive
      if (row.troop.mounted) horses += row.alive
      if (row.troop.weapon === 'bow') archers += row.alive
    }
    let power = 0, headcount = 0
    for (const { troop, alive } of army) {
      let modifier = 1 + 0.04 * (troop.tier - 1)
      // 野战利骑，城垣和狭道利步；克制幅度随敌方对应兵种的存活占比变化。
      if (troop.mounted) modifier *= openField ? 1 + 0.35 * archers / Math.max(1, opposingCount) : 0.76
      else if (troop.weapon !== 'bow') modifier *= 1 + (troop.antiCavalry ? 0.45 : openField ? 0 : 0.32) * horses / Math.max(1, opposingCount)
      if (defending) modifier *= troop.weapon === 'bow' ? 1.58 : 1.36
      power += alive * troop.powerScore * modifier
      headcount += alive
    }
    return { power, headcount }
  }
  let victory = false, rounds = 0
  while (true) {
    const player = strength(allies, enemies, mode === 'siege_defense')
    const enemy = strength(enemies, allies, mode === 'siege_attack')
    const ours = (player.power * support + Math.max(0, heroPowerBonus)) * (1 + tactics) * command * engineering
    const alliesRouted = player.headcount <= allyLimit
    const enemiesRouted = enemy.headcount <= enemyLimit
    victory = player.headcount > 0 && (alliesRouted === enemiesRouted ? ours >= enemy.power : enemiesRouted)
    // 每轮同时结算，败方失去抵抗力或达到回合上限时结束，避免追击无限延长。
    if (alliesRouted || enemiesRouted || rounds >= 24) break
    const playerLoss = Math.min(0.6, 0.16 * enemy.power / Math.max(1, ours) * (1 - tactics) / command)
    const enemyLoss = Math.min(0.6, 0.16 * ours / Math.max(1, enemy.power))
    for (const row of allies) row.alive *= 1 - Math.min(1, playerLoss * (1.08 - row.troop.tier * 0.035))
    for (const row of enemies) row.alive *= 1 - Math.min(1, enemyLoss * (1.08 - row.troop.tier * 0.035))
    rounds++
  }
  const summarize = (army: typeof allies, won: boolean, woundedRatio: number): BattleResultSummary['enemy'] => {
    const result: BattleResultSummary['enemy'] = { killed: 0, wounded: 0, surviving: 0, casualtiesByTroop: {} }
    let carry = 0
    for (const row of army) {
      // 小栈取整余数顺延，避免十个单兵栈在同一轮全部被舍去。
      const available = row.alive * (won ? 1 : 0.35) + carry
      const minimum = won && !result.surviving && row === army[army.length - 1] ? 1 : 0
      const surviving = Math.min(row.count, Math.max(minimum, Math.round(available)))
      carry = available - surviving
      const losses = row.count - surviving
      const wounded = Math.round(losses * woundedRatio)
      result.surviving += surviving
      result.wounded += wounded
      result.killed += losses - wounded
      result.casualtiesByTroop[row.id] = { wounded, killed: losses - wounded }
    }
    return result
  }
  const player = summarize(allies, victory, calculateWoundedRatio(Math.max(0, tacticsLevel), skills.surgeonWoundedRatioBonus))
  const enemy = summarize(enemies, !victory, Math.min(1, calculateWoundedRatio(0) + (victory ? skills.rogueryPrisonerChanceBonus ?? 0 : 0)))
  const defeated = enemy.killed + enemy.wounded
  const spoils = victory && defeated > 0
  const lootMul = skills.rogueryLootMul ?? 1
  return {
    victory, player: { ...player, deployedByTroop: Object.fromEntries(allies.map(row => [row.id, row.count])) }, enemy,
    capturedPrisoners: prisoners(enemy, victory), capturedLordId: spoils ? enemyLordId : null,
    experienceGained: defeated * 10, copperGained: spoils ? Math.round(defeated * 12 * lootMul) : 0,
    loot: spoils ? [{ itemId: 'battleSpoils', quantity: Math.max(1, Math.floor(defeated * lootMul / 5)) }] : [],
    durationSec: rounds * 8, killFeed: [], killStreak: 0,
  }
}

// 结算从计数快照生成，不再把英雄槽位或复用过的撤离槽位混入战损。
export function settleBattle(
  state: SettlementState,
  victory: boolean,
  projection: SettlementProjection,
): BattleOutcome {
  const skills = state.skillModifiers ?? {}
  const usageStats = state.usageStats && { ...state.usageStats }
  // 钝器淘汰仅保留赛果，不把参赛者、战损或战利品写入战役结算。
  if (state.tournament) {
    return {
      victory, player: { wounded: 0, killed: 0, surviving: 0, casualtiesByTroop: {}, deployedByTroop: {} },
      enemy: { wounded: 0, killed: 0, surviving: 0, casualtiesByTroop: {} },
      capturedPrisoners: [], capturedLordId: null, experienceGained: 0, copperGained: 0, loot: [], usageStats,
      killStreak: state.highestHeroStreak, durationSec: state.time, killFeed: state.killFeed.slice(),
    }
  }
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
  const woundedCompanionIds: string[] = []
  for (const unit of state.units) {
    // 安全撤退也会清空槽位生命，只有真实倒地的副将结算负伤。
    if (unit.companionId !== undefined) {
      if (!unit.withdrawn && unit.hp <= 0) woundedCompanionIds.push(unit.companionId)
      continue
    }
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
    const mitigation = projection === 'all' && !victory ? Math.max(1, skills.tacticsAutoResolveMul ?? 1) : 1
    const projectedLosses = Math.ceil(exposed * 0.65 / mitigation)
    let left = projectedLosses
    // 已经安全撤离的单位不再承受推演损失。
    for (const unit of state.units) {
      if (left <= 0 || unit.isHero || unit.companionId !== undefined || unit.team !== losingSide || unit.hp <= 0 || unit.withdrawn) continue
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

  // 医术只挽救我军；流氓习气提高胜利时敌方可收押重伤者的比例。
  const woundedRatio = calculateWoundedRatio(state.heroLeadership, skills.surgeonWoundedRatioBonus)
  const prisonerRatio = Math.min(1, calculateWoundedRatio(state.heroLeadership) + (victory ? skills.rogueryPrisonerChanceBonus ?? 0 : 0))
  let playerWounded = 0
  let playerKilled = 0
  let enemyWounded = 0
  let enemyKilled = 0
  // 有专长时跨小队保留取整尾数，防止多个单人兵种抵消全部增益。
  let saved = 0, captured = 0
  for (const item of Object.values(playerCasualties)) {
    const total = item.killed
    const expected = total * woundedRatio + saved
    item.wounded = Math.floor(expected + 1e-9)
    if (skills.surgeonWoundedRatioBonus) saved = expected - item.wounded
    item.killed = total - item.wounded
    playerWounded += item.wounded
    playerKilled += item.killed
  }
  for (const item of Object.values(enemyCasualties)) {
    const total = item.killed
    const expected = total * prisonerRatio + captured
    item.wounded = Math.floor(expected + 1e-9)
    if (victory && skills.rogueryPrisonerChanceBonus) captured = expected - item.wounded
    item.killed = total - item.wounded
    enemyWounded += item.wounded
    enemyKilled += item.killed
  }
  const totalEnemyCasualties = enemyWounded + enemyKilled
  const lootMul = victory ? skills.rogueryLootMul ?? 1 : 1
  const enemy = { wounded: enemyWounded, killed: enemyKilled, surviving: Math.max(0, enemySurviving), casualtiesByTroop: enemyCasualties }
  if (victory) audioSynth.playVictory()
  else audioSynth.playDefeat()
  return {
    victory,
    usageStats,
    woundedCompanionIds,
    player: {
      wounded: playerWounded,
      killed: playerKilled,
      surviving: Math.max(0, playerSurviving),
      casualtiesByTroop: playerCasualties,
      deployedByTroop,
    },
    enemy,
    capturedPrisoners: prisoners(enemy, victory),
    capturedLordId: victory ? state.enemyLordId ?? null : null,
    experienceGained: totalEnemyCasualties * 10,
    copperGained: Math.round(totalEnemyCasualties * 12 * lootMul),
    loot: [{ itemId: victory ? 'battleSpoils' : 'fieldSupplies', quantity: Math.max(1, Math.floor(totalEnemyCasualties * lootMul / 5)) }],
    killStreak: state.highestHeroStreak,
    durationSec: state.time,
    killFeed: state.killFeed.slice(),
  }
}
