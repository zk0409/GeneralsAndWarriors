import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { useGameStore } from './useGameStore'
import { useWorldStore } from './useWorldStore'
import { heroDevelopment } from './gameSkills'
import { clanThresholds } from './gameClan'
import companionsJson from '../config/companions.json'
import questsJson from '../config/quests.json'
import type { CustomWeapon, LordAction, PlayerCaravan, VillagerParty, WorldLordEntity } from '../types/overworld'
import factionsJson from '../config/factions.json'
import settlementsJson from '../config/settlements.json'
import troopsJson from '../config/troops.json'
import itemsJson from '../config/items.json'
import workshops from '../config/workshops.json'
import smithing from '../config/smithingParts.json'
import type {
  ClanBanner,
  ClanRoles,
  Companion,
  CultureId,
  ActiveAiSiege,
  ActiveSiegeCamp,
  EquippedHeroState,
  HeroOriginId,
  HeroState,
  KingdomFlagColor,
  KingdomState,
  QuestProgress,
  SaveData,
  SmithingOrder,
  SmithingTemplate,
  PendingSiegeOutcome,
  SiegeEngineSlot,
  SiegeEngineType,
  TournamentState,
  TroopStack,
  WorldFactionId,
} from '../types/game'
import { PHASE5_SAVE_VERSION, normalizePoliticsSaveState, validateFullSaveRoundtrip } from './savePoliticsCodec'
import type { PoliticsSnapshot } from './gamePolitics'

// 旧兵种和四座旧据点在归一化时迁移，玩家、驻军、野怪及任务共用映射。
const legacyTroops: Record<string, string> = {
  militia: 'empire_recruit', shieldman: 'empire_infantry', heavy_inf: 'empire_legionary',
  archer: 'empire_archer', crossbow: 'empire_palatine_archer',
  light_cav: 'empire_horseman', heavy_cav: 'empire_elite_cataphract',
}
const legacyTowns: Record<string, string> = {
  yunjing: 'zeonica', yanmen: 'nevyansk', heifeng: 'thorios', qingxi: 'quyaz',
}
const troopIds = new Set(troopsJson.map((troop) => troop.id))
const factionIds = new Set([...factionsJson.map((faction) => faction.id), 'player'])
const isFactionId = (value: unknown): value is string =>
  typeof value === 'string' && (factionIds.has(value) || value.startsWith('rebel_'))
const cityIds = new Set(settlementsJson.filter((town) => town.settlementType === 'town').map((town) => town.id))
const siegeTownIds = new Set(settlementsJson.filter((town) => town.settlementType !== 'village').map((town) => town.id))
const saveVersion = PHASE5_SAVE_VERSION

// 将旧存档字段映射为政治模块可直接恢复的默认快照。
function createLegacyPoliticsSnapshot(data: SaveData): PoliticsSnapshot {
  const politicalRank = data.kingdom ? 'ruler' : data.politicalRank ?? 'independent'
  const factionId = data.playerFactionId && data.playerFactionId !== 'player' ? data.playerFactionId : null
  const normalized = normalizePoliticsSaveState({
    politicalRank,
    vassalFactionId: politicalRank === 'vassal' ? factionId : null,
    mercenaryFactionId: politicalRank === 'mercenary' ? factionId : null,
  })
  const battlesWon = data.battlesWon ?? 0
  return {
    politicalRank: normalized.politicalRank,
    mercenaryFactionId: normalized.mercenaryFactionId,
    mercenaryRatePerInfluence: 80,
    vassalFactionId: normalized.vassalFactionId,
    influence: normalized.influence,
    enactedPolicies: [],
    kingdomCultureId: data.kingdom ? data.hero.cultureId : null,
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
    campaignTotals: {
      battlesFought: battlesWon,
      battlesWon,
      siegesWon: 0,
      troopsLost: 0,
      enemiesDefeated: 0,
      goldEarned: 0,
    },
    kingdomFoundedDay: data.kingdom?.foundedDay ?? null,
  }
}

// 把运行时政治快照转换为完整存档校验器使用的序列化结构。
function toCodecPoliticsSnapshot(snapshot: PoliticsSnapshot) {
  return {
    politicalRank: snapshot.politicalRank,
    mercenaryFactionId: snapshot.mercenaryFactionId,
    mercenaryRatePerInfluence: snapshot.mercenaryRatePerInfluence,
    vassalFactionId: snapshot.vassalFactionId,
    influence: snapshot.influence,
    enactedPolicies: snapshot.enactedPolicies,
    kingdomCultureId: snapshot.kingdomCultureId,
    diplomacyTributes: snapshot.diplomacy.tributes,
    warLedgers: snapshot.warLedgers,
    activeArmy: snapshot.activeArmy ? {
      leaderId: snapshot.activeArmy.leaderId,
      joinedLordIds: snapshot.activeArmy.joinedLords.map(lord => lord.id),
      cohesion: snapshot.activeArmy.cohesion,
      daysAssembled: snapshot.activeArmy.daysAssembled,
    } : null,
    fiefGovernance: Object.fromEntries(Object.entries(snapshot.fiefGovernance).map(([townId, fief]) => [townId, {
      buildings: fief.buildings,
      dailyProject: fief.dailyProject,
      constructionQueue: fief.constructionQueue,
      loyalty: fief.loyalty,
      security: fief.security,
      militia: fief.militia,
      rebellionActive: fief.rebellionActive,
    }])),
    pendingFiefElection: snapshot.pendingFiefElection,
    spouse: snapshot.spouse ? {
      id: snapshot.spouse.id,
      name: snapshot.spouse.name,
      birthClanId: snapshot.spouse.birthClanId,
      joinedClanId: snapshot.spouse.joinedClanId,
      cultureId: snapshot.spouse.cultureId,
      marriedDay: snapshot.spouse.marriedDay,
      companionId: snapshot.spouse.id,
    } : null,
    marriedCandidateIds: snapshot.marriedCandidateIds,
    recruitedClanIds: snapshot.recruitedClanIds,
    rebellionsSuppressed: snapshot.rebellionsSuppressed,
    victoryAcknowledged: snapshot.victoryAcknowledged,
    totalGoldEarned: snapshot.campaignTotals.goldEarned,
    totalEnemiesDefeated: snapshot.campaignTotals.enemiesDefeated,
    totalTroopsLost: snapshot.campaignTotals.troopsLost,
    siegesWon: snapshot.campaignTotals.siegesWon,
  }
}

export type SaveSlotId = 'auto' | 'slot_1' | 'slot_2' | 'slot_3'

export interface SaveSlotSummary {
  slot: SaveSlotId
  exists: boolean
  timestamp: number | null
  day: number | null
  heroName: string
  originId: HeroOriginId | null
  gold: number | null
  troopCount: number | null
  mapVersion: string | null
}

