import type { Ref } from 'vue'
import questsJson from '../config/quests.json'
import troopsJson from '../config/troops.json'
import culturesJson from '../config/cultures.json'
import settlementsJson from '../config/settlements.json'
import type { CultureConfig } from '../types/overworld'
import type { BattleResultSummary } from '../types/battle'
import type { HeroState, QuestProgress, TroopStack } from '../types/game'
import type { BountyTemplate, QuestTemplate } from '../types/overworld'

interface TroopConfig {
  id: string
  tier: number
  recruitCost: number
  xpToUpgrade: number
  upgradeCost: number
  upgradesTo: string[]
}

interface ProgressionState {
  hero: Ref<HeroState>
  gold: Ref<number>
  morale: Ref<number>
  party: Ref<TroopStack[]>
  quests: Ref<QuestProgress>
  playerMapPos: Ref<{ x: number; z: number }>
  battlesWon: Ref<number>
  renown: Ref<number>
  lastBountyReward: Ref<number>
}

type TutorialEvent = string | {
  type: string
  amount?: number
  targetId?: string
  enemyTemplateId?: string
}

const troops = troopsJson as TroopConfig[]
const tutorialQuests = (questsJson as { tutorial: QuestTemplate[] }).tutorial

function getTroop(troopId: string): TroopConfig | undefined {
  return troops.find((troop) => troop.id === troopId)
}

function safeCount(value: number | undefined): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value ?? 0)) : 0
}

