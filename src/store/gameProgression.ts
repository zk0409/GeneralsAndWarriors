import { computed, ref, toRef, type Ref } from 'vue'
import questsJson from '../config/quests.json'
import troopsJson from '../config/troops.json'
import culturesJson from '../config/cultures.json'
import settlementsJson from '../config/settlements.json'
import type { CultureConfig } from '../types/overworld'
import type { BattleResultSummary } from '../types/battle'
import type { BattleOutcome } from '../battle/CombatSettlement'
import type { EquippedHeroState, PrisonerStack, QuestProgress, SaveData, SkillId, SkillModifiers, WeaponSkill,
  TournamentRanking, TournamentState, TroopStack } from '../types/game'
import { useWorldStore } from './useWorldStore'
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
  hero: Ref<EquippedHeroState>
  activeSkillModifiers: Ref<SkillModifiers>
  grantSkillXp: (id: SkillId, xp: number) => number
  getWeaponSkill: (itemId: string) => WeaponSkill
  woundCompanions: (ids: string[]) => void
  gold: Ref<number>
  morale: Ref<number>
  party: Ref<TroopStack[]>
  quests: Ref<QuestProgress>
  playerMapPos: Ref<{ x: number; z: number }>
  battlesWon: Ref<number>
  renown: Ref<number>
  lastBountyReward: Ref<number>
  day: Ref<number>
  partyCapacity: Ref<number>
  totalPartySize: Ref<number>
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

// 战斗层的额外字段随收押、拾取选择一同保留，旧战报仍可按原口径读取。
export type CampaignResult = BattleResultSummary & Pick<BattleOutcome, 'usageStats' | 'woundedCompanionIds'>

// 战报预览和战役入账共用同一份行为折算。一个单位为八点基础经验，允许部分单位。
export function prepareBattleResult(result: CampaignResult, battleType: NonNullable<CampaignResult['battleType']>, autoResolved: boolean): CampaignResult {
  const stats = result.usageStats
  const usage: NonNullable<CampaignResult['skillUsage']> = {}
  if (stats && !autoResolved) {
    for (const id of ['oneHanded','twoHanded','polearm','bow','crossbow','throwing'] as const) {
      const hits = safeCount(stats[`${id}Hits`]), damage = safeCount(stats[`${id}DamageDealt`])
      if (hits || damage) usage[id] = hits + damage / 40
    }
    usage.riding = safeCount(stats.mountedCombatDist) / 10 + safeCount(stats.chargeHits) * 2
    usage.athletics = safeCount(stats.footCombatDist) / 10 + safeCount(stats.footDodges) + safeCount(stats.footBlocks)
    usage.tactics = safeCount(stats.tacticalOrdersIssued)
    usage.leadership = safeCount(stats.formationKills)
  }
  // 坐镇、以少胜多、百人会战和攻守城的奖励各计算一次；医术按我方实伤结算。
  const allies = Object.values(result.player.deployedByTroop ?? {}).reduce((sum, count) => sum + count, 0)
  const enemies = result.enemy.killed + result.enemy.wounded + result.enemy.surviving
  if (autoResolved || (result.victory && enemies > allies + 1)) usage.tactics = (usage.tactics ?? 0) + (30 + enemies) / 8
  if (allies + enemies + 1 >= 100) usage.leadership = (usage.leadership ?? 0) + 10
  usage.medicine = (result.player.wounded + (result.woundedCompanionIds?.length ?? 0)) * 10 / 8
  if (battleType.startsWith('siege_')) usage.engineering = 100 / 8
  return { ...result, battleType, autoResolved, skillUsage: usage }
}

