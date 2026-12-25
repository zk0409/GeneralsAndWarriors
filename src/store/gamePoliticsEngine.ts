import policiesJson from '../config/policies.json'
import buildingsJson from '../config/buildings.json'
import persuasionJson from '../config/persuasion.json'
import type { TroopStack } from '../types/game'
import type {
  ArmyActionResult, ArmyLord, ArmyState, BuildingDefinition, BuildingEffects, BuildingId, BuildingsConfiguration,
  DefectionOffer, DefectionResult, DefectionTarget, DiplomacyState, FiefElection, FiefGovernanceContext,
  FiefGovernanceResult, FiefGovernanceState, FiefVoteResult, MarriageCandidate, MarriageProposal,
  MarriageProposalResult, PersuasionConfiguration, PersuasionRolls, PersuasionSession, PolicyDefinition,
  PolicyModifiers, PolicyVoteResult, PoliticalClan, PoliticalState, PoliticalTransition, PoliticalTransitionResult,
  VictoryStats, VictoryStatsInput, WarLedger,
} from '../types/politics'

// 默认配置仅作只读输入；所有算法均允许显式替换配置，不访问商店、时钟或全局随机数。
export const politicsPolicies = policiesJson as readonly PolicyDefinition[]
export const fiefBuildingConfig = buildingsJson as unknown as BuildingsConfiguration
export const politicsPersuasionConfig = persuasionJson as PersuasionConfiguration

// 非有限值归零，所有外部掷骰限定在闭区间；掷出 1 保证概率不足 100% 的检定失败。
function bounded(value: number, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): number {
  return Math.min(maximum, Math.max(minimum, Number.isFinite(value) ? value : minimum))
}

// 雇佣兵保留小数影响力，不对剩余影响力取整，避免每日结算凭空增减。
export function calculateMercenaryDailyPay(influence: number, ratePerInfluence: number) {
  const influenceSpent = bounded(influence) * 0.2
  return {
    influenceSpent,
    remainingInfluence: bounded(influence) - influenceSpent,
    dailyPay: Math.floor(influenceSpent * bounded(ratePerInfluence)),
  }
}

// 晋升门槛沿用现有家族系统：一级雇佣兵、二级封臣、四级且拥有封地才能自立。
export function evaluatePoliticalTransition(state: PoliticalState, request: PoliticalTransition): PoliticalTransitionResult {
  const result: PoliticalTransitionResult = {
    success: false, reason: null, state: { ...state, fiefIds: [...state.fiefIds] },
    returnedFiefIds: [], warWithKingdomId: null,
  }
  if (request.action === 'leave_kingdom') {
    if (!state.kingdomId || state.rank === 'independent') result.reason = '尚未加入王国'
    else if (state.rank === 'ruler') result.reason = '统治者需先完成退位'
    else {
      result.success = true
      result.returnedFiefIds = request.keepFiefs ? [] : [...state.fiefIds]
      result.warWithKingdomId = request.keepFiefs && state.fiefIds.length > 0 ? state.kingdomId : null
      result.state = { ...result.state, rank: 'independent', kingdomId: null, fiefIds: request.keepFiefs ? [...state.fiefIds] : [] }
    }
    return result
  }
  if (!request.kingdomId.trim()) result.reason = '王国标识不能为空'
  else if (request.action === 'found_kingdom') {
    if (state.rank !== 'independent' || state.kingdomId) result.reason = '需先脱离现有王国'
    else if (state.clanTier < 4 || state.fiefIds.length === 0) result.reason = '自立需要四级家族与至少一处封地'
    else {
      result.success = true
      result.state = { ...result.state, rank: 'ruler', kingdomId: request.kingdomId }
    }
  } else if (request.action === 'join_mercenary') {
    if (state.rank !== 'independent' || state.kingdomId) result.reason = '当前政治身份无法签订雇佣契约'
    else if (state.clanTier < 1 || state.fiefIds.length > 0) result.reason = '雇佣兵需要一级家族且未持有封地'
    else {
      result.success = true
      result.state = { ...result.state, rank: 'mercenary', kingdomId: request.kingdomId }
    }
  } else if (state.clanTier < 2) result.reason = '效忠需要二级家族'
  else if (state.rank === 'vassal' || state.rank === 'ruler'
    || (state.kingdomId !== null && state.kingdomId !== request.kingdomId)) result.reason = '需先解除现有效忠关系'
  else {
    result.success = true
    result.state = { ...result.state, rank: 'vassal', kingdomId: request.kingdomId }
  }
  return result
}

// 重复政策只结算一次，未知政策忽略，保证旧存档迁移时不会产生重复加成。
export function aggregatePolicyModifiers(
  activePolicyIds: readonly string[], definitions: readonly PolicyDefinition[] = politicsPolicies,
): PolicyModifiers {
  const result: PolicyModifiers = {
    rulerPartyCapacity: 0, tier4PartyCapacity: 0, rulerDailyInfluence: 0, vassalDailyInfluence: 0,
    tier4DailyInfluence: 0, loyaltyDaily: 0, taxRate: 0, securityDaily: 0, maintenanceDaily: 0,
    prosperityDaily: 0, workshopProfitRate: 0, foodDaily: 0, fiefVoteCostRate: 0, summonCostRate: 0,
    cohesionDecayRate: 0, constructionSpeedRate: 0, militiaDaily: 0, garrisonWageRate: 0,
  }
  for (const id of new Set(activePolicyIds)) {
    const policy = definitions.find(entry => entry.id === id)
    if (!policy) continue
    for (const key of Object.keys(policy.effects) as Array<keyof PolicyModifiers>) result[key] += policy.effects[key] ?? 0
  }
  return result
}