const SAVE_SLOTS: SaveSlotId[] = ['auto', 'slot_1', 'slot_2', 'slot_3']
const STORAGE_KEYS: Record<SaveSlotId, string> = {
  auto: 'gw_save_auto_v1',
  slot_1: 'gw_save_slot_1_v1',
  slot_2: 'gw_save_slot_2_v1',
  slot_3: 'gw_save_slot_3_v1',
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

// 只接受当前版本支持的三种器械，旧版或损坏值统一按空槽处理。
function normalizeSiegeEngineType(value: unknown): SiegeEngineType | null {
  return value === 'onager' || value === 'trebuchet' || value === 'ballista' ? value : null
}

// 读取固定四个槽位并限制进度、耐久和状态值的范围。
function normalizeSiegeSlots(value: unknown): SiegeEngineSlot[] {
  return Array.from({ length: 4 }, (_, slotIndex) => {
    const saved = Array.isArray(value) && isRecord(value[slotIndex]) ? value[slotIndex] : {}
    const type = normalizeSiegeEngineType(saved.type)
    const validStatus = saved.status === 'building' || saved.status === 'active'
      || saved.status === 'reserved' || saved.status === 'destroyed'
    return {
      slotIndex,
      type,
      status: validStatus ? saved.status as SiegeEngineSlot['status'] : 'building',
      progress: Math.max(0, Math.min(1, finiteNumber(saved.progress, 0))),
      hp: Math.max(0, finiteNumber(saved.hp, 500)),
    }
  })
}

// 迁移围城营地快照，同时兼容旧据点 ID 和缺失字段。
function normalizeActiveSiegeCamp(value: unknown): ActiveSiegeCamp | null {
  if (!isRecord(value) || typeof value.townId !== 'string') return null
  const townId = legacyTowns[value.townId] ?? value.townId
  if (!siegeTownIds.has(townId)) return null
  const factionId = typeof value.attackerFactionId === 'string' && factionIds.has(value.attackerFactionId)
    ? value.attackerFactionId as ActiveSiegeCamp['attackerFactionId'] : 'player'
  const wallHp = (key: string): number => Math.max(0, finiteNumber(value[key], 900))
  return {
    townId,
    attackerFactionId: factionId,
    startedDay: Math.max(1, Math.floor(finiteNumber(value.startedDay, 1))),
    elapsedHours: Math.max(0, finiteNumber(value.elapsedHours, 0)),
    ramProgress: Math.max(0, Math.min(1, finiteNumber(value.ramProgress, 0))),
    leftTowerProgress: Math.max(0, Math.min(1, finiteNumber(value.leftTowerProgress, 0))),
    rightTowerProgress: Math.max(0, Math.min(1, finiteNumber(value.rightTowerProgress, 0))),
    attackerEngines: normalizeSiegeSlots(value.attackerEngines),
    defenderEngines: normalizeSiegeSlots(value.defenderEngines),
    leftWallHp: wallHp('leftWallHp'),
    rightWallHp: wallHp('rightWallHp'),
    leftWallBreached: value.leftWallBreached === true,
    rightWallBreached: value.rightWallBreached === true,
    starving: value.starving === true,
    log: Array.isArray(value.log) ? value.log.filter((entry): entry is string => typeof entry === 'string').slice(-60) : [],
  }
}

// 过滤无效领主、据点和阵营 ID，保留有效 AI 围攻进度。
function normalizeAiSieges(value: unknown): ActiveAiSiege[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.townId !== 'string'
      || typeof entry.attackerLordId !== 'string' || typeof entry.factionId !== 'string') return []
    const townId = legacyTowns[entry.townId] ?? entry.townId
    if (!siegeTownIds.has(townId) || !factionIds.has(entry.factionId)) return []
    return [{
      id: entry.id,
      townId,
      attackerLordId: entry.attackerLordId,
      factionId: entry.factionId as WorldFactionId,
      startDay: Math.max(1, Math.floor(finiteNumber(entry.startDay, 1))),
      progress: Math.max(0, Math.min(1, finiteNumber(entry.progress, 0))),
      defenderFoodDays: Math.max(0, finiteNumber(entry.defenderFoodDays, 5)),
    }]
  })
}

// 只恢复仍指向合法城镇或城堡的待选处置结果。
function normalizePendingSiegeOutcome(value: unknown): PendingSiegeOutcome | null {
  if (!isRecord(value) || typeof value.townId !== 'string' || typeof value.townName !== 'string'
    || typeof value.prevFactionId !== 'string') return null
  const townId = legacyTowns[value.townId] ?? value.townId
  if (!siegeTownIds.has(townId) || !factionIds.has(value.prevFactionId)) return null
  return { townId, townName: value.townName, prevFactionId: value.prevFactionId as WorldFactionId }
}

function cloneStack(stack: TroopStack): TroopStack {
  return {
    troopId: stack.troopId,
    count: stack.count,
    wounded: stack.wounded,
    xpPool: stack.xpPool,
  }
}

function normalizeStacks(value: unknown): TroopStack[] | null {
  if (!Array.isArray(value)) return null
  const stacks: TroopStack[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.troopId !== 'string') return null
    stacks.push({
      troopId: legacyTroops[item.troopId] ?? (troopIds.has(item.troopId) ? item.troopId : 'empire_recruit'),
      count: Math.max(0, Math.floor(finiteNumber(item.count, 0))),
      wounded: Math.max(0, Math.floor(finiteNumber(item.wounded, 0))),
      xpPool: Math.max(0, Math.floor(finiteNumber(item.xpPool, 0))),
    })
  }
  return stacks
}

function isOriginId(value: unknown): value is HeroOriginId {
  return value === 'commander' || value === 'ranger' || value === 'noble'
}

function normalizeHero(value: unknown): HeroState | null {
  if (!isRecord(value) || !isOriginId(value.originId) || typeof value.name !== 'string') return null
  if (!isRecord(value.stats) || !isRecord(value.equipment)) return null
  const equipment = value.equipment
  const equipmentId = (key: string): string | null => (
    typeof equipment[key] === 'string' ? equipment[key] as string : null
  )
  const cultureIds: CultureId[] = ['empire', 'vlandia', 'sturgia', 'khuzait', 'aserai', 'battania']
  const cultureId = cultureIds.includes(value.cultureId as CultureId) ? value.cultureId as CultureId : 'empire'
  const bannerValue = isRecord(value.banner) ? value.banner : {}
  const banner: ClanBanner = {
    bgColor: typeof bannerValue.bgColor === 'string' ? bannerValue.bgColor : '#6B2D5C',
    sigilColor: typeof bannerValue.sigilColor === 'string' ? bannerValue.sigilColor : '#D9A441',
    iconId: typeof bannerValue.iconId === 'string' ? bannerValue.iconId : 'eagle',
  }
  const hero: HeroState = {
    name: value.name,
    originId: value.originId,
    cultureId,
    clanName: typeof value.clanName === 'string' && value.clanName.length > 0 ? value.clanName : `${value.name}家族`,
    banner,
    lifeBackgroundIds: Array.isArray(value.lifeBackgroundIds)
      ? value.lifeBackgroundIds.filter((entry): entry is string => typeof entry === 'string')
      : [],
    level: Math.max(1, Math.floor(finiteNumber(value.level, 1))),
    xp: Math.max(0, Math.floor(finiteNumber(value.xp, 0))),
    statPoints: Math.max(0, Math.floor(finiteNumber(value.statPoints, 0))),
    stats: {
      might: Math.max(0, Math.floor(finiteNumber(value.stats.might, 0))),
      leadership: Math.max(0, Math.floor(finiteNumber(value.stats.leadership, 0))),
      vitality: Math.max(0, Math.floor(finiteNumber(value.stats.vitality, 0))),
    },
    hp: Math.max(0, finiteNumber(value.hp, 100)),
    maxHp: Math.max(1, finiteNumber(value.maxHp, 100)),
    equipment: {
      mainWeaponId: equipmentId('mainWeaponId'),
      rangedWeaponId: equipmentId('rangedWeaponId'),
      offhandShieldId: equipmentId('offhandShieldId'),
      polearmWeaponId: equipmentId('polearmWeaponId'),
      armorId: equipmentId('armorId'),
      horseId: equipmentId('horseId'),
    },
  }
  // 已有技能逐项校验，旧档按原三围、等级、剩余点数及四段人生经历换算。
  const development = heroDevelopment(hero, value)
  return { ...hero, ...development, statPoints: development.attributePoints }
}

