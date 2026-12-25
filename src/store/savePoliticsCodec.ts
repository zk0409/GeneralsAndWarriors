// Phase 5 政治存档使用独立的数据契约，避免依赖尚未合并的运行时类型。

export const PHASE5_SAVE_VERSION = '2.5.0' as const

export interface SerializedPoliticsState {
  politicalRank: 'independent' | 'mercenary' | 'vassal' | 'ruler'
  mercenaryFactionId: string | null
  mercenaryRatePerInfluence: number
  vassalFactionId: string | null
  influence: number
  enactedPolicies: string[]
  kingdomCultureId: string | null
  diplomacyTributes: Array<{ payerId: string; receiverId: string; dailyAmount: number; startedDay: number }>
  warLedgers: Record<string, {
    ourCasualties: number
    enemyCasualties: number
    ourCapturedLords: number
    enemyCapturedLords: number
    ourCapturedFiefs: number
    enemyCapturedFiefs: number
  }>
  activeArmy: {
    leaderId: string
    joinedLordIds: string[]
    cohesion: number
    daysAssembled: number
  } | null
  fiefGovernance: Record<string, {
    buildings: Record<string, number>
    dailyProject: string | null
    constructionQueue: Array<{ buildingId: string; targetLevel: number; progressDays: number }>
    loyalty: number
    security: number
    militia: number
    rebellionActive: boolean
  }>
  pendingFiefElection: {
    townId: string
    candidates: Array<{ clanId: string; name: string; nominationScore: number; support: number }>
    status: 'open' | 'resolved'
    winnerClanId: string | null
  } | null
  spouse: {
    id: string
    name: string
    birthClanId: string
    joinedClanId: string
    cultureId: string
    marriedDay: number
    companionId: string
  } | null
  marriedCandidateIds: string[]
  recruitedClanIds: string[]
  rebellionsSuppressed: number
  victoryAcknowledged: boolean
  totalGoldEarned: number
  totalEnemiesDefeated: number
  totalTroopsLost: number
  siegesWon: number
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function nonNegativeCount(value: unknown, fallback = 0): number {
  return Math.max(0, Math.floor(finiteNumber(value, fallback)))
}

function nonNegativeAmount(value: unknown, fallback = 0): number {
  return Math.max(0, finiteNumber(value, fallback))
}

function clamp(value: unknown, fallback: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, finiteNumber(value, fallback)))
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function stringOrDefault(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function deduplicateStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0 || seen.has(item)) continue
    seen.add(item)
    result.push(item)
  }
  return result
}

function hasOwn(record: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function firstDefined(record: JsonRecord, ...keys: string[]): unknown {
  for (const key of keys) {
    if (hasOwn(record, key)) return record[key]
  }
  return undefined
}

function normalizePoliticalRank(value: unknown): SerializedPoliticsState['politicalRank'] {
  return value === 'mercenary' || value === 'vassal' || value === 'ruler' ? value : 'independent'
}

export function createDefaultPoliticsSaveState(): SerializedPoliticsState {
  return {
    politicalRank: 'independent',
    mercenaryFactionId: null,
    mercenaryRatePerInfluence: 1,
    vassalFactionId: null,
    influence: 0,
    enactedPolicies: [],
    kingdomCultureId: null,
    diplomacyTributes: [],
    warLedgers: {},
    activeArmy: null,
    fiefGovernance: {},
    pendingFiefElection: null,
    spouse: null,
    marriedCandidateIds: [],
    recruitedClanIds: [],
    rebellionsSuppressed: 0,
    victoryAcknowledged: false,
    totalGoldEarned: 0,
    totalEnemiesDefeated: 0,
    totalTroopsLost: 0,
    siegesWon: 0,
  }
}

function normalizeTributes(value: unknown): SerializedPoliticsState['diplomacyTributes'] {
  if (!Array.isArray(value)) return []
  const result: SerializedPoliticsState['diplomacyTributes'] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    const payerId = stringOrNull(item.payerId)
    const receiverId = stringOrNull(item.receiverId)
    if (!payerId || !receiverId) continue
    result.push({
      payerId,
      receiverId,
      dailyAmount: nonNegativeAmount(item.dailyAmount),
      startedDay: nonNegativeCount(item.startedDay),
    })
  }
  return result
}