// 带兵与影响力按身份生效，四级随从不能误加给低等级家族。
export function calculateClanPolicyEffects(mods: Partial<PolicyModifiers>, isRuler: boolean, clanTier: number) {
  return {
    partyCapacity: (isRuler ? mods.rulerPartyCapacity ?? 0 : 0) + (clanTier >= 4 ? mods.tier4PartyCapacity ?? 0 : 0),
    dailyInfluence: (isRuler ? mods.rulerDailyInfluence ?? 0 : mods.vassalDailyInfluence ?? 0)
      + (clanTier >= 4 ? mods.tier4DailyInfluence ?? 0 : 0),
  }
}

// 无地家族与攻城贡献者优先；家族不足三家时只返回真实候选，绝不虚构家族。
export function generateFiefElection(
  townId: string, kingdomClans: readonly PoliticalClan[], playerClanId: string, playerContributed: boolean,
): FiefElection {
  const clans = kingdomClans.filter((clan, index) => kingdomClans.findIndex(entry => entry.id === clan.id) === index)
  const candidates = clans.map(clan => ({
    clanId: clan.id, name: clan.name,
    nominationScore: 100 / (clan.fiefIds.length + 1) + bounded(clan.tier, 0, 6) * 3
      + bounded(clan.strength) * 0.01 + (clan.id === playerClanId && playerContributed ? 150 : 0),
    support: 0,
  })).sort((a, b) => b.nominationScore - a.nominationScore || (a.clanId < b.clanId ? -1 : a.clanId > b.clanId ? 1 : 0)).slice(0, 3)
  // 每个非玩家家族投出基础票；优先支持自己，否则支持无地且关系较好的提名者。
  for (const clan of clans) {
    if (clan.id === playerClanId) continue
    const preferred = candidates.find(candidate => candidate.clanId === clan.id)
      ?? [...candidates].sort((a, b) => {
        const aScore = a.nominationScore + (a.clanId === playerClanId ? bounded(clan.relation, -100, 100) : 0)
        const bScore = b.nominationScore + (b.clanId === playerClanId ? bounded(clan.relation, -100, 100) : 0)
        return bScore - aScore
      })[0]
    if (preferred) preferred.support += 1 + Math.floor(bounded(clan.tier, 0, 6) / 2)
  }
  return { townId, candidates, votes: [], status: 'open', winnerClanId: null }
}

// 投票权重按标价计算，政策只减少实际扣费；每个家族只能投一次。
export function castFiefVote(
  election: FiefElection, voterClanId: string, candidateClanId: string, influenceToSpend: number,
  availableInfluence: number, policyMods: Partial<PolicyModifiers> = {},
): FiefVoteResult {
  const result: FiefVoteResult = {
    success: false, reason: null, election: structuredClone(election), influenceSpent: 0, remainingInfluence: bounded(availableInfluence),
  }
  if (election.status !== 'open') result.reason = '分封投票已经结束'
  else if (!voterClanId.trim()) result.reason = '投票家族标识不能为空'
  else if (!election.candidates.some(candidate => candidate.clanId === candidateClanId)) result.reason = '候选家族不存在'
  else if (election.votes.some(vote => vote.voterClanId === voterClanId)) result.reason = '该家族已经投票'
  else if (!Number.isFinite(influenceToSpend) || influenceToSpend < 0) result.reason = '投票影响力无效'
  else {
    const spend = Math.ceil(influenceToSpend * bounded(1 + (policyMods.fiefVoteCostRate ?? 0), 0.1, 10))
    if (spend > result.remainingInfluence) result.reason = '影响力不足'
    else {
      result.success = true
      result.influenceSpent = spend
      result.remainingInfluence -= spend
      result.election.votes.push({
        voterClanId, candidateClanId, influenceSpent: spend, weight: 1 + Math.floor(influenceToSpend / 20),
      })
    }
  }
  return result
}

// 同票沿用提名优先级，重复结算保持原归属。
export function resolveFiefElection(election: FiefElection): FiefElection {
  const result = structuredClone(election)
  if (result.status === 'resolved' || result.candidates.length === 0) return result
  const ranked = result.candidates.map(candidate => ({
    ...candidate, total: candidate.support + result.votes.filter(vote => vote.candidateClanId === candidate.clanId)
      .reduce((sum, vote) => sum + vote.weight, 0),
  })).sort((a, b) => b.total - a.total || b.nominationScore - a.nominationScore
    || (a.clanId < b.clanId ? -1 : a.clanId > b.clanId ? 1 : 0))
  result.status = 'resolved'
  result.winnerClanId = ranked[0]!.clanId
  return result
}