function normalizeQuest(value: unknown): QuestProgress | null {
  if (!isRecord(value)) return null
  const active = value.activeBounty
  if (active === null || active === undefined) {
    return { tutorialStep: Math.max(1, Math.floor(finiteNumber(value.tutorialStep, 1))), activeBounty: null }
  }
  if (!isRecord(active) || typeof active.id !== 'string' || typeof active.townId !== 'string') return null
  if (active.type !== 'hunt' && active.type !== 'deliver') return null
  if (typeof active.targetId !== 'string') return null
  return {
    tutorialStep: Math.max(1, Math.floor(finiteNumber(value.tutorialStep, 1))),
    activeBounty: {
      id: active.id,
      townId: legacyTowns[active.townId] ?? active.townId,
      type: active.type,
      targetId: active.type === 'deliver' ? legacyTowns[active.targetId] ?? active.targetId : active.targetId,
      current: Math.max(0, Math.floor(finiteNumber(active.current, 0))),
      required: Math.max(1, Math.floor(finiteNumber(active.required, 1))),
      rewardGold: Math.max(0, Math.floor(finiteNumber(active.rewardGold, 0))),
    },
  }
}

function normalizeKingdom(value: unknown): KingdomState | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value) || typeof value.name !== 'string') return null
  const colors: KingdomFlagColor[] = ['vermilion', 'jade', 'ink', 'gold']
  if (!colors.includes(value.flagColor as KingdomFlagColor)) return null
  const defaults: KingdomState['generals'] = [
    { id: 'liang-hu', name: '梁虎', trait: 'warrior', appointment: null, townId: null },
    { id: 'shen-ce', name: '沈策', trait: 'strategist', appointment: null, townId: null },
    { id: 'gao-shou', name: '高守', trait: 'warden', appointment: null, townId: null },
  ]
  const generals: KingdomState['generals'] = []
  if (value.generals !== undefined && !Array.isArray(value.generals)) return null
  for (const general of (value.generals as unknown[] | undefined) ?? []) {
    if (!isRecord(general) || typeof general.id !== 'string' || typeof general.name !== 'string') continue
    if (general.trait !== 'warrior' && general.trait !== 'strategist' && general.trait !== 'warden') continue
    const appointment = general.appointment === 'governor' || general.appointment === 'companion'
      ? general.appointment
      : null
    generals.push({
      id: general.id,
      name: general.name,
      trait: general.trait,
      appointment,
      townId: typeof general.townId === 'string' ? legacyTowns[general.townId] ?? general.townId : null,
    })
  }
  for (const general of defaults) {
    if (generals.length >= defaults.length) break
    if (!generals.some((entry) => entry.id === general.id)) generals.push(general)
  }
  return {
    name: value.name.slice(0, 4),
    flagColor: value.flagColor as KingdomFlagColor,
    foundedDay: Math.max(1, Math.floor(finiteNumber(value.foundedDay, 1))),
    ...(value.coronationHeld === true ? { coronationHeld: true } : {}),
    generals,
  }
}

// 只接受完整的三轮对阵，赔率和累计彩金均由已结束轮次重建。
function normalizeTournament(value: unknown): TournamentState | null {
  if (!isRecord(value) || typeof value.townId !== 'string' || !cityIds.has(value.townId)
    || !Array.isArray(value.rounds) || value.rounds.length !== 3 || typeof value.prizeItemId !== 'string'
    || !itemsJson.some((item) => item.id === value.prizeItemId)) return null
  const rounds: TournamentState['rounds'] = []
  for (const [index, entry] of value.rounds.entries()) {
    if (!isRecord(entry) || !Array.isArray(entry.opponents) || typeof entry.weaponId !== 'string') return null
    rounds.push({
      format: (['melee', '2v2', '1v1'] as const)[index]!, odds: [2.2, 1.8, 1.5][index]!,
      opponents: entry.opponents.filter((name): name is string => typeof name === 'string'),
      ally: typeof entry.ally === 'string' ? entry.ally : null, weaponId: entry.weaponId,
      bet: Math.min(200, Math.max(0, Math.floor(finiteNumber(entry.bet, 0)))),
    })
  }
  const round = Math.min(3, Math.max(1, Math.floor(finiteNumber(value.round, 1))))
  const status = value.status === 'champion' || value.status === 'eliminated' ? value.status : 'active'
  const settled = status === 'champion' ? 3 : status === 'eliminated' ? 0 : round - 1
  return {
    townId: value.townId, round, rounds, status, prizeItemId: value.prizeItemId,
    prizeGold: Math.max(0, Math.floor(finiteNumber(value.prizeGold, 500))),
    pendingPayout: rounds.slice(0, settled).reduce((sum, row) => sum + Math.round(row.bet * row.odds), 0),
  }
}

