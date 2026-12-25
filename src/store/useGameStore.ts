import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import originsJson from '../config/origins.json'
import troopsJson from '../config/troops.json'
import culturesJson from '../config/cultures.json'
import settlementsJson from '../config/settlements.json'
import itemsJson from '../config/items.json'
import type { CultureConfig, LifeBackgroundOption, OriginConfig } from '../types/overworld'
import type {
  CharacterCreationPayload,
  DailyFinanceBreakdown,
  HeroOriginId,
  EquippedHeroState,
  KingdomFlagColor,
  KingdomState,
  CultureId,
  WorldFactionId,
  QuestProgress,
  TroopStack,
} from '../types/game'
import type { PolicyId } from '../types/politics'
import { createGameEconomy, type InventoryEntry } from './gameEconomy'
import { createGameProgression } from './gameProgression'
import { useWorldStore } from './useWorldStore'
import { createGameSkills, heroDevelopment } from './gameSkills'
import { createGameClan } from './gameClan'
import { createGameQuests } from './gameQuests'
import { createGameSiege } from './gameSiege'
import { createGamePolitics, type PoliticsDailyBreakdown } from './gamePolitics'
import { collectArmyBattleReinforcements, distributeArmyBattleCasualties } from '../overworld/OverworldPoliticsHelper'

interface TroopConfig {
  id: string
  tier: number
  dailyWage: number
  xpToUpgrade: number
  upgradeCost: number
  upgradesTo: string[]
  powerScore: number
  mounted?: boolean
  squadType?: string
}

export interface ActiveBounty {
  id: string
  townId: string
  type: 'hunt' | 'deliver'
  targetId: string
  current: number
  required: number
  rewardGold: number
}

const origins = originsJson as OriginConfig[]
const troops = troopsJson as TroopConfig[]
const cultures = culturesJson.cultures as CultureConfig[]

function cloneStack(stack: TroopStack): TroopStack {
  return { ...stack }
}

function getTroop(troopId: string): TroopConfig | undefined {
  return troops.find((troop) => troop.id === troopId)
}