function normalizeWarLedgers(value: unknown): SerializedPoliticsState['warLedgers'] {
  if (!isRecord(value)) return {}
  const result: SerializedPoliticsState['warLedgers'] = {}
  for (const [factionId, rawLedger] of Object.entries(value)) {
    if (factionId.length === 0) continue
    const ledger = isRecord(rawLedger) ? rawLedger : {}
    result[factionId] = {
      ourCasualties: nonNegativeCount(ledger.ourCasualties),
      enemyCasualties: nonNegativeCount(ledger.enemyCasualties),
      ourCapturedLords: nonNegativeCount(ledger.ourCapturedLords),
      enemyCapturedLords: nonNegativeCount(ledger.enemyCapturedLords),
      ourCapturedFiefs: nonNegativeCount(ledger.ourCapturedFiefs),
      enemyCapturedFiefs: nonNegativeCount(ledger.enemyCapturedFiefs),
    }
  }
  return result
}

function normalizeActiveArmy(value: unknown): SerializedPoliticsState['activeArmy'] {
  if (!isRecord(value)) return null
  const leaderId = stringOrNull(value.leaderId)
  if (!leaderId) return null
  return {
    leaderId,
    joinedLordIds: deduplicateStrings(value.joinedLordIds),
    cohesion: clamp(value.cohesion, 100, 0, 100),
    daysAssembled: nonNegativeCount(value.daysAssembled),
  }
}

function normalizeBuildings(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {}
  const result: Record<string, number> = {}
  for (const [buildingId, level] of Object.entries(value)) {
    if (buildingId.length === 0) continue
    result[buildingId] = Math.min(3, Math.max(0, Math.floor(finiteNumber(level, 0))))
  }
  return result
}

function normalizeConstructionQueue(value: unknown): Array<{
  buildingId: string
  targetLevel: number
  progressDays: number
}> {
  if (!Array.isArray(value)) return []
  const result: Array<{ buildingId: string; targetLevel: number; progressDays: number }> = []
  for (const item of value) {
    if (!isRecord(item)) continue
    const buildingId = stringOrNull(item.buildingId)
    if (!buildingId) continue
    result.push({
      buildingId,
      targetLevel: Math.min(3, Math.max(0, Math.floor(finiteNumber(item.targetLevel, 0)))),
      progressDays: nonNegativeCount(item.progressDays),
    })
  }
  return result
}

function normalizeFiefGovernance(value: unknown): SerializedPoliticsState['fiefGovernance'] {
  if (!isRecord(value)) return {}
  const result: SerializedPoliticsState['fiefGovernance'] = {}
  for (const [townId, rawFief] of Object.entries(value)) {
    if (townId.length === 0) continue
    const fief = isRecord(rawFief) ? rawFief : {}
    result[townId] = {
      buildings: normalizeBuildings(fief.buildings),
      dailyProject: stringOrNull(fief.dailyProject),
      constructionQueue: normalizeConstructionQueue(fief.constructionQueue),
      loyalty: clamp(fief.loyalty, 50, 0, 100),
      security: clamp(fief.security, 50, 0, 100),
      militia: nonNegativeCount(fief.militia),
      rebellionActive: fief.rebellionActive === true,
    }
  }
  return result
}

function normalizeFiefElection(value: unknown): SerializedPoliticsState['pendingFiefElection'] {
  if (!isRecord(value)) return null
  const townId = stringOrNull(value.townId)
  if (!townId) return null
  const candidates: Array<{ clanId: string; name: string; nominationScore: number; support: number }> = []
  if (Array.isArray(value.candidates)) {
    for (const item of value.candidates) {
      if (!isRecord(item)) continue
      const clanId = stringOrNull(item.clanId)
      if (!clanId) continue
      candidates.push({
        clanId,
        name: stringOrDefault(item.name),
        nominationScore: nonNegativeAmount(item.nominationScore),
        support: clamp(item.support, 0, 0, 100),
      })
    }
  }
  return {
    townId,
    candidates,
    status: value.status === 'resolved' ? 'resolved' : 'open',
    winnerClanId: stringOrNull(value.winnerClanId),
  }
}