// 提案者支付固定提案费；各家族的显式倾向优先，否则按身份与封地利益表态。
export function evaluatePolicyVote(
  policyId: string, action: 'enact' | 'repeal', clans: readonly PoliticalClan[], playerSupport: boolean,
  playerInfluence: number, definitions: readonly PolicyDefinition[] = politicsPolicies,
): PolicyVoteResult {
  const result: PolicyVoteResult = {
    policyId, action, valid: false, passed: false, reason: null, influenceSpent: 0,
    remainingInfluence: bounded(playerInfluence), support: 0, opposition: 0, ballots: [],
  }
  const policy = definitions.find(entry => entry.id === policyId)
  if (!policy) { result.reason = '政策不存在'; return result }
  if (result.remainingInfluence < policy.influenceCost) { result.reason = '提案影响力不足'; return result }
  result.valid = true
  result.influenceSpent = policy.influenceCost
  result.remainingInfluence -= policy.influenceCost
  result.ballots.push({ clanId: clans.find(clan => clan.isPlayer)?.id ?? 'player', support: playerSupport, weight: 5 })
  for (const clan of clans.filter((entry, index) => !entry.isPlayer && clans.findIndex(other => other.id === entry.id) === index)) {
    const personal = calculateClanPolicyEffects(policy.effects, clan.isRuler ?? false, clan.tier)
    const benefits = personal.partyCapacity * 0.1 + personal.dailyInfluence * 2
      + (clan.fiefIds.length > 0 ? (policy.effects.loyaltyDaily ?? 0) * 2 + (policy.effects.taxRate ?? 0) * 10
        + (policy.effects.securityDaily ?? 0) + (policy.effects.prosperityDaily ?? 0) : 0)
      - (policy.effects.summonCostRate ?? 0) * 10 - (policy.effects.constructionSpeedRate ?? 0) * -2
      - (policy.effects.garrisonWageRate ?? 0) * clan.fiefIds.length * 5
    const stance = clan.policySupport?.[policy.id] ?? (benefits + bounded(clan.relation, -100, 100) * (playerSupport ? 0.01 : -0.01))
    result.ballots.push({
      clanId: clan.id, support: action === 'enact' ? stance >= 0 : stance < 0,
      weight: 1 + Math.floor(Math.sqrt(bounded(clan.influence)) / 5) + Math.floor(bounded(clan.tier, 0, 6) / 2),
    })
  }
  for (const ballot of result.ballots) {
    if (ballot.support) result.support += ballot.weight
    else result.opposition += ballot.weight
  }
  result.passed = result.support > result.opposition
  return result
}

// 表决不通过时保持原政策集合；通过后仍然去重，便于调用方持久化。
export function applyPolicyVote(activePolicyIds: readonly string[], vote: PolicyVoteResult): string[] {
  const ids = [...new Set(activePolicyIds)]
  if (!vote.valid || !vote.passed) return ids
  return vote.action === 'repeal' ? ids.filter(id => id !== vote.policyId) : [...new Set([...ids, vote.policyId])]
}

// 玩家主队不写入领主列表，合军时不会把军团领袖计算两次。
export function createArmyState(leaderId: string, initialLords: readonly ArmyLord[] = []): ArmyState {
  return {
    leaderId, joinedLords: initialLords.filter((lord, index) => lord.id !== leaderId
      && initialLords.findIndex(entry => entry.id === lord.id) === index).map(lord => ({
      ...lord, troops: lord.troops.map(stack => ({ ...stack })),
    })),
    cohesion: 100, daysAssembled: 0, status: 'active',
  }
}

// 大军团与长期集结增加衰减，军团征召令按比例降低最终衰减。
export function calculateArmyCohesionDelta(army: ArmyState, policyMods: Partial<PolicyModifiers> = {}): number {
  if (army.status !== 'active') return 0
  return -(2 + army.joinedLords.length * 0.6 + Math.min(3, bounded(army.daysAssembled) * 0.05))
    * bounded(1 + (policyMods.cohesionDecayRate ?? 0), 0.1, 10)
}

// 每日推进只返回新军团；解散名单交由世界商店解除跟随。
export function tickArmyState(army: ArmyState, policyMods: Partial<PolicyModifiers> = {}) {
  const next = structuredClone(army)
  if (army.status !== 'active') return { army: next, releasedLordIds: [] as string[] }
  next.daysAssembled = Math.floor(bounded(army.daysAssembled)) + 1
  next.cohesion = bounded(army.cohesion + calculateArmyCohesionDelta(army, policyMods), 0, 100)
  const releasedLordIds = next.cohesion === 0 ? next.joinedLords.map(lord => lord.id) : []
  if (next.cohesion === 0) { next.status = 'dissolved'; next.joinedLords = [] }
  return { army: next, releasedLordIds }
}

// 一点影响力恢复两点凝聚力，超过上限的申请不扣费。
export function boostArmyCohesion(army: ArmyState, influenceToSpend: number, availableInfluence: number): ArmyActionResult {
  const result: ArmyActionResult = {
    success: false, reason: null, army: structuredClone(army), influenceSpent: 0, remainingInfluence: bounded(availableInfluence),
  }
  if (army.status !== 'active') result.reason = '军团已经解散'
  else if (!Number.isFinite(influenceToSpend) || influenceToSpend <= 0) result.reason = '维稳影响力无效'
  else {
    const spend = Math.min(Math.floor(influenceToSpend), Math.ceil((100 - bounded(army.cohesion, 0, 100)) / 2))
    if (spend <= 0) result.reason = '凝聚力已满或投入不足一点'
    else if (spend > result.remainingInfluence) result.reason = '影响力不足'
    else {
      result.success = true
      result.influenceSpent = spend
      result.remainingInfluence -= spend
      result.army.cohesion = bounded(army.cohesion + spend * 2, 0, 100)
    }
  }
  return result
}