// 新增记录逐条校验，单条损坏不影响旧存档的其余战役状态。
function normalizeCampaignSystems(value: JsonRecord) {
  const records = (list: unknown): JsonRecord[] => Array.isArray(list) ? list.filter(isRecord) : []
  const count = (amount: unknown, fallback = 0) => Math.max(0, Math.floor(finiteNumber(amount, fallback)))
  const validTemplate = (type: unknown): type is SmithingTemplate => type === 'one_handed' || type === 'two_handed' || type === 'polearm'
  const prisoners: NonNullable<SaveData['prisoners']> = []
  for (const entry of records(value.prisoners)) {
    if (typeof entry.troopId !== 'string' || !count(entry.count)) continue
    const troopId = legacyTroops[entry.troopId] ?? entry.troopId
    if (troopIds.has(troopId)) prisoners.push({ troopId, count: count(entry.count), conformity: Math.min(100, count(entry.conformity)) })
  }
  // 保留处决的时间顺序，依据领主配置剔除无效或重复 ID。
  const executedLordIds = Array.isArray(value.executedLordIds) ? [...new Set(value.executedLordIds
    .filter((id): id is string => factionsJson.some((faction) => faction.lords.some((lord) => lord.id === id))))] : []
  const capturedLords: NonNullable<SaveData['capturedLords']> = []
  for (const entry of records(value.capturedLords)) {
    const faction = factionsJson.find((faction) => faction.lords.some((lord) => lord.id === entry.lordId))
    const lord = faction?.lords.find((lord) => lord.id === entry.lordId)
    if (!faction || !lord || executedLordIds.includes(lord.id) || capturedLords.some((other) => other.lordId === lord.id)) continue
    const dungeon = settlementsJson.find((town) => town.id === entry.dungeonTownId && town.settlementType !== 'village')
    capturedLords.push({
      lordId: lord.id, name: lord.name, factionId: faction.id as WorldFactionId, clanName: lord.clanName,
      status: entry.status === 'dungeon' ? 'dungeon' : 'party', dungeonTownId: dungeon?.id ?? null,
      capturedDay: Math.max(1, count(entry.capturedDay)), ransomValue: Math.max(800, Math.min(2500, count(entry.ransomValue))),
    })
  }
  const lordRelations = Object.fromEntries(Object.entries(isRecord(value.lordRelations) ? value.lordRelations : {})
    .map(([id, score]) => [id, Math.min(100, Math.max(-100, finiteNumber(score, 0)))]))
  const tournamentLeaderboard = records(value.tournamentLeaderboard).flatMap((entry) =>
    typeof entry.id === 'string' && typeof entry.name === 'string' ? [{ id: entry.id, name: entry.name, wins: count(entry.wins) }] : [])

  const ownedWorkshops: NonNullable<SaveData['ownedWorkshops']> = []
  for (const entry of records(value.ownedWorkshops)) {
    if (typeof entry.id !== 'string' || typeof entry.townId !== 'string' || !cityIds.has(entry.townId)
      || typeof entry.type !== 'string' || !workshops.some((config) => config.id === entry.type)) continue
    ownedWorkshops.push({ id: entry.id, townId: entry.townId, type: entry.type, lastDailyProfit: count(entry.lastDailyProfit) })
  }
  const playerCaravans: PlayerCaravan[] = []
  for (const caravan of records(value.playerCaravans)) {
    const origin = settlementsJson.find((town) => town.id === caravan.originId && town.settlementType === 'town')
    if (!origin || typeof caravan.id !== 'string' || typeof caravan.leaderName !== 'string' || !count(caravan.guards)
      || typeof caravan.destinationId !== 'string' || !cityIds.has(caravan.destinationId)) continue
    const cargo = caravan.cargo
    playerCaravans.push({
      id: caravan.id, name: `${caravan.leaderName}的商队`, leaderName: caravan.leaderName, guards: count(caravan.guards),
      x: finiteNumber(caravan.x, origin.x), z: finiteNumber(caravan.z, origin.z), originId: origin.id, destinationId: caravan.destinationId,
      cargo: isRecord(cargo) && typeof cargo.itemId === 'string' && count(cargo.quantity)
        && itemsJson.some((item) => item.id === cargo.itemId && item.category === 'trade')
        ? { itemId: cargo.itemId, quantity: count(cargo.quantity), unitCost: count(cargo.unitCost) } : null,
      lastDailyProfit: count(caravan.lastDailyProfit), totalProfit: count(caravan.totalProfit),
      pendingProfit: finiteNumber(caravan.pendingProfit, 0), lastTravelDay: count(caravan.lastTravelDay), lastAttackDay: count(caravan.lastAttackDay),
    })
  }
  const caravanReports = Array.isArray(value.caravanReports)
    ? value.caravanReports.filter((text): text is string => typeof text === 'string').slice(0, 20) : []

  const customWeapons: Record<string, CustomWeapon> = {}
  for (const [id, weapon] of Object.entries(isRecord(value.customWeapons) ? value.customWeapons : {})) {
    if (!/^custom_wpn_\d+$/.test(id) || !isRecord(weapon) || typeof weapon.name !== 'string' || !validTemplate(weapon.templateType)) continue
    const { bladeId, guardId, gripId, pommelId } = weapon
    if (typeof bladeId !== 'string' || typeof guardId !== 'string' || typeof gripId !== 'string' || typeof pommelId !== 'string') continue
    customWeapons[id] = {
      id, name: weapon.name, customName: weapon.name, templateType: weapon.templateType, category: 'weapon',
      weaponType: weapon.templateType === 'polearm' ? 'spear' : 'dao', atk: count(weapon.atk), basePrice: count(weapon.basePrice),
      description: typeof weapon.description === 'string' ? weapon.description : '',
      bladeId, guardId, gripId, pommelId, sizeScale: finiteNumber(weapon.sizeScale, 1),
    }
  }
  const unlockedSmithingParts = Array.isArray(value.unlockedSmithingParts)
    ? value.unlockedSmithingParts.filter((id): id is string => smithing.parts.some((part) => part.id === id)) : []
  const smithingOrders: Record<string, SmithingOrder[]> = {}
  for (const [townId, orders] of Object.entries(isRecord(value.smithingOrders) ? value.smithingOrders : {})) {
    if (!cityIds.has(townId)) continue
    smithingOrders[townId] = []
    for (const order of records(orders)) {
      if (typeof order.id !== 'string' || !validTemplate(order.templateType)) continue
      smithingOrders[townId].push({ id: order.id, templateType: order.templateType, completed: order.completed === true,
        minAttack: count(order.minAttack), rewardGold: count(order.rewardGold), rewardRenown: count(order.rewardRenown), expiresDay: count(order.expiresDay) })
    }
  }
  // 身份和专长来自具名名册，装备按六个真实栏位恢复，允许使用本档自铸武器。
  const companions: Companion[] = []
  const dismissedEquipment: Record<string, Companion['equipment']> = {}
  const clanRoles: ClanRoles = { quartermasterId: 'hero', scoutId: 'hero', surgeonId: 'hero', engineerId: 'hero' }
  const members = records(value.companions)
  for (const config of companionsJson as Companion[]) {
    const saved = members.find(entry => entry.id === config.id)
    const gear = saved?.equipment ?? (isRecord(value.dismissedEquipment) ? value.dismissedEquipment[config.id] : undefined)
    if (!saved && !isRecord(gear)) continue
    const equipment = { ...config.equipment }
    if (isRecord(gear)) for (const slot of Object.keys(equipment) as Array<keyof typeof equipment>) {
      const item = gear[slot]
      equipment[slot] = typeof item === 'string' && (itemsJson.some(i => i.id === item) || Object.hasOwn(customWeapons, item)) ? item : null
    }
    if (!saved) dismissedEquipment[config.id] = equipment
    else companions.push({ ...config, equipment,
      townId: typeof saved.townId === 'string' && cityIds.has(saved.townId) ? saved.townId : config.townId,
      governorTownId: typeof saved.governorTownId === 'string' ? saved.governorTownId : null })
  }
  if (isRecord(value.clanRoles)) for (const role of Object.keys(clanRoles) as Array<keyof ClanRoles>) {
    const id = value.clanRoles[role]
    if (typeof id === 'string' && companions.some(c => c.id === id)) clanRoles[role] = id
  }
  const clanParties: NonNullable<SaveData['clanParties']> = []
  for (const group of records(value.clanParties)) {
    const member = companions.find(c => c.id === group.leaderId), troops = normalizeStacks(group.troops)
    if (!member || !troops || clanParties.some(g => g.leaderId === group.leaderId)) continue
    clanParties.push({ id: `clan_${member.id}`, leaderId: member.id, name: `${member.name}的部队`, troops,
      x: finiteNumber(group.x, 175), z: finiteNumber(group.z, 174),
      stance: group.stance === 'aggressive' || group.stance === 'defensive' ? group.stance : 'balanced',
      targetId: typeof group.targetId === 'string' ? group.targetId : undefined,
      action: group.action === 'attack_lord' || group.action === 'defend' || group.action === 'hunt_bandits' ? group.action : 'patrol' })
  }
  const tradeCosts: NonNullable<SaveData['tradeCosts']> = {}
  for (const [id, row] of Object.entries(isRecord(value.tradeCosts) ? value.tradeCosts : {})) {
    if (!isRecord(row) || !count(row.quantity) || !itemsJson.some(i => i.id === id && i.category === 'trade')) continue
    tradeCosts[id] = { quantity: count(row.quantity), cost: Math.max(0, finiteNumber(row.cost, 0)) }
  }
  // 旧档没有要人表时保留缺省状态，世界商店据此分摊原有兵源库存。
  const notables: NonNullable<SaveData['notables']> = {}
  for (const [townId, people] of Object.entries(isRecord(value.notables) ? value.notables : {})) {
    if (!settlementsJson.some(town => town.id === townId)) continue
    notables[townId] = records(people).flatMap(person => {
      if (typeof person.id !== 'string' || typeof person.name !== 'string' || typeof person.occupation !== 'string') return []
      return [{ id: person.id, name: person.name, occupation: person.occupation, townId, influence: count(person.influence),
        relation: Math.max(-100, Math.min(100, finiteNumber(person.relation, 0))),
        slots: records(person.slots).slice(0, 4).map((slot, index) => ({ troopId: String(slot.troopId),
          stock: count(slot.stock), requiredRelation: [-100, -100, 15, 40][index]! })) }]
    })
  }
  // 只保留有效模板与据点间的委托，实体按稳定任务编号关联，读档不重新派发追兵。
  const activeQuests: NonNullable<SaveData['activeQuests']> = []
  const questCooldowns: Record<string, number> = {}
  for (const [id, until] of Object.entries(isRecord(value.questCooldowns) ? value.questCooldowns : {})) {
    if (count(until) > count(value.day)) questCooldowns[id] = count(until)
  }
  for (const q of records(value.activeQuests)) {
    const template = questsJson.sandbox.find(row => row.type === q.type)
    const origin = settlementsJson.find(t => t.id === q.townId), target = settlementsJson.find(t => t.id === q.targetTownId)
    if (!template || !origin || !target || typeof q.id !== 'string' || typeof q.giverId !== 'string'
      || activeQuests.some(row => row.id === q.id || row.giverId === q.giverId)) continue
    const goods = template.goods?.find(entry => entry.itemId === q.itemId)
    if (q.type === 'deliver_goods' && !goods) continue
    activeQuests.push({ id: q.id, name: typeof q.name === 'string' ? q.name : template.name, description: template.description,
      type: template.type as typeof activeQuests[number]['type'], giverId: q.giverId, townId: origin.id, targetTownId: target.id,
      targetId: typeof q.targetId === 'string' ? q.targetId : undefined, itemId: goods?.itemId, required: goods?.required ?? 1,
      durationDays: template.durationDays, expiresDay: count(q.expiresDay), rewardGold: count(q.rewardGold),
      rewardRenown: template.rewardRenown, rewardRelation: template.rewardRelation })
    if (activeQuests.length >= 3) break
  }
  const banditHideouts: NonNullable<SaveData['banditHideouts']> = []
  for (const camp of records(value.banditHideouts)) {
    const town = settlementsJson.find(t => t.id === camp.townId && t.settlementType === 'town')
    const troops = normalizeStacks(camp.troops)
    if (!town || !troops?.length || camp.id !== `hideout_${town.id}` || typeof camp.name !== 'string') continue
    banditHideouts.push({ id: `hideout_${town.id}`, name: camp.name, townId: town.id, troops, discovered: camp.discovered === true,
      x: finiteNumber(camp.x, town.x), z: finiteNumber(camp.z, town.z), respawnDay: count(camp.respawnDay) })
  }
  const questCaravans: NonNullable<SaveData['questCaravans']> = []
  for (const caravan of records(value.questCaravans)) {
    const quest = activeQuests.find(q => q.type === 'escort_caravan' && q.id === caravan.questId && q.targetId === caravan.id)
    if (!quest || typeof caravan.id !== 'string' || typeof caravan.name !== 'string') continue
    questCaravans.push({ id: caravan.id, name: caravan.name, questId: quest.id, destinationId: quest.targetTownId,
      guards: count(caravan.guards), attackProgress: Math.max(0, finiteNumber(caravan.attackProgress, 0)), ambushed: caravan.ambushed === true,
      x: finiteNumber(caravan.x, 175), z: finiteNumber(caravan.z, 174) })
  }
  return {
    activeQuests, questCooldowns, banditHideouts, questCaravans,
    companions, clanRoles, clanParties, dismissedEquipment, tradeCosts, notables: isRecord(value.notables) ? notables : undefined,
    prisoners, capturedLords, executedLordIds, honor: finiteNumber(value.honor, 0), lordRelations,
    // 旧档尚未记录释放领主得到的魅力历练。
    charmXp: count(value.charmXp),
    tournamentState: normalizeTournament(value.tournamentState), tournamentLeaderboard,
    ownedWorkshops, playerCaravans, caravanReports, customWeapons, smithingOrders, unlockedSmithingParts,
    smithingStamina: Math.min(100, Math.max(0, finiteNumber(value.smithingStamina, 100))),
  }
}

