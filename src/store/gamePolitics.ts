import { computed, ref, type Ref } from 'vue'
import settlements from '../config/settlements.json'
import {
  aggregatePolicyModifiers, applyPolicyVote, boostArmyCohesion, buildVictoryStats, calculateClanPolicyEffects,
  calculateDailyTribute, calculateMercenaryDailyPay, calculatePeaceTribute, castFiefVote, completeClanDefection,
  concludePeace, createArmyState, createPersuasionSession, declareWar, evaluateMarriageProposal,
  evaluatePolicyVote, evaluatePoliticalTransition, fiefBuildingConfig, generateFiefElection, politicsPersuasionConfig,
  queueFiefConstruction, resolveFiefElection, resolvePersuasionAttempt, summonLordToArmy, tickArmyState,
  tickFiefGovernance,
} from './gamePoliticsEngine'
import type {
  Companion, CultureId, EquippedHeroState, PoliticalRank, SkillId, TroopStack, WorldFactionId,
} from '../types/game'
import type { TownConfig, TownState, WorldLordEntity } from '../types/overworld'
import type {
  ArmyState, BuildingId, DefectionTarget, DiplomacyState, DailyProjectId, FiefElection,
  FiefGovernanceState, MarriageCandidate, PolicyId, PoliticalClan, PersuasionRolls,
  PersuasionSession, SpouseState, VictoryStats, WarLedger,
} from '../types/politics'

// 接口只暴露组合式工厂实际读取的 refs 与回调，避免依赖 Pinia 主商店。
export interface GamePoliticsClan extends PoliticalClan {
  leaderId?: string
  memberIds?: string[]
}

export interface GamePoliticsDeps {
  day: Ref<number>
  gold: Ref<number>
  renown: Ref<number>
  clanTier: Ref<number>
  hero: Ref<EquippedHeroState>
  heroAge: Ref<number>
  playerClanId: Ref<string>
  playerKingdomId: Readonly<Ref<string | null>>
  kingdomName?: Ref<string>
  playerCultureId: Ref<CultureId>
  party: Ref<TroopStack[]>
  worldLords: Ref<WorldLordEntity[]>
  townStates: Ref<Record<string, TownState>>
  lordRelations: Ref<Record<string, number>>
  getTownConfig: (townId: string) => TownConfig | undefined
  isFactionHostile: (factionId: string) => boolean
  setFactionWar: (factionA: string, factionB: string, atWar: boolean) => boolean
  setTownOwnership: (townId: string, ownerId: TownState['ownerId']) => boolean
  getFactionClans: (factionId: string) => readonly GamePoliticsClan[]
  addCompanion: (companion: Companion) => void
  grantSkillXp: (id: SkillId, xp: number) => number
  getBaseFoodSurplus?: (townId: string) => number
  getBaseGarrisonWage?: (townId: string) => number
  random?: () => number
}

export interface PoliticsDailyBreakdown {
  mercenaryInfluenceSpent: number
  mercenaryWage: number
  policyInfluence: number
  armyCohesionDelta: number
  releasedLordIds: string[]
  fiefTaxIncome: number
  fiefMaintenance: number
  garrisonWage: number
  fiefInfluence: number
  dailyTributeNet: number
  rebellionAlerts: Array<{ townId: string; townName: string; rebelFactionId: string; day: number }>
  netGoldChange: number
}

export interface PoliticsSnapshot {
  politicalRank: PoliticalRank
  mercenaryFactionId: string | null
  mercenaryRatePerInfluence: number
  vassalFactionId: string | null
  influence: number
  enactedPolicies: PolicyId[]
  kingdomCultureId: CultureId | null
  diplomacy: DiplomacyState
  warLedgers: Record<string, WarLedger>
  activeArmy: ArmyState | null
  fiefGovernance: Record<string, FiefGovernanceState>
  pendingFiefElection: FiefElection | null
  activePersuasion: PersuasionSession | null
  spouse: SpouseState | null
  marriedCandidateIds: string[]
  recruitedClanIds: string[]
  rebellionsSuppressed: number
  rebellionAlerts: Array<{ townId: string; townName: string; rebelFactionId: string; day: number }>
  victoryAcknowledged: boolean
  campaignTotals: {
    battlesFought: number
    battlesWon: number
    siegesWon: number
    troopsLost: number
    enemiesDefeated: number
    goldEarned: number
  }
  kingdomFoundedDay: number | null
}

