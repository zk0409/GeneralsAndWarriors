import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import worldConfigJson from '../config/worldChunks.json'
import townsJson from '../config/towns.json'
import enemyPartiesJson from '../config/enemyParties.json'
import itemsJson from '../config/items.json'
import troopsJson from '../config/troops.json'
import factionsJson from '../config/factions.json'
import type { ActiveAiSiege, CapturedLordEntry, SaveData, TroopStack, UrgentDefenseAlert, WorldFactionId } from '../types/game'
import { NavGrid } from '../overworld/NavGrid'
import { createRebelSpawnPacket } from '../overworld/OverworldPoliticsHelper'
import type { GamePoliticsClan } from './gamePolitics'
import type {
  EncounterAssessment,
  EnemyPartyTemplate,
  ItemConfig,
  ItemPriceInfo,
  PlayerCaravan,
  CustomWeapon,
  TownConfig,
  WorldEnemyEntity,
  WorldMapConfig,
  WorldBounds,
  FactionConfig,
  TownState,
  WorldLordEntity,
  VillagerParty,
  BanditHideout,
  ClanParty,
  Notable,
  QuestCaravan,
} from '../types/overworld'
import type { TroopConfig } from '../types/battle'

const defaultWorldConfig = worldConfigJson as WorldMapConfig
const towns = townsJson as TownConfig[]
const enemyTemplates = enemyPartiesJson as EnemyPartyTemplate[]
const items = itemsJson as ItemConfig[]
const troops = troopsJson as TroopConfig<number>[]
const factions = factionsJson as FactionConfig[]
const cities = towns.filter((town) => town.settlementType === 'town')
// 旧集市按城镇的商品清单过滤，新投掷武器也由六座主城备货。
for (const town of cities) {
  for (const item of items) {
    if (item.weaponSkill === 'throwing' && !town.shopItemIds?.includes(item.id)) town.shopItemIds?.push(item.id)
  }
}

// 每种文化按主城三位、三村各两位分配固定姓名，跨日只补充兵员。
const notableNames = {
  empire: '尤利安 玛西娅 弗拉维 安东尼娅 鲁修斯 塞维拉 马库斯 奥蕾莉娅 德西姆',
  vlandia: '阿尔芒 贝芙 伊沃 里昂娜 罗兰 杜兰 埃德温 特蕾莎 雨果',
  sturgia: '拉格纳 英格丽 斯泰因 奥列格 维拉 索尔芬 伊里娅 哈康 柳芭',
  khuzait: '巴图 乌兰 哈丹 阿茹娜 蒙克 其木格 苏赫 塔娜 察罕',
  aserai: '哈立德 莱拉 奥马尔 法蒂玛 拉希德 塞伊德 努尔 哈米德 阿米娜',
  battania: '康纳 艾琳 芬恩 尼芙 布雷克 凯拉 邓肯 默拉 卡勒姆',
}
// 城堡附属村的货物也运到同文化主城，物价与工坊共用这份供货关系。
const suppliers = new Map(cities.map((city) => [city.id, towns.filter((village) => (
  village.settlementType === 'village' && (village.boundSettlementId === city.id
    || (village.culture === city.culture && !cities.some((other) => other.id === village.boundSettlementId)))
))]))

function calculateBounds(config: WorldMapConfig): WorldBounds {
  if (config.chunks.length === 0) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }
  return config.chunks.reduce(
    (bounds, chunk) => ({
      minX: Math.min(bounds.minX, chunk.cx * config.chunkSize),
      maxX: Math.max(bounds.maxX, (chunk.cx + 1) * config.chunkSize),
      minZ: Math.min(bounds.minZ, chunk.cz * config.chunkSize),
      maxZ: Math.max(bounds.maxZ, (chunk.cz + 1) * config.chunkSize),
    }),
    {
      minX: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      minZ: Number.POSITIVE_INFINITY,
      maxZ: Number.NEGATIVE_INFINITY,
    },
  )
}

function cloneTroops(troopsToClone: TroopStack[]): TroopStack[] {
  return troopsToClone.map((stack) => ({ ...stack }))
}

// 对外的招募列表保持 ID 唯一，库存单独记录各兵种可募人数。
function recruitStock(town: TownConfig): Record<string, number> {
  return Object.fromEntries((town.recruitIds ?? []).map((id, index) => [id, town.recruitWeights?.[index] ?? 1]))
}

// 每三天依次轮换三组主城；同一届被关闭的赛事不会在次日重开。
function hostsTournament(town: TownConfig, day: number): boolean {
  return cities.indexOf(town) % 3 === Math.floor((day - 1) / 3) % 3
}

// 旧档只存了村民送来的货物，已有的库存（包括零库存）优先保留。
function initialStock(town: TownConfig): Record<string, number> {
  return Object.fromEntries((town.shopItemIds ?? []).map((id) => [id,
    town.production?.itemId === id ? 12 : id === 'food_ration' ? 80
      : town.produce?.some((entry) => entry.itemId === id) ? 36 : 24,
  ]))
}

function createEnemyEntity(template: EnemyPartyTemplate, index: number, zoneId: string): WorldEnemyEntity {
  const zoneSeed = [...zoneId].reduce((sum, char) => sum + char.charCodeAt(0), 0)
  // 刷新点按来源区块计算，避免扩图后全部盗匪仍堆在旧地图。
  const chunk = defaultWorldConfig.chunks.find((entry) => entry.spawnZoneIds.includes(zoneId))
  const size = defaultWorldConfig.chunkSize
  const x = (chunk?.cx ?? 1) * size + 18 + ((zoneSeed * 17 + index * 29) % (size - 36))
  const z = (chunk?.cz ?? 1) * size + 18 + ((zoneSeed * 31 + index * 11) % (size - 36))
  return {
    id: `${template.id}_${zoneId}_${index}`,
    templateId: template.id,
    x,
    z,
    troops: cloneTroops(template.squads),
    spawnZoneId: zoneId,
  }
}