function normalizeSaveData(value: unknown): SaveData | null {
  if (!isRecord(value)) return null
  const hero = normalizeHero(value.hero)
  const party = normalizeStacks(value.party)
  const quests = normalizeQuest(value.quests)
  const kingdom = normalizeKingdom(value.kingdom)
  if (!hero || !party || !quests || !Array.isArray(value.inventory)) return null
  if (!isRecord(value.playerMapPos)) return null

  const inventory: SaveData['inventory'] = []
  for (const item of value.inventory) {
    if (!isRecord(item) || typeof item.itemId !== 'string') return null
    inventory.push({
      itemId: item.itemId,
      quantity: Math.max(0, Math.floor(finiteNumber(item.quantity, 0))),
    })
  }

  const townStates: SaveData['townStates'] = {}
  if (value.townStates !== undefined && !isRecord(value.townStates)) return null
  for (const [townId, state] of Object.entries((value.townStates as JsonRecord | undefined) ?? {})) {
    if (!isRecord(state)) continue
    const id = legacyTowns[townId] ?? townId
    const town = settlementsJson.find((entry) => entry.id === id)
    if (!town) continue
    const recruitIds = Array.isArray(state.availableRecruits) ? state.availableRecruits : town.recruitIds
    townStates[id] = {
      lastRefreshDay: Math.floor(finiteNumber(state.lastRefreshDay, 1)),
      availableRecruits: recruitIds.filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => legacyTroops[entry] ?? entry).filter((entry) => troopIds.has(entry)),
      ownerId: state.ownerId === 'player' || state.ownerId === 'enemy' || state.ownerId === 'neutral'
        ? state.ownerId
        : undefined,
      ownerFactionId: isFactionId(state.ownerFactionId) ? state.ownerFactionId as WorldFactionId
        : state.ownerId === 'player' ? 'player' : town.ownerFactionId as WorldFactionId,
      raidedUntilDay: Math.max(0, Math.floor(finiteNumber(state.raidedUntilDay, 0))),
      lastVillagerDay: Math.max(0, Math.floor(finiteNumber(state.lastVillagerDay, 0))),
      hasTournament: typeof state.hasTournament === 'boolean' ? state.hasTournament : undefined,
      wallLevel: Math.max(0, Math.floor(finiteNumber(state.wallLevel, town.level ?? 1))),
      loyalty: Math.max(0, Math.min(100, finiteNumber(state.loyalty, 60))),
      siegeFoodReserve: Math.max(0, finiteNumber(state.siegeFoodReserve, 0)),
      marketStock: isRecord(state.marketStock)
        ? Object.fromEntries(Object.entries(state.marketStock)
          .filter(([, quantity]) => typeof quantity === 'number' && Number.isFinite(quantity))
          .map(([itemId, quantity]) => [itemId, Math.max(0, Math.floor(quantity as number))]))
        : {},
      recruitStock: isRecord(state.recruitStock)
        ? Object.fromEntries(Object.entries(state.recruitStock).map(([troopId, count]) => [
          legacyTroops[troopId] ?? troopId, Math.max(0, Math.floor(finiteNumber(count, 0))),
        ])) : undefined,
      diplomacyStatus: state.diplomacyStatus === 'war' || state.diplomacyStatus === 'vassal' || state.diplomacyStatus === 'neutral'
        ? state.diplomacyStatus
        : undefined,
      prosperity: Math.min(100, Math.max(0, finiteNumber(state.prosperity, 50))),
      treasury: Math.max(0, Math.floor(finiteNumber(state.treasury, 0))),
      foodReserve: Math.max(0, Math.floor(finiteNumber(state.foodReserve, 0))),
      garrison: normalizeStacks(state.garrison) ?? [],
    }
  }

  const worldEnemies: SaveData['worldEnemies'] = []
  if (value.worldEnemies !== undefined && !Array.isArray(value.worldEnemies)) return null
  for (const enemy of (value.worldEnemies as unknown[] | undefined) ?? []) {
    if (!isRecord(enemy) || typeof enemy.id !== 'string' || typeof enemy.templateId !== 'string') return null
    const troops = normalizeStacks(enemy.troops)
    if (!troops) return null
    // 敌军来源、击败状态与冷却日必须往返保存，首领才不会在读档后复活。
    worldEnemies.push({
      id: enemy.id,
      templateId: enemy.templateId,
      x: finiteNumber(enemy.x, 0),
      z: finiteNumber(enemy.z, 0),
      troops,
      questId: typeof enemy.questId === 'string' ? enemy.questId : undefined,
      spotted: enemy.spotted === true,
      ...(typeof enemy.spawnZoneId === 'string' ? { spawnZoneId: enemy.spawnZoneId } : {}),
      ...(enemy.defeated === true ? { defeated: true } : {}),
      ...(typeof enemy.defeatedDay === 'number' && Number.isFinite(enemy.defeatedDay)
        ? { defeatedDay: Math.max(1, Math.floor(enemy.defeatedDay)) }
        : {}),
    })
  }

  // 世界生态逐字段校验，旧存档缺少这些数组时由世界商店生成默认实体。
  const worldLords: WorldLordEntity[] = []
  const actions: LordAction[] = ['patrol', 'recruit', 'hunt_bandits', 'attack_lord', 'raid_village', 'resting']
  for (const lord of Array.isArray(value.worldLords) ? value.worldLords : []) {
    if (!isRecord(lord) || typeof lord.id !== 'string') continue
    const faction = factionsJson.find((entry) => entry.lords.some((config) => config.id === lord.id))
    const config = faction?.lords.find((entry) => entry.id === lord.id)
    const troops = normalizeStacks(lord.troops)
    if ((!faction || !config) && !isFactionId(lord.factionId)) continue
    if (!troops) continue
    worldLords.push({
      id: lord.id,
      name: config?.name ?? (typeof lord.name === 'string' ? lord.name : lord.id),
      clanName: config?.clanName ?? (typeof lord.clanName === 'string' ? lord.clanName : '叛军家族'),
      factionId: (isFactionId(lord.factionId) ? lord.factionId : faction?.id) as WorldFactionId, troops,
      x: finiteNumber(lord.x, 175), z: finiteNumber(lord.z, 178),
      action: actions.includes(lord.action as LordAction) ? lord.action as LordAction : 'patrol',
      targetId: typeof lord.targetId === 'string' ? lord.targetId : undefined,
      recoveryUntilDay: Math.max(0, Math.floor(finiteNumber(lord.recoveryUntilDay, 0))),
      actionProgress: Math.max(0, finiteNumber(lord.actionProgress, 0)),
    })
  }
  const villagerParties: VillagerParty[] = []
  for (const party of Array.isArray(value.villagerParties) ? value.villagerParties : []) {
    if (!isRecord(party) || typeof party.id !== 'string' || typeof party.villageId !== 'string'
      || typeof party.destinationId !== 'string' || !isRecord(party.cargo) || typeof party.cargo.itemId !== 'string') continue
    const village = settlementsJson.find((town) => town.id === party.villageId && town.settlementType === 'village')
    if (!village) continue
    villagerParties.push({
      id: party.id, name: `${village.name}村民`, villageId: party.villageId, destinationId: party.destinationId,
      factionId: (townStates[party.villageId]?.ownerFactionId ?? village.ownerFactionId) as WorldFactionId,
      x: finiteNumber(party.x, village.x), z: finiteNumber(party.z, village.z), returning: party.returning === true,
      cargo: { itemId: party.cargo.itemId, quantity: Math.max(0, Math.floor(finiteNumber(party.cargo.quantity, 0))) },
    })
  }
  const factionWars: Record<string, string[]> = {}
  if (isRecord(value.factionWars)) {
    for (const [id, wars] of Object.entries(value.factionWars)) {
      if (!isFactionId(id) || !Array.isArray(wars)) continue
      factionWars[id] = wars.filter((entry): entry is string => isFactionId(entry) && entry !== id)
    }
  }

  // 家族等级以累计声望为准，旧版已建国的角色即使未达新门槛也保留君主身份。
  const renown = Math.max(0, Math.floor(finiteNumber(value.renown, finiteNumber(value.battlesWon, 0) * 10)))
  return {
    version: saveVersion,
    ...normalizeCampaignSystems(value),
    mapVersion: typeof value.mapVersion === 'string' ? value.mapVersion : '',
    timestamp: Math.max(0, Math.floor(finiteNumber(value.timestamp, Date.now()))),
    day: Math.max(1, Math.floor(finiteNumber(value.day, 1))),
    timeOfDay: Math.min(23.999, Math.max(0, finiteNumber(value.timeOfDay, 8))),
    gold: Math.max(0, Math.floor(finiteNumber(value.gold, 0))),
    food: Math.max(0, Math.floor(finiteNumber(value.food, 0))),
    morale: Math.min(100, Math.max(0, finiteNumber(value.morale, 100))),
    hero,
    party,
    inventory,
    quests,
    playerMapPos: {
      x: finiteNumber(value.playerMapPos.x, 42),
      z: finiteNumber(value.playerMapPos.z, 44),
    },
    battlesWon: Math.max(0, Math.floor(finiteNumber(value.battlesWon, quests.tutorialStep >= 3 ? 1 : 0))),
    renown, clanTier: clanThresholds.filter(threshold => threshold <= renown).length - 1,
    politicalRank: kingdom ? 'ruler' : value.politicalRank === 'vassal' || value.politicalRank === 'mercenary'
      ? value.politicalRank : 'independent',
    kingdom,
    politics: isRecord(value.politics) ? value.politics as unknown as PoliticsSnapshot : undefined,
    townStates,
    worldEnemies,
    worldLords,
    villagerParties,
    factionWars,
    playerFactionId: isFactionId(value.playerFactionId)
      ? value.playerFactionId as WorldFactionId : null,
    lastDiplomacyDay: Math.max(1, Math.floor(finiteNumber(value.lastDiplomacyDay, finiteNumber(value.day, 1)))),
    activeSiegeCamp: normalizeActiveSiegeCamp(value.activeSiegeCamp),
    activeAiSieges: normalizeAiSieges(value.activeAiSieges),
    pendingSiegeOutcome: normalizePendingSiegeOutcome(value.pendingSiegeOutcome),
  }
}

