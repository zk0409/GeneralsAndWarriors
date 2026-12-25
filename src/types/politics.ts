import type { Companion, CultureId, HeroDevelopment, PoliticalRank, SkillId, TroopStack } from './game'

// 比例修正使用增量：0.12 表示增加 12%，-0.2 表示降低 20%。
export type PolicyId = 'royal_guard' | 'noble_retinues' | 'tribunes_of_the_people' | 'forgiveness_of_debts'
  | 'debasement_of_currency' | 'bailiffs' | 'land_tax' | 'guild_privilege' | 'grazing_rights'
  | 'feudal_inheritance' | 'sacred_majesty' | 'marshals_levy' | 'castle_charters' | 'militia_veterans'
export interface PolicyModifiers {
  rulerPartyCapacity: number
  tier4PartyCapacity: number
  rulerDailyInfluence: number
  vassalDailyInfluence: number
  tier4DailyInfluence: number
  loyaltyDaily: number
  taxRate: number
  securityDaily: number
  maintenanceDaily: number
  prosperityDaily: number
  workshopProfitRate: number
  foodDaily: number
  fiefVoteCostRate: number
  summonCostRate: number
  cohesionDecayRate: number
  constructionSpeedRate: number
  militiaDaily: number
  garrisonWageRate: number
}
export interface PolicyDefinition {
  id: PolicyId
  name: string
  description: string
  influenceCost: number
  effects: Partial<PolicyModifiers>
}
export interface PoliticalClan {
  id: string
  name: string
  tier: number
  influence: number
  relation: number
  fiefIds: readonly string[]
  strength: number
  isRuler?: boolean
  isPlayer?: boolean
  policySupport?: Partial<Record<PolicyId, number>>
}
export interface PoliticalState {
  clanId: string
  clanTier: number
  rank: PoliticalRank
  kingdomId: string | null
  fiefIds: readonly string[]
}
export type PoliticalTransition =
  | { action: 'join_mercenary' | 'swear_vassal'; kingdomId: string }
  | { action: 'leave_kingdom'; keepFiefs: boolean }
  | { action: 'found_kingdom'; kingdomId: string }
export interface PoliticalTransitionResult {
  success: boolean
  reason: string | null
  state: PoliticalState
  returnedFiefIds: string[]
  warWithKingdomId: string | null
}
export interface FiefElection {
  townId: string
  candidates: Array<{ clanId: string; name: string; nominationScore: number; support: number }>
  votes: Array<{ voterClanId: string; candidateClanId: string; influenceSpent: number; weight: number }>
  status: 'open' | 'resolved'
  winnerClanId: string | null
}
export interface FiefVoteResult {
  success: boolean
  reason: string | null
  election: FiefElection
  influenceSpent: number
  remainingInfluence: number
}
export interface PolicyVoteResult {
  policyId: string
  action: 'enact' | 'repeal'
  valid: boolean
  passed: boolean
  reason: string | null
  influenceSpent: number
  remainingInfluence: number
  support: number
  opposition: number
  ballots: Array<{ clanId: string; support: boolean; weight: number }>
}

// 军团领主使用既有兵栈；状态中不保存响应式对象或世界商店引用。
export interface ArmyLord {
  id: string
  troops: readonly TroopStack[]
  relation: number
}
export interface ArmyState {
  leaderId: string
  joinedLords: ArmyLord[]
  cohesion: number
  daysAssembled: number
  status: 'active' | 'dissolved'
}
export interface ArmyActionResult {
  success: boolean
  reason: string | null
  army: ArmyState
  influenceSpent: number
  remainingInfluence: number
}