// 兵力越大成本越高；好感最多减免一半，敌意最多加价一半。
export function calculateSummonLordCost(lordTroops: number, relation: number, policyMods: Partial<PolicyModifiers> = {}): number {
  return Math.max(1, Math.ceil((5 + bounded(lordTroops) * 0.12) * (1 - bounded(relation, -100, 100) / 200)
    * bounded(1 + (policyMods.summonCostRate ?? 0), 0.1, 10)))
}

// 召集成功即加入军团，世界行军动画可在调用前处理；重复召集不重复扣费。
export function summonLordToArmy(
  army: ArmyState, lord: ArmyLord, availableInfluence: number, policyMods: Partial<PolicyModifiers> = {},
): ArmyActionResult {
  const result: ArmyActionResult = {
    success: false, reason: null, army: structuredClone(army), influenceSpent: 0, remainingInfluence: bounded(availableInfluence),
  }
  if (army.status !== 'active') result.reason = '军团已经解散'
  else if (!lord.id.trim() || lord.id === army.leaderId || army.joinedLords.some(member => member.id === lord.id)) result.reason = '领主已在军团中或标识无效'
  else {
    const troops = lord.troops.reduce((sum, stack) => sum + Math.floor(bounded(stack.count)), 0)
    const cost = calculateSummonLordCost(troops, lord.relation, policyMods)
    if (troops === 0) result.reason = '领主没有可集结的部队'
    else if (cost > result.remainingInfluence) result.reason = '影响力不足'
    else {
      result.success = true
      result.influenceSpent = cost
      result.remainingInfluence -= cost
      result.army.joinedLords.push({ ...lord, troops: lord.troops.map(stack => ({ ...stack })) })
    }
  }
  return result
}

// 合并相同兵种并保留伤兵与经验池，调用方可直接交给既有战斗入口。
export function getArmyCombinedTroops(playerParty: readonly TroopStack[], joinedLords: readonly ArmyLord[]): TroopStack[] {
  const combined = new Map<string, TroopStack>()
  const lords = joinedLords.filter((lord, index) => joinedLords.findIndex(entry => entry.id === lord.id) === index)
  for (const stack of [playerParty, ...lords.map(lord => lord.troops)].flat()) {
    const count = Math.floor(bounded(stack.count))
    if (count === 0) continue
    const previous = combined.get(stack.troopId) ?? { troopId: stack.troopId, count: 0, wounded: 0, xpPool: 0 }
    combined.set(stack.troopId, {
      troopId: stack.troopId, count: previous.count + count,
      wounded: previous.wounded + Math.floor(bounded(stack.wounded, 0, count)), xpPool: previous.xpPool + bounded(stack.xpPool),
    })
  }
  return [...combined.values()]
}

// 建造费用在入队时一次支付，后续每日推进不再扣钱，队列可连续升级同一建筑。
export function queueFiefConstruction(
  fief: FiefGovernanceState, buildingId: BuildingId, availableGold: number, config: BuildingsConfiguration = fiefBuildingConfig,
) {
  const result = { success: false, reason: null as string | null, fief: structuredClone(fief), goldSpent: 0, remainingGold: bounded(availableGold) }
  const building = config.buildings.find(entry => entry.id === buildingId)
  if (!building) result.reason = '建筑不存在'
  else if (fief.rebellionActive) result.reason = '叛乱期间无法安排建设'
  else {
    const queuedLevel = Math.max(Math.floor(bounded(fief.buildings[buildingId] ?? 0, 0, building.maxLevel)),
      ...fief.constructionQueue.filter(entry => entry.buildingId === buildingId).map(entry => entry.targetLevel))
    const cost = building.costs[queuedLevel]
    if (queuedLevel >= building.maxLevel || cost === undefined) result.reason = '建筑已达到最高等级'
    else if (cost > result.remainingGold) result.reason = '第纳尔不足'
    else {
      result.success = true
      result.goldSpent = cost
      result.remainingGold -= cost
      result.fief.constructionQueue.push({ buildingId, targetLevel: queuedLevel + 1, progressDays: 0 })
    }
  }
  return result
}

// 所有建筑字段汇成一份可直接接入攻城、工资、税收、施工与每日治理的修正。
export function aggregateBuildingEffects(
  levels: Partial<Record<BuildingId, number>>, definitions: readonly BuildingDefinition[] = fiefBuildingConfig.buildings,
): BuildingEffects {
  const result: BuildingEffects = {
    fortificationLevel: 0, wallDurabilityRate: 0, foodCapacity: 0, foodDaily: 0, taxRate: 0, prosperityDaily: 0,
    influenceDaily: 0, securityDaily: 0, loyaltyDaily: 0, tournamentProsperity: 0, garrisonWageRate: 0,
    garrisonCapacity: 0, constructionSpeedRate: 0, militiaDaily: 0,
  }
  for (const building of definitions) {
    const level = Math.floor(bounded(levels[building.id] ?? 0, 0, building.maxLevel))
    for (const key of Object.keys(building.perLevelEffects) as Array<keyof BuildingEffects>) {
      result[key] += (building.perLevelEffects[key] ?? 0) * level
    }
  }
  return result
}