function normalizeSpouse(value: unknown): SerializedPoliticsState['spouse'] {
  if (!isRecord(value)) return null
  return {
    id: stringOrDefault(value.id),
    name: stringOrDefault(value.name),
    birthClanId: stringOrDefault(value.birthClanId),
    joinedClanId: stringOrDefault(value.joinedClanId),
    cultureId: stringOrDefault(value.cultureId),
    marriedDay: nonNegativeCount(value.marriedDay),
    companionId: stringOrDefault(value.companionId),
  }
}

export function normalizePoliticsSaveState(raw: unknown): SerializedPoliticsState {
  const defaults = createDefaultPoliticsSaveState()
  const root = isRecord(raw) ? raw : {}
  // 既支持直接传入 politics，也支持传入包含 politics 的完整存档。
  const source = isRecord(root.politics) ? root.politics : hasOwn(root, 'politics') ? {} : root
  const state = createDefaultPoliticsSaveState()

  state.politicalRank = normalizePoliticalRank(firstDefined(source, 'politicalRank', 'rank'))
  state.mercenaryFactionId = stringOrNull(firstDefined(source, 'mercenaryFactionId', 'mercenaryId'))
  state.mercenaryRatePerInfluence = nonNegativeAmount(
    firstDefined(source, 'mercenaryRatePerInfluence', 'influenceRate', 'mercenaryRate'),
    defaults.mercenaryRatePerInfluence,
  )
  state.vassalFactionId = stringOrNull(firstDefined(source, 'vassalFactionId', 'vassalId'))
  state.influence = nonNegativeAmount(source.influence)
  state.enactedPolicies = deduplicateStrings(firstDefined(source, 'enactedPolicies', 'policies'))
  state.kingdomCultureId = stringOrNull(firstDefined(source, 'kingdomCultureId', 'cultureId'))
  state.diplomacyTributes = normalizeTributes(firstDefined(source, 'diplomacyTributes', 'tributes'))
  state.warLedgers = normalizeWarLedgers(firstDefined(source, 'warLedgers', 'wars'))
  state.activeArmy = normalizeActiveArmy(firstDefined(source, 'activeArmy', 'army'))
  state.fiefGovernance = normalizeFiefGovernance(firstDefined(source, 'fiefGovernance', 'fiefs'))
  state.pendingFiefElection = normalizeFiefElection(firstDefined(source, 'pendingFiefElection', 'fiefElection'))
  state.spouse = normalizeSpouse(source.spouse)
  state.marriedCandidateIds = deduplicateStrings(firstDefined(source, 'marriedCandidateIds', 'marriedCandidates'))
  state.recruitedClanIds = deduplicateStrings(firstDefined(source, 'recruitedClanIds', 'recruitedClans'))
  state.rebellionsSuppressed = nonNegativeCount(firstDefined(source, 'rebellionsSuppressed', 'rebellions'))
  state.victoryAcknowledged = source.victoryAcknowledged === true || source.victory === true
  state.totalGoldEarned = nonNegativeAmount(firstDefined(source, 'totalGoldEarned', 'goldEarned'))
  state.totalEnemiesDefeated = nonNegativeCount(firstDefined(source, 'totalEnemiesDefeated', 'enemiesDefeated'))
  state.totalTroopsLost = nonNegativeCount(firstDefined(source, 'totalTroopsLost', 'troopsLost'))
  state.siegesWon = nonNegativeCount(firstDefined(source, 'siegesWon', 'wonSieges'))
  return state
}