export type BuildingId = 'walls' | 'granary' | 'marketplace' | 'forum' | 'arena' | 'barracks' | 'workshop_quarter'
export type DailyProjectId = 'festival_games' | 'irrigation' | 'housing' | 'train_militia'
export interface BuildingEffects {
  fortificationLevel: number
  wallDurabilityRate: number
  foodCapacity: number
  foodDaily: number
  taxRate: number
  prosperityDaily: number
  influenceDaily: number
  securityDaily: number
  loyaltyDaily: number
  tournamentProsperity: number
  garrisonWageRate: number
  garrisonCapacity: number
  constructionSpeedRate: number
  militiaDaily: number
}
export interface BuildingDefinition {
  id: BuildingId
  name: string
  description: string
  maxLevel: 3
  costs: [number, number, number]
  buildDays: [number, number, number]
  perLevelEffects: Partial<BuildingEffects>
}
export interface DailyProjectDefinition {
  id: DailyProjectId
  name: string
  description: string
  effects: Partial<BuildingEffects>
}
export interface BuildingsConfiguration {
  buildings: readonly BuildingDefinition[]
  dailyProjects: readonly DailyProjectDefinition[]
}
export interface FiefConstruction {
  buildingId: BuildingId
  targetLevel: number
  progressDays: number
}
export interface FiefGovernanceState {
  townId: string
  settlementType: 'town' | 'castle'
  cultureId: CultureId
  rulerCultureId: CultureId
  governorCultureId: CultureId | null
  ownerClanId: string
  ownerFactionId: string
  prosperity: number
  loyalty: number
  security: number
  baseFoodSurplus: number
  foodSurplus: number
  foodReserve: number
  militia: number
  rebellionRisk: number
  rebellionActive: boolean
  buildings: Partial<Record<BuildingId, number>>
  dailyProject: DailyProjectId | null
  constructionQueue: FiefConstruction[]
}
export interface FiefGovernanceContext {
  policyMods?: Partial<PolicyModifiers>
  rebellionRoll: number
  baseTax?: number
  baseGarrisonWage?: number
  baseGarrisonCapacity?: number
  baseFoodCapacity?: number
  tournamentHeld?: boolean
}
export interface FiefGovernanceResult {
  fief: FiefGovernanceState
  deltas: { prosperity: number; loyalty: number; security: number; foodReserve: number; militia: number }
  completedBuildings: Array<{ buildingId: BuildingId; level: number }>
  dailyTax: number
  dailyMaintenance: number
  dailyInfluence: number
  dailyGarrisonWage: number
  garrisonCapacity: number
  fortificationLevel: number
  wallDurabilityMultiplier: number
  workshopProfitMultiplier: number
  rebellionTriggered: boolean
  rebellion: { townId: string; formerOwnerClanId: string; formerOwnerFactionId: string; rebelFactionId: string; militia: number } | null
}

// 正纳贡为敌方向我方付款，俘虏数分别表示本方关押的敌将数量。
export interface WarLedger {
  ourCasualties: number
  enemyCasualties: number
  ourCapturedLords: number
  enemyCapturedLords: number
  ourCapturedFiefs: number
  enemyCapturedFiefs: number
}
export interface DiplomacyState {
  wars: Array<{ factionA: string; factionB: string; startedDay: number }>
  tributes: Array<{ payerId: string; receiverId: string; dailyAmount: number; startedDay: number }>
}