// 集市日与施工同时结算；粮食盈余始终从基础产量重算，避免每天重复累加固定加成。
export function tickFiefGovernance(
  fief: FiefGovernanceState, context: FiefGovernanceContext, config: BuildingsConfiguration = fiefBuildingConfig,
): FiefGovernanceResult {
  const next = structuredClone(fief)
  const mods = context.policyMods ?? {}
  const effects = aggregateBuildingEffects(fief.buildings, config.buildings)
  const project = config.dailyProjects.find(entry => entry.id === fief.dailyProject)
  if (project) {
    for (const key of Object.keys(project.effects) as Array<keyof BuildingEffects>) effects[key] += project.effects[key] ?? 0
  }
  const result: FiefGovernanceResult = {
    fief: next, deltas: { prosperity: 0, loyalty: 0, security: 0, foodReserve: 0, militia: 0 }, completedBuildings: [],
    dailyTax: 0, dailyMaintenance: 0, dailyInfluence: 0, dailyGarrisonWage: 0,
    garrisonCapacity: bounded((context.baseGarrisonCapacity ?? 100) + effects.garrisonCapacity),
    fortificationLevel: effects.fortificationLevel, wallDurabilityMultiplier: 1 + effects.wallDurabilityRate,
    workshopProfitMultiplier: bounded(1 + (mods.workshopProfitRate ?? 0), 0, 10),
    rebellionTriggered: false, rebellion: null,
  }
  if (fief.rebellionActive) return result

  // 缺粮惩罚在当天库存耗尽且实际亏粮时生效，总督只按封地文化判断忠诚奖励。
  next.foodSurplus = (Number.isFinite(fief.baseFoodSurplus) ? fief.baseFoodSurplus : 0) + effects.foodDaily + (mods.foodDaily ?? 0)
  next.foodReserve = bounded(fief.foodReserve + next.foodSurplus, 0, bounded((context.baseFoodCapacity ?? 200) + effects.foodCapacity))
  const starving = next.foodReserve === 0 && next.foodSurplus < 0
  next.loyalty = bounded(fief.loyalty + effects.loyaltyDaily + (mods.loyaltyDaily ?? 0)
    + (fief.governorCultureId === fief.cultureId ? 1.5 : 0)
    + (fief.rulerCultureId !== fief.cultureId ? -2 : 0) - (starving ? 1 : 0), 0, 100)
  next.security = bounded(fief.security + effects.securityDaily + (mods.securityDaily ?? 0), 0, 100)
  next.prosperity = bounded(fief.prosperity + effects.prosperityDaily + (mods.prosperityDaily ?? 0)
    + (context.tournamentHeld ? effects.tournamentProsperity : 0) - (starving ? 0.5 : 0), 0, 100)
  next.militia = Math.floor(bounded(fief.militia + effects.militiaDaily + (mods.militiaDaily ?? 0)))

  // 一日可用工程量可顺延至下一项；完工建筑的日常收益从次日开始，防止队列顺序改变收益。
  let constructionBudget = bounded(1 + effects.constructionSpeedRate + (mods.constructionSpeedRate ?? 0), 0, 20)
  while (constructionBudget > 0 && next.constructionQueue.length > 0) {
    const entry = next.constructionQueue[0]!
    const building = config.buildings.find(definition => definition.id === entry.buildingId)
    const currentLevel = Math.floor(bounded(next.buildings[entry.buildingId] ?? 0, 0, 3))
    if (!building || entry.targetLevel !== currentLevel + 1 || entry.targetLevel > building.maxLevel) {
      next.constructionQueue.shift()
      continue
    }
    const requiredDays = building.buildDays[entry.targetLevel - 1]!
    const consumed = Math.min(constructionBudget, Math.max(0, requiredDays - bounded(entry.progressDays)))
    entry.progressDays = bounded(entry.progressDays) + consumed
    constructionBudget -= consumed
    if (entry.progressDays < requiredDays) break
    next.buildings[entry.buildingId] = entry.targetLevel
    result.completedBuildings.push({ buildingId: entry.buildingId, level: entry.targetLevel })
    next.constructionQueue.shift()
  }

  // 忠诚不足十五时累积风险，满一百必叛；稳定后风险每天回落十点。
  next.rebellionRisk = next.loyalty < 15
    ? bounded(fief.rebellionRisk + 3 + (15 - next.loyalty) * 0.8, 0, 100)
    : bounded(fief.rebellionRisk - 10, 0, 100)
  if (next.loyalty < 15 && (next.rebellionRisk >= 100 || bounded(context.rebellionRoll, 0, 1) < next.rebellionRisk / 100)) {
    result.rebellionTriggered = true
    result.rebellion = {
      townId: fief.townId, formerOwnerClanId: fief.ownerClanId, formerOwnerFactionId: fief.ownerFactionId,
      rebelFactionId: `${fief.townId}_rebels`, militia: next.militia,
    }
    next.rebellionActive = true
    next.ownerClanId = `${fief.townId}_rebel_clan`
    next.ownerFactionId = result.rebellion.rebelFactionId
    next.governorCultureId = null
    next.constructionQueue = []
  } else {
    result.dailyTax = Math.floor(bounded(context.baseTax ?? fief.prosperity * 4)
      * bounded(1 + effects.taxRate + (mods.taxRate ?? 0), 0, 10))
    result.dailyMaintenance = bounded(mods.maintenanceDaily ?? 0)
    result.dailyInfluence = effects.influenceDaily
    result.dailyGarrisonWage = Math.ceil(bounded(context.baseGarrisonWage ?? 0)
      * bounded(1 + effects.garrisonWageRate + (mods.garrisonWageRate ?? 0), 0, 10))
  }
  result.deltas = {
    prosperity: next.prosperity - fief.prosperity, loyalty: next.loyalty - fief.loyalty,
    security: next.security - fief.security, foodReserve: next.foodReserve - fief.foodReserve, militia: next.militia - fief.militia,
  }
  return result
}