export const useWorldStore = defineStore('world', () => {
  const worldConfig = ref<WorldMapConfig>({
    ...defaultWorldConfig,
    chunks: [...defaultWorldConfig.chunks],
    roadNodes: [...defaultWorldConfig.roadNodes],
    roadSegments: [...(defaultWorldConfig.roadSegments ?? [])],
  })
  const worldBounds = computed(() => calculateBounds(worldConfig.value))
  const townStates = ref<Record<string, TownState>>({})
  const playerTownCount = computed(() => Object.values(townStates.value).filter((state) => state.ownerId === 'player').length)
  const worldEnemies = ref<WorldEnemyEntity[]>([])
  const worldLords = ref<WorldLordEntity[]>([])
  const activeAiSieges = ref<ActiveAiSiege[]>([])
  const capturedLords = ref<CapturedLordEntry[]>([])
  const executedLordIds = ref<string[]>([])
  const playerCaravans = ref<PlayerCaravan[]>([])
  const clanParties = ref<ClanParty[]>([])
  const questCaravans = ref<QuestCaravan[]>([])
  const banditHideouts = ref<BanditHideout[]>([])
  const notables = ref<Record<string, Notable[]>>({})
  const siegeTownId = ref<string | null>(null)
  const siegeBonus = ref(0)
  const raidParty = ref<TroopStack[]>([])
  const raidTargetId = ref<string | null>(null)
  const caravanReports = ref<string[]>([])
  const customWeapons = ref<Record<string, CustomWeapon>>({})
  // 旧背包和战役入口直接查导入的物品数组。只替换运行期追加的锻造条目，切档时清除上一批。
  watch(() => Object.values(customWeapons.value), (weapons) => {
    const start = items.findIndex((item) => item.id.startsWith('custom_wpn_'))
    if (start >= 0) items.splice(start)
    items.push(...weapons)
  }, { immediate: true, flush: 'sync' })
  const encounterLordId = ref<string | null>(null)
  const villagerParties = ref<VillagerParty[]>([])
  const factionWars = ref<Record<string, string[]>>({})
  const playerFactionId = ref<WorldFactionId | null>(null)
  const lastDiplomacyDay = ref(1)
  const retreatImmunityRemaining = ref(0)
  const worldDay = ref(1)
  const urgentDefenseAlerts = computed<UrgentDefenseAlert[]>(() => activeAiSieges.value.flatMap((siege) => {
    const town = towns.find((entry) => entry.id === siege.townId)
    const owner = townStates.value[siege.townId]?.ownerFactionId
    const lord = worldLords.value.find((entry) => entry.id === siege.attackerLordId)
    if (!town || !owner || (owner !== 'player' && owner !== playerFactionId.value)) return []
    return [{ ...siege, townName: town.name, besiegerName: lord?.name ?? '敌方领主' }]
  }))

  // 旧界面仍读取据点聚合库存；只统计已解锁的槽，避免跨要人借用好感。
  function syncRecruitStock(townId: string): void {
    const state = townStates.value[townId], people = notables.value[townId]
    if (!state || !people) return
    const stock: Record<string, number> = {}
    if (state.raidedUntilDay <= worldDay.value) {
      for (const person of people) for (const slot of person.slots) {
        if (person.relation < slot.requiredRelation || slot.stock < 1) continue
        stock[slot.troopId] = (stock[slot.troopId] ?? 0) + slot.stock
      }
    }
    state.recruitStock = stock
    state.availableRecruits = Object.keys(stock)
  }

  function changeNotableRelation(id: string, delta: number): boolean {
    const person = Object.values(notables.value).flat().find(entry => entry.id === id)
    if (!person || !Number.isFinite(delta)) return false
    person.relation = Math.max(-100, Math.min(100, person.relation + Math.trunc(delta)))
    syncRecruitStock(person.townId)
    return true
  }

  function initializeNotables(saved?: SaveData['notables'], legacy = false): void {
    const next: Record<string, Notable[]> = {}
    for (const [index, town] of towns.entries()) {
      if (!town.culture || town.settlementType === 'castle') continue
      const village = town.settlementType === 'village'
      const offset = village ? 3 + 2 * (Number(town.id.slice(-1)) - 1) : 0
      const names = notableNames[town.culture].split(' ')
      const pool = troopsJson.filter(troop => troop.culture === town.culture && !('legacyAliasFor' in troop))
      const titles = village ? ['村长', index % 2 ? '大地主' : '牧场主'] : ['商人工会首领', '街区帮派头目', '工匠行会大师']
      const remaining = { ...townStates.value[town.id]!.recruitStock }
      next[town.id] = titles.map((occupation, n) => {
        const id = `${town.id}_notable_${n}`, previous = saved?.[town.id]?.find(entry => entry.id === id)
        const slots = [-100, -100, 15, 40].map((requiredRelation, k) => {
          // 首两槽普通兵，高阶槽至少有一位要人提供本文化贵族兵源。
          const noble = k >= 2 && (n === 1 || (k === 2 && n === 2))
          const tier = k < 2 ? k + 1 : k === 2 ? (noble ? 2 : 3) : n === 2 ? 3 : 4
          const candidates = pool.filter(t => t.tier === tier && t.isNoble === noble)
          const prior = previous?.slots[k]
          const troopId = (candidates.find(t => t.id === prior?.troopId) ?? candidates[n % candidates.length])!.id
          let stock = prior?.stock ?? (k === 0 ? 3 : 1)
          // 迁移旧据点时将剩余实数分摊，已耗尽的基础兵不会凭空补满。
          if (legacy && !prior && (k < 2 || troopId in remaining)) {
            stock = Math.min(remaining[troopId] ?? 0, n === titles.length - 1 || k === 1 ? Infinity : stock)
            remaining[troopId] = (remaining[troopId] ?? 0) - stock
          }
          return { troopId, requiredRelation, stock }
        })
        return { id, townId: town.id, name: names[offset + n]!, occupation, influence: 40 + (index * 11 + n * 17) % 61,
          relation: previous?.relation ?? (index * 7 + n * 3) % 11, slots }
      })
    }
    notables.value = next
    for (const id of Object.keys(next)) syncRecruitStock(id)
  }

  function initializeTownStates(currentDay = 1): void {
    const next: Record<string, TownState> = {}
    for (const town of towns) {
      next[town.id] = {
        lastRefreshDay: currentDay,
        availableRecruits: [...(town.recruitIds ?? [])],
        ownerId: town.faction,
        diplomacyStatus: town.faction === 'enemy' ? 'war' : 'neutral',
        prosperity: 50,
        treasury: 0,
        foodReserve: 0,
        garrison: [],
        ownerFactionId: town.ownerFactionId ?? 'empire_kingdom',
        raidedUntilDay: 0,
        lastVillagerDay: 0,
        marketStock: initialStock(town),
        hasTournament: hostsTournament(town, currentDay),
        recruitStock: recruitStock(town),
        wallLevel: town.level ?? 1,
        loyalty: 60,
        siegeFoodReserve: 0,
      }
    }
    townStates.value = next
    initializeNotables()
  }

  function refreshTownStates(currentDay: number): void {
    if (Object.keys(townStates.value).length === 0) initializeTownStates(currentDay)
    for (const town of towns) {
      const state = townStates.value[town.id]
      if (!state || state.raidedUntilDay > currentDay) continue
      if (currentDay - state.lastRefreshDay < 2) continue
      state.lastRefreshDay = currentDay
      if (notables.value[town.id]) {
        for (const person of notables.value[town.id]!) person.slots.forEach((slot, i) => { slot.stock = i ? 1 : 3 })
        syncRecruitStock(town.id)
        continue
      }
      state.availableRecruits = [...(town.recruitIds ?? [])]
      state.recruitStock = recruitStock(town)
    }
  }

  // 领主与外交属于世界状态，新游戏重建，读档按 ID 合并。
  function initializeSandbox(): void {
    encounterLordId.value = null
    siegeTownId.value = null
    raidParty.value = []
    raidTargetId.value = null
    clanParties.value = []
    questCaravans.value = []
    // 初始匪巢各据一地，未被侦察或揭示前不在地图显示。
    banditHideouts.value = cities.map((town, i) => ({
      id: `hideout_${town.id}`, townId: town.id, name: `${town.name}${town.biome === 'desert' ? '荒漠盗窟' : '山林匪巢'}`,
      ...getSafePosition(town.x + (i % 2 ? -22 : 22), town.z + 15), discovered: false, respawnDay: 0,
      troops: [{ troopId: 'looter', count: 6, wounded: 0, xpPool: 0 },
        { troopId: town.biome === 'desert' ? 'desert_bandit' : 'forest_bandit', count: 3, wounded: 0, xpPool: 0 }],
    }))
    capturedLords.value = []
    executedLordIds.value = []
    playerCaravans.value = []
    caravanReports.value = []
    customWeapons.value = {}
    factionWars.value = Object.fromEntries(factions.map((faction) => [faction.id, [...faction.atWarWith]]))
    factionWars.value.player = []
    playerFactionId.value = null
    lastDiplomacyDay.value = 1
    villagerParties.value = []
    worldLords.value = factions.flatMap((faction) => faction.lords.map((lord, index) => {
      const home = towns.find((town) => town.id === lord.initialSettlementId)!
      return {
        id: lord.id, name: lord.name, clanName: lord.clanName, factionId: faction.id,
        x: home.x + index * 1.5, z: home.z + 4, troops: cloneTroops(lord.troopTemplate),
        action: 'patrol' as const, recoveryUntilDay: 0, actionProgress: 0,
      }
    }))
  }

  // 返回安全可走点；旧坐标、损坏坐标及河道中的实体统一修正。
  function getSafePosition(x: number, z: number): { x: number; z: number } {
    const bounds = worldBounds.value
    const nav = new NavGrid(worldConfig.value)
    const safeX = Math.min(bounds.maxX - 1, Math.max(bounds.minX + 1, Number.isFinite(x) ? x : 175))
    const safeZ = Math.min(bounds.maxZ - 1, Math.max(bounds.minZ + 1, Number.isFinite(z) ? z : 178))
    if (nav.isWalkable(safeX, safeZ)) return { x: safeX, z: safeZ }
    for (let radius = 2; radius <= 32; radius += 2) {
      for (let step = 0; step < 16; step++) {
        const angle = step * Math.PI / 8
        const candidate = { x: safeX + Math.cos(angle) * radius, z: safeZ + Math.sin(angle) * radius }
        if (nav.isWalkable(candidate.x, candidate.z)) return candidate
      }
    }
    const home = towns.find((town) => nav.isWalkable(town.x, town.z))!
    return { x: home.x, z: home.z }
  }

  // 双向维护战争表，同时更新旧 UI 使用的据点外交字段。
  function areFactionsAtWar(a: string, b: string): boolean {
    if (a === b) return false
    if ((a === (playerFactionId.value ?? 'player') && b.startsWith('rebel_'))
      || (b === (playerFactionId.value ?? 'player') && a.startsWith('rebel_'))) return true
    return Boolean(factionWars.value[a]?.includes(b) || factionWars.value[b]?.includes(a))
  }

  function isFactionHostile(factionId: string): boolean {
    return factionId.startsWith('rebel_') || areFactionsAtWar(playerFactionId.value ?? 'player', factionId)
  }

  // 按领主家族、封地归属和现有兵力构造真实政治家族清单。
  function getFactionClans(factionId: string): GamePoliticsClan[] {
    const faction = factions.find(entry => entry.id === factionId)
    const factionFiefs = Object.entries(townStates.value).filter(([, state]) => state.ownerFactionId === factionId)
      .map(([townId]) => townId).filter(townId => getTownConfig(townId)?.settlementType !== 'village')
    const clans: GamePoliticsClan[] = faction ? faction.clans.map((clan, clanIndex) => {
      const members = worldLords.value.filter(lord => lord.factionId === factionId
        && factions.find(entry => entry.id === factionId)?.lords.find(config => config.id === lord.id)?.clanId === clan.id)
      const leader = members.find(lord => lord.id === clan.leaderId) ?? members[0]
      const fiefIds = factionFiefs.filter((_, index) => index % faction.clans.length === clanIndex)
      return {
        id: clan.id,
        name: clan.name,
        tier: Math.min(6, 2 + Math.floor((members.length + fiefIds.length) / 3)),
        influence: 80 + members.length * 35 + fiefIds.length * 20,
        relation: 0,
        fiefIds,
        strength: members.reduce((sum, lord) => sum + lord.troops.reduce((total, stack) => total + stack.count, 0), 0),
        isRuler: faction.kingId === leader?.id,
        isPlayer: false,
        leaderId: leader?.id ?? clan.leaderId,
        memberIds: members.map(lord => lord.id),
      }
    }) : []

    if (factionId.startsWith('rebel_')) {
      const townId = factionId.slice('rebel_'.length)
      const lord = worldLords.value.find(entry => entry.factionId === factionId)
      const fiefIds = Object.entries(townStates.value).filter(([, state]) => state.ownerFactionId === factionId)
        .map(([id]) => id)
      clans.push({
        id: `rebel_clan_${townId}`,
        name: `${getTownConfig(townId)?.name ?? townId} Rebels`,
        tier: 2,
        influence: 50,
        relation: -100,
        fiefIds,
        strength: lord?.troops.reduce((sum, stack) => sum + stack.count, 0) ?? 0,
        isRuler: true,
        isPlayer: false,
        leaderId: lord?.id ?? `rebel_lord_${townId}`,
        memberIds: lord ? [lord.id] : [],
      })
    }

    if (playerFactionId.value === factionId || (factionId === 'player'
      && Object.values(townStates.value).some(state => state.ownerId === 'player'))) {
      clans.push({
        id: 'player_clan',
        name: 'Player Clan',
        tier: 1,
        influence: 0,
        relation: 0,
        fiefIds: Object.entries(townStates.value).filter(([id, state]) => state.ownerId === 'player'
          && getTownConfig(id)?.settlementType !== 'village').map(([id]) => id),
        strength: 0,
        isRuler: factionId === 'player',
        isPlayer: true,
        leaderId: undefined,
        memberIds: [],
      })
    }
    return clans
  }

  // 叛乱时同步城镇归属、民兵驻军和城外叛军领主。
  function spawnTownRebellion(townId: string, rebelFactionId: string, day: number): boolean {
    const town = getTownConfig(townId)
    const state = townStates.value[townId]
    if (!town || !state || !rebelFactionId.startsWith('rebel_') || state.ownerFactionId === rebelFactionId) return false
    const formerFactionId = state.ownerFactionId
    const militiaCount = Math.max(12, state.garrison.reduce((sum, stack) => sum + stack.count, 0))
    const packet = createRebelSpawnPacket(townId, town.name, town.culture ?? 'empire', day, militiaCount)
    packet.rebelFactionId = rebelFactionId
    state.ownerId = 'enemy'
    state.ownerFactionId = rebelFactionId as WorldFactionId
    state.diplomacyStatus = 'war'
    state.garrison = packet.garrison.map(stack => ({ ...stack, xpPool: 0 }))
    setFactionWar(rebelFactionId, formerFactionId, true)
    const position = getSafePosition(town.x + 7, town.z + 7)
    const existing = worldLords.value.find(lord => lord.id === packet.rebelLordId)
    if (!existing) {
      worldLords.value.push({
        id: packet.rebelLordId,
        factionId: rebelFactionId as WorldFactionId,
        name: packet.rebelLordName,
        clanName: packet.rebelFactionName,
        x: position.x,
        z: position.z,
        troops: packet.fieldTroops.map(stack => ({ ...stack, xpPool: 0 })),
        action: 'patrol',
        recoveryUntilDay: 0,
        actionProgress: 0,
      })
    }
    return true
  }

  function setFactionWar(a: string, b: string, atWar: boolean): boolean {
    if (a === b || (![...factions.map((entry) => entry.id), 'player'].includes(a as WorldFactionId)
      && !a.startsWith('rebel_'))) return false
    if (![...factions.map((entry) => entry.id), 'player'].includes(b as WorldFactionId) && !b.startsWith('rebel_')) return false
    for (const [from, to] of [[a, b], [b, a]]) {
      const current = new Set(factionWars.value[from!] ?? [])
      if (atWar) current.add(to!)
      else current.delete(to!)
      factionWars.value[from!] = [...current]
    }
    for (const state of Object.values(townStates.value)) {
      if (state.ownerFactionId === 'player') continue
      state.ownerId = isFactionHostile(state.ownerFactionId) ? 'enemy' : 'neutral'
      state.diplomacyStatus = state.ownerId === 'enemy' ? 'war' : 'neutral'
    }
    return true
  }

  // 为 AI 领主创建可保存的围城记录，并阻止多个领主重复围攻同一据点。
  function startAiSiege(siege: ActiveAiSiege): boolean {
    const town = towns.find((entry) => entry.id === siege.townId)
    if (!town || town.settlementType === 'village' || activeAiSieges.value.some((entry) => entry.townId === siege.townId)) return false
    activeAiSieges.value.push({ ...siege, progress: Math.max(0, Math.min(1, siege.progress)) })
    return true
  }

  function removeAiSiege(siegeId: string): void {
    activeAiSieges.value = activeAiSieges.value.filter((siege) => siege.id !== siegeId)
  }

  // 跨日逐日执行生产、运输派遣与外交，长时间等待不会跳过中间日。
  function processSandboxDay(currentDay: number): void {
    if (currentDay <= worldDay.value) return
    const rotate = Math.floor((currentDay - 1) / 3) !== Math.floor((worldDay.value - 1) / 3)
    worldDay.value = currentDay
    if (currentDay > lastDiplomacyDay.value) {
      for (let i = 0; i < factions.length; i++) {
        for (let j = i + 1; j < factions.length; j++) {
          const a = factions[i]!.id
          const b = factions[j]!.id
          const war = areFactionsAtWar(a, b)
          if (Math.random() < (war ? 0.04 : currentDay % 7 === 0 ? 0.10 : 0.008)) setFactionWar(a, b, !war)
        }
      }
      lastDiplomacyDay.value = currentDay
    }
    for (const town of cities) {
      const state = townStates.value[town.id]!
      if (rotate) state.hasTournament = hostsTournament(town, currentDay)
      // 市民消费积压货物，基础商贩少量补货；村民额外运入的特产仍能形成长期折价。
      for (const [id, target] of Object.entries(initialStock(town))) {
        const stock = state.marketStock[id] ?? 0
        state.marketStock[id] = stock + Math.sign(target - stock) * Math.min(Math.abs(target - stock), id === 'food_ration' ? 12 : 2)
      }
    }
    freeLostDungeons()
    for (const village of towns.filter((town) => town.settlementType === 'village')) {
      const state = townStates.value[village.id]!
      if (state.raidedUntilDay > currentDay || !village.production) continue
      const product = village.production
      state.marketStock[product.itemId] = (state.marketStock[product.itemId] ?? 0) + product.dailyAmount
      if (villagerParties.value.some((party) => party.villageId === village.id) || state.lastVillagerDay >= currentDay) continue
      const bound = towns.find((town) => town.id === village.boundSettlementId)
      const destination = bound?.settlementType === 'town' ? bound : towns.find((town) => (
        town.culture === village.culture && town.settlementType === 'town'
      ))
      if (!destination || townStates.value[destination.id]?.ownerFactionId !== state.ownerFactionId) continue
      // 留下少量乡村零售库存，避免村民出发后玩家永远买不到特产。
      const quantity = Math.min(24, Math.max(0, (state.marketStock[product.itemId] ?? 0) - 4))
      if (!quantity) continue
      state.marketStock[product.itemId] = (state.marketStock[product.itemId] ?? 0) - quantity
      state.lastVillagerDay = currentDay
      villagerParties.value.push({
        id: `villagers_${village.id}_${currentDay}`, name: `${village.name}村民`,
        villageId: village.id, destinationId: destination.id, factionId: state.ownerFactionId,
        x: village.x, z: village.z, returning: false, cargo: { itemId: product.itemId, quantity },
      })
    }
    refreshTownStates(currentDay)
  }

  // 劫掠会立即清空招募与产出，恢复期按游戏日持久化。
  function raidVillage(villageId: string, byPlayer = true): boolean {
    const village = towns.find((town) => town.id === villageId && town.settlementType === 'village')
    const state = townStates.value[villageId]
    if (!village || !state || state.raidedUntilDay > worldDay.value) return false
    state.raidedUntilDay = worldDay.value + 2
    state.availableRecruits = []
    state.recruitStock = {}
    for (const person of notables.value[villageId] ?? []) {
      for (const slot of person.slots) slot.stock = 0
      if (byPlayer) person.relation = Math.max(-100, person.relation - 20)
    }
    state.marketStock = {}
    state.prosperity = Math.max(0, state.prosperity - 20)
    state.lastRefreshDay = worldDay.value
    return true
  }

  // 战败领主撤回仍属本国的据点休整，保留实体与具名身份。
  function recoverLord(lordId: string): void {
    if (executedLordIds.value.includes(lordId) || capturedLords.value.some((entry) => entry.lordId === lordId)) return
    let lord = worldLords.value.find((entry) => entry.id === lordId)
    // 俘虏在地图上没有实体，获释时只恢复身份，兵员由领主 AI 重新招募。
    if (!lord) {
      const faction = factions.find((entry) => entry.lords.some((entry) => entry.id === lordId))
      const template = faction?.lords.find((entry) => entry.id === lordId)
      if (!template || !faction) return
      const origin = getTownConfig(template.initialSettlementId)!
      lord = { id: lordId, name: template.name, clanName: template.clanName, factionId: faction.id,
        x: origin.x, z: origin.z, troops: [], action: 'resting', recoveryUntilDay: 0, actionProgress: 0 }
      worldLords.value.push(lord)
    }
    const home = towns.find((town) => town.settlementType !== 'village'
      && townStates.value[town.id]?.ownerFactionId === lord.factionId)
    if (home) Object.assign(lord, getSafePosition(home.x, home.z + 3))
    lord.troops = []
    lord.action = 'resting'
    lord.targetId = home?.id
    lord.recoveryUntilDay = worldDay.value + 1
    lord.actionProgress = 0
  }

  // 易主、跨日及读档都检查地牢归属，脱困不触发主动释放的奖励。
  function freeLostDungeons(): void {
    for (const entry of [...capturedLords.value]) {
      if (entry.status !== 'dungeon' || townStates.value[entry.dungeonTownId ?? '']?.ownerId === 'player') continue
      capturedLords.value.splice(capturedLords.value.indexOf(entry), 1)
      recoverLord(entry.lordId)
    }
  }

  // 预览与结算共用同一税率；直接汇入家族时仅粮食留在城中，旧城库余额仍可手动领取。
  function processDailyKingdomEconomy(governorTownIds: string[] = [], strategistTownIds: string[] = [],
    mode: 'treasury' | 'preview' | 'direct' = 'treasury'): number {
    let total = 0
    for (const town of towns) {
      const state = townStates.value[town.id]
      if (!state || state.ownerId !== 'player') continue
      const level = Math.max(1, town.level ?? 1)
      const isStrategist = strategistTownIds.includes(town.id)
      const governorBonus = isStrategist ? 1.45 : governorTownIds.includes(town.id) ? 1.3 : 1
      const tax = Math.max(1, Math.floor(level * (10 + state.prosperity * 0.2) * governorBonus))
      total += tax
      if (mode === 'treasury') state.treasury += tax
      if (mode !== 'preview') state.foodReserve += level * 2 + (isStrategist ? level : 0)
    }
    return total
  }

  // 征收后清零城池库存，避免重复领取。
  function collectKingdomTaxes(): { gold: number; food: number } {
    let gold = 0
    let food = 0
    for (const state of Object.values(townStates.value)) {
      if (state.ownerId !== 'player') continue
      gold += state.treasury
      food += state.foodReserve
      state.treasury = 0
      state.foodReserve = 0
    }
    return { gold, food }
  }

  // 归属写入统一入口，供存档和大地图旗色同步使用。
  function setTownOwnership(townId: string, ownerId: TownState['ownerId']): boolean {
    // 旧版主线完成仍会传入旧据点 ID。
    if (townId === 'heifeng') townId = 'thorios'
    const state = townStates.value[townId]
    if (!state) return false
    const changed = state.ownerId !== ownerId
    state.ownerId = ownerId
    if (ownerId === 'player') state.ownerFactionId = 'player'
    else if (state.ownerFactionId === 'player') state.ownerFactionId = getTownConfig(townId)?.ownerFactionId ?? 'empire_kingdom'
    state.diplomacyStatus = ownerId === 'enemy' ? 'war' : ownerId === 'player' ? 'vassal' : 'neutral'
    if (changed && ownerId === 'player') {
      state.garrison = []
      state.prosperity = Math.max(45, state.prosperity)
    }
    if (changed && ownerId !== 'player') freeLostDungeons()
    return true
  }

  // 生成据点默认城防部队；若已有驻军则直接返回驻军编制。
  function getTownDefenseTroops(townId: string): TroopStack[] {
    const state = townStates.value[townId]
    if (state && state.garrison.some((stack) => stack.count > 0)) {
      return cloneTroops(state.garrison.filter((stack) => stack.count > 0))
    }
    const town = towns.find((entry) => entry.id === townId)
    if (town?.culture) {
      const defenders = troops.filter((troop) => troop.culture === town.culture && !troop.isNoble
        && troop.tier === (town.settlementType === 'village' ? 2 : 4))
      return defenders.slice(0, 3).map((troop) => ({
        troopId: troop.id, count: town.settlementType === 'village' ? 5 : 14, wounded: 0, xpPool: 0,
      }))
    }
    if (townId === 'heifeng') {
      const boss = worldEnemies.value.find((enemy) => enemy.templateId === 'heifeng_boss' && !enemy.defeated)
      if (boss) return cloneTroops(boss.troops)
      return [
        { troopId: 'shieldman', count: 12, wounded: 0, xpPool: 0 },
        { troopId: 'archer', count: 8, wounded: 0, xpPool: 0 },
        { troopId: 'militia', count: 10, wounded: 0, xpPool: 0 },
      ]
    }
    if ((town?.level ?? 2) >= 3) {
      return [
        { troopId: 'heavy_inf', count: 14, wounded: 0, xpPool: 0 },
        { troopId: 'crossbow', count: 10, wounded: 0, xpPool: 0 },
        { troopId: 'light_cav', count: 8, wounded: 0, xpPool: 0 },
      ]
    }
    return [
      { troopId: 'shieldman', count: 14, wounded: 0, xpPool: 0 },
      { troopId: 'archer', count: 10, wounded: 0, xpPool: 0 },
    ]
  }

  // 检索正逼近我方城池的野外敌军，用于触发或主动迎击守城战。
  function findThreateningEnemyForTown(townId: string, radius = 32): WorldEnemyEntity | undefined {
    const town = towns.find((entry) => entry.id === townId)
    const state = townStates.value[townId]
    if (!town || !state || state.ownerId !== 'player') return undefined
    let nearest: WorldEnemyEntity | undefined
    let bestDist = radius
    for (const enemy of worldEnemies.value) {
      if (enemy.defeated) continue
      const dist = Math.hypot(enemy.x - town.x, enemy.z - town.z)
      if (dist <= bestDist) {
        bestDist = dist
        nearest = enemy
      }
    }
    return nearest
  }

  function assessSiegeEncounter(
    townId: string,
    mode: 'siege_attack' | 'siege_defense',
    playerPower: number,
    attackerEnemyId?: string,
    wardenBonus = false,
  ): EncounterAssessment {
    siegeTownId.value = townId
    const state = townStates.value[townId]
    // 旧界面会把玩家城门附近的领主遭遇转为守城战，仍须读取真实领主编制。
    const attackerLord = worldLords.value.find((lord) => lord.id === attackerEnemyId)
    if (attackerLord) encounterLordId.value = attackerLord.id
    const enemyStacks = mode === 'siege_attack'
      ? getTownDefenseTroops(townId)
      : cloneTroops(attackerLord?.troops ?? worldEnemies.value.find((entry) => entry.id === attackerEnemyId)?.troops ?? [])
    const estimatedPower = enemyStacks.reduce((sum, stack) => {
      const power = troops.find((entry) => entry.id === stack.troopId)?.powerScore ?? 0
      return sum + power * stack.count
    }, 0)
    const garrisonBonusPower = mode === 'siege_defense'
      ? (state?.garrison ?? []).reduce((sum, stack) => {
        const power = troops.find((entry) => entry.id === stack.troopId)?.powerScore ?? 0
        return sum + power * stack.count
      }, 0) + (wardenBonus ? 24 * 4 : 0)
      : 0
    const totalAllyPower = Math.round((playerPower + garrisonBonusPower) * (1 + siegeBonus.value))
    const ratio = estimatedPower > 0 ? totalAllyPower / estimatedPower : Number.POSITIVE_INFINITY
    const outcome = ratio >= 1.35 ? 'favorable' : ratio >= 0.75 ? 'even' : 'dangerous'
    const label = outcome === 'favorable' ? '大优' : outcome === 'even' ? '势均力敌' : '极度危险'
    return {
      enemyPartyId: attackerEnemyId ?? `siege_${townId}`,
      estimatedPower,
      playerPower: totalAllyPower,
      outcome,
      label,
      recommended: outcome !== 'dangerous',
      enemyTroops: enemyStacks,
    }
  }

  // 守城战后扣除超出随身部队的驻军战损，避免驻军无损刷战。
  function applyGarrisonCasualties(
    townId: string,
    casualtiesByTroop: Record<string, { killed: number; wounded: number }>,
    partyCountsBefore: Record<string, number>,
  ): void {
    const state = townStates.value[townId]
    if (!state || state.garrison.length === 0) return
    for (const stack of state.garrison) {
      const totalCasualty = casualtiesByTroop[stack.troopId]
      if (!totalCasualty) continue
      const partyAbsorbed = partyCountsBefore[stack.troopId] ?? 0
      const garrisonKilled = Math.max(0, totalCasualty.killed - partyAbsorbed)
      stack.count = Math.max(0, stack.count - garrisonKilled)
    }
    state.garrison = state.garrison.filter((stack) => stack.count > 0 || stack.wounded > 0)
  }

  function setTownDiplomacy(townId: string, status: TownState['diplomacyStatus']): boolean {
    const state = townStates.value[townId]
    if (!state) return false
    state.diplomacyStatus = status
    return true
  }

  // 击败记录先保留到次日，首领墓碑不移除，防止读档或每帧维护立即补刷。
  function maintainWorldEnemies(currentDay = worldDay.value): void {
    if (Number.isFinite(currentDay)) worldDay.value = Math.max(worldDay.value, Math.floor(currentDay))
    for (const enemy of worldEnemies.value) {
      if (!enemy.defeated || enemy.defeatedDay !== undefined) continue
      enemy.defeatedDay = worldDay.value
    }
    const expiredIds = new Set(worldEnemies.value.filter((enemy) => {
      const template = enemyTemplates.find((entry) => entry.id === enemy.templateId)
      return enemy.defeated && !template?.boss
        && worldDay.value - (enemy.defeatedDay ?? worldDay.value) >= 1
    }).map((enemy) => enemy.id))
    if (expiredIds.size > 0) {
      worldEnemies.value = worldEnemies.value.filter((enemy) => !expiredIds.has(enemy.id))
    }
    const existingZones = new Set(worldEnemies.value.map((enemy) => enemy.spawnZoneId))
    for (const chunk of worldConfig.value.chunks) {
      for (const zoneId of chunk.spawnZoneIds) {
        if (existingZones.has(zoneId)) continue
        const template = enemyTemplates.find((entry) => entry.spawnZoneIds?.includes(zoneId))
        if (!template) continue
        const defeatedBoss = template.boss
          && worldEnemies.value.some((enemy) => enemy.templateId === template.id && enemy.defeated)
        if (defeatedBoss) continue
        worldEnemies.value.push(createEnemyEntity(template, 0, zoneId))
        existingZones.add(zoneId)
      }
    }
  }

  function hydrateState(
    savedTownStates: SaveData['townStates'],
    savedEnemies: Array<WorldEnemyEntity & { spawnZoneId?: string }>,
    currentDay = 1,
  ): void {
    worldDay.value = Number.isFinite(currentDay) ? Math.max(1, Math.floor(currentDay)) : 1
    // 只载入当前大陆的据点，旧地图据点由迁移层映射到新 ID。
    const nextTownStates: Record<string, TownState> = {}
    for (const [townId, state] of Object.entries(savedTownStates ?? {})) {
      if (!state || !Array.isArray(state.availableRecruits)) continue
      const town = towns.find((entry) => entry.id === townId)
      if (!town) continue
      nextTownStates[townId] = {
        lastRefreshDay: Number.isFinite(state.lastRefreshDay) ? state.lastRefreshDay : currentDay,
        availableRecruits: [...state.availableRecruits],
        ownerId: state.ownerId ?? towns.find((town) => town.id === townId)?.faction ?? 'neutral',
        diplomacyStatus: state.diplomacyStatus
          ?? (state.ownerId === 'enemy' || towns.find((town) => town.id === townId)?.faction === 'enemy' ? 'war' : 'neutral'),
        prosperity: Math.min(100, Math.max(0, Number.isFinite(state.prosperity) ? state.prosperity! : 50)),
        treasury: Math.max(0, Math.floor(Number.isFinite(state.treasury) ? state.treasury! : 0)),
        foodReserve: Math.max(0, Math.floor(Number.isFinite(state.foodReserve) ? state.foodReserve! : 0)),
        garrison: cloneTroops(Array.isArray(state.garrison) ? state.garrison : []),
        ownerFactionId: state.ownerFactionId ?? (state.ownerId === 'player' ? 'player' : town.ownerFactionId ?? 'empire_kingdom'),
        raidedUntilDay: state.raidedUntilDay ?? 0,
        lastVillagerDay: state.lastVillagerDay ?? 0,
        marketStock: { ...initialStock(town), ...state.marketStock },
        hasTournament: town.settlementType === 'town' && (state.hasTournament ?? hostsTournament(town, currentDay)),
        recruitStock: { ...(state.recruitStock ?? recruitStock(town)) },
        wallLevel: Math.max(0, Math.floor(state.wallLevel ?? town.level ?? 1)),
        loyalty: Math.max(0, Math.min(100, state.loyalty ?? 60)),
        siegeFoodReserve: Math.max(0, state.siegeFoodReserve ?? 0),
      }
    }
    for (const town of towns) {
      if (nextTownStates[town.id]) continue
      nextTownStates[town.id] = {
        lastRefreshDay: currentDay,
        availableRecruits: [...(town.recruitIds ?? [])],
        ownerId: town.faction,
        diplomacyStatus: town.faction === 'enemy' ? 'war' : 'neutral',
        prosperity: 50,
        treasury: 0,
        foodReserve: 0,
        garrison: [],
        ownerFactionId: town.ownerFactionId ?? 'empire_kingdom',
        raidedUntilDay: 0,
        lastVillagerDay: 0,
        marketStock: initialStock(town),
        hasTournament: hostsTournament(town, currentDay),
        recruitStock: recruitStock(town),
        wallLevel: town.level ?? 1,
        loyalty: 60,
        siegeFoodReserve: 0,
      }
    }
    townStates.value = nextTownStates

    // 旧版本可能没有保存 spawnZoneId，按实体 ID 反推，避免补刷出重复敌军。
    const zoneIds = worldConfig.value.chunks.flatMap((chunk) => chunk.spawnZoneIds)
    worldEnemies.value = (savedEnemies ?? []).map((enemy) => ({
      id: enemy.id,
      templateId: enemy.templateId,
      ...getSafePosition(enemy.x, enemy.z),
      troops: cloneTroops(enemy.troops ?? []),
      questId: enemy.questId, spotted: enemy.spotted,
      ...(enemy.spawnZoneId
        ? { spawnZoneId: enemy.spawnZoneId }
        : { spawnZoneId: zoneIds.find((zoneId) => enemy.id.includes(`_${zoneId}_`) || enemy.id.endsWith(`_${zoneId}`)) }),
      ...(enemy.defeated ? { defeated: true } : {}),
      ...(typeof enemy.defeatedDay === 'number' && Number.isFinite(enemy.defeatedDay)
        ? { defeatedDay: Math.max(1, Math.floor(enemy.defeatedDay)) }
        : enemy.defeated ? { defeatedDay: worldDay.value } : {}),
    }))
    maintainWorldEnemies(worldDay.value)
  }

  // 先创建全部新领主，再覆盖存档已有实体；旧存档自动补齐外交与村民。
  function hydrateSandbox(data: Pick<SaveData, 'worldLords' | 'villagerParties' | 'factionWars' | 'playerFactionId'
    | 'notables' | 'banditHideouts' | 'questCaravans'
    | 'lastDiplomacyDay' | 'capturedLords' | 'executedLordIds' | 'playerCaravans' | 'caravanReports' | 'customWeapons'
    | 'activeAiSieges'>): void {
    initializeSandbox()
    initializeNotables(data.notables, !data.notables)
    for (const camp of banditHideouts.value) {
      const saved = data.banditHideouts?.find(entry => entry.id === camp.id)
      if (saved) Object.assign(camp, saved, getSafePosition(saved.x, saved.z), { troops: cloneTroops(saved.troops) })
    }
    questCaravans.value = (data.questCaravans ?? []).map(group => ({ ...group, ...getSafePosition(group.x, group.z) }))
    playerFactionId.value = data.playerFactionId ?? null
    // 旧版只保存据点敌对标记，将其归并为玩家与对应王国的战争。
    if (!data.factionWars || Object.keys(data.factionWars).length === 0) {
      const enemies = new Set(Object.values(townStates.value)
        .filter((state) => state.ownerId === 'enemy').map((state) => state.ownerFactionId))
      for (const factionId of enemies) setFactionWar(playerFactionId.value ?? 'player', factionId, true)
    }
    for (const [id, wars] of Object.entries(data.factionWars ?? {})) {
      if (!(id in factionWars.value) && id.startsWith('rebel_')) factionWars.value[id] = []
      if (!(id in factionWars.value)) continue
      factionWars.value[id] = wars.filter((target) => target !== id
        && (target in factionWars.value || target.startsWith('rebel_')))
      for (const target of factionWars.value[id]!) {
        if (!(target in factionWars.value)) factionWars.value[target] = []
      }
    }
    // 规范化双向关系，损坏或单向旧战争表不会导致 AI 判断不一致。
    for (const [id, wars] of Object.entries(factionWars.value)) {
      for (const target of wars) {
        if (!factionWars.value[target]!.includes(id)) factionWars.value[target]!.push(id)
      }
    }
    lastDiplomacyDay.value = data.lastDiplomacyDay ?? worldDay.value
    executedLordIds.value = [...(data.executedLordIds ?? [])]
    capturedLords.value = (data.capturedLords ?? []).filter((entry) => !executedLordIds.value.includes(entry.lordId))
      .map((entry) => ({ ...entry }))
    const absent = new Set([...executedLordIds.value, ...capturedLords.value.map((entry) => entry.lordId)])
    worldLords.value = worldLords.value.filter((lord) => !absent.has(lord.id)).map((lord) => {
      const saved = data.worldLords?.find((entry) => entry.id === lord.id)
      return saved ? { ...lord, ...saved, ...getSafePosition(saved.x, saved.z), troops: cloneTroops(saved.troops) } : lord
    })
    for (const saved of data.worldLords ?? []) {
      if (!saved.factionId.startsWith('rebel_') || worldLords.value.some(lord => lord.id === saved.id)) continue
      worldLords.value.push({ ...saved, ...getSafePosition(saved.x, saved.z), troops: cloneTroops(saved.troops) })
    }
    activeAiSieges.value = (data.activeAiSieges ?? []).filter((siege) => (
      towns.some((town) => town.id === siege.townId && town.settlementType !== 'village')
      && worldLords.value.some((lord) => lord.id === siege.attackerLordId)
    )).map((siege) => ({ ...siege, progress: Math.max(0, Math.min(1, siege.progress)) }))
    freeLostDungeons()
    playerCaravans.value = (data.playerCaravans ?? []).map((caravan) => ({
      ...caravan, ...getSafePosition(caravan.x, caravan.z), cargo: caravan.cargo ? { ...caravan.cargo } : null,
    }))
    caravanReports.value = [...(data.caravanReports ?? [])]
    customWeapons.value = { ...data.customWeapons }
    villagerParties.value = (data.villagerParties ?? []).filter((party) => (
      towns.some((town) => town.id === party.villageId) && towns.some((town) => town.id === party.destinationId)
    )).map((party) => ({ ...party, ...getSafePosition(party.x, party.z), cargo: { ...party.cargo } }))
  }

  // 记录敌军击败日，普通敌军次日刷新，首领则永久保留击败状态。
  function markEnemyDefeated(enemyId: string, defeatedDay = worldDay.value): void {
    const camp = banditHideouts.value.find(entry => entry.id === enemyId)
    if (camp) {
      camp.discovered = false
      camp.respawnDay = defeatedDay + 7
      raidParty.value = []
      raidTargetId.value = null
      return
    }
    if (worldLords.value.some((lord) => lord.id === enemyId)) {
      recoverLord(enemyId)
      return
    }
    const enemy = worldEnemies.value.find((entry) => entry.id === enemyId)
    if (!enemy) return
    enemy.defeated = true
    enemy.defeatedDay = Number.isFinite(defeatedDay) ? Math.max(1, Math.floor(defeatedDay)) : worldDay.value
  }

  function setWorldConfig(config: WorldMapConfig): void {
    worldConfig.value = {
      ...config,
      chunks: [...config.chunks],
      roadNodes: [...config.roadNodes],
      roadSegments: [...(config.roadSegments ?? [])],
    }
    initializeTownStates(1)
    worldDay.value = 1
    worldEnemies.value = []
    activeAiSieges.value = []
    initializeSandbox()
    maintainWorldEnemies()
  }

  // 商店与装备查询共用本次战役的锻造图鉴。
  function getItem(itemId: string): ItemConfig | undefined {
    return itemId.startsWith('custom_wpn_') ? customWeapons.value[itemId] : items.find((item) => item.id === itemId)
  }

  function isOpenCity(townId: string): boolean {
    const state = townStates.value[townId]
    return cities.some((town) => town.id === townId) && !!state && state.ownerId !== 'enemy'
      && !isFactionHostile(state.ownerFactionId) && state.raidedUntilDay <= worldDay.value
  }

  // 战时运输受阻，特产村遭劫时相应商品额外短缺。
  function getMarketConditions(townId: string, itemId: string) {
    const state = townStates.value[townId]!
    const villages = suppliers.get(townId) ?? []
    const available = villages.filter((village) => townStates.value[village.id]!.raidedUntilDay <= worldDay.value
      && townStates.value[village.id]!.ownerFactionId === state.ownerFactionId)
    return {
      war: state.diplomacyStatus === 'war' || !!factionWars.value[state.ownerFactionId]?.length,
      supplied: available.some((village) => village.production?.itemId === itemId),
      disrupted: villages.length - available.length,
    }
  }

  // 以同一市价计算双向报价，库存变动即时影响下一笔交易。
  function getItemPriceInfo(townId: string, itemId: string, mode: 'buy' | 'sell', stock?: number): ItemPriceInfo {
    const town = getTownConfig(townId)
    const item = getItem(itemId)
    const state = townStates.value[townId]
    const basePrice = item?.basePrice ?? 0
    if (!town || !state || !item || state.ownerId === 'enemy' || isFactionHostile(state.ownerFactionId)
      || state.raidedUntilDay > worldDay.value || (town.hasShop === false && state.ownerId !== 'player')) {
      return { price: 0, basePrice, ratio: 0, trend: 'normal' }
    }
    const conditions = getMarketConditions(townId, itemId)
    const produced = town.produce?.find((entry) => entry.itemId === itemId)
    const demanded = town.demand?.find((entry) => entry.itemId === itemId)
    const localPrice = itemId === 'food_ration' ? town.foodPrice ?? basePrice
      : town.production?.itemId === itemId ? basePrice * 0.7
        : town.settlementType === 'town' ? produced?.buyPrice ?? demanded?.sellPrice ?? basePrice : basePrice
    const target = itemId === 'food_ration' ? 80 : town.production?.itemId === itemId ? 12 : 24
    // 买入按出库前、卖出按入库后的同一库存档位报价，反向交易必经相同的价格区间。
    const quantity = (stock ?? state.marketStock[itemId] ?? target) + (mode === 'sell' ? 1 : 0)
    const pressure = (1 - quantity / target) * 0.65
    const scarcity = (conditions.war ? 0.1 : 0) + conditions.disrupted * 0.14 - (conditions.supplied ? 0.06 : 0)
    const market = Math.min(1.65, Math.max(0.55, localPrice / basePrice + pressure + scarcity))
    // 贸易品比旧装备的收购折损更小。
    const ratio = mode === 'buy' ? market : Math.max(0.55, market * (item.category === 'trade' ? 0.85 : 0.7))
    const price = Math.max(Math.ceil(basePrice * 0.55), Math.min(Math.floor(basePrice * 1.65), Math.round(basePrice * ratio)))
    return { price, basePrice, ratio, trend: ratio < 0.9 ? 'cheap' : ratio > 1.1 ? 'expensive' : 'normal' }
  }

  function getItemTownPrice(townId: string, itemId: string, mode: 'buy' | 'sell'): number {
    return getItemPriceInfo(townId, itemId, mode).price
  }

  function getTownConfig(townId: string): TownConfig | undefined {
    return towns.find((town) => town.id === townId)
  }

  function assessEncounter(enemyId: string, playerPower: number): EncounterAssessment {
    siegeTownId.value = null
    const hideout = banditHideouts.value.find(camp => camp.id === enemyId && camp.id === raidTargetId.value)
    const lord = worldLords.value.find((entry) => entry.id === enemyId)
    if (lord) encounterLordId.value = lord.id
    const enemy = worldEnemies.value.find((entry) => entry.id === enemyId)
    const template = enemyTemplates.find((entry) => entry.id === enemy?.templateId || entry.id === enemyId)
    const source = hideout?.troops ?? lord?.troops ?? enemy?.troops ?? template?.squads ?? []
    const estimatedPower = source.reduce((sum, stack) => (
      sum + (troops.find((troop) => troop.id === stack.troopId)?.powerScore ?? 0) * stack.count
    ), 0)
    const ratio = estimatedPower > 0 ? playerPower / estimatedPower : Number.POSITIVE_INFINITY
    const outcome = ratio >= 1.35 ? 'favorable' : ratio >= 0.75 ? 'even' : 'dangerous'
    const label = outcome === 'favorable' ? '大优' : outcome === 'even' ? '势均力敌' : '极度危险'
    return {
      enemyPartyId: enemy?.id ?? enemyId,
      estimatedPower,
      playerPower,
      outcome,
      label,
      recommended: outcome !== 'dangerous',
      enemyTroops: cloneTroops(source),
      ...(hideout ? { playerTroops: cloneTroops(raidParty.value) } : {}),
      encounterType: lord ? 'lord' : 'bandit',
      hostile: lord ? isFactionHostile(lord.factionId) : true,
      ...(lord ? { factionId: lord.factionId } : {}),
    }
  }

  function startRetreatImmunity(seconds = 3): void {
    retreatImmunityRemaining.value = Math.max(retreatImmunityRemaining.value, seconds)
  }

  function tickRetreatImmunity(deltaSeconds: number): void {
    retreatImmunityRemaining.value = Math.max(0, retreatImmunityRemaining.value - Math.max(0, deltaSeconds))
  }

  initializeTownStates()
  initializeSandbox()
  maintainWorldEnemies()

  return {
    worldConfig,
    worldBounds,
    townStates,
    playerTownCount,
    worldEnemies,
    notables, syncRecruitStock, changeNotableRelation, clanParties, banditHideouts, questCaravans,
    siegeTownId, siegeBonus, raidParty, raidTargetId,
    worldLords,
    activeAiSieges,
    urgentDefenseAlerts,
    capturedLords,
    executedLordIds,
    playerCaravans,
    caravanReports,
    customWeapons,
    encounterLordId,
    villagerParties,
    factionWars,
    playerFactionId,
    lastDiplomacyDay,
    worldDay,
    factions,
    getSafePosition,
    initializeSandbox,
    hydrateSandbox,
    processSandboxDay,
    raidVillage,
    recoverLord,
    areFactionsAtWar,
    isFactionHostile,
    setFactionWar,
    getFactionClans,
    spawnTownRebellion,
    startAiSiege,
    removeAiSiege,
    retreatImmunityRemaining,
    initializeTownStates,
    refreshTownStates,
    processDailyKingdomEconomy,
    collectKingdomTaxes,
    setTownOwnership,
    setTownDiplomacy,
    getTownDefenseTroops,
    findThreateningEnemyForTown,
    assessSiegeEncounter,
    applyGarrisonCasualties,
    maintainWorldEnemies,
    markEnemyDefeated,
    hydrateState,
    setWorldConfig,
    getItem,
    isOpenCity,
    getMarketConditions,
    getItemPriceInfo,
    getItemTownPrice,
    getTownConfig,
    assessEncounter,
    startRetreatImmunity,
    tickRetreatImmunity,
  }
})
