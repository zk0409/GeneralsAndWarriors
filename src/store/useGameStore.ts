import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import originsJson from '../config/origins.json'
import troopsJson from '../config/troops.json'
import culturesJson from '../config/cultures.json'
import settlementsJson from '../config/settlements.json'
import itemsJson from '../config/items.json'
import type { CultureConfig, LifeBackgroundOption, OriginConfig } from '../types/overworld'
import type {
  CharacterCreationPayload,
  HeroOriginId,
  EquippedHeroState,
  KingdomFlagColor,
  KingdomState,
  QuestProgress,
  TroopStack,
} from '../types/game'
import { createGameEconomy, type InventoryEntry } from './gameEconomy'
import { createGameProgression } from './gameProgression'
import { useWorldStore } from './useWorldStore'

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
  const culture = computed(() => cultures.find((entry) => entry.id === hero.value.cultureId) ?? cultures[0]!)
  const culturePassives = computed(() => culture.value.passives)

  const totalHealthyTroops = computed(() => party.value.reduce((sum, stack) => sum + stack.count, 0))
  const totalWoundedTroops = computed(() => party.value.reduce((sum, stack) => sum + stack.wounded, 0))
  const totalPartySize = computed(() => totalHealthyTroops.value + totalWoundedTroops.value + 1)
  const companionGeneral = computed(() => kingdom.value?.generals.find((general) => general.appointment === 'companion') ?? null)
  const companionAppointed = computed(() => Boolean(companionGeneral.value))
  const companionMightBonus = computed(() => companionGeneral.value?.trait === 'warrior' ? 3 : 0)
  const partyCapacity = computed(() => (
    20 + hero.value.stats.leadership * 5
    + (companionAppointed.value ? 15 : 0)
  ))
  const commandMorale = computed(() => Math.min(115, morale.value + (companionAppointed.value ? 15 : 0)))
  const dailyFoodCost = computed(() => Math.ceil(totalPartySize.value * 0.2))
  const dailyWageCost = computed(() => party.value.reduce((sum, stack) => {
    const config = getTroop(stack.troopId)
    return sum + (stack.count + stack.wounded) * (config?.dailyWage ?? 1)
  }, 0))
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
    return troopPower + (hero.value.stats.might + companionMightBonus.value) * 12 + hero.value.stats.vitality * 5 + hero.value.level * 20
  })
  const canFoundKingdom = computed(() => !kingdom.value && worldTownCount() >= 2 && (battlesWon.value >= 3 || renown.value >= 30))
  const hasUnifiedKingdom = computed(() => {
    const states = Object.values(useWorldStore().townStates)
    return Boolean(kingdom.value) && states.length > 0 && states.every((state) => state.ownerId === 'player')
  })

  function worldTownCount(): number {
    return useWorldStore().playerTownCount
  }

  // 跨日统一扣除维持费用并让伤兵逐步归队。
  function processNewDay(): void {
    day.value += 1
    gold.value = Math.max(0, gold.value - dailyWageCost.value)
    if (food.value >= dailyFoodCost.value) {
      food.value -= dailyFoodCost.value
    } else {
      food.value = 0
      morale.value = Math.max(0, morale.value - 12)
    }
    for (const stack of party.value) {
      const healed = Math.min(stack.wounded, Math.max(1, Math.ceil(stack.wounded * 0.25)))
      stack.wounded -= healed
      stack.count += healed
    }
    // 俘虏按栈提升顺从度，士气和统御加成在扣粮后计算。
    const bonus = (morale.value >= 80 ? 4 : 0) + Math.min(10, Math.floor(hero.value.stats.leadership / 2))
    for (const stack of progression.prisoners.value) {
      stack.conformity = Math.min(100, stack.conformity + 18 + Math.floor(Math.random() * 11) + bonus)
    }
    const world = useWorldStore()
    const governors = kingdom.value?.generals.filter((general) => general.appointment === 'governor' && general.townId) ?? []
    world.processDailyKingdomEconomy(governors.map((general) => general.townId!),
      governors.filter((general) => general.trait === 'strategist').map((general) => general.townId!))
    world.processSandboxDay(day.value)
    processDailyBusiness()
    world.maintainWorldEnemies(day.value)
    // 驻军军饷从据点金库扣除，帝国文化降低维护负担。
    for (const state of Object.values(world.townStates)) {
      if (state.ownerId !== 'player') continue
      const wage = state.garrison.reduce((sum, stack) => (
        sum + (getTroop(stack.troopId)?.dailyWage ?? 1) * (stack.count + stack.wounded)
      ), 0)
      state.treasury = Math.max(0, state.treasury - Math.ceil(wage * (1 - (culturePassives.value.garrisonWageDiscount ?? 0))))
    }
  }

  // 逐日完成一次完整结算，使长时间等待与分日行军结果一致。
  function advanceTime(deltaHours: number): void {
    if (!Number.isFinite(deltaHours) || deltaHours <= 0) return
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
    dailyFoodCost: () => dailyFoodCost.value,
  }, advanceTime, (townId) => useWorldStore().townStates[townId]?.ownerId)
  const progression = createGameProgression({
    hero,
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

  // 出身初始化也通过任务结算领奖，避免初始十人队伍跳过奖励。
  function initFromOrigin(originId: HeroOriginId, heroName = '无名将领'): void {
    const origin = origins.find((entry) => entry.id === originId)
    if (!origin) throw new Error(`未知出身：${originId}`)
    const maxHp = 100 + origin.stats.vitality * 10
    hero.value = {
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
    hero.value.hp = hero.value.maxHp
    const home = settlementsJson.find((entry) => entry.id === selectedCulture.startingSettlementId)!
    playerMapPos.value = useWorldStore().getSafePosition(home.x, home.z + 4)
    questsState.value = { tutorialStep: 1, activeBounty: null }
    progression.checkTutorialProgress({ type: 'recruit', amount: totalHealthyTroops.value })
  }

  // 对外保留原双参数招募接口，由主商店提供当前带兵上限。
  function recruitTroop(troopId: string, cost: number, townId?: string): boolean {
    // 旧界面没有传据点 ID，按当前进城半径找到来源；新界面可直接指定据点。
    const town = settlementsJson.find((entry) => townId ? entry.id === townId
      : Math.hypot(entry.x - playerMapPos.value.x, entry.z - playerMapPos.value.z) < 4.2)
    const state = town ? useWorldStore().townStates[town.id] : undefined
    if (state && (state.raidedUntilDay > day.value || state.ownerId === 'enemy'
      || !state.availableRecruits.includes(troopId) || (state.recruitStock[troopId] ?? 0) < 1)) return false
    const discount = getTroop(troopId)?.squadType === 'infantry' ? culturePassives.value.recruitCostDiscount ?? 0 : 0
    if (!progression.recruitTroop(troopId, Math.ceil(cost * (1 - discount)), partyCapacity.value)) return false
    if (state) {
      state.recruitStock[troopId] = (state.recruitStock[troopId] ?? 1) - 1
      if (state.recruitStock[troopId] === 0) state.availableRecruits = state.availableRecruits.filter((id) => id !== troopId)
    }
    return true
  }

  // 体魄点数同时提高气血上限和当前气血。
  function allocateStat(stat: 'might' | 'leadership' | 'vitality'): boolean {
    if (hero.value.statPoints <= 0) return false
    hero.value.stats[stat] += 1
    hero.value.statPoints -= 1
    if (stat === 'vitality') {
      hero.value.maxHp += 10
      hero.value.hp += 10
    }
    return true
  }

  // 建国前校验控城与战绩，并创建三个可任命部将。
  function foundKingdom(name = '大夏', flagColor: KingdomFlagColor = 'vermilion'): boolean {
    const normalizedName = name.trim()
    if (!canFoundKingdom.value || !/^[\u4e00-\u9fff]{1,4}$/.test(normalizedName)) return false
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
    renown.value -= 40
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
    commandMorale,
    dailyFoodCost,
    dailyWageCost,
    cavalryRatio,
    playerPowerScore,
    canFoundKingdom,
    hasUnifiedKingdom,
    initFromOrigin,
    initFromCharacterCreation,
    processNewDay,
    advanceTime,
    ...economy,
    ...progression,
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