// 伤亡差、敌将俘虏差与占城差分别折算每日贡金，交换双方输入必得相反结果。
export function calculatePeaceTribute(
  ledger: WarLedger, weights = { casualty: 2, capturedLord: 250, capturedFief: 1000, maximum: 10000 },
): number {
  const advantage = (bounded(ledger.enemyCasualties) - bounded(ledger.ourCasualties)) * bounded(weights.casualty)
    + (bounded(ledger.ourCapturedLords) - bounded(ledger.enemyCapturedLords)) * bounded(weights.capturedLord)
    + (bounded(ledger.ourCapturedFiefs) - bounded(ledger.enemyCapturedFiefs)) * bounded(weights.capturedFief)
  return Math.sign(advantage) * Math.round(bounded(Math.abs(advantage), 0, bounded(weights.maximum)))
}

// 宣战与议和共用无向战争对，重复调用不会生成重复战争或纳贡协议。
export function declareWar(state: DiplomacyState, factionA: string, factionB: string, day: number) {
  const next = structuredClone(state)
  if (!factionA.trim() || !factionB.trim() || factionA === factionB) return { success: false, reason: '交战双方无效', diplomacy: next }
  const existing = next.wars.some(war => (war.factionA === factionA && war.factionB === factionB)
    || (war.factionA === factionB && war.factionB === factionA))
  if (existing) return { success: false, reason: '双方已经交战', diplomacy: next }
  next.wars.push({ factionA, factionB, startedDay: Math.floor(bounded(day)) })
  next.tributes = next.tributes.filter(tribute => !((tribute.payerId === factionA && tribute.receiverId === factionB)
    || (tribute.payerId === factionB && tribute.receiverId === factionA)))
  return { success: true, reason: null, diplomacy: next }
}

// 贡金正数表示对方向我方付款，结算后转成明确的付款方与收款方。
export function concludePeace(state: DiplomacyState, ourFactionId: string, enemyFactionId: string, ledger: WarLedger, day: number) {
  const next = structuredClone(state)
  const warIndex = next.wars.findIndex(war => (war.factionA === ourFactionId && war.factionB === enemyFactionId)
    || (war.factionA === enemyFactionId && war.factionB === ourFactionId))
  if (warIndex < 0) return { success: false, reason: '双方未处于战争状态', diplomacy: next, dailyTribute: 0 }
  const dailyTribute = calculatePeaceTribute(ledger)
  next.wars.splice(warIndex, 1)
  next.tributes = next.tributes.filter(tribute => !((tribute.payerId === ourFactionId && tribute.receiverId === enemyFactionId)
    || (tribute.payerId === enemyFactionId && tribute.receiverId === ourFactionId)))
  if (dailyTribute !== 0) next.tributes.push({
    payerId: dailyTribute > 0 ? enemyFactionId : ourFactionId, receiverId: dailyTribute > 0 ? ourFactionId : enemyFactionId,
    dailyAmount: Math.abs(dailyTribute), startedDay: Math.floor(bounded(day)),
  })
  return { success: true, reason: null, diplomacy: next, dailyTribute }
}

// 每个协议只影响所属国家的收支；非法同方协议不会凭空制造收入。
export function calculateDailyTribute(state: DiplomacyState, factionId: string): number {
  return state.tributes.reduce((sum, tribute) => sum + (tribute.receiverId === factionId ? bounded(tribute.dailyAmount) : 0)
    - (tribute.payerId === factionId ? bounded(tribute.dailyAmount) : 0), 0)
}

// 无地状态以实际封地清单为准，防止标记与封地不一致时错误获得无地优惠。
export function createPersuasionSession(input: {
  playerFactionId: string; target: DefectionTarget; charm: number; relation: number; atWar: boolean
}): PersuasionSession {
  return {
    playerFactionId: input.playerFactionId,
    target: { ...input.target, traits: [...input.target.traits], fiefIds: [...input.target.fiefIds], isLandless: input.target.fiefIds.length === 0 },
    charm: bounded(input.charm, 0, 330), relation: bounded(input.relation, -100, 100),
    atWar: input.atWar, round: 1, successes: 0,
    status: !input.playerFactionId.trim() || !input.target.clanId.trim()
      || input.playerFactionId === input.target.factionId ? 'failed' : 'active',
    attempts: [],
  }
}