const POLITICS_KEYS: ReadonlyArray<keyof SerializedPoliticsState> = [
  'politicalRank',
  'mercenaryFactionId',
  'mercenaryRatePerInfluence',
  'vassalFactionId',
  'influence',
  'enactedPolicies',
  'kingdomCultureId',
  'diplomacyTributes',
  'warLedgers',
  'activeArmy',
  'fiefGovernance',
  'pendingFiefElection',
  'spouse',
  'marriedCandidateIds',
  'recruitedClanIds',
  'rebellionsSuppressed',
  'victoryAcknowledged',
  'totalGoldEarned',
  'totalEnemiesDefeated',
  'totalTroopsLost',
  'siegesWon',
]

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function validatePoliticsShape(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push('politics must be an object')
    return
  }
  for (const key of POLITICS_KEYS) {
    if (!hasOwn(value, key)) errors.push(`politics.${key} is missing`)
  }
  if (value.politicalRank !== 'independent' && value.politicalRank !== 'mercenary'
    && value.politicalRank !== 'vassal' && value.politicalRank !== 'ruler') {
    errors.push('politics.politicalRank is invalid')
  }
  for (const key of ['mercenaryRatePerInfluence', 'influence', 'rebellionsSuppressed', 'totalGoldEarned',
    'totalEnemiesDefeated', 'totalTroopsLost', 'siegesWon'] as const) {
    if (!isFiniteNonNegative(value[key])) errors.push(`politics.${key} is invalid`)
  }
  for (const key of ['mercenaryFactionId', 'vassalFactionId', 'kingdomCultureId'] as const) {
    if (value[key] !== null && typeof value[key] !== 'string') errors.push(`politics.${key} is invalid`)
  }
  if (value.victoryAcknowledged !== true && value.victoryAcknowledged !== false) {
    errors.push('politics.victoryAcknowledged is invalid')
  }
  for (const key of ['enactedPolicies', 'marriedCandidateIds', 'recruitedClanIds'] as const) {
    if (!Array.isArray(value[key]) || value[key].some((item) => typeof item !== 'string')) {
      errors.push(`politics.${key} is invalid`)
    }
  }

  if (!Array.isArray(value.diplomacyTributes)) {
    errors.push('politics.diplomacyTributes is invalid')
  } else {
    for (const item of value.diplomacyTributes) {
      if (!isRecord(item) || typeof item.payerId !== 'string' || typeof item.receiverId !== 'string'
        || !isFiniteNonNegative(item.dailyAmount) || !isFiniteNonNegative(item.startedDay)) {
        errors.push('politics.diplomacyTributes contains an invalid entry')
        break
      }
    }
  }

  if (!isRecord(value.warLedgers)) {
    errors.push('politics.warLedgers is invalid')
  } else {
    for (const ledger of Object.values(value.warLedgers)) {
      if (!isRecord(ledger) || !['ourCasualties', 'enemyCasualties', 'ourCapturedLords', 'enemyCapturedLords',
        'ourCapturedFiefs', 'enemyCapturedFiefs'].every((key) => isFiniteNonNegative(ledger[key]))) {
        errors.push('politics.warLedgers contains an invalid entry')
        break
      }
    }
  }

  if (value.activeArmy !== null) {
    const army = value.activeArmy
    if (!isRecord(army) || typeof army.leaderId !== 'string' || !Array.isArray(army.joinedLordIds)
      || army.joinedLordIds.some((item) => typeof item !== 'string') || !isFiniteNonNegative(army.cohesion)
      || army.cohesion > 100 || !isFiniteNonNegative(army.daysAssembled)) {
      errors.push('politics.activeArmy is invalid')
    }
  }

  if (!isRecord(value.fiefGovernance)) {
    errors.push('politics.fiefGovernance is invalid')
  } else {
    for (const fief of Object.values(value.fiefGovernance)) {
      if (!isRecord(fief) || !isRecord(fief.buildings) || Object.values(fief.buildings)
        .some((level) => !isFiniteNonNegative(level) || level > 3 || level % 1 !== 0)
        || (fief.dailyProject !== null && typeof fief.dailyProject !== 'string')
        || !Array.isArray(fief.constructionQueue)
        || !isFiniteNonNegative(fief.loyalty) || fief.loyalty > 100
        || !isFiniteNonNegative(fief.security) || fief.security > 100
        || !isFiniteNonNegative(fief.militia)
        || (fief.rebellionActive !== true && fief.rebellionActive !== false)) {
        errors.push('politics.fiefGovernance contains an invalid entry')
        break
      }
      for (const queueItem of fief.constructionQueue) {
        if (!isRecord(queueItem) || typeof queueItem.buildingId !== 'string'
          || !isFiniteNonNegative(queueItem.targetLevel) || queueItem.targetLevel > 3
          || queueItem.targetLevel % 1 !== 0 || !isFiniteNonNegative(queueItem.progressDays)) {
          errors.push('politics.fiefGovernance contains an invalid construction item')
          break
        }
      }
    }
  }

  if (value.pendingFiefElection !== null) {
    const election = value.pendingFiefElection
    if (!isRecord(election) || typeof election.townId !== 'string' || !Array.isArray(election.candidates)
      || (election.status !== 'open' && election.status !== 'resolved')
      || (election.winnerClanId !== null && typeof election.winnerClanId !== 'string')) {
      errors.push('politics.pendingFiefElection is invalid')
    } else {
      for (const candidate of election.candidates) {
        if (!isRecord(candidate) || typeof candidate.clanId !== 'string' || typeof candidate.name !== 'string'
          || !isFiniteNonNegative(candidate.nominationScore) || !isFiniteNonNegative(candidate.support)
          || candidate.support < 0 || candidate.support > 100) {
          errors.push('politics.pendingFiefElection contains an invalid candidate')
          break
        }
      }
    }
  }

  if (value.spouse !== null) {
    const spouse = value.spouse
    if (!isRecord(spouse) || ['id', 'name', 'birthClanId', 'joinedClanId', 'cultureId', 'companionId']
      .some((key) => typeof spouse[key] !== 'string') || !isFiniteNonNegative(spouse.marriedDay)) {
      errors.push('politics.spouse is invalid')
    }
  }
}