export type NobleTrait = 'honorable' | 'merciful' | 'generous' | 'calculating' | 'bold' | 'cautious' | 'greedy'
export type PersuasionApproach = 'justice' | 'honor' | 'profit' | 'strategy'
export interface PersuasionOption {
  id: string
  approach: PersuasionApproach
  text: string
  favoredTraits: NobleTrait[]
  opposedTraits: NobleTrait[]
  baseSuccessRate: number
  charmScaling: number
  criticalRate: number
  severeFailureRate: number
}
export interface PersuasionRules {
  maxRounds: number
  targetSuccesses: number
  criticalSuccesses: number
  relationScaling: number
  landlessBonus: number
  traitBonus: number
  loyaltyScaling: number
  minSuccessRate: number
  maxSuccessRate: number
  charmCriticalScaling: number
  baseBarterCost: number
  wealthBarterRate: number
  fiefBarterCost: number
  landlessCostMultiplier: number
  relationCostScaling: number
  promisedFiefDiscount: number
  maxPromiseDiscount: number
}
export interface MarriageCandidate {
  id: string
  name: string
  clanId: string
  clanName: string
  cultureId: CultureId
  gender: 'female' | 'male'
  age: number
  traits: NobleTrait[]
  attributes: HeroDevelopment['attributes']
  skills: Record<SkillId, number>
  coreSkills: SkillId[]
  equipment: Companion['equipment']
  dowryValue: number
  biography: string
  dialogue: { player: string; candidate: string }
}
export interface MarriageRules {
  minimumAge: number
  baseSuccessRate: number
  charmScaling: number
  relationScaling: number
  clanTierScaling: number
  sameCultureBonus: number
  minSuccessRate: number
  maxSuccessRate: number
  relationDowryScaling: number
  minimumDowryMultiplier: number
}
export interface PersuasionConfiguration {
  rules: PersuasionRules
  rounds: ReadonlyArray<{ round: number; options: PersuasionOption[] }>
  marriageRules: MarriageRules
  marriageCandidates: readonly MarriageCandidate[]
}
export interface DefectionTarget {
  clanId: string
  factionId: string
  traits: readonly NobleTrait[]
  wealth: number
  fiefIds: readonly string[]
  isLandless: boolean
  loyaltyToLiege: number
}
export interface PersuasionSession {
  playerFactionId: string
  target: DefectionTarget
  charm: number
  relation: number
  atWar: boolean
  round: number
  successes: number
  status: 'active' | 'barter' | 'failed' | 'joined'
  attempts: Array<{
    round: number
    optionId: string
    outcome: 'success' | 'critical_success' | 'failure' | 'severe_failure'
    successRate: number
    criticalRate: number
    severeFailureRate: number
    gainedSuccesses: number
  }>
}
export interface PersuasionRolls {
  success: number
  critical: number
  penalty: number
}
export interface DefectionOffer {
  gold: number
  availableGold: number
  promisedFiefIds: readonly string[]
  availableFiefIds: readonly string[]
}
export interface DefectionResult {
  success: boolean
  reason: string | null
  session: PersuasionSession
  goldSpent: number
  remainingGold: number
  carriedFiefIds: string[]
  promisedFiefIds: string[]
  fromFactionId: string
  toFactionId: string
}
export interface MarriageProposal {
  heroId: string
  heroAge: number
  heroSpouseId: string | null
  clanId: string
  clanTier: number
  cultureId: CultureId
  charm: number
  relation: number
  offeredDowry: number
  availableGold: number
  marriedCandidateIds: readonly string[]
  day: number
}
export interface SpouseState extends Companion {
  birthClanId: string
  joinedClanId: string
  marriedDay: number
  spouseOf: string
}
export interface MarriageProposalResult {
  accepted: boolean
  reason: string | null
  successRate: number
  requiredDowry: number
  goldSpent: number
  remainingGold: number
  spouse: SpouseState | null
}

// 终局只统计显式传入的战役数据，村庄不重复计入城镇与城堡统一进度。
export interface VictoryStatsInput {
  heroName: string
  clanName: string
  kingdomName: string
  playerFactionId: string
  day: number
  foundedDay: number | null
  settlements: ReadonlyArray<{ id: string; settlementType: 'town' | 'castle' | 'village'; ownerFactionId: string }>
  battlesFought: number
  battlesWon: number
  siegesWon: number
  troopsLost: number
  enemiesDefeated: number
  goldEarned: number
  recruitedClanIds: readonly string[]
  enactedPolicyIds: readonly string[]
  spouseIds: readonly string[]
  rebellionsSuppressed: number
}
export interface VictoryStats {
  victory: boolean
  totalFiefs: number
  controlledFiefs: number
  controlledTowns: number
  controlledCastles: number
  unificationProgress: number
  campaignDays: number
  reignDays: number
  battlesFought: number
  battlesWon: number
  winRate: number
  siegesWon: number
  troopsLost: number
  enemiesDefeated: number
  goldEarned: number
  recruitedClans: number
  enactedPolicies: number
  marriages: number
  rebellionsSuppressed: number
  chronicle: string[]
}