function cloneHero(hero: HeroState): EquippedHeroState {
  return {
    ...hero,
    ...heroDevelopment(hero, hero),
    banner: { ...hero.banner },
    lifeBackgroundIds: [...(hero.lifeBackgroundIds ?? [])],
    stats: { ...hero.stats },
    equipment: { offhandShieldId: null, polearmWeaponId: null, ...hero.equipment },
  }
}

function cloneQuest(quests: QuestProgress): QuestProgress {
  return {
    tutorialStep: quests.tutorialStep,
    activeBounty: quests.activeBounty ? { ...quests.activeBounty } : null,
  }
}

export const useSaveStore = defineStore('save', () => {
  const game = useGameStore()
  const world = useWorldStore()
  const storageVersion = ref(0)

  function collectCurrentSaveData(): SaveData & { charmXp: number } {
    return {
      version: saveVersion,
      mapVersion: world.worldConfig.mapVersion,
      timestamp: Date.now(),
      day: game.day,
      timeOfDay: game.timeOfDay,
      gold: game.gold,
      food: game.food,
      morale: game.morale,
      hero: cloneHero(game.hero),
      party: game.party.map(cloneStack),
      inventory: game.inventory.map((item) => ({ ...item })),
      quests: cloneQuest(game.quests),
      playerMapPos: { ...game.playerMapPos },
      battlesWon: game.battlesWon,
      renown: game.renown,
      // 同伴装备、分队兵栈与任务地图实体均需独立快照，避免保存后继续被运行态修改。
      clanTier: game.clanTier, politicalRank: game.politicalRank, clanRoles: { ...game.clanRoles },
      companions: game.companions.map(c => ({ ...c, equipment: { ...c.equipment }, attributes: { ...c.attributes },
        skills: { ...c.skills }, perks: [...c.perks] })),
      dismissedEquipment: Object.fromEntries(Object.entries(game.dismissedEquipment).map(([id, slots]) => [id, { ...slots }])),
      clanParties: game.clanParties.map(group => ({ ...group, troops: group.troops.map(cloneStack) })),
      notables: Object.fromEntries(Object.entries(world.notables).map(([townId, people]) => [townId,
        people.map(person => ({ ...person, slots: person.slots.map(slot => ({ ...slot })) }))])),
      activeQuests: game.activeQuests.map(quest => ({ ...quest })), questCooldowns: { ...game.questCooldowns },
      banditHideouts: world.banditHideouts.map(camp => ({ ...camp, troops: camp.troops.map(cloneStack) })),
      questCaravans: world.questCaravans.map(caravan => ({ ...caravan })),
      tradeCosts: Object.fromEntries(Object.entries(game.tradeCosts).map(([id, row]) => [id, { ...row }])),
      // 深拷贝嵌套的赛程、订单和商队货物，存档快照不再跟随运行时变化。
      prisoners: game.prisoners.map((entry) => ({ ...entry })),
      capturedLords: game.capturedLords.map((entry) => ({ ...entry })),
      executedLordIds: [...world.executedLordIds],
      honor: game.honor,
      charmXp: game.charmXp,
      lordRelations: { ...game.lordRelations },
      tournamentState: game.tournamentState ? {
        ...game.tournamentState,
        rounds: game.tournamentState.rounds.map((round) => ({ ...round, opponents: [...round.opponents] })),
      } : null,
      tournamentLeaderboard: game.tournamentLeaderboard.map((entry) => ({ ...entry })),
      ownedWorkshops: game.ownedWorkshops.map((entry) => ({ ...entry })),
      playerCaravans: world.playerCaravans.map((entry) => ({ ...entry, cargo: entry.cargo ? { ...entry.cargo } : null })),
      caravanReports: [...world.caravanReports],
      smithingStamina: game.smithingStamina,
      unlockedSmithingParts: [...game.unlockedSmithingParts],
      customWeapons: Object.fromEntries(Object.entries(game.customWeapons).map(([id, item]) => [id, { ...item }])),
      smithingOrders: Object.fromEntries(Object.entries(game.smithingOrders).map(([id, orders]) => [id, orders.map((order) => ({ ...order }))])),
      kingdom: game.kingdom ? {
        ...game.kingdom,
        generals: game.kingdom.generals.map((general) => ({ ...general })),
      } : null,
      politics: game.exportPoliticsSnapshot(),
      townStates: Object.fromEntries(
        Object.entries(world.townStates).map(([townId, state]) => [
          townId,
          {
            lastRefreshDay: state.lastRefreshDay,
            availableRecruits: [...state.availableRecruits],
            ownerId: state.ownerId,
            diplomacyStatus: state.diplomacyStatus,
            prosperity: state.prosperity,
            treasury: state.treasury,
            foodReserve: state.foodReserve,
            garrison: state.garrison.map(cloneStack),
            ownerFactionId: state.ownerFactionId,
            raidedUntilDay: state.raidedUntilDay,
            lastVillagerDay: state.lastVillagerDay,
            marketStock: { ...state.marketStock },
            hasTournament: state.hasTournament,
            recruitStock: { ...state.recruitStock },
            wallLevel: state.wallLevel,
            loyalty: state.loyalty,
            siegeFoodReserve: state.siegeFoodReserve,
          },
        ]),
      ),
      activeSiegeCamp: game.activeSiegeCamp ? {
        ...game.activeSiegeCamp,
        attackerEngines: game.activeSiegeCamp.attackerEngines.map((slot) => ({ ...slot })),
        defenderEngines: game.activeSiegeCamp.defenderEngines.map((slot) => ({ ...slot })),
        log: [...game.activeSiegeCamp.log],
      } : null,
      activeAiSieges: world.activeAiSieges.map((siege) => ({ ...siege })),
      pendingSiegeOutcome: game.pendingSiegeOutcome ? { ...game.pendingSiegeOutcome } : null,
      worldEnemies: world.worldEnemies.map((enemy) => ({
        id: enemy.id,
        templateId: enemy.templateId,
        x: enemy.x,
        z: enemy.z,
        troops: enemy.troops.map(cloneStack),
        questId: enemy.questId, spotted: enemy.spotted,
        ...(enemy.spawnZoneId ? { spawnZoneId: enemy.spawnZoneId } : {}),
        ...(enemy.defeated ? { defeated: true } : {}),
        ...(enemy.defeatedDay !== undefined ? { defeatedDay: enemy.defeatedDay } : {}),
      })),
      worldLords: world.worldLords.map((lord) => ({ ...lord, troops: lord.troops.map(cloneStack) })),
      villagerParties: world.villagerParties.map((party) => ({ ...party, cargo: { ...party.cargo } })),
      factionWars: Object.fromEntries(Object.entries(world.factionWars).map(([id, wars]) => [id, [...wars]])),
      playerFactionId: world.playerFactionId,
      lastDiplomacyDay: world.lastDiplomacyDay,
    }
  }

  function writeSlot(slot: SaveSlotId, data: SaveData): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEYS[slot], JSON.stringify(data))
        storageVersion.value += 1
      }
    } catch {
      // 隐私模式或存储空间不足时仍保留当前内存进度。
    }
  }

  function readSlot(slot: SaveSlotId): SaveData | null {
    try {
      if (typeof localStorage === 'undefined') return null
      const text = localStorage.getItem(STORAGE_KEYS[slot])
      return text ? normalizeSaveData(JSON.parse(text)) : null
    } catch {
      return null
    }
  }

  function saveToSlot(slot: SaveSlotId): SaveData {
    const data = collectCurrentSaveData()
    writeSlot(slot, data)
    return data
  }

  function autoSave(): SaveData {
    return saveToSlot('auto')
  }

  function hydrateSaveData(raw: SaveData): boolean {
    const data = normalizeSaveData(raw)
    if (!data) return false
    data.mapVersion = world.worldConfig.mapVersion

    game.hero = cloneHero(data.hero)
    game.gold = data.gold
    game.food = data.food
    game.morale = data.morale
    game.day = data.day
    game.timeOfDay = data.timeOfDay
    game.party = data.party.map(cloneStack)
    game.inventory = data.inventory.map((item) => ({ ...item }))
    game.quests = cloneQuest(data.quests)
    game.playerMapPos = world.getSafePosition(data.playerMapPos.x, data.playerMapPos.z)
    game.battlesWon = data.battlesWon ?? 0
    game.renown = data.renown ?? game.battlesWon * 10
    game.kingdom = data.kingdom ? {
      ...data.kingdom,
      generals: data.kingdom.generals.map((general) => ({ ...general })),
    } : null
    game.originSelected = data.hero.originId
    world.hydrateState(data.townStates, data.worldEnemies, data.day)
    world.hydrateSandbox(data)
    game.hydrateSiegeState(data.activeSiegeCamp, data.pendingSiegeOutcome)
    game.restoreProgression(data)
    game.restoreEconomy(data)
    game.restoreClan(data)
    game.restoreQuests(data)
    game.hydratePoliticsSnapshot(data.politics ?? createLegacyPoliticsSnapshot(data))
    world.playerFactionId = game.politicalRank === 'ruler' ? 'player'
      : game.politicalRank === 'vassal' ? game.vassalFactionId as WorldFactionId | null
        : game.politicalRank === 'mercenary' ? game.mercenaryFactionId as WorldFactionId | null : null
    for (const fief of Object.values(game.fiefGovernance)) {
      const state = world.townStates[fief.townId]
      if (!state) continue
      state.ownerFactionId = fief.ownerFactionId as WorldFactionId
      state.ownerId = fief.ownerClanId === 'player_clan' ? 'player'
        : world.isFactionHostile(fief.ownerFactionId) ? 'enemy' : 'neutral'
      state.loyalty = fief.loyalty
      state.prosperity = fief.prosperity
      state.foodReserve = fief.foodReserve
    }
    if (game.spouse && !game.companions.some(companion => companion.id === game.spouse?.id)) {
      game.companions.push(game.spouse)
    }
    const heifengState = data.townStates.thorios
    const legacyBossDefeated = world.worldEnemies.some((enemy) => enemy.templateId === 'heifeng_boss' && enemy.defeated)
    if (heifengState?.ownerId === undefined && (data.quests.tutorialStep >= 5 || legacyBossDefeated)) {
      world.setTownOwnership('thorios', 'player')
    }
    // 旧档可能丢失敌军击败字段，已完成主线可证明首领应保持清除。
    for (const enemy of world.worldEnemies) {
      if (enemy.templateId !== 'heifeng_boss') continue
      if (data.quests.tutorialStep >= 5) world.markEnemyDefeated(enemy.id, data.day)
      // 兼容首领已提前击败、但主线仍停在首领步骤的存档。
      else if (enemy.defeated) game.checkTutorialProgress({ type: 'defeatBoss', targetId: enemy.templateId })
    }
    return true
  }

  function loadFromSlot(slot: SaveSlotId): boolean {
    const data = readSlot(slot)
    if (!data || !hydrateSaveData(data)) return false
    data.mapVersion = world.worldConfig.mapVersion
    writeSlot(slot, { ...collectCurrentSaveData(), timestamp: data.timestamp })
    return true
  }

  function listSlots(): SaveSlotSummary[] {
    return SAVE_SLOTS.map((slot) => {
      const data = readSlot(slot)
      if (!data) {
        return {
          slot,
          exists: false,
          timestamp: null,
          day: null,
          heroName: '',
          originId: null,
          gold: null,
          troopCount: null,
          mapVersion: null,
        }
      }
      return {
        slot,
        exists: true,
        timestamp: data.timestamp,
        day: data.day,
        heroName: data.hero.name,
        originId: data.hero.originId,
        gold: data.gold,
        troopCount: data.party.reduce((sum, stack) => sum + stack.count + stack.wounded, 0),
        mapVersion: data.mapVersion,
      }
    })
  }

  function deleteSlot(slot: SaveSlotId): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEYS[slot])
        storageVersion.value += 1
      }
    } catch {
      // 删除失败时不影响当前游戏。
    }
  }

  function exportSlotJson(slot?: SaveSlotId): string {
    const data = slot ? readSlot(slot) : collectCurrentSaveData()
    return data ? JSON.stringify(data, null, 2) : ''
  }

  // 兼容校验器的精简政治结构，同时保留完整导出 JSON 的其余字段。
  function validateExportJson(rawJson: string): ReturnType<typeof validateFullSaveRoundtrip> {
    let parsed: unknown
    try {
      parsed = JSON.parse(rawJson) as unknown
    } catch {
      return validateFullSaveRoundtrip(rawJson)
    }
    if (!isRecord(parsed) || !isRecord(parsed.politics)) return validateFullSaveRoundtrip(rawJson)
    try {
      const snapshot = parsed.politics as unknown as PoliticsSnapshot
      return validateFullSaveRoundtrip(JSON.stringify({
        ...parsed,
        world: isRecord(parsed.world) ? parsed.world : {
          worldLords: parsed.worldLords ?? [],
          worldEnemies: parsed.worldEnemies ?? [],
        },
        politics: toCodecPoliticsSnapshot(snapshot),
      }))
    } catch {
      return { ok: false, version: typeof parsed.version === 'string' ? parsed.version : null,
        errors: ['politics snapshot is invalid'] }
    }
  }

  function importSaveJson(
    jsonText: string,
    targetSlot?: SaveSlotId,
  ): { ok: boolean; error?: string } {
    try {
      const parsed = JSON.parse(jsonText) as unknown
      const data = normalizeSaveData(parsed)
      if (!data) return { ok: false, error: '存档结构无效或版本不受支持' }
      if (!hydrateSaveData(data)) return { ok: false, error: '存档无法载入' }
      if (targetSlot) {
        data.mapVersion = world.worldConfig.mapVersion
        writeSlot(targetSlot, { ...collectCurrentSaveData(), timestamp: data.timestamp })
      }
      return { ok: true }
    } catch {
      return { ok: false, error: '存档 JSON 解析失败' }
    }
  }

  const hasAnySave = computed(() => {
    storageVersion.value
    return listSlots().some((summary) => summary.exists)
  })
  const latestSlot = computed<SaveSlotSummary | null>(() => {
    storageVersion.value
    const existing = listSlots().filter((summary) => summary.exists)
    return existing.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))[0] ?? null
  })

  return {
    saveToSlot,
    autoSave,
    loadFromSlot,
    hydrateSaveData,
    listSlots,
    hasAnySave,
    latestSlot,
    deleteSlot,
    exportSlotJson,
    validateExportJson,
    importSaveJson,
  }
})