// 成功、暴击与失败重罚分别使用调用方传入的独立掷骰，便于存档重放与确定性测试。
export function resolvePersuasionAttempt(
  session: PersuasionSession, optionId: string, rolls: PersuasionRolls, config: PersuasionConfiguration = politicsPersuasionConfig,
) {
  const next = structuredClone(session)
  const option = config.rounds.find(entry => entry.round === session.round)?.options.find(entry => entry.id === optionId)
  if (session.status !== 'active') return { valid: false, reason: '说服已经结束', session: next }
  if (session.round > config.rules.maxRounds || !option) return { valid: false, reason: '当前轮次没有该论点', session: next }
  const rules = config.rules
  const traitScore = option.favoredTraits.filter(trait => session.target.traits.includes(trait)).length
    - option.opposedTraits.filter(trait => session.target.traits.includes(trait)).length
  const successRate = bounded(option.baseSuccessRate + bounded(session.charm, 0, 330) * option.charmScaling
    + bounded(session.relation, -100, 100) * rules.relationScaling + (session.target.fiefIds.length === 0 ? rules.landlessBonus : 0)
    + traitScore * rules.traitBonus - bounded(session.target.loyaltyToLiege, 0, 100) * rules.loyaltyScaling,
  rules.minSuccessRate, rules.maxSuccessRate)
  const criticalRate = bounded(option.criticalRate + bounded(session.charm, 0, 330) * rules.charmCriticalScaling, 0, 1)
  const severeFailureRate = bounded(option.severeFailureRate, 0, 1)
  const success = bounded(rolls.success, 0, 1) < successRate
  const critical = success && bounded(rolls.critical, 0, 1) < criticalRate
  const severe = !success && bounded(rolls.penalty, 0, 1) < severeFailureRate
  const gainedSuccesses = critical ? rules.criticalSuccesses : success ? 1 : severe ? -1 : 0
  next.successes = bounded(session.successes + gainedSuccesses, 0, rules.targetSuccesses)
  next.attempts.push({
    round: session.round, optionId, outcome: critical ? 'critical_success' : success ? 'success' : severe ? 'severe_failure' : 'failure',
    successRate, criticalRate, severeFailureRate, gainedSuccesses,
  })
  if (next.successes >= rules.targetSuccesses) next.status = 'barter'
  else if (severe || session.round >= rules.maxRounds) next.status = 'failed'
  next.round = Math.min(rules.maxRounds + 1, session.round + 1)
  return { valid: true, reason: null, session: next }
}

// 无地家族显著减价，好感与封地承诺进一步降低现金要求；承诺数量由交割函数核实。
export function calculateDefectionBarterCost(
  target: DefectionTarget, relation: number, promisedFiefs = 0, config: PersuasionConfiguration = politicsPersuasionConfig,
): number {
  const rules = config.rules
  const base = rules.baseBarterCost + bounded(target.wealth) * rules.wealthBarterRate + new Set(target.fiefIds).size * rules.fiefBarterCost
  const relationMultiplier = bounded(1 - bounded(relation, -100, 100) * rules.relationCostScaling, 0.4, 1.6)
  const promiseDiscount = bounded(Math.floor(bounded(promisedFiefs)) * rules.promisedFiefDiscount, 0, rules.maxPromiseDiscount)
  return Math.ceil(bounded(base * (target.fiefIds.length === 0 ? rules.landlessCostMultiplier : 1)
    * relationMultiplier * (1 - promiseDiscount)))
}

// 交割同时返回实际扣款、转投国家与封地清单；交战时足额现金诚意允许携原封地倒戈。
export function completeClanDefection(
  session: PersuasionSession, offer: DefectionOffer, config: PersuasionConfiguration = politicsPersuasionConfig,
): DefectionResult {
  const result: DefectionResult = {
    success: false, reason: null, session: structuredClone(session), goldSpent: 0, remainingGold: bounded(offer.availableGold),
    carriedFiefIds: [], promisedFiefIds: [], fromFactionId: session.target.factionId, toFactionId: session.playerFactionId,
  }
  const promises = [...new Set(offer.promisedFiefIds)]
  if (session.status !== 'barter') result.reason = '尚未说服目标或已经完成交割'
  else if (session.target.factionId === session.playerFactionId) result.reason = '该家族已属于我方王国'
  else if (promises.some(id => !offer.availableFiefIds.includes(id) || session.target.fiefIds.includes(id))) result.reason = '承诺封地必须为我方实际持有'
  else if (!Number.isFinite(offer.gold) || offer.gold < 0) result.reason = '议价金额无效'
  else {
    const required = calculateDefectionBarterCost(session.target, session.relation, promises.length, config)
    if (offer.gold < required) result.reason = '议价金额未达到要求'
    else if (offer.gold > result.remainingGold) result.reason = '第纳尔不足'
    else {
      result.success = true
      result.goldSpent = Math.ceil(offer.gold)
      // 第纳尔按整数交割，向上取整后的付款也必须在可用余额以内。
      if (result.goldSpent > result.remainingGold) {
        result.success = false
        result.goldSpent = 0
        result.reason = '第纳尔不足'
        return result
      }
      result.remainingGold -= result.goldSpent
      result.promisedFiefIds = promises
      const fullCashCost = calculateDefectionBarterCost(session.target, session.relation, 0, config)
      result.carriedFiefIds = session.atWar && result.goldSpent >= fullCashCost ? [...new Set(session.target.fiefIds)] : []
      result.session.status = 'joined'
      result.session.target.factionId = session.playerFactionId
      result.session.target.fiefIds = [...new Set([...result.carriedFiefIds, ...promises])]
      result.session.target.isLandless = result.session.target.fiefIds.length === 0
    }
  }
  return result
}