// 将任务奖励、战后结算和兵种晋升集中在成长模块。
export function createGameProgression(
  state: ProgressionState,
  addInventory: (itemId: string, quantity: number) => void,
  totalHealthyTroops: () => number,
  hasDefeatedEnemy: (enemyTemplateId: string) => boolean,
) {
  const { hero, gold, morale, party, quests, playerMapPos, battlesWon, renown, lastBountyReward } = state

  // 主角经验达到等级门槛时同步升级、加点并恢复气血。
  function grantHeroXp(xp: number): number {
    hero.value.xp += Number.isFinite(xp) ? Math.max(0, Math.floor(xp)) : 0
    let levels = 0
    while (hero.value.xp >= Math.floor(100 * Math.pow(hero.value.level, 1.4))) {
      hero.value.xp -= Math.floor(100 * Math.pow(hero.value.level, 1.4))
      hero.value.level += 1
      hero.value.statPoints += 2
      hero.value.maxHp += 5
      hero.value.hp = hero.value.maxHp
      levels += 1
    }
    return levels
  }

  // 按 quests.json 推进主线，奖励随步骤推进只结算一次。
  function checkTutorialProgress(event: TutorialEvent, amount = 1): boolean {
    const detail = typeof event === 'string' ? { type: event, amount } : event
    const actualAmount = detail.amount ?? amount
    const target = detail.targetId ?? detail.enemyTemplateId
    const quest = tutorialQuests.find((entry) => entry.step === quests.value.tutorialStep)
    const objective = quest?.objectives[0]
    if (!quest || !objective || detail.type !== objective.type) return false
    if (objective.targetId && target !== objective.targetId) return false
    if (!Number.isFinite(actualAmount) || actualAmount < objective.required) return false

    quests.value.tutorialStep = Math.min(5, quests.value.tutorialStep + 1)
    gold.value += quest.rewardGold ?? 0
    grantHeroXp(quest.rewardXp ?? 0)
    // 首领只击败一次，提前清剿的记录在主线推进到对应步骤时补领奖励。
    const nextObjective = tutorialQuests.find((entry) => entry.step === quests.value.tutorialStep)?.objectives[0]
    if (nextObjective?.type === 'defeatBoss' && nextObjective.targetId && hasDefeatedEnemy(nextObjective.targetId)) {
      checkTutorialProgress({ type: nextObjective.type, targetId: nextObjective.targetId, amount: nextObjective.required })
    }
    return true
  }

  // 招募后立即检查当前总兵力是否达到募兵教学目标。
  function recruitTroop(troopId: string, cost: number, partyCapacity: number): boolean {
    const config = getTroop(troopId)
    const partySize = totalHealthyTroops() + party.value.reduce((sum, stack) => sum + stack.wounded, 0) + 1
    if (!config || partySize >= partyCapacity || !Number.isFinite(cost) || cost < 0 || gold.value < cost) {
      return false
    }
    gold.value -= cost
    const stack = party.value.find((entry) => entry.troopId === troopId)
    if (stack) stack.count += 1
    else party.value.push({ troopId, count: 1, wounded: 0, xpPool: 0 })
    checkTutorialProgress({ type: 'recruit', amount: totalHealthyTroops() })
    return true
  }

  // 交付悬赏时排除接取城镇，同时兼容未传来源城镇的旧调用。
  function acceptBounty(
    bounty: BountyTemplate | NonNullable<QuestProgress['activeBounty']>,
    sourceTownId?: string,
  ): boolean {
    if (quests.value.activeBounty) return false
    const targetId = 'targetIds' in bounty
      ? bounty.targetIds.find((id) => bounty.type !== 'deliver' || id !== sourceTownId)
      : bounty.targetId
    const rewardGold = 'rewardGoldMin' in bounty
      ? Math.floor((bounty.rewardGoldMin + bounty.rewardGoldMax) / 2)
      : bounty.rewardGold
    if (!targetId || (bounty.type === 'deliver' && targetId === sourceTownId)) return false
    quests.value.activeBounty = {
      id: bounty.id,
      townId: sourceTownId ?? ('townId' in bounty ? bounty.townId : ''),
      type: bounty.type,
      targetId,
      current: 0,
      required: bounty.required,
      rewardGold,
    }
    return true
  }

  // 只推进目标类型与 ID 同时匹配的悬赏。
  function recordBountyProgress(type: 'hunt' | 'deliver', targetId: string, amount = 1): void {
    const bounty = quests.value.activeBounty
    if (!bounty || bounty.type !== type || bounty.targetId !== targetId) return
    bounty.current = Math.min(bounty.required, bounty.current + Math.max(0, amount))
  }

  // 未达目标时不结算，达成后一次性发放并清除悬赏。
  function claimBounty(): number {
    const bounty = quests.value.activeBounty
    if (!bounty || bounty.current < bounty.required) return 0
    gold.value += bounty.rewardGold
    lastBountyReward.value = bounty.rewardGold
    quests.value.activeBounty = null
    return lastBountyReward.value
  }

  // 仅对实际部署栈结算伤亡，未参战士兵留在原栈且不获本场经验。
  function applyPostBattleResult(result: BattleResultSummary, enemyTemplateId: string): void {
    const requestedDeployments = result.player.deployedByTroop
    const remainingDeployments = new Map<string, number>()
    if (requestedDeployments) {
      for (const [troopId, count] of Object.entries(requestedDeployments)) {
        remainingDeployments.set(troopId, safeCount(count))
      }
    } else {
      // 旧版战斗摘要没有参战人数，按当前健康兵力推断以维持旧存档兼容。
      for (const stack of party.value) {
        remainingDeployments.set(
          stack.troopId,
          (remainingDeployments.get(stack.troopId) ?? 0) + stack.count,
        )
      }
    }

    const rows = party.value.map((stack) => {
      const deployed = Math.min(stack.count, remainingDeployments.get(stack.troopId) ?? 0)
      remainingDeployments.set(stack.troopId, (remainingDeployments.get(stack.troopId) ?? 0) - deployed)
      return { stack, deployed, killed: 0, wounded: 0, experience: 0 }
    })
    const deployedByTroop = new Map<string, number>()
    for (const row of rows) {
      deployedByTroop.set(row.stack.troopId, (deployedByTroop.get(row.stack.troopId) ?? 0) + row.deployed)
    }
    const totalDeployed = rows.reduce((sum, row) => sum + row.deployed, 0)
    const remainingKills = new Map<string, number>()
    const remainingWounds = new Map<string, number>()
    for (const [troopId, casualties] of Object.entries(result.player.casualtiesByTroop)) {
      remainingKills.set(troopId, safeCount(casualties.killed))
      remainingWounds.set(troopId, safeCount(casualties.wounded))
    }
    for (const row of rows) {
      const troopId = row.stack.troopId
      row.killed = Math.min(row.deployed, remainingKills.get(troopId) ?? 0)
      remainingKills.set(troopId, (remainingKills.get(troopId) ?? 0) - row.killed)
      row.wounded = Math.min(row.deployed - row.killed, remainingWounds.get(troopId) ?? 0)
      remainingWounds.set(troopId, (remainingWounds.get(troopId) ?? 0) - row.wounded)
    }

    const earnedExperience = safeCount(result.experienceGained)
    if (totalDeployed > 0 && earnedExperience > 0) {
      for (const [troopId, typeDeployed] of deployedByTroop) {
        const rowsForType = rows.filter((row) => row.stack.troopId === troopId)
        const survivingRows = rowsForType.filter((row) => row.deployed > row.killed + row.wounded)
        if (survivingRows.length === 0) continue
        const typeExperience = Math.floor(earnedExperience * typeDeployed / totalDeployed)
        const survivors = survivingRows.reduce((sum, row) => sum + row.deployed - row.killed - row.wounded, 0)
        let remainingExperience = typeExperience
        for (const [index, row] of survivingRows.entries()) {
          row.experience = index === survivingRows.length - 1
            ? remainingExperience
            : Math.floor(typeExperience * (row.deployed - row.killed - row.wounded) / survivors)
          remainingExperience -= row.experience
        }
      }
    }

    for (const row of rows) {
      // 经验仍是原栈共享池，只按健康参战幸存者计权，不拆分队伍结构。
      row.stack.count -= row.killed + row.wounded
      row.stack.wounded += row.wounded
      row.stack.xpPool += row.experience
    }

    gold.value += safeCount(result.copperGained)
    for (const loot of result.loot) addInventory(loot.itemId, loot.quantity)
    if (result.victory) {
      battlesWon.value += 1
      const passive = (culturesJson.cultures as CultureConfig[]).find((culture) => culture.id === hero.value.cultureId)?.passives
      renown.value += Math.round((enemyTemplateId === 'heifeng_boss' ? 25 : 10) * (1 + (passive?.battleRenownBonus ?? 0)))
      recordBountyProgress('hunt', enemyTemplateId)
      checkTutorialProgress({
        type: enemyTemplateId === 'heifeng_boss' ? 'defeatBoss' : 'defeat',
        targetId: enemyTemplateId,
      })
    } else {
      const home = settlementsJson.find((town) => town.culture === hero.value.cultureId && town.settlementType === 'town')!
      playerMapPos.value = { x: home.x, z: home.z + 4 }
      morale.value = Math.max(0, morale.value - 10)
    }
    grantHeroXp(result.experienceGained)
    // 战败救济维持最低可玩兵力，避免低资源档无法继续征募。
    if (!result.victory && gold.value < 100 && totalHealthyTroops() < 3) {
      gold.value += 150
      const culture = culturesJson.cultures.find((entry) => entry.id === hero.value.cultureId)!
      const recruitId = culture.startingParty[0]!.troopId
      const stack = party.value.find((entry) => entry.troopId === recruitId)
      if (stack) stack.count += 3
      else party.value.push({ troopId: recruitId, count: 3, wounded: 0, xpPool: 0 })
    }
  }

  // 晋升消费同兵种经验池，支持重复 troopId 栈并只减少一名健康士兵。
  function promoteTroop(fromId: string, toId: string): boolean {
    const fromConfig = getTroop(fromId)
    const toConfig = getTroop(toId)
    const sources = party.value.filter((entry) => entry.troopId === fromId && entry.count > 0)
    if (sources.length === 0 || !fromConfig || !toConfig || !fromConfig.upgradesTo.includes(toId)) return false
    const passive = (culturesJson.cultures as CultureConfig[]).find((culture) => culture.id === hero.value.cultureId)?.passives
    const xpRequired = Math.ceil((fromConfig.xpToUpgrade || (fromConfig.tier === 1 ? 100 : 260)) * (1 - (passive?.upgradeXpDiscount ?? 0)))
    const cost = toConfig.upgradeCost || (fromConfig.tier === 1 ? 30 : 80)
    if (sources.reduce((sum, stack) => sum + stack.xpPool, 0) < xpRequired || gold.value < cost) return false

    const from = sources.reduce((best, source) => source.xpPool > best.xpPool ? source : best)
    let xpToSpend = xpRequired
    for (const source of [from, ...sources.filter((entry) => entry !== from)]) {
      const spent = Math.min(xpToSpend, source.xpPool)
      source.xpPool -= spent
      xpToSpend -= spent
      if (xpToSpend === 0) break
    }
    from.count -= 1
    // 最后一名健康士兵晋升后，将剩余经验留给仍在队的同兵种。
    if (from.count === 0 && from.xpPool > 0) {
      const remaining = sources.find((entry) => entry.count > 0)
      if (remaining) {
        remaining.xpPool += from.xpPool
        from.xpPool = 0
      }
    }
    gold.value -= cost
    const target = party.value.find((entry) => entry.troopId === toId)
    if (target) target.count += 1
    else party.value.push({ troopId: toId, count: 1, wounded: 0, xpPool: 0 })
    checkTutorialProgress({ type: 'promote', targetId: fromId })
    return true
  }

  return {
    grantHeroXp,
    checkTutorialProgress,
    recruitTroop,
    acceptBounty,
    recordBountyProgress,
    claimBounty,
    applyPostBattleResult,
    promoteTroop,
  }
}