export const useGameStore = defineStore('game', () => {
  const hero = ref<EquippedHeroState>({
    ...heroDevelopment({ stats: { might: 0, leadership: 0, vitality: 0 }, level: 1, statPoints: 0, originId: 'commander' }),
    name: '无名将领',
    cultureId: 'empire',
    clanName: '无名家族',
    banner: { bgColor: '#6B2D5C', sigilColor: '#D9A441', iconId: 'eagle' },
    originId: 'commander',
    level: 1,
    xp: 0,
    statPoints: 0,
    stats: { might: 0, leadership: 0, vitality: 0 },
    hp: 100,
    maxHp: 100,
    equipment: {
      mainWeaponId: null,
      rangedWeaponId: null,
      offhandShieldId: null,
      polearmWeaponId: null,
      armorId: null,
      horseId: null,
    },
  })
  const gold = ref(0)
  const food = ref(0)
  const morale = ref(100)
  const day = ref(1)
  const timeOfDay = ref(8)
  const party = ref<TroopStack[]>([])
  const inventory = ref<InventoryEntry[]>([])
  const questsState = ref<QuestProgress>({ tutorialStep: 1, activeBounty: null })
  const playerMapPos = ref({ x: 175, z: 178 })
  const battlesWon = ref(0)
  const renown = ref(0)
  const kingdom = ref<KingdomState | null>(null)
  const originSelected = ref<HeroOriginId | null>(null)
  const lastBountyReward = ref(0)
  const world = useWorldStore()
  let siege: ReturnType<typeof createGameSiege> | undefined
  // 同伴换装通过经济模块进出背包；回调仅在招募完成后的交互中执行。
  const clan = createGameClan({ hero, gold, day, renown, kingdom, playerMapPos, party,
    addInventory: (id, n): void => economy.addInventory(id, n),
    removeInventory: (id, n): number => economy.removeInventory(id, n) })
  const skills = createGameSkills(hero, clan)
  const { activeSkillModifiers, grantSkillXp, getWeaponSkill } = skills
  let politics!: ReturnType<typeof createGamePolitics>
  const playerKingdomId = computed(() => kingdom.value ? 'player'
    : politics.vassalFactionId.value ?? politics.mercenaryFactionId.value)
  const culture = computed(() => cultures.find((entry) => entry.id === hero.value.cultureId) ?? cultures[0]!)
  const culturePassives = computed(() => culture.value.passives)
  watch(() => activeSkillModifiers.value.siegeBonus + (culturePassives.value.siegeBuildBonus ?? 0), bonus => {
    world.siegeBonus = bonus
  }, { immediate: true, flush: 'sync' })

  const totalHealthyTroops = computed(() => party.value.reduce((sum, stack) => sum + stack.count, 0))
  const totalWoundedTroops = computed(() => party.value.reduce((sum, stack) => sum + stack.wounded, 0))
  const totalPartySize = computed(() => totalHealthyTroops.value + totalWoundedTroops.value + clan.partyCompanions.value.length + 1)
  const companionGeneral = computed(() => kingdom.value?.generals.find((general) => general.appointment === 'companion') ?? null)
  const companionAppointed = computed(() => Boolean(companionGeneral.value))
  const companionMightBonus = computed(() => companionGeneral.value?.trait === 'warrior' ? 3 : 0)
  const partyCapacity = computed(() => (
    20 + clan.clanTier.value * 20 + activeSkillModifiers.value.partyCapacity
    + (politics?.clanPolicyEffects.value.partyCapacity ?? 0)
    + (companionAppointed.value ? 15 : 0)
  ))
  const commandMorale = computed(() => Math.min(115, morale.value + (companionAppointed.value ? 15 : 0)))
  const dailyFoodCost = computed(() => Math.ceil(totalPartySize.value * 0.2))
  function wages(stacks: TroopStack[]): number {
    return stacks.reduce((sum, stack) => {
      const config = getTroop(stack.troopId)
      return sum + (stack.count + stack.wounded) * (config?.dailyWage ?? 1)
    }, 0)
  }
  const dailyWageCost = computed(() => Math.ceil((wages(party.value) + clan.partyCompanions.value.length * 5)
    * (1 - activeSkillModifiers.value.partyWageReduction)))
  const cavalryRatio = computed(() => {
    const total = totalHealthyTroops.value + totalWoundedTroops.value
    if (total === 0) return 0
    const cavalry = party.value.reduce((sum, stack) => {
      const config = getTroop(stack.troopId)
      return sum + (config?.mounted ? stack.count + stack.wounded : 0)
    }, 0)
    return cavalry / total
  })
  const playerPowerScore = computed(() => {
    const troopPower = party.value.reduce((sum, stack) => {
      const power = getTroop(stack.troopId)?.powerScore ?? 0
      return sum + power * stack.count + power * stack.wounded * 0.5
    }, 0)
    const power = troopPower + companionPower.value + (hero.value.stats.might + companionMightBonus.value) * 12 + hero.value.stats.vitality * 5 + hero.value.level * 20
    return Math.round(power * (1 + activeSkillModifiers.value.tacticsPower))
  })
  const canFoundKingdom = computed(() => clan.clanTier.value >= 4 && world.playerTownCount >= 1 && !kingdom.value)
  const hasUnifiedKingdom = computed(() => politics?.victoryStats.value.victory ?? false)

  // 同文化总督按谋士税率结算，并在每日到账之后提升当地繁荣。
  const governors = computed(() => {
    const generals = kingdom.value?.generals.filter(g => g.appointment === 'governor' && g.townId) ?? []
    const assigned = clan.companions.value.filter(c => c.governorTownId && world.townStates[c.governorTownId]?.ownerId === 'player')
    const local = assigned.filter(c => world.getTownConfig(c.governorTownId!)?.culture === c.cultureId).map(c => c.governorTownId!)
    return { local, all: [...generals.map(g => g.townId!), ...assigned.map(c => c.governorTownId!)],
      bonus: [...generals.filter(g => g.trait === 'strategist').map(g => g.townId!), ...local] }
  })
  const politicsDailyBreakdown = ref<PoliticsDailyBreakdown | null>(null)
  const dailyFinanceBreakdown = computed<DailyFinanceBreakdown>(() => {
    const perks = activeSkillModifiers.value
    const mainPartyWage = dailyWageCost.value
    const clanPartiesWage = clan.clanParties.value.reduce((sum, group) => sum
      + Math.ceil((5 + wages(group.troops)) * (1 - perks.partyWageReduction)), 0)
    const discount = (culturePassives.value.garrisonWageDiscount ?? 0) + perks.garrisonWageReduction
    const garrisonWage = Object.values(world.townStates).reduce((sum, town) => sum
      + (town.ownerId === 'player' ? Math.ceil(wages(town.garrison) * Math.max(0, 1 - discount)) : 0), 0)
    const { workshopIncome, caravanIncome } = economy.dailyBusiness.value
    const politicsDaily = politicsDailyBreakdown.value
    const baseFiefTaxIncome = world.processDailyKingdomEconomy(governors.value.all, governors.value.bonus, 'preview')
    const politicsFiefTaxIncome = politicsDaily?.fiefTaxIncome ?? 0
    const fiefTaxIncome = baseFiefTaxIncome + politicsFiefTaxIncome
    const mercenaryWage = politicsDaily?.mercenaryWage ?? 0
    const fiefMaintenance = politicsDaily?.fiefMaintenance ?? 0
    const dailyTributeNet = politicsDaily?.dailyTributeNet ?? politics?.dailyTributeNet.value ?? 0
    const politicsNet = politicsDaily?.netGoldChange ?? 0
    // 政治日结已直接记入金币；账本展示封地税时需从政治净额中扣除，避免重复计税。
    const netDailyChange = workshopIncome + caravanIncome + fiefTaxIncome - politicsFiefTaxIncome
      - mainPartyWage - clanPartiesWage - garrisonWage + politicsNet
    return {
      mainPartyWage, clanPartiesWage, garrisonWage, workshopIncome, caravanIncome, fiefTaxIncome,
      mercenaryWage, fiefMaintenance, dailyTributeNet, netDailyChange,
    }
  })

  // 日终先冻结收入与军饷，再更新市场、属性和库存，避免新一天的价格倒算昨日收入。
  function processNewDay(): void {
    const politicsDaily = politics.tickDailyPolitics()
    politicsDailyBreakdown.value = politicsDaily
    for (const alert of politicsDaily.rebellionAlerts) {
      world.spawnTownRebellion(alert.townId, alert.rebelFactionId, day.value)
    }
    const ledger = dailyFinanceBreakdown.value
    processDailyBusiness()
    gold.value = Math.max(0, gold.value + ledger.netDailyChange - politicsDaily.netGoldChange)
    world.processDailyKingdomEconomy(governors.value.all, governors.value.bonus, 'direct')
    for (const id of governors.value.local) {
      const town = world.townStates[id]!
      town.prosperity = Math.min(100, town.prosperity + 2)
    }
    day.value++
    economy.refreshSmithingOrders()
    const leading = totalHealthyTroops.value > 0
    if (food.value >= dailyFoodCost.value) {
      food.value -= dailyFoodCost.value
      if (leading) grantSkillXp('steward', 12 + totalPartySize.value * 0.5)
    } else {
      food.value = 0
      morale.value = Math.max(0, morale.value - 12)
    }
    grantSkillXp('steward', world.playerTownCount * 12)
    if (leading && morale.value >= 75) grantSkillXp('leadership', 12 + totalHealthyTroops.value * 0.5)
    const bonuses = activeSkillModifiers.value
    for (const stack of party.value) {
      const healed = Math.min(stack.wounded, Math.ceil(stack.wounded * (0.25 + bonuses.healing)))
      stack.wounded -= healed
      stack.count += healed
      grantSkillXp('medicine', healed * 12)
    }
    // 外派部队自行救治，使用领队医术，不计入主角的治疗经验。
    for (const group of clan.clanParties.value) {
      const medicine = clan.companions.value.find(member => member.id === group.leaderId)?.skills.medicine ?? 0
      for (const stack of group.troops) {
        const healed = Math.min(stack.wounded, Math.ceil(stack.wounded * (0.25 + medicine * 0.0008)))
        stack.wounded -= healed
        stack.count += healed
      }
    }
    // 俘虏按栈提升顺从度，士气和统御加成在扣粮后计算。
    const bonus = (morale.value >= 80 ? 4 : 0) + Math.min(10, Math.floor(hero.value.stats.leadership / 2)) + bonuses.conformity
    for (const stack of progression.prisoners.value) {
      stack.conformity = Math.min(100, stack.conformity + 18 + Math.floor(Math.random() * 11) + bonus)
    }
    world.processSandboxDay(day.value)
    questSystem.processQuestDay()
    world.maintainWorldEnemies(day.value)
  }

  // 逐日完成一次完整结算，使长时间等待与分日行军结果一致。
  function advanceTime(deltaHours: number): void {
    if (!Number.isFinite(deltaHours) || deltaHours <= 0) return
    siege?.advanceSiegeHours(deltaHours)
    if (economy.smithingStamina.value < 100 && economy.currentTownId.value
      && useWorldStore().isOpenCity(economy.currentTownId.value)) {
      economy.smithingStamina.value = Math.min(100, economy.smithingStamina.value + deltaHours * 10)
    }
    timeOfDay.value += deltaHours
    while (timeOfDay.value >= 24) {
      timeOfDay.value -= 24
      processNewDay()
    }
  }

  const { processDailyBusiness, ...economy } = createGameEconomy({
    hero,
    gold,
    food,
    morale,
    party,
    inventory,
    playerMapPos,
    day,
    renown,
    maxWorkshops: clan.maxWorkshops,
    maxCaravans: clan.maxCaravans,
    grantSkillXp, activeSkillModifiers,
    dailyFoodCost: () => dailyFoodCost.value,
  }, advanceTime, (townId) => useWorldStore().townStates[townId]?.ownerId)
  const progression = createGameProgression({
    hero,
    grantSkillXp, getWeaponSkill, activeSkillModifiers,
    // 沿用 v2.3 存档的到期日表，独立前缀隔开发布者冷却；伤员次日恢复出战。
    woundCompanions(ids): void {
      for (const id of ids) questSystem.questCooldowns.value[`wound:${id}`] = day.value + 1
    },
    gold,
    morale,
    party,
    quests: questsState,
    playerMapPos,
    battlesWon,
    renown,
    lastBountyReward,
    day,
    partyCapacity,
    totalPartySize,
  }, economy.addInventory, () => totalHealthyTroops.value, (enemyTemplateId) => {
    // 惰性查询世界击败记录，避免商店初始化时产生循环依赖。
    return useWorldStore().worldEnemies.some((enemy) => enemy.templateId === enemyTemplateId && enemy.defeated)
  })
  const questSystem = createGameQuests({ hero, gold, day, timeOfDay, food, renown, party, inventory, playerMapPos,
    grantSkillXp, activeSkillModifiers, lordRelations: progression.lordRelations, removeInventory: economy.removeInventory })
  politics = createGamePolitics({
    day,
    gold,
    renown,
    clanTier: clan.clanTier,
    hero,
    heroAge: computed(() => 24 + Math.floor(day.value / 365)),
    playerClanId: computed(() => 'player_clan'),
    playerKingdomId,
    kingdomName: computed(() => kingdom.value?.name ?? hero.value.clanName),
    playerCultureId: computed(() => hero.value.cultureId),
    party,
    worldLords: computed(() => world.worldLords),
    townStates: computed(() => world.townStates),
    lordRelations: progression.lordRelations,
    getTownConfig: world.getTownConfig,
    isFactionHostile: world.isFactionHostile,
    setFactionWar: world.setFactionWar,
    setTownOwnership: world.setTownOwnership,
    getFactionClans: world.getFactionClans,
    addCompanion: (companion) => {
      if (!clan.companions.value.some(entry => entry.id === companion.id)) clan.companions.value.push(companion)
    },
    grantSkillXp,
  })
  watch(
    () => [politics.politicalRank.value, politics.vassalFactionId.value, politics.mercenaryFactionId.value] as const,
    ([rank, vassalFactionId, mercenaryFactionId]) => {
      clan.politicalRank.value = rank
      world.playerFactionId = rank === 'ruler' ? 'player'
        : rank === 'vassal' ? vassalFactionId as WorldFactionId | null
          : rank === 'mercenary' ? mercenaryFactionId as WorldFactionId | null : null
    },
    { immediate: true, flush: 'sync' },
  )
  siege = createGameSiege({
    world,
    hero,
    honor: progression.honor,
    gold,
    day,
    playerMapPos,
    party,
    activeSkillModifiers,
    cultureSiegeBonus: computed(() => culturePassives.value.siegeBuildBonus ?? 0),
    lordRelations: progression.lordRelations,
    grantSkillXp,
    addInventory: economy.addInventory,
  })
  // 战斗结算后清除解围标记；胜利保留营地，失败自动撤营。
  function applyPostBattleResult(
    result: Parameters<typeof progression.applyPostBattleResult>[0],
    enemyTemplateId: string,
  ): void {
    progression.applyPostBattleResult(result, enemyTemplateId)
    if (result.battleType !== 'tournament') {
      // 战役统计与战争账本只记录真实战斗，比赛不计入征服战绩。
      const playerCasualties = result.player.killed + result.player.wounded
      const enemyCasualties = result.enemy.killed + result.enemy.wounded
      politics.campaignTotals.value.battlesFought += 1
      politics.campaignTotals.value.troopsLost += playerCasualties
      politics.campaignTotals.value.enemiesDefeated += result.enemy.killed
      politics.campaignTotals.value.goldEarned += Math.max(0, result.copperGained)
      if (result.victory) politics.campaignTotals.value.battlesWon += 1
      if (result.victory && result.battleType === 'siege_defense') politics.campaignTotals.value.siegesWon += 1
      const enemyLord = world.worldLords.find(lord => lord.id === enemyTemplateId)
      const enemyFactionId = enemyLord?.factionId ?? world.getTownConfig(enemyTemplateId)?.ownerFactionId
      if (result.victory && enemyFactionId) {
        // 胜利按敌军损失奖励影响力，并更新该阵营战争损失。
        politics.influence.value += Math.max(5, Math.min(25, 5 + Math.floor(enemyCasualties / 4)))
      }
      if (enemyFactionId) {
        politics.recordWarEvent(enemyFactionId, {
          ourCasualties: playerCasualties,
          enemyCasualties,
          ourCapturedLords: result.victory && result.capturedLordId ? 1 : 0,
        })
      }
    }
    const reliefLordId = siege?.siegeReliefLordId.value
    if (reliefLordId) siege?.resolveSiegeReliefEncounter(reliefLordId, result.victory === true)
  }

  // 围城夺地后同步战争统计，并在封臣身份下开启封地投票。
  function resolveSiegeConquest(townId?: string): boolean {
    const conqueredTownId = townId ?? siege?.activeSiegeCamp.value?.townId
    const previousFactionId = conqueredTownId ? world.townStates[conqueredTownId]?.ownerFactionId : undefined
    if (!siege?.resolveSiegeConquest(conqueredTownId)) return false
    politics.campaignTotals.value.siegesWon += 1
    if (previousFactionId && previousFactionId !== 'player' && previousFactionId !== world.playerFactionId) {
      politics.influence.value += 10
      politics.recordWarEvent(previousFactionId, { ourCapturedFiefs: 1 })
    }
    if (politics.politicalRank.value === 'vassal' && conqueredTownId) {
      const vassalFactionId = politics.vassalFactionId.value
      const conquered = world.townStates[conqueredTownId]
      if (conquered && vassalFactionId) conquered.ownerFactionId = vassalFactionId as WorldFactionId
      const fief = politics.ensureFiefState(conqueredTownId)
      if (fief && vassalFactionId) fief.ownerFactionId = vassalFactionId
      politics.openFiefElection(conqueredTownId, true)
    }
    return true
  }

  // 汇总地图上已加入玩家军团、且能赶到战场的领主部队。
  function getArmyBattleReinforcements() {
    const army = politics.activeArmy.value
    const joined = army?.status === 'active' ? army.joinedLords.flatMap(member => {
      const lord = world.worldLords.find(entry => entry.id === member.id)
      return lord ? [lord] : []
    }) : []
    return collectArmyBattleReinforcements(playerMapPos.value, joined)
  }

  // 将参战军团领主的损失分配回世界部队并同步军团快照。
  function applyArmyBattleCasualties(participatingLordIds: string[], casualtyRatio: number) {
    const army = politics.activeArmy.value
    if (!army || army.status !== 'active') return []
    const joined = army.joinedLords.flatMap(member => {
      const lord = world.worldLords.find(entry => entry.id === member.id)
      return lord ? [lord] : []
    })
    const casualties = distributeArmyBattleCasualties(joined, participatingLordIds, casualtyRatio)
    politics.campaignTotals.value.troopsLost += casualties.reduce((sum, entry) => sum + entry.lost, 0)
    for (const member of army.joinedLords) {
      const lord = world.worldLords.find(entry => entry.id === member.id)
      if (lord) member.troops = lord.troops.map(cloneStack)
    }
    return casualties
  }
  // 只从健康随队同伴计算坐镇战力，伤员仍需口粮与军饷。
  const woundedCompanionIds = computed(() => Object.entries(questSystem.questCooldowns.value)
    .filter(([key, until]) => key.startsWith('wound:') && until > day.value).map(([key]) => key.slice(6)))
  const companionPower = computed(() => clan.partyCompanions.value.filter(c => !woundedCompanionIds.value.includes(c.id))
    .reduce((sum, member) => sum + 30 + Object.values(member.equipment)
      .reduce<number>((power, id) => power + (id ? world.getItem(id)?.atk ?? world.getItem(id)?.armor ?? 0 : 0), 0), 0))

  // 搭建攻城器械需要在敌方城门附近消耗实际时间，工程师与文化被动缩短工期。
  function prepareSiege(townId: string): boolean {
    if (!siege || (!siege.activeSiegeCamp.value && !siege.startSiegeCamp(townId))) return false
    if (siege.activeSiegeCamp.value?.townId !== townId) return false
    advanceTime(12 / Math.max(1, siege.buildRatePerHour.value))
    return true
  }

  // 出身初始化也通过任务结算领奖，避免初始十人队伍跳过奖励。
  function initFromOrigin(originId: HeroOriginId, heroName = '无名将领'): void {
    const origin = origins.find((entry) => entry.id === originId)
    if (!origin) throw new Error(`未知出身：${originId}`)
    const maxHp = 100 + origin.stats.vitality * 10
    hero.value = {
      ...heroDevelopment({ stats: origin.stats, level: 1, statPoints: 0, originId }),
      name: heroName,
      cultureId: origin.cultureId ?? 'empire',
      clanName: `${heroName.trim() || '无名'}家族`,
      banner: { bgColor: '#6B2D5C', sigilColor: '#D9A441', iconId: 'eagle' },
      lifeBackgroundIds: [],
      originId,
      level: 1,
      xp: 0,
      statPoints: 0,
      stats: { ...origin.stats },
      hp: maxHp,
      maxHp,
      equipment: {
        mainWeaponId: origin.equipment.mainWeaponId,
        rangedWeaponId: origin.equipment.rangedWeaponId ?? null,
        offhandShieldId: null,
        polearmWeaponId: null,
        armorId: origin.equipment.armorId,
        horseId: origin.equipment.horseId ?? null,
      },
    }
    gold.value = origin.startingGold
    food.value = origin.startingFood
    morale.value = 100
    day.value = 1
    timeOfDay.value = 8
    // 直接选出身与自建角色都重置地图、战俘、产业和锻造档案。
    useWorldStore().setWorldConfig(useWorldStore().worldConfig)
    economy.restoreEconomy()
    progression.restoreProgression()
    clan.restoreClan()
    questSystem.restoreQuests()
    party.value = origin.startingParty.map(cloneStack)
    inventory.value = []
    for (const itemId of Object.values(origin.equipment)) {
      if (itemId) economy.addInventory(itemId, 1)
    }
    questsState.value = { tutorialStep: 1, activeBounty: null }
    progression.checkTutorialProgress({ type: 'recruit', amount: totalHealthyTroops.value })
    playerMapPos.value = useWorldStore().getSafePosition(175, 178)
    battlesWon.value = 0
    renown.value = 0
    kingdom.value = null
    politics.hydratePoliticsSnapshot(null)
    clan.politicalRank.value = 'independent'
    originSelected.value = originId
    lastBountyReward.value = 0
  }

  // 四个人生阶段各选一项，缺省选项按阶段补齐，避免重复叠加奖励。
  function initFromCharacterCreation(payload: CharacterCreationPayload): void {
    const selectedCulture = cultures.find((entry) => entry.id === payload.cultureId)
    if (!selectedCulture) throw new Error('未知文化')
    const selected = culturesJson.characterCreation.stages.map((stage) => (
      stage.options.find((option) => payload.backgroundIds.includes(option.id)) ?? stage.options[0]!
    )) as LifeBackgroundOption[]
    const cleanName = payload.heroName.trim().slice(0, 24) || '无名旅人'
    initFromOrigin('commander', cleanName)
    const fallbackBanner = {
      bgColor: selectedCulture.primaryColor, sigilColor: selectedCulture.secondaryColor,
      iconId: selectedCulture.bannerIconId,
    }
    const banner = payload.banner ?? fallbackBanner
    hero.value.cultureId = payload.cultureId
    hero.value.clanName = payload.clanName.trim().slice(0, 24) || `${cleanName}家族`
    hero.value.banner = {
      bgColor: /^#[0-9a-f]{6}$/i.test(banner.bgColor) ? banner.bgColor : fallbackBanner.bgColor,
      sigilColor: /^#[0-9a-f]{6}$/i.test(banner.sigilColor) ? banner.sigilColor : fallbackBanner.sigilColor,
      iconId: culturesJson.characterCreation.bannerIcons.some((icon) => icon.id === banner.iconId)
        ? banner.iconId : fallbackBanner.iconId,
    }
    hero.value.lifeBackgroundIds = selected.map((option) => option.id)
    hero.value.stats = { might: 4, leadership: 4, vitality: 4 }
    hero.value.equipment = { offhandShieldId: null, polearmWeaponId: null, ...selectedCulture.startingEquipment }
    gold.value = selectedCulture.startingGold
    food.value = selectedCulture.startingFood
    party.value = selectedCulture.startingParty.map(cloneStack)
    inventory.value = []
    for (const option of selected) {
      for (const stat of ['might', 'leadership', 'vitality'] as const) hero.value.stats[stat] += option.stats[stat] ?? 0
      gold.value += option.goldBonus
      food.value += option.foodBonus
      if (party.value[0]) party.value[0].count += option.cultureTroopBonus
      for (const itemId of option.equipmentIds) {
        const item = itemsJson.find((entry) => entry.id === itemId)
        if (!item) continue
        economy.addInventory(itemId, 1)
        if (item.category === 'horse') hero.value.equipment.horseId = itemId
        else if (item.category === 'armor') hero.value.equipment.armorId = itemId
        else if ('weaponType' in item && item.weaponType === 'bow') hero.value.equipment.rangedWeaponId = itemId
        else if (item.category === 'weapon') hero.value.equipment.mainWeaponId = itemId
      }
    }
    for (const itemId of Object.values(hero.value.equipment)) {
      if (itemId && !inventory.value.some((entry) => entry.itemId === itemId)) economy.addInventory(itemId, 1)
    }
    hero.value.maxHp = 100 + hero.value.stats.vitality * 10
    Object.assign(hero.value, heroDevelopment(hero.value))
    hero.value.hp = hero.value.maxHp
    politics.hydratePoliticsSnapshot(null)
    const home = settlementsJson.find((entry) => entry.id === selectedCulture.startingSettlementId)!
    playerMapPos.value = useWorldStore().getSafePosition(home.x, home.z + 4)
    questsState.value = { tutorialStep: 1, activeBounty: null }
    progression.checkTutorialProgress({ type: 'recruit', amount: totalHealthyTroops.value })
  }

  // 对外保留原双参数招募接口，由主商店提供当前带兵上限。
  function recruitTroop(troopId: string, cost: number, townId?: string, notableId?: string, slotIndex?: number): boolean {
    // 旧界面没有传据点 ID，按当前进城半径找到来源；新界面可直接指定据点。
    const town = settlementsJson.find((entry) => townId ? entry.id === townId
      : Math.hypot(entry.x - playerMapPos.value.x, entry.z - playerMapPos.value.z) < 4.2)
    const state = town ? world.townStates[town.id] : undefined
    const people = town && world.notables[town.id]
    const source = people?.filter(person => !notableId || person.id === notableId).flatMap(person => person.slots
      .filter((slot, index) => slot.troopId === troopId && slot.stock > 0 && person.relation >= slot.requiredRelation
        && (slotIndex === undefined || index === slotIndex)))[0]
    // 旧版无据点调用可补普通兵，高阶兵与贵族兵必须有可用的兵源。
    const template = troopsJson.find(troop => troop.id === troopId)
    if ((townId && !state) || ((people || notableId) && !source)
      || (!state && template && (template.isNoble || template.tier > 2))) return false
    if (people) world.syncRecruitStock(town!.id)
    if (state && (state.raidedUntilDay > day.value || state.ownerId === 'enemy'
      || !state.availableRecruits.includes(troopId) || (state.recruitStock[troopId] ?? 0) < 1)) return false
    const discount = getTroop(troopId)?.squadType === 'infantry' ? culturePassives.value.recruitCostDiscount ?? 0 : 0
    if (!progression.recruitTroop(troopId, Math.ceil(cost * (1 - discount)), partyCapacity.value)) return false
    if (source) {
      source.stock--
      world.syncRecruitStock(town!.id)
    } else if (state) {
      state.recruitStock[troopId] = (state.recruitStock[troopId] ?? 1) - 1
      if (state.recruitStock[troopId] === 0) state.availableRecruits = state.availableRecruits.filter((id) => id !== troopId)
    }
    return true
  }

  // 兼容旧角色页的三项加点按钮。
  function allocateStat(stat: 'might' | 'leadership' | 'vitality'): boolean {
    return skills.allocateAttribute(({ might: 'vigor', leadership: 'social', vitality: 'endurance' } as const)[stat])
  }

  // 建国前校验控城与战绩，并创建三个可任命部将。
  function foundKingdom(
    name = '大夏',
    flagColor: KingdomFlagColor = 'vermilion',
    options: { cultureId?: CultureId; initialPolicies?: PolicyId[] } = {},
  ): boolean {
    const normalizedName = name.trim()
    if (!canFoundKingdom.value || !/^[\u4e00-\u9fff]{1,4}$/.test(normalizedName)) return false
    if (politics.politicalRank.value !== 'independent' && !politics.leaveCurrentKingdom(true).success) return false
    const founded = politics.foundPlayerKingdom({
      kingdomId: 'player',
      cultureId: options.cultureId ?? hero.value.cultureId,
      initialPolicies: options.initialPolicies,
    })
    if (!founded.success) return false
    kingdom.value = {
      name: normalizedName,
      flagColor,
      foundedDay: day.value,
      generals: [
        { id: 'liang-hu', name: '梁虎', trait: 'warrior', appointment: null, townId: null },
        { id: 'shen-ce', name: '沈策', trait: 'strategist', appointment: null, townId: null },
        { id: 'gao-shou', name: '高守', trait: 'warden', appointment: null, townId: null },
      ],
    }
    world.playerFactionId = 'player'
    progression.checkTutorialProgress({ type: 'foundKingdom' })
    return true
  }

  function collectKingdomTaxes(): { gold: number; food: number } {
    if (!kingdom.value) return { gold: 0, food: 0 }
    const income = useWorldStore().collectKingdomTaxes()
    gold.value += income.gold
    food.value += income.food
    return income
  }

  // 调拨时只转移健康士兵，并从随身队伍扣除同等数量。
  function stationGarrison(townId: string, troopId: string, requestedCount: number): boolean {
    const worldStore = useWorldStore()
    const state = worldStore.townStates[townId]
    const count = Math.floor(requestedCount)
    const stack = party.value.find((entry) => entry.troopId === troopId)
    if (!kingdom.value || !state || state.ownerId !== 'player' || !stack || !Number.isFinite(count) || count < 1 || stack.count < count) {
      return false
    }
    stack.count -= count
    if (stack.count === 0 && stack.wounded === 0) party.value = party.value.filter((entry) => entry !== stack)
    const garrisonStack = state.garrison.find((entry) => entry.troopId === troopId)
    if (garrisonStack) garrisonStack.count += count
    else state.garrison.push({ troopId, count, wounded: 0, xpPool: 0 })
    return true
  }

  function recallGarrison(townId: string, troopId: string, requestedCount: number): boolean {
    const state = useWorldStore().townStates[townId]
    const count = Math.floor(requestedCount)
    const stack = state?.garrison.find((entry) => entry.troopId === troopId)
    if (!kingdom.value || !state || state.ownerId !== 'player' || !stack || !Number.isFinite(count) || count < 1 || stack.count < count || totalPartySize.value + count > partyCapacity.value) {
      return false
    }
    stack.count -= count
    if (stack.count === 0 && stack.wounded === 0) state.garrison = state.garrison.filter((entry) => entry !== stack)
    const partyStack = party.value.find((entry) => entry.troopId === troopId)
    if (partyStack) partyStack.count += count
    else party.value.push({ troopId, count, wounded: 0, xpPool: 0 })
    return true
  }

  function resolveTownDiplomacy(townId: string, action: 'pacify' | 'declareWar'): boolean {
    const worldStore = useWorldStore()
    const state = worldStore.townStates[townId]
    if (!kingdom.value || !state || state.ownerId === 'player') return false
    if (action === 'declareWar') {
      if (state.ownerId === 'enemy') return false
      return worldStore.setFactionWar(worldStore.playerFactionId ?? 'player', state.ownerFactionId, true)
    }
    if (state.ownerId !== 'neutral' || renown.value < 40 || gold.value < 500) return false
    gold.value -= 500
    // 声望是累计家族资历，安抚仅消耗金钱。
    return worldStore.setTownOwnership(townId, 'player')
  }

  function appointGeneral(
    generalId: string,
    appointment: 'governor' | 'companion' | null,
    townId: string | null = null,
  ): boolean {
    const general = kingdom.value?.generals.find((entry) => entry.id === generalId)
    const state = townId ? useWorldStore().townStates[townId] : null
    if (!general || (appointment === 'governor' && (!state || state.ownerId !== 'player'))) return false
    if (appointment === 'companion' && kingdom.value) {
      for (const other of kingdom.value.generals) {
        if (other.id !== generalId && other.appointment === 'companion') {
          other.appointment = null
          other.townId = null
        }
      }
    } else if (appointment === 'governor' && townId && kingdom.value) {
      for (const member of clan.companions.value) if (member.governorTownId === townId) member.governorTownId = null
      for (const other of kingdom.value.generals) {
        if (other.id !== generalId && other.appointment === 'governor' && other.townId === townId) {
          other.appointment = null
          other.townId = null
        }
      }
    }
    general.appointment = appointment
    general.townId = appointment === 'governor' ? townId : null
    return true
  }

  function hasWardenGovernor(townId: string): boolean {
    return kingdom.value?.generals.some(
      (general) => general.appointment === 'governor' && general.townId === townId && general.trait === 'warden',
    ) ?? false
  }

  function holdCoronation(): boolean {
    if (!kingdom.value || !hasUnifiedKingdom.value || kingdom.value.coronationHeld) return false
    kingdom.value.coronationHeld = true
    gold.value += 1000
    renown.value += 50
    morale.value = 100
    return true
  }

  return {
    hero,
    culture,
    culturePassives,
    gold,
    food,
    morale,
    day,
    timeOfDay,
    party,
    inventory,
    quests: questsState,
    playerMapPos,
    battlesWon,
    renown,
    kingdom,
    originSelected,
    lastBountyReward,
    totalHealthyTroops,
    totalWoundedTroops,
    totalPartySize,
    partyCapacity,
    companionMightBonus,
    companionPower,
    woundedCompanionIds,
    commandMorale,
    dailyFoodCost,
    dailyWageCost,
    dailyFinanceBreakdown,
    cavalryRatio,
    playerPowerScore,
    canFoundKingdom,
    hasUnifiedKingdom,
    initFromOrigin,
    initFromCharacterCreation,
    processNewDay,
    advanceTime,
    prepareSiege,
    ...siege,
    ...economy,
    ...clan,
    ...skills,
    ...questSystem,
    ...progression,
    applyPostBattleResult,
    resolveSiegeConquest,
    getArmyBattleReinforcements,
    applyArmyBattleCasualties,
    ...politics,
    recruitTroop,
    allocateStat,
    foundKingdom,
    collectKingdomTaxes,
    stationGarrison,
    recallGarrison,
    resolveTownDiplomacy,
    appointGeneral,
    hasWardenGovernor,
    holdCoronation,
  }
})