// 接受婚约后才支付彩礼，返回与现有同伴相同的战斗装备、技能及总督字段。
export function evaluateMarriageProposal(
  candidate: MarriageCandidate, proposal: MarriageProposal, roll: number, config: PersuasionConfiguration = politicsPersuasionConfig,
): MarriageProposalResult {
  const rules = config.marriageRules
  const relation = bounded(proposal.relation, -100, 100)
  const requiredDowry = Math.ceil(bounded(candidate.dowryValue)
    * bounded(1 - relation * rules.relationDowryScaling, rules.minimumDowryMultiplier, 1.5))
  const successRate = bounded(rules.baseSuccessRate + bounded(proposal.charm, 0, 330) * rules.charmScaling
    + relation * rules.relationScaling + bounded(proposal.clanTier, 0, 6) * rules.clanTierScaling
    + (candidate.cultureId === proposal.cultureId ? rules.sameCultureBonus : 0), rules.minSuccessRate, rules.maxSuccessRate)
  const result: MarriageProposalResult = {
    accepted: false, reason: null, requiredDowry, successRate, goldSpent: 0,
    remainingGold: bounded(proposal.availableGold), spouse: null,
  }
  if (!candidate.id.trim() || !proposal.heroId.trim() || !proposal.clanId.trim() || candidate.id === proposal.heroId) result.reason = '求婚对象无效'
  else if (candidate.age < rules.minimumAge || proposal.heroAge < rules.minimumAge) result.reason = '双方均需成年'
  else if (proposal.heroSpouseId || proposal.marriedCandidateIds.includes(candidate.id)) result.reason = '双方均需尚未婚配'
  else if (proposal.clanTier < 2) result.reason = '贵族联姻需要二级家族'
  else if (!Number.isFinite(proposal.offeredDowry) || proposal.offeredDowry < requiredDowry) result.reason = '彩礼未达到家族要求'
  else if (Math.ceil(proposal.offeredDowry) > result.remainingGold) result.reason = '第纳尔不足'
  else if (bounded(roll, 0, 1) >= successRate) result.reason = '对方尚未接受这份婚约'
  else {
    result.accepted = true
    result.goldSpent = Math.ceil(proposal.offeredDowry)
    result.remainingGold -= result.goldSpent
    result.spouse = {
      id: candidate.id, name: candidate.name, nickname: '家族配偶', cultureId: candidate.cultureId, townId: '',
      personality: candidate.traits.join('、'), biography: candidate.biography, hireCost: 0,
      attributes: { ...candidate.attributes }, skills: { ...candidate.skills }, perks: [], equipment: { ...candidate.equipment },
      governorTownId: null, birthClanId: candidate.clanId, joinedClanId: proposal.clanId,
      marriedDay: Math.floor(bounded(proposal.day)), spouseOf: proposal.heroId,
    }
  }
  return result
}

// 统一要求实际存在的全部城镇与城堡归属玩家王国，空地图或仅占村庄不能触发胜利。
export function buildVictoryStats(input: VictoryStatsInput): VictoryStats {
  const fiefs = input.settlements.filter((entry, index) => entry.settlementType !== 'village'
    && input.settlements.findIndex(other => other.id === entry.id) === index)
  const controlled = fiefs.filter(fief => fief.ownerFactionId === input.playerFactionId)
  const totalFiefs = fiefs.length
  const battlesFought = Math.floor(bounded(input.battlesFought))
  const battlesWon = Math.floor(bounded(input.battlesWon, 0, battlesFought))
  const campaignDays = Math.floor(bounded(input.day))
  const victory = totalFiefs > 0 && controlled.length === totalFiefs && input.foundedDay !== null
    && input.foundedDay <= input.day && input.playerFactionId.trim().length > 0
  const result: VictoryStats = {
    victory, totalFiefs, controlledFiefs: controlled.length,
    controlledTowns: controlled.filter(fief => fief.settlementType === 'town').length,
    controlledCastles: controlled.filter(fief => fief.settlementType === 'castle').length,
    unificationProgress: totalFiefs > 0 ? controlled.length / totalFiefs : 0,
    campaignDays, reignDays: input.foundedDay === null || input.foundedDay > campaignDays ? 0
      : Math.max(0, campaignDays - Math.floor(bounded(input.foundedDay)) + 1),
    battlesFought, battlesWon, winRate: battlesFought > 0 ? battlesWon / battlesFought : 0,
    siegesWon: Math.floor(bounded(input.siegesWon)), troopsLost: Math.floor(bounded(input.troopsLost)),
    enemiesDefeated: Math.floor(bounded(input.enemiesDefeated)), goldEarned: Math.floor(bounded(input.goldEarned)),
    recruitedClans: new Set(input.recruitedClanIds).size, enactedPolicies: new Set(input.enactedPolicyIds).size,
    marriages: new Set(input.spouseIds).size, rebellionsSuppressed: Math.floor(bounded(input.rebellionsSuppressed)),
    chronicle: [],
  }
  result.chronicle = [
    `第 ${campaignDays} 日，${input.clanName}家族的${input.heroName}${victory ? '完成大陆统一' : '继续征战大陆'}。`,
    `${input.kingdomName}统辖 ${result.controlledTowns} 座城镇与 ${result.controlledCastles} 座城堡，在位 ${result.reignDays} 日。`,
    `${result.battlesFought} 战 ${result.battlesWon} 胜，攻城取胜 ${result.siegesWon} 次；阵亡将士 ${result.troopsLost} 人。`,
    `招徕 ${result.recruitedClans} 个家族，施行 ${result.enactedPolicies} 项政策，缔结 ${result.marriages} 次婚盟。`,
    `累积收入 ${result.goldEarned} 第纳尔，平息 ${result.rebellionsSuppressed} 次叛乱；故人的名字与王国一同留在史册。`,
  ]
  return result
}