function parseVersion(value: unknown): { text: string; major: number; minor: number; patch: number } | null {
  if (typeof value !== 'string' || value.length === 0) return null
  const parts = value.split('.')
  if (parts.length < 1 || parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) return null
  const [majorText, minorText = '0', patchText = '0'] = parts
  const major = Number(majorText)
  const minor = Number(minorText)
  const patch = Number(patchText)
  if (![major, minor, patch].every(Number.isSafeInteger)) return null
  return { text: value, major, minor, patch }
}

function isAtLeastPhase5(version: { major: number; minor: number; patch: number }): boolean {
  if (version.major !== 2) return version.major > 2
  if (version.minor !== 5) return version.minor > 5
  return version.patch >= 0
}

export function validateFullSaveRoundtrip(exportedJson: string): {
  ok: boolean
  version: string | null
  errors: string[]
} {
  const errors: string[] = []
  let parsed: unknown
  try {
    parsed = JSON.parse(exportedJson) as unknown
  } catch {
    return { ok: false, version: null, errors: ['save JSON is invalid'] }
  }
  if (!isRecord(parsed)) return { ok: false, version: null, errors: ['save root must be an object'] }

  const parsedVersion = parseVersion(parsed.version)
  const version = typeof parsed.version === 'string' ? parsed.version : null
  if (!parsedVersion) errors.push('version is missing or invalid')
  if (!isRecord(parsed.hero)) errors.push('hero is missing or invalid')
  if (!isRecord(parsed.world)) errors.push('world is missing or invalid')
  if (!isRecord(parsed.townStates)) errors.push('townStates is missing or invalid')

  if (parsedVersion && isAtLeastPhase5(parsedVersion)) {
    if (!hasOwn(parsed, 'politics')) errors.push('politics is missing')
    else validatePoliticsShape(parsed.politics, errors)
  }
  return { ok: errors.length === 0, version, errors }
}