// 将任务奖励、战后结算和兵种晋升集中在成长模块。
export function createGameProgression(
  state: ProgressionState,
  addInventory: (itemId: string, quantity: number) => void,
  totalHealthyTroops: () => number,
  hasDefeatedEnemy: (enemyTemplateId: string) => boolean,
) {
  const { hero, gold, morale, party, quests, playerMapPos, battlesWon, renown, lastBountyReward } = state
  const world = useWorldStore()
  const prisoners = ref<PrisonerStack[]>([])
  const capturedLords = toRef(world, 'capturedLords')
  const honor = ref(0)
  const charmXp = ref(0)
  const lordRelations = ref<Record<string, number>>({})
  const prisonerCapacity = computed(() => 10 + Math.floor(state.partyCapacity.value * 0.4) + state.activeSkillModifiers.value.prisonerCapacity)
  const prisonerCount = computed(() => prisoners.value.reduce((sum, entry) => sum + entry.count, 0))
  const tournamentState = ref<TournamentState | null>(null)
  const tournamentLeaderboard = ref<TournamentRanking[]>([])

  // 开局和读档共用初始榜，主角名称取自当前角色，胜场以存档为准。
  function restoreProgression(data: Partial<SaveData> & { charmXp?: number } = {}): void {
    prisoners.value = data.prisoners ?? []
    honor.value = data.honor ?? 0
    charmXp.value = data.charmXp ?? 0
    lordRelations.value = data.lordRelations ?? {}
    tournamentState.value = data.tournamentState ?? null
    const wins: Record<string, number> = { battania: 9, sturgia: 7, vlandia: 6, khuzait: 6, empire: 5, aserai: 4 }
    const saved = new Map(data.tournamentLeaderboard?.map((entry) => [entry.id, entry.wins]))
    tournamentLeaderboard.value = world.factions.map((faction) => {
      const king = faction.lords.find((lord) => lord.id === faction.kingId)!
      return { id: king.id, name: king.name, wins: saved.get(king.id) ?? wins[faction.cultureId]! }
    }).concat({ id: 'player', name: hero.value.name, wins: saved.get('player') ?? 0 }).sort((a, b) => b.wins - a.wins)
  }
  restoreProgression()

  // 只收押玩家选中的人数，名单按选择顺序截断，领主使用独立战俘栏。
  function capturePrisonersFromBattle(troopCaptures: Array<{ troopId: string; count: number }>, capturedLordId?: string | null): number {
    let remaining = prisonerCapacity.value - prisonerCount.value
    let accepted = 0
    for (const entry of troopCaptures) {
      const count = Math.min(remaining, safeCount(entry.count))
      if (count <= 0 || !getTroop(entry.troopId)) continue
      const stack = prisoners.value.find((stack) => stack.troopId === entry.troopId)
      if (stack) {
        stack.conformity = Math.floor(stack.conformity * stack.count / (stack.count + count))
        stack.count += count
      } else prisoners.value.push({ troopId: entry.troopId, count, conformity: 0 })
      remaining -= count
      accepted += count
    }
    const lord = world.worldLords.find((lord) => lord.id === capturedLordId)
    if (lord && !world.executedLordIds.includes(lord.id) && !capturedLords.value.some((entry) => entry.lordId === lord.id)) {
      const king = world.factions.some((faction) => faction.kingId === lord.id)
      capturedLords.value.push({
        lordId: lord.id, name: lord.name, factionId: lord.factionId, clanName: lord.clanName,
        capturedDay: state.day.value, status: 'party', dungeonTownId: null,
        ransomValue: king ? 2500 : 800 + Math.floor(Math.random() * 1201),
      })
      world.worldLords.splice(world.worldLords.indexOf(lord), 1)
      if (world.encounterLordId === lord.id) world.encounterLordId = null
    }
    return accepted
  }

  // 容量包含主角与伤员；整批招降失败时不改变两边人数。
  function recruitPrisoner(troopId: string, count = 1): boolean {
    const stack = prisoners.value.find((entry) => entry.troopId === troopId)
    if (!stack || stack.conformity < 100 || !Number.isInteger(count) || count < 1 || stack.count < count
      || state.totalPartySize.value + count > state.partyCapacity.value) return false
    stack.count -= count
    if (!stack.count) prisoners.value.splice(prisoners.value.indexOf(stack), 1)
    const troops = party.value.find((entry) => entry.troopId === troopId)
    if (troops) troops.count += count
    else party.value.push({ troopId, count, wounded: 0, xpPool: 0 })
    checkTutorialProgress({ type: 'recruit', amount: totalHealthyTroops() })
    return true
  }

  // 放行不触发酒馆交易，余下俘虏保留原顺从度。
  function releasePrisoner(troopId: string, count: number): boolean {
    const stack = prisoners.value.find(entry => entry.troopId === troopId)
    if (!stack || !Number.isInteger(count) || count < 1 || count > stack.count) return false
    stack.count -= count
    if (!stack.count) prisoners.value.splice(prisoners.value.indexOf(stack), 1)
    return true
  }

  // 酒馆报价与实际成交按同一档兵阶计算。
  function prisonerPrice(troopId: string): number {
    return [15, 25, 45, 75, 110, 160][(getTroop(troopId)?.tier ?? 1) - 1] ?? 15
  }

  // 旧调用不传城镇时，按与进城相同的距离判断酒馆是否可用。
  function ransomPrisoner(troopId: string, count = 1, townId?: string): number {
    const city = townId ?? settlementsJson.find((town) => town.settlementType === 'town'
      && Math.hypot(town.x - playerMapPos.value.x, town.z - playerMapPos.value.z) < 4.2)?.id
    const stack = prisoners.value.find((entry) => entry.troopId === troopId)
    if (!city || !world.isOpenCity(city) || !stack || !Number.isInteger(count) || count <= 0) return 0
    const quantity = Math.min(stack.count, count)
    const income = quantity * prisonerPrice(troopId)
    gold.value += income
    state.grantSkillXp('roguery', quantity * 12)
    stack.count -= quantity
    if (!stack.count) prisoners.value.splice(prisoners.value.indexOf(stack), 1)
    return income
  }

  function ransomAllPrisoners(townId?: string): number {
    return [...prisoners.value].reduce((sum, stack) => sum + ransomPrisoner(stack.troopId, stack.count, townId), 0)
  }

  // 处决永久移除领主，其他离队方式才允许恢复地图实体。
  function disposeCapturedLord(lordId: string, action: 'dungeon' | 'ransom' | 'release' | 'execute', targetTownId?: string): boolean {
    const entry = capturedLords.value.find((lord) => lord.lordId === lordId)
    if (!entry) return false
    if (action === 'dungeon') {
      const town = targetTownId && world.getTownConfig(targetTownId)
      if (!town || town.settlementType === 'village' || world.townStates[town.id]?.ownerId !== 'player') return false
      entry.status = 'dungeon'
      entry.dungeonTownId = town.id
      return true
    }
    const relations = lordRelations.value
    if (action === 'execute') {
      world.executedLordIds.push(lordId)
      honor.value -= 40
      // 君主、各家族和个别领主分别记仇，受害者本族惩罚最重。
      relations[entry.factionId] = Math.max(-100, (relations[entry.factionId] ?? 0) - 35)
      // 其他王国同样谴责处决，受害国仍保留原来的重罚。
      for (const country of world.factions) {
        if (country.id !== entry.factionId) relations[country.id] = Math.max(-100, (relations[country.id] ?? 0) - 10)
      }
      const faction = world.factions.find((faction) => faction.id === entry.factionId)
      for (const relative of [...(faction?.clans ?? []), ...(faction?.lords ?? [])]) {
        const penalty = ('clanName' in relative ? relative.clanName : relative.name) === entry.clanName ? 45 : 25
        relations[relative.id] = Math.max(-100, (relations[relative.id] ?? 0) - penalty)
      }
    } else if (action === 'release') {
      honor.value += 10
      charmXp.value += 10
      state.grantSkillXp('charm', 70)
      renown.value += 5
      relations[lordId] = Math.min(100, (relations[lordId] ?? 0) + 18)
    } else if (action === 'ransom') gold.value += entry.ransomValue
    else return false
    capturedLords.value.splice(capturedLords.value.indexOf(entry), 1)
    if (action !== 'execute') world.recoverLord(lordId)
    return true
  }

  // 演武只生成临时参赛者，决赛优先选本城驻留且不在休养的领主。
  function startTournament(townId: string): boolean {
    const town = world.getTownConfig(townId)
    if (!town || !world.isOpenCity(townId) || !world.townStates[townId]?.hasTournament
      || tournamentState.value?.status === 'active') return false
    const resident = world.worldLords.find((lord) => lord.action !== 'resting'
      && lord.factionId === world.townStates[townId]!.ownerFactionId && Math.hypot(lord.x - town.x, lord.z - town.z) < 8)
    const elite = troopsJson.find((troop) => troop.culture === town.culture && troop.tier === 6)?.name ?? '精锐勇士'
    const weapons = ['sword_arming', 'axe_battle', 'lance_knight', 'bow_composite']
    const prizes = ['armor_plate', 'horse_barded', 'crossbow_medieval', 'lance_knight']
    const draw = (pool: string[]) => pool[Math.floor(Math.random() * pool.length)]!
    tournamentState.value = {
      townId, round: 1, status: 'active', prizeItemId: draw(prizes), prizeGold: 500, pendingPayout: 0,
      rounds: [
        { format: 'melee', opponents: ['流浪剑客', '城镇卫兵', '雇佣骑手'], ally: null, odds: 2.2, weaponId: draw(weapons), bet: 0 },
        { format: '2v2', opponents: ['老练斗士', '重装武士'], ally: '游侠', odds: 1.8, weaponId: draw(weapons), bet: 0 },
        { format: '1v1', opponents: [resident?.name ?? elite], ally: null, odds: 1.5, weaponId: draw(weapons), bet: 0 },
      ],
    }
    return true
  }

  // 同轮允许追加，累计押金不超过两百。
  function placeTournamentBet(amount: number): boolean {
    const match = tournamentState.value
    if (match?.status !== 'active' || !Number.isInteger(amount) || amount < 1 || amount > gold.value) return false
    const round = match.rounds[match.round - 1]!
    if (round.bet + amount > 200) return false
    round.bet += amount
    gold.value -= amount
    return true
  }

  // 彩金含本金，三轮全胜才兑现；终局状态会阻止重复领取。
  function resolveTournamentRound(victory: boolean): boolean {
    const match = tournamentState.value
    if (match?.status !== 'active') return false
    const round = match.rounds[match.round - 1]!
    if (victory) {
      match.pendingPayout += Math.round(round.bet * round.odds)
      if (match.round < 3) {
        match.round++
        return true
      }
      match.status = 'champion'
      gold.value += match.prizeGold + match.pendingPayout
      addInventory(match.prizeItemId, 1)
      renown.value += 20
      const player = tournamentLeaderboard.value.find((entry) => entry.id === 'player')!
      player.wins++
      player.name = hero.value.name
      tournamentLeaderboard.value.sort((a, b) => b.wins - a.wins)
    } else {
      match.status = 'eliminated'
      match.pendingPayout = 0
    }
    world.townStates[match.townId]!.hasTournament = false
    return true
  }

  // 主角经验达到等级门槛时同步升级、加点并恢复气血。
  function grantHeroXp(xp: number): number {
    hero.value.xp += Number.isFinite(xp) ? Math.max(0, Math.floor(xp)) : 0
    let levels = 0
    while (hero.value.xp >= Math.floor(100 * Math.pow(hero.value.level, 1.4))) {
      hero.value.xp -= Math.floor(100 * Math.pow(hero.value.level, 1.4))
      hero.value.level += 1
      // 每级一点专精，每三级一点属性；旧界面的三围按钮共享属性点。
      hero.value.focusPoints++
      if (hero.value.level % 3 === 0) hero.value.attributePoints++
      hero.value.statPoints = hero.value.attributePoints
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
    const partySize = state.totalPartySize.value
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
    state.grantSkillXp('charm', 40)
    lastBountyReward.value = bounty.rewardGold
    quests.value.activeBounty = null
    return lastBountyReward.value
  }

  // 仅对实际部署栈结算伤亡，未参战士兵留在原栈且不获本场经验。
  function applyPostBattleResult(result: CampaignResult, enemyTemplateId: string): void {
    if (result.battleType === 'tournament') return
    // 实战与坐镇都已在战斗层按军医加成分配死伤，只有旧战报需要二次换算。
    const settled = result.autoResolved !== undefined && !!result.skillUsage
    if (result.woundedCompanionIds?.length) state.woundCompanions(result.woundedCompanionIds)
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
    // 按实际参战伤亡救治，跨小兵栈保留取整余数，避免拆栈改变总存活率。
    let rescue = 0, treated = 0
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
      if (!settled) rescue += row.killed * Math.min(1, state.activeSkillModifiers.value.survival)
      const saved = Math.floor(rescue)
      rescue -= saved
      row.killed -= saved
      row.wounded += saved
      treated += row.wounded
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

    // 新战报优先采用真实动作次数；旧战报由装备及击杀折算，坐镇不练个人兵器。
    const { grantSkillXp } = state
    const enemyCount = result.enemy.killed + result.enemy.wounded + result.enemy.surviving
    const auto = result.autoResolved ?? (!result.killFeed.length && !result.killStreak && result.durationSec % 8 === 0 && result.durationSec > 0)
    if (result.skillUsage) {
      for (const [id, count] of Object.entries(result.skillUsage)) grantSkillXp(id as SkillId, count * 8)
    } else if (!auto) {
      const equipment = hero.value.equipment
      const actions = 1 + safeCount(result.killStreak) + safeCount(result.enemy.killed + result.enemy.wounded) * 0.25
      const weapons = new Set([equipment.mainWeaponId, equipment.rangedWeaponId, equipment.polearmWeaponId]
        .filter((id): id is string => !!id).map(state.getWeaponSkill))
      if (!weapons.size) weapons.add('oneHanded')
      for (const skill of weapons) grantSkillXp(skill, actions * 18 / weapons.size)
      grantSkillXp(equipment.horseId ? 'riding' : 'athletics', actions * 9)
    }
    if (!settled) {
      if (auto || (result.victory && enemyCount > totalDeployed + 1)) grantSkillXp('tactics', 30 + enemyCount)
      if (totalDeployed + enemyCount + 1 >= 100) grantSkillXp('leadership', 80)
      grantSkillXp('medicine', treated * 10)
      if (result.battleType?.startsWith('siege_') || (!result.battleType && world.siegeTownId)) grantSkillXp('engineering', 100)
    }
    world.siegeTownId = null
    gold.value += safeCount(result.copperGained)
    for (const loot of result.loot) addInventory(loot.itemId, loot.quantity)
    if (result.victory) {
      // 旧战报没有收押栏时按敌方伤兵结算，显式留空时尊重玩家的放行选择。
      const captures = result.capturedPrisoners ?? Object.entries(result.enemy.casualtiesByTroop)
        .map(([troopId, casualties]) => ({ troopId, count: casualties.wounded }))
      capturePrisonersFromBattle(captures, result.capturedLordId === undefined ? enemyTemplateId : result.capturedLordId)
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
    prisoners, prisonerCapacity, prisonerCount, capturedLords, honor, charmXp, lordRelations, prisonerPrice, releasePrisoner,
    capturePrisonersFromBattle, recruitPrisoner, ransomPrisoner, ransomAllPrisoners, disposeCapturedLord,
    tournamentState, tournamentLeaderboard, startTournament, placeTournamentBet, resolveTournamentRound,
    restoreProgression,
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