const factionPairKey = (first: string, second: string): string => [first, second].sort().join('|')
const numeric = (value: unknown, minimum = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(minimum, value) : minimum
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
// Pinia ref 内的对象是响应式代理，使用 JSON 安全结构做边界拷贝以避免 structuredClone 拒绝代理。
const clonePoliticsValue = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export function createGamePolitics(deps: GamePoliticsDeps) {
  const politicalRank = ref<PoliticalRank>('independent')
  const mercenaryFactionId = ref<string | null>(null)
  const mercenaryRatePerInfluence = ref(80)
  const vassalFactionId = ref<string | null>(null)
  const influence = ref(0)
  const enactedPolicies = ref<PolicyId[]>([])
  const kingdomCultureId = ref<CultureId | null>(null)
  const diplomacy = ref<DiplomacyState>({ wars: [], tributes: [] })
  const warLedgers = ref<Record<string, WarLedger>>({})
  const activeArmy = ref<ArmyState | null>(null)
  const fiefGovernance = ref<Record<string, FiefGovernanceState>>({})
  const pendingFiefElection = ref<FiefElection | null>(null)
  const activePersuasion = ref<PersuasionSession | null>(null)
  const spouse = ref<SpouseState | null>(null)
  const marriedCandidateIds = ref<string[]>([])
  const recruitedClanIds = ref<string[]>([])
  const rebellionsSuppressed = ref(0)
  const rebellionAlerts = ref<Array<{ townId: string; townName: string; rebelFactionId: string; day: number }>>([])
  const victoryAcknowledged = ref(false)
  const campaignTotals = ref({
    battlesFought: 0, battlesWon: 0, siegesWon: 0, troopsLost: 0, enemiesDefeated: 0, goldEarned: 0,
  })
  const kingdomFoundedDay = ref<number | null>(null)

  const activePolicyModifiers = computed(() => aggregatePolicyModifiers(enactedPolicies.value))
  const clanPolicyEffects = computed(() => calculateClanPolicyEffects(
    activePolicyModifiers.value, politicalRank.value === 'ruler', deps.clanTier.value,
  ))
  const dailyTributeNet = computed(() =>
    calculateDailyTribute(diplomacy.value, deps.playerKingdomId.value ?? 'player'))

  // 城镇清单来自地图配置，胜利条件因此固定为全部城镇与城堡而不依赖已加载区块。
  function computeVictoryStats(): VictoryStats {
    const playerFactionId = deps.playerKingdomId.value ?? 'player'
    const fiefs = settlements.filter(town => town.settlementType === 'town' || town.settlementType === 'castle')
      .map(town => ({
        id: town.id,
        settlementType: town.settlementType as 'town' | 'castle',
        ownerFactionId: deps.townStates.value[town.id]?.ownerFactionId ?? town.ownerFactionId ?? 'neutral',
      }))
    return buildVictoryStats({
      heroName: deps.hero.value.name,
      clanName: deps.hero.value.clanName,
      kingdomName: deps.kingdomName?.value ?? `${deps.hero.value.clanName}王国`,
      playerFactionId,
      day: deps.day.value,
      foundedDay: kingdomFoundedDay.value,
      settlements: fiefs,
      ...campaignTotals.value,
      recruitedClanIds: recruitedClanIds.value,
      enactedPolicyIds: enactedPolicies.value,
      spouseIds: marriedCandidateIds.value,
      rebellionsSuppressed: rebellionsSuppressed.value,
    })
  }

  const victoryStats = computed(computeVictoryStats)
  const shouldShowVictoryScroll = computed(() => victoryStats.value.victory && !victoryAcknowledged.value)

  function playerFactionId(): string {
    return deps.playerKingdomId.value ?? 'player'
  }

  function getPlayerFiefIds(): string[] {
    return Object.keys(deps.townStates.value).filter(townId => {
      const town = deps.getTownConfig(townId)
      const state = deps.townStates.value[townId]
      return (town?.settlementType === 'town' || town?.settlementType === 'castle')
        && (state?.ownerId === 'player' || fiefGovernance.value[townId]?.ownerClanId === deps.playerClanId.value)
    })
  }

  function politicalState() {
    return {
      clanId: deps.playerClanId.value,
      clanTier: deps.clanTier.value,
      rank: politicalRank.value,
      kingdomId: politicalRank.value === 'ruler' ? deps.playerKingdomId.value
        : politicalRank.value === 'vassal' ? vassalFactionId.value : mercenaryFactionId.value,
      fiefIds: getPlayerFiefIds(),
    }
  }

  function setTownFaction(townId: string, factionId: string, ownerId: TownState['ownerId']): boolean {
    const state = deps.townStates.value[townId]
    if (!state) return false
    deps.setTownOwnership(townId, ownerId)
    state.ownerId = ownerId
    state.ownerFactionId = factionId as WorldFactionId
    return true
  }

  function getClans(factionId: string): GamePoliticsClan[] {
    const clans = [...deps.getFactionClans(factionId)]
    const belongsToFaction = factionId === playerFactionId()
    if (belongsToFaction) {
      const playerClan = clans.find(clan => clan.id === deps.playerClanId.value)
      const currentPlayerClan: GamePoliticsClan = {
        ...playerClan,
        id: deps.playerClanId.value,
        name: deps.hero.value.clanName,
        tier: deps.clanTier.value,
        influence: influence.value,
        relation: playerClan?.relation ?? 0,
        fiefIds: getPlayerFiefIds(),
        strength: deps.party.value.reduce((total, troop) => total + troop.count, 0),
        isPlayer: true,
        isRuler: politicalRank.value === 'ruler',
      }
      if (playerClan) clans[clans.indexOf(playerClan)] = currentPlayerClan
      else clans.push(currentPlayerClan)
    }
    return clans
  }

  function joinAsMercenary(factionId: string) {
    const result = evaluatePoliticalTransition(politicalState(), { action: 'join_mercenary', kingdomId: factionId })
    if (!result.success) return result
    politicalRank.value = 'mercenary'
    mercenaryFactionId.value = factionId
    vassalFactionId.value = null
    return result
  }

  function swearVassalOath(factionId: string) {
    const result = evaluatePoliticalTransition(politicalState(), { action: 'swear_vassal', kingdomId: factionId })
    if (!result.success) return result
    politicalRank.value = 'vassal'
    mercenaryFactionId.value = null
    vassalFactionId.value = factionId
    for (const townId of result.state.fiefIds) setTownFaction(townId, factionId, 'player')
    return result
  }

  function leaveCurrentKingdom(keepFiefs: boolean) {
    const previousFactionId = politicalRank.value === 'mercenary' ? mercenaryFactionId.value : vassalFactionId.value
    const result = evaluatePoliticalTransition(politicalState(), { action: 'leave_kingdom', keepFiefs })
    if (!result.success) return result
    for (const townId of result.returnedFiefIds) {
      const oldOwner = deps.getTownConfig(townId)?.ownerFactionId ?? 'empire_kingdom'
      setTownFaction(townId, oldOwner, deps.isFactionHostile(oldOwner) ? 'enemy' : 'neutral')
    }
    politicalRank.value = 'independent'
    mercenaryFactionId.value = null
    vassalFactionId.value = null
    if (result.warWithKingdomId && previousFactionId) {
      deps.setFactionWar('player', previousFactionId, true)
    }
    return result
  }

  function foundPlayerKingdom(options: {
    kingdomId: string
    cultureId: CultureId
    initialPolicies?: PolicyId[]
  }) {
    const result = evaluatePoliticalTransition(politicalState(), { action: 'found_kingdom', kingdomId: options.kingdomId })
    if (!result.success) return result
    politicalRank.value = 'ruler'
    mercenaryFactionId.value = null
    vassalFactionId.value = null
    kingdomCultureId.value = options.cultureId
    kingdomFoundedDay.value = deps.day.value
    enactedPolicies.value = [...new Set(options.initialPolicies ?? [])]
    for (const townId of result.state.fiefIds) setTownFaction(townId, options.kingdomId, 'player')
    return result
  }

  function votePolicy(policyId: PolicyId, action: 'enact' | 'repeal') {
    const clans = getClans(playerFactionId())
    const vote = evaluatePolicyVote(policyId, action, clans, action === 'enact', influence.value)
    influence.value = vote.remainingInfluence
    enactedPolicies.value = applyPolicyVote(enactedPolicies.value, vote) as PolicyId[]
    return vote
  }

  function openFiefElection(townId: string, playerContributed: boolean): FiefElection | null {
    const town = deps.getTownConfig(townId)
    if (!town || (town.settlementType !== 'town' && town.settlementType !== 'castle')) return null
    const election = generateFiefElection(townId, getClans(playerFactionId()), deps.playerClanId.value, playerContributed)
    pendingFiefElection.value = election
    return election
  }

  function submitFiefVote(candidateClanId: string, influenceToSpend: number) {
    const election = pendingFiefElection.value
    if (!election) return null
    const vote = castFiefVote(
      clonePoliticsValue(election), deps.playerClanId.value, candidateClanId, influenceToSpend, influence.value,
      activePolicyModifiers.value,
    )
    influence.value = vote.remainingInfluence
    if (!vote.success) return { ...vote, resolvedElection: null }
    const resolvedElection = resolveFiefElection(vote.election)
    pendingFiefElection.value = resolvedElection
    const winner = resolvedElection.winnerClanId
    if (winner) {
      const fief = ensureFiefState(election.townId)
      if (fief) {
        fief.ownerClanId = winner
        fief.ownerFactionId = playerFactionId()
      }
      if (winner === deps.playerClanId.value) setTownFaction(election.townId, playerFactionId(), 'player')
      else setTownFaction(election.townId, playerFactionId(), 'neutral')
    }
    return { ...vote, election: resolvedElection, resolvedElection }
  }

  function assemblePlayerArmy(lordIds: string[]) {
    const result = {
      success: false,
      reason: null as string | null,
      army: createArmyState(deps.playerClanId.value),
      influenceSpent: 0,
      remainingInfluence: influence.value,
    }
    if (activeArmy.value?.status === 'active') {
      result.reason = '已有集结中的军团'
      return result
    }
    const selected = [...new Set(lordIds)].map(id => deps.worldLords.value.find(lord => lord.id === id))
      .filter((lord): lord is WorldLordEntity => Boolean(lord))
      .filter(lord => !deps.isFactionHostile(lord.factionId))
    if (selected.length === 0) {
      result.reason = '没有可召集的友方领主'
      return result
    }
    for (const lord of selected) {
      const clan = getClans(lord.factionId).find(entry => entry.leaderId === lord.id)
      const summoned = summonLordToArmy(result.army, {
        id: lord.id,
        troops: lord.troops,
        relation: deps.lordRelations.value[lord.id] ?? clan?.relation ?? 0,
      }, result.remainingInfluence, activePolicyModifiers.value)
      if (!summoned.success) {
        result.reason = summoned.reason
        continue
      }
      result.army = summoned.army
      result.influenceSpent += summoned.influenceSpent
      result.remainingInfluence = summoned.remainingInfluence
    }
    if (result.army.joinedLords.length === 0) {
      result.reason ??= '影响力不足或领主没有可集结部队'
      return result
    }
    result.success = true
    influence.value = result.remainingInfluence
    activeArmy.value = result.army
    return result
  }

  function boostActiveArmyCohesion() {
    if (!activeArmy.value) return null
    const requested = Math.ceil((100 - activeArmy.value.cohesion) / 2)
    const result = boostArmyCohesion(clonePoliticsValue(activeArmy.value), requested, influence.value)
    if (result.success) {
      influence.value = result.remainingInfluence
      activeArmy.value = result.army
    }
    return result
  }

  function disbandPlayerArmy(): string[] {
    if (!activeArmy.value) return []
    const releasedLordIds = activeArmy.value.joinedLords.map(lord => lord.id)
    activeArmy.value = { ...activeArmy.value, joinedLords: [], status: 'dissolved' }
    return releasedLordIds
  }

  function ensureFiefState(townId: string): FiefGovernanceState | null {
    const existing = fiefGovernance.value[townId]
    if (existing) return existing
    const town = deps.getTownConfig(townId)
    const worldState = deps.townStates.value[townId]
    if (!town || !worldState || (town.settlementType !== 'town' && town.settlementType !== 'castle')) return null
    const factionId = worldState.ownerFactionId ?? town.ownerFactionId ?? 'empire_kingdom'
    const ownerClan = deps.getFactionClans(factionId).find(clan => clan.fiefIds.includes(townId))
    const fief: FiefGovernanceState = {
      townId,
      settlementType: town.settlementType,
      cultureId: town.culture ?? deps.playerCultureId.value,
      rulerCultureId: factionId === playerFactionId() ? kingdomCultureId.value ?? deps.playerCultureId.value : town.culture ?? deps.playerCultureId.value,
      governorCultureId: spouse.value?.governorTownId === townId ? spouse.value.cultureId : null,
      ownerClanId: worldState.ownerId === 'player' ? deps.playerClanId.value : ownerClan?.id ?? factionId,
      ownerFactionId: factionId,
      prosperity: numeric(worldState.prosperity, 50),
      loyalty: 50,
      security: 50,
      baseFoodSurplus: deps.getBaseFoodSurplus?.(townId) ?? 0,
      foodSurplus: deps.getBaseFoodSurplus?.(townId) ?? 0,
      foodReserve: numeric(worldState.foodReserve),
      militia: (worldState.garrison ?? []).reduce((total, stack) => total + stack.count, 0),
      rebellionRisk: 0,
      rebellionActive: false,
      buildings: {},
      dailyProject: null,
      constructionQueue: [],
    }
    fiefGovernance.value[townId] = fief
    return fief
  }

  function queueFiefBuilding(townId: string, buildingId: BuildingId) {
    const fief = ensureFiefState(townId)
    if (!fief) return { success: false, reason: '封地不存在', fief: null, goldSpent: 0, remainingGold: deps.gold.value }
    const result = queueFiefConstruction(clonePoliticsValue(fief), buildingId, deps.gold.value)
    if (result.success) {
      deps.gold.value = result.remainingGold
      fiefGovernance.value[townId] = result.fief
    }
    return result
  }

  function setFiefDailyProject(townId: string, projectId: DailyProjectId | null): boolean {
    const fief = ensureFiefState(townId)
    if (!fief) return false
    if (projectId && !fiefBuildingConfig.dailyProjects.some(project => project.id === projectId)) return false
    fief.dailyProject = projectId
    return true
  }

  function getWarLedger(factionId: string): WarLedger {
    return warLedgers.value[factionPairKey(playerFactionId(), factionId)] ?? {
      ourCasualties: 0, enemyCasualties: 0, ourCapturedLords: 0,
      enemyCapturedLords: 0, ourCapturedFiefs: 0, enemyCapturedFiefs: 0,
    }
  }

  function recordWarEvent(factionId: string, delta: Partial<WarLedger>): WarLedger {
    const key = factionPairKey(playerFactionId(), factionId)
    const current = getWarLedger(factionId)
    const next = { ...current }
    for (const field of Object.keys(next) as Array<keyof WarLedger>) {
      next[field] = numeric(current[field] + (delta[field] ?? 0))
    }
    warLedgers.value[key] = next
    return next
  }

  function declareKingdomWar(factionId: string) {
    const firstFaction = playerFactionId()
    const result = declareWar(clonePoliticsValue(diplomacy.value), firstFaction, factionId, deps.day.value)
    if (!result.success || !deps.setFactionWar(firstFaction, factionId, true)) return result
    diplomacy.value = result.diplomacy
    warLedgers.value[factionPairKey(firstFaction, factionId)] ??= {
      ourCasualties: 0, enemyCasualties: 0, ourCapturedLords: 0,
      enemyCapturedLords: 0, ourCapturedFiefs: 0, enemyCapturedFiefs: 0,
    }
    return result
  }

  function estimatePeaceTribute(factionId: string): number {
    return calculatePeaceTribute(getWarLedger(factionId))
  }

  function proposeKingdomPeace(factionId: string) {
    const firstFaction = playerFactionId()
    const result = concludePeace(
      clonePoliticsValue(diplomacy.value), firstFaction, factionId, getWarLedger(factionId), deps.day.value,
    )
    if (!result.success || !deps.setFactionWar(firstFaction, factionId, false)) return result
    diplomacy.value = result.diplomacy
    delete warLedgers.value[factionPairKey(firstFaction, factionId)]
    return result
  }

  function startPersuasionForLord(target: DefectionTarget, atWar: boolean): PersuasionSession {
    const targetClan = getClans(target.factionId).find(clan => clan.id === target.clanId)
    const targetRelation = deps.lordRelations.value[target.clanId]
      ?? (targetClan?.leaderId ? deps.lordRelations.value[targetClan.leaderId] : 0)
    const session = createPersuasionSession({
      playerFactionId: playerFactionId(),
      target,
      charm: deps.hero.value.skills.charm.level,
      relation: targetRelation,
      atWar,
    })
    activePersuasion.value = session
    return session
  }

  function choosePersuasionOption(optionId: string, rolls?: PersuasionRolls) {
    if (!activePersuasion.value) return { valid: false, reason: '没有进行中的游说', session: null }
    const roll = deps.random ?? Math.random
    const result = resolvePersuasionAttempt(clonePoliticsValue(activePersuasion.value), optionId, rolls ?? {
      success: roll(), critical: roll(), penalty: roll(),
    })
    if (result.valid) {
      activePersuasion.value = result.session
      deps.grantSkillXp('charm', 8)
    }
    return result
  }

  function submitDefectionBarter(offer: { gold: number; promisedFiefIds: string[] }) {
    const session = activePersuasion.value
    if (!session) return null
    const result = completeClanDefection(clonePoliticsValue(session), {
      ...offer,
      availableGold: deps.gold.value,
      availableFiefIds: getPlayerFiefIds().filter(id => !session.target.fiefIds.includes(id)),
    })
    if (!result.success) return result
    deps.gold.value = result.remainingGold
    const targetClan = getClans(result.fromFactionId).find(clan => clan.id === session.target.clanId)
    const movedLordIds = new Set([targetClan?.leaderId, ...(targetClan?.memberIds ?? [])].filter(Boolean))
    for (const lord of deps.worldLords.value) {
      if (movedLordIds.has(lord.id)) lord.factionId = playerFactionId() as WorldFactionId
    }
    for (const townId of [...result.carriedFiefIds, ...result.promisedFiefIds]) {
      const fief = ensureFiefState(townId)
      if (fief) {
        fief.ownerClanId = session.target.clanId
        fief.ownerFactionId = playerFactionId()
      }
      setTownFaction(townId, playerFactionId(), 'player')
    }
    deps.lordRelations.value[session.target.clanId] = Math.min(100, (deps.lordRelations.value[session.target.clanId] ?? 0) + 20)
    recruitedClanIds.value = [...new Set([...recruitedClanIds.value, session.target.clanId])]
    activePersuasion.value = result.session
    deps.grantSkillXp('charm', 100)
    deps.grantSkillXp('leadership', 100)
    return result
  }

  function cancelPersuasion(): void {
    activePersuasion.value = null
  }

  function getAvailableMarriageCandidates(): MarriageCandidate[] {
    return politicsPersuasionConfig.marriageCandidates.filter(candidate => !marriedCandidateIds.value.includes(candidate.id))
  }

  function submitMarriageProposal(candidateId: string, offeredDowry: number, roll?: number) {
    const candidate = getAvailableMarriageCandidates().find(entry => entry.id === candidateId)
    if (!candidate) return null
    const candidateClan = deps.getFactionClans(`${candidate.cultureId}_kingdom`).find(clan => clan.id === candidate.clanId)
    const result = evaluateMarriageProposal(candidate, {
      heroId: deps.hero.value.name,
      heroAge: deps.heroAge.value,
      heroSpouseId: spouse.value?.id ?? null,
      clanId: deps.playerClanId.value,
      clanTier: deps.clanTier.value,
      cultureId: deps.playerCultureId.value,
      charm: deps.hero.value.skills.charm.level,
      relation: deps.lordRelations.value[candidate.clanId]
        ?? (candidateClan?.leaderId ? deps.lordRelations.value[candidateClan.leaderId] : 0),
      offeredDowry,
      availableGold: deps.gold.value,
      marriedCandidateIds: marriedCandidateIds.value,
      day: deps.day.value,
    }, roll ?? (deps.random ?? Math.random)())
    if (!result.accepted || !result.spouse) return result
    deps.gold.value = result.remainingGold
    spouse.value = result.spouse
    marriedCandidateIds.value = [...marriedCandidateIds.value, candidate.id]
    deps.addCompanion(result.spouse)
    deps.grantSkillXp('charm', 100)
    return result
  }

  // 每个封地独立推进建设与治理；叛乱同步到世界归属并只产生一条告警。
  function tickDailyPolitics(): PoliticsDailyBreakdown {
    const details: PoliticsDailyBreakdown = {
      mercenaryInfluenceSpent: 0, mercenaryWage: 0, policyInfluence: 0,
      armyCohesionDelta: 0, releasedLordIds: [], fiefTaxIncome: 0, fiefMaintenance: 0,
      garrisonWage: 0, fiefInfluence: 0, dailyTributeNet: 0, rebellionAlerts: [], netGoldChange: 0,
    }
    if (politicalRank.value === 'mercenary') {
      const pay = calculateMercenaryDailyPay(influence.value, mercenaryRatePerInfluence.value)
      influence.value = pay.remainingInfluence
      deps.gold.value += pay.dailyPay
      details.mercenaryInfluenceSpent = pay.influenceSpent
      details.mercenaryWage = pay.dailyPay
      details.netGoldChange += pay.dailyPay
    }
    if (politicalRank.value === 'ruler' || politicalRank.value === 'vassal') {
      details.policyInfluence = clanPolicyEffects.value.dailyInfluence
      influence.value = Math.max(0, influence.value + details.policyInfluence)
    }
    if (activeArmy.value) {
      const previousCohesion = activeArmy.value.cohesion
      const ticked = tickArmyState(clonePoliticsValue(activeArmy.value), activePolicyModifiers.value)
      activeArmy.value = ticked.army
      details.armyCohesionDelta = ticked.army.cohesion - previousCohesion
      details.releasedLordIds = ticked.releasedLordIds
    }
    for (const townId of Object.keys(fiefGovernance.value)) {
      let fief = fiefGovernance.value[townId]!
      const townState = deps.townStates.value[townId]
      if (fief.rebellionActive && townState?.ownerFactionId === playerFactionId()) {
        fief = { ...fief, rebellionActive: false, rebellionRisk: 0 }
        fiefGovernance.value[townId] = fief
        rebellionsSuppressed.value += 1
      }
      const governed = tickFiefGovernance(clonePoliticsValue(fief), {
        policyMods: activePolicyModifiers.value,
        rebellionRoll: (deps.random ?? Math.random)(),
        baseTax: fief.prosperity * 4,
        baseGarrisonWage: deps.getBaseGarrisonWage?.(townId) ?? 0,
        tournamentHeld: townState?.hasTournament ?? false,
      })
      fiefGovernance.value[townId] = governed.fief
      if (townState) {
        townState.prosperity = governed.fief.prosperity
        townState.foodReserve = governed.fief.foodReserve
      }
      details.fiefTaxIncome += governed.dailyTax
      details.fiefMaintenance += governed.dailyMaintenance
      details.garrisonWage += governed.dailyGarrisonWage
      details.fiefInfluence += governed.dailyInfluence
      if (governed.rebellionTriggered && governed.rebellion) {
        const rebelFactionId = `rebel_${townId}`
        fiefGovernance.value[townId] = {
          ...fiefGovernance.value[townId]!,
          ownerFactionId: rebelFactionId,
          rebellionActive: true,
        }
        const alert = {
          townId,
          townName: deps.getTownConfig(townId)?.name ?? townId,
          rebelFactionId,
          day: deps.day.value,
        }
        rebellionAlerts.value.push(alert)
        details.rebellionAlerts.push(alert)
      }
    }
    influence.value = Math.max(0, influence.value + details.fiefInfluence)
    details.dailyTributeNet = dailyTributeNet.value
    deps.gold.value += details.fiefTaxIncome - details.fiefMaintenance - details.garrisonWage + details.dailyTributeNet
    details.netGoldChange += details.fiefTaxIncome - details.fiefMaintenance - details.garrisonWage + details.dailyTributeNet
    return details
  }

  function exportPoliticsSnapshot(): PoliticsSnapshot {
    return clonePoliticsValue({
      politicalRank: politicalRank.value,
      mercenaryFactionId: mercenaryFactionId.value,
      mercenaryRatePerInfluence: mercenaryRatePerInfluence.value,
      vassalFactionId: vassalFactionId.value,
      influence: influence.value,
      enactedPolicies: enactedPolicies.value,
      kingdomCultureId: kingdomCultureId.value,
      diplomacy: diplomacy.value,
      warLedgers: warLedgers.value,
      activeArmy: activeArmy.value,
      fiefGovernance: fiefGovernance.value,
      pendingFiefElection: pendingFiefElection.value,
      activePersuasion: activePersuasion.value,
      spouse: spouse.value,
      marriedCandidateIds: marriedCandidateIds.value,
      recruitedClanIds: recruitedClanIds.value,
      rebellionsSuppressed: rebellionsSuppressed.value,
      rebellionAlerts: rebellionAlerts.value,
      victoryAcknowledged: victoryAcknowledged.value,
      campaignTotals: campaignTotals.value,
      kingdomFoundedDay: kingdomFoundedDay.value,
    })
  }

  function hydratePoliticsSnapshot(raw: unknown): boolean {
    if (raw === null) raw = {
      politicalRank: 'independent',
      mercenaryFactionId: null,
      mercenaryRatePerInfluence: 80,
      vassalFactionId: null,
      influence: 0,
      enactedPolicies: [],
      kingdomCultureId: null,
      diplomacy: { wars: [], tributes: [] },
      warLedgers: {},
      activeArmy: null,
      fiefGovernance: {},
      pendingFiefElection: null,
      activePersuasion: null,
      spouse: null,
      marriedCandidateIds: [],
      recruitedClanIds: [],
      rebellionsSuppressed: 0,
      rebellionAlerts: [],
      victoryAcknowledged: false,
      campaignTotals: {},
      kingdomFoundedDay: null,
    }
    if (!isRecord(raw)) return false
    let snapshot: Record<string, unknown>
    try {
      snapshot = clonePoliticsValue(raw) as Record<string, unknown>
    } catch {
      return false
    }
    const ranks: PoliticalRank[] = ['independent', 'mercenary', 'vassal', 'ruler']
    politicalRank.value = ranks.includes(snapshot.politicalRank as PoliticalRank)
      ? snapshot.politicalRank as PoliticalRank : 'independent'
    mercenaryFactionId.value = typeof snapshot.mercenaryFactionId === 'string' ? snapshot.mercenaryFactionId : null
    mercenaryRatePerInfluence.value = typeof snapshot.mercenaryRatePerInfluence === 'number'
      && Number.isFinite(snapshot.mercenaryRatePerInfluence)
      ? Math.max(0, snapshot.mercenaryRatePerInfluence) : 80
    vassalFactionId.value = typeof snapshot.vassalFactionId === 'string' ? snapshot.vassalFactionId : null
    influence.value = numeric(snapshot.influence)
    enactedPolicies.value = Array.isArray(snapshot.enactedPolicies)
      ? [...new Set(snapshot.enactedPolicies.filter((id): id is PolicyId => typeof id === 'string'))] : []
    const cultures: CultureId[] = ['empire', 'vlandia', 'sturgia', 'khuzait', 'aserai', 'battania']
    kingdomCultureId.value = cultures.includes(snapshot.kingdomCultureId as CultureId)
      ? snapshot.kingdomCultureId as CultureId : null
    if (isRecord(snapshot.diplomacy) && Array.isArray(snapshot.diplomacy.wars) && Array.isArray(snapshot.diplomacy.tributes)) {
      diplomacy.value = snapshot.diplomacy as unknown as DiplomacyState
    } else diplomacy.value = { wars: [], tributes: [] }
    warLedgers.value = isRecord(snapshot.warLedgers) ? snapshot.warLedgers as unknown as Record<string, WarLedger> : {}
    activeArmy.value = isRecord(snapshot.activeArmy) ? snapshot.activeArmy as unknown as ArmyState : null
    fiefGovernance.value = isRecord(snapshot.fiefGovernance)
      ? snapshot.fiefGovernance as unknown as Record<string, FiefGovernanceState> : {}
    pendingFiefElection.value = isRecord(snapshot.pendingFiefElection)
      ? snapshot.pendingFiefElection as unknown as FiefElection : null
    activePersuasion.value = isRecord(snapshot.activePersuasion)
      ? snapshot.activePersuasion as unknown as PersuasionSession : null
    spouse.value = isRecord(snapshot.spouse) ? snapshot.spouse as unknown as SpouseState : null
    marriedCandidateIds.value = Array.isArray(snapshot.marriedCandidateIds)
      ? snapshot.marriedCandidateIds.filter((id): id is string => typeof id === 'string') : []
    recruitedClanIds.value = Array.isArray(snapshot.recruitedClanIds)
      ? snapshot.recruitedClanIds.filter((id): id is string => typeof id === 'string') : []
    rebellionsSuppressed.value = numeric(snapshot.rebellionsSuppressed)
    rebellionAlerts.value = Array.isArray(snapshot.rebellionAlerts)
      ? snapshot.rebellionAlerts.filter(isRecord).map(alert => ({
        townId: typeof alert.townId === 'string' ? alert.townId : '',
        townName: typeof alert.townName === 'string' ? alert.townName : '',
        rebelFactionId: typeof alert.rebelFactionId === 'string' ? alert.rebelFactionId : '',
        day: numeric(alert.day),
      })) : []
    victoryAcknowledged.value = snapshot.victoryAcknowledged === true
    const totals = isRecord(snapshot.campaignTotals) ? snapshot.campaignTotals : {}
    campaignTotals.value = {
      battlesFought: numeric(totals.battlesFought),
      battlesWon: numeric(totals.battlesWon),
      siegesWon: numeric(totals.siegesWon),
      troopsLost: numeric(totals.troopsLost),
      enemiesDefeated: numeric(totals.enemiesDefeated),
      goldEarned: numeric(totals.goldEarned),
    }
    kingdomFoundedDay.value = typeof snapshot.kingdomFoundedDay === 'number' && Number.isFinite(snapshot.kingdomFoundedDay)
      ? Math.max(0, snapshot.kingdomFoundedDay) : null
    return true
  }

  return {
    politicalRank, mercenaryFactionId, mercenaryRatePerInfluence, vassalFactionId, influence, enactedPolicies,
    kingdomCultureId, diplomacy, warLedgers, activeArmy, fiefGovernance, pendingFiefElection, activePersuasion,
    spouse, marriedCandidateIds, recruitedClanIds, rebellionsSuppressed, rebellionAlerts, victoryAcknowledged,
    campaignTotals, kingdomFoundedDay, activePolicyModifiers, clanPolicyEffects, victoryStats,
    shouldShowVictoryScroll, dailyTributeNet, joinAsMercenary, swearVassalOath, leaveCurrentKingdom,
    foundPlayerKingdom, votePolicy, openFiefElection, submitFiefVote, assemblePlayerArmy,
    boostActiveArmyCohesion, disbandPlayerArmy, ensureFiefState, queueFiefBuilding, setFiefDailyProject,
    recordWarEvent, declareKingdomWar, estimatePeaceTribute, proposeKingdomPeace,
    startPersuasionForLord, choosePersuasionOption, submitDefectionBarter, cancelPersuasion,
    getAvailableMarriageCandidates, submitMarriageProposal, tickDailyPolitics,
    exportPoliticsSnapshot, hydratePoliticsSnapshot,
  }
}
