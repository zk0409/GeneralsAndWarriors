import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import originsJson from '../config/origins.json'
import itemsJson from '../config/items.json'
import troopsJson from '../config/troops.json'
import townsJson from '../config/towns.json'
import type { BattleResultSummary } from '../types/battle'
import type {
  BountyTemplate,
  ItemConfig,
  OriginConfig,
  TownConfig,
} from '../types/overworld'
import type {
  HeroOriginId,
  HeroState,
  QuestProgress,
  TroopStack,
} from '../types/game'

interface TroopConfig {
  id: string
  tier: 1 | 2 | 3
  dailyWage: number
  recruitCost: number
  xpToUpgrade: number
  upgradeCost: number
  upgradesTo: string[]
  powerScore: number
  mounted?: boolean
}

interface InventoryEntry {
  itemId: string
  quantity: number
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

type TutorialEvent =
  | string
  | {
      type: string
      amount?: number
      targetId?: string
      enemyTemplateId?: string
    }

const origins = originsJson as OriginConfig[]
const items = itemsJson as ItemConfig[]
const troops = troopsJson as TroopConfig[]
const towns = townsJson as TownConfig[]

function cloneStack(stack: TroopStack): TroopStack {
  return { ...stack }
}

function getItem(itemId: string): ItemConfig | undefined {
  return items.find((item) => item.id === itemId)
}

function getTroop(troopId: string): TroopConfig | undefined {
  return troops.find((troop) => troop.id === troopId)
}

function getTown(townId: string): TownConfig | undefined {
  return towns.find((town) => town.id === townId)
}

export const useGameStore = defineStore('game', () => {
  const hero = ref<HeroState>({
    name: '无名将领',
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
  const questsState = ref<QuestProgress>({
    tutorialStep: 1,
    activeBounty: null,
  })
  const playerMapPos = ref({ x: 42, z: 44 })
  const battlesWon = ref(0)
  const originSelected = ref<HeroOriginId | null>(null)
  const lastBountyReward = ref(0)

  const totalHealthyTroops = computed(() => party.value.reduce((sum, stack) => sum + stack.count, 0))
  const totalWoundedTroops = computed(() => party.value.reduce((sum, stack) => sum + stack.wounded, 0))
  const totalPartySize = computed(() => totalHealthyTroops.value + totalWoundedTroops.value + 1)
  const partyCapacity = computed(() => 20 + hero.value.stats.leadership * 5)
  const dailyFoodCost = computed(() => Math.ceil(totalPartySize.value * 0.2))
  const dailyWageCost = computed(() => party.value.reduce((sum, stack) => {
    const config = getTroop(stack.troopId)
    return sum + (stack.count + stack.wounded) * (config?.dailyWage ?? 1)
  }, 0))
  const cavalryRatio = computed(() => {
    if (totalHealthyTroops.value + totalWoundedTroops.value === 0) return 0
    const cavalry = party.value.reduce((sum, stack) => {
      const config = getTroop(stack.troopId)
      return sum + (config?.mounted ? stack.count + stack.wounded : 0)
    }, 0)
    return cavalry / (totalHealthyTroops.value + totalWoundedTroops.value)
  })
  const playerPowerScore = computed(() => {
    const troopPower = party.value.reduce((sum, stack) => {
      const config = getTroop(stack.troopId)
      return sum + (config?.powerScore ?? 0) * stack.count + (config?.powerScore ?? 0) * stack.wounded * 0.5
    }, 0)
    return troopPower + hero.value.stats.might * 12 + hero.value.stats.vitality * 5 + hero.value.level * 20
  })

  function addInventory(itemId: string, quantity: number): void {
    if (quantity <= 0) return
    const entry = inventory.value.find((item) => item.itemId === itemId)
    if (entry) entry.quantity += quantity
    else inventory.value.push({ itemId, quantity })
  }

  function removeInventory(itemId: string, quantity: number): number {
    const entry = inventory.value.find((item) => item.itemId === itemId)
    if (!entry || quantity <= 0) return 0
    const removed = Math.min(entry.quantity, Math.floor(quantity))
    entry.quantity -= removed
    if (entry.quantity <= 0) {
      inventory.value = inventory.value.filter((item) => item.itemId !== itemId)
    }
    return removed
  }

  function initFromOrigin(originId: HeroOriginId, heroName = '无名将领'): void {
    const origin = origins.find((entry) => entry.id === originId)
    if (!origin) throw new Error(`未知出身：${originId}`)
    const maxHp = 100 + origin.stats.vitality * 10
    hero.value = {
      name: heroName,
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
        armorId: origin.equipment.armorId,
        horseId: origin.equipment.horseId ?? null,
      },
    }
    gold.value = origin.startingGold
    food.value = origin.startingFood
    morale.value = 100
    day.value = 1
    timeOfDay.value = 8
    party.value = origin.startingParty.map(cloneStack)
    inventory.value = []
    for (const itemId of Object.values(origin.equipment)) {
      if (itemId) addInventory(itemId, 1)
    }
    questsState.value = { tutorialStep: 1, activeBounty: null }
    // 贵族初始兵力已达目标时，直接完成募兵教学步骤。
    if (totalHealthyTroops.value >= 10) questsState.value.tutorialStep = 2
    playerMapPos.value = { x: 42, z: 44 }
    battlesWon.value = 0
    originSelected.value = originId
    lastBountyReward.value = 0
  }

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
  }

  function advanceTime(deltaHours: number): void {
    if (!Number.isFinite(deltaHours) || deltaHours <= 0) return
    timeOfDay.value += deltaHours
    while (timeOfDay.value >= 24) {
      timeOfDay.value -= 24
      processNewDay()
    }
    // 每次跨日后由世界商店重算城镇刷新池，动态导入避免初始化时的循环依赖。
    if (deltaHours >= 24 || timeOfDay.value < deltaHours) {
      try {
        const worldStore = useWorldStore()
        worldStore.refreshTownStates(day.value)
      } catch {
        // 无 Pinia 容器时仍允许纯逻辑测试推进时间。
      }
    }
  }

  function recruitTroop(troopId: string, cost: number): boolean {
    const config = getTroop(troopId)
    if (!config || totalPartySize.value >= partyCapacity.value || cost < 0 || gold.value < cost) return false
    gold.value -= cost
    const stack = party.value.find((entry) => entry.troopId === troopId)
    if (stack) stack.count += 1
    else party.value.push({ troopId, count: 1, wounded: 0, xpPool: 0 })
    checkTutorialProgress({ type: 'recruit', amount: totalHealthyTroops.value })
    return true
  }

  function buyItem(itemId: string, unitPrice: number, qty: number): number {
    const item = getItem(itemId)
    const quantity = Math.max(0, Math.floor(qty))
    if (!item || quantity === 0 || unitPrice < 0) return 0
    const bought = Math.min(quantity, Math.floor(gold.value / unitPrice))
    if (bought === 0 && unitPrice > 0) return 0
    gold.value -= bought * unitPrice
    if (item.category === 'food') food.value += bought
    else addInventory(itemId, bought)
    return bought
  }

  function sellItem(itemId: string, unitPrice: number, qty: number): number {
    const item = getItem(itemId)
    if (!item || item.category === 'food' || unitPrice < 0) return 0
    const sold = removeInventory(itemId, qty)
    gold.value += sold * unitPrice
    return sold
  }

  function isEquipped(itemId: string): boolean {
    return Object.values(hero.value.equipment).includes(itemId)
  }

  function sellAllLoot(priceMultiplier = 0.7): { soldCount: number; totalGold: number } {
    const multiplier = Number.isFinite(priceMultiplier) ? Math.max(0, priceMultiplier) : 0.7
    let soldCount = 0
    let totalGold = 0
    for (const entry of [...inventory.value]) {
      const item = getItem(entry.itemId)
      if (!item || isEquipped(entry.itemId) || item.category === 'trade' || item.category === 'food') continue
      const shouldSell = item.category === 'loot' || (
        (item.category === 'weapon' || item.category === 'armor' || item.category === 'horse')
        && item.basePrice <= 180
      )
      if (!shouldSell) continue
      const sold = removeInventory(entry.itemId, entry.quantity)
      soldCount += sold
      totalGold += Math.floor(sold * item.basePrice * multiplier)
    }
    gold.value += totalGold
    return { soldCount, totalGold }
  }

  function refillFoodFor7Days(unitPrice: number): { quantity: number; spent: number; foodAfter: number } {
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      return { quantity: 0, spent: 0, foodAfter: food.value }
    }
    const missing = Math.max(0, dailyFoodCost.value * 7 - food.value)
    const quantity = Math.min(missing, Math.floor(gold.value / unitPrice))
    const spent = quantity * unitPrice
    gold.value -= spent
    food.value += quantity
    return { quantity, spent, foodAfter: food.value }
  }

  function restAtInn(townId: string): boolean {
    const town = getTown(townId)
    if (!town || town.hasShop === false || town.faction === 'enemy') return false
    const cost = 20
    if (gold.value < cost) return false
    gold.value -= cost
    advanceTime(town.innHealHours ?? 8)
    hero.value.hp = hero.value.maxHp
    for (const stack of party.value) {
      stack.count += stack.wounded
      stack.wounded = 0
    }
    morale.value = Math.min(100, morale.value + 5)
    return true
  }

  function acceptBounty(bounty: BountyTemplate | ActiveBounty): boolean {
    if (questsState.value.activeBounty) return false
    const targetId = 'targetIds' in bounty ? bounty.targetIds[0] : bounty.targetId
    const rewardGold = 'rewardGoldMin' in bounty
      ? Math.floor((bounty.rewardGoldMin + bounty.rewardGoldMax) / 2)
      : bounty.rewardGold
    if (!targetId) return false
    questsState.value.activeBounty = {
      id: bounty.id,
      townId: 'townId' in bounty ? bounty.townId : '',
      type: bounty.type,
      targetId,
      current: 0,
      required: bounty.required,
      rewardGold,
    }
    return true
  }

  function recordBountyProgress(type: 'hunt' | 'deliver', targetId: string, amount = 1): void {
    const bounty = questsState.value.activeBounty
    if (!bounty || bounty.type !== type || bounty.targetId !== targetId) return
    bounty.current = Math.min(bounty.required, bounty.current + Math.max(0, amount))
  }

  function claimBounty(): number {
    const bounty = questsState.value.activeBounty
    if (!bounty || bounty.current < bounty.required) return 0
    gold.value += bounty.rewardGold
    lastBountyReward.value = bounty.rewardGold
    questsState.value.activeBounty = null
    return lastBountyReward.value
  }

  function checkTutorialProgress(event: TutorialEvent, amount = 1): boolean {
    const step = questsState.value.tutorialStep
    const detail = typeof event === 'string' ? { type: event, amount } : event
    const actualAmount = detail.amount ?? amount
    const target = detail.targetId ?? detail.enemyTemplateId
    const valid = (
      (step === 1 && detail.type === 'recruit' && actualAmount >= 10)
      || (step === 2 && detail.type === 'defeat' && (!target || target === 'bandit_small'))
      || (step === 3 && detail.type === 'promote')
      || (step === 4 && (detail.type === 'defeatBoss' || target === 'heifeng_boss'))
    )
    if (!valid) return false
    questsState.value.tutorialStep = Math.min(5, step + 1)
    return true
  }

  function applyPostBattleResult(result: BattleResultSummary, enemyTemplateId: string): void {
    for (const [troopId, casualties] of Object.entries(result.player.casualtiesByTroop)) {
      const stack = party.value.find((entry) => entry.troopId === troopId)
      if (!stack) continue
      const lost = Math.min(stack.count, casualties.wounded + casualties.killed)
      stack.count = Math.max(0, stack.count - lost)
      stack.wounded += Math.min(casualties.wounded, lost)
    }
    gold.value += Math.max(0, result.copperGained)
    for (const loot of result.loot) addInventory(loot.itemId, loot.quantity)
    if (result.victory) {
      battlesWon.value += 1
      recordBountyProgress('hunt', enemyTemplateId)
      checkTutorialProgress({
        type: enemyTemplateId === 'heifeng_boss' ? 'defeatBoss' : 'defeat',
        targetId: enemyTemplateId,
      })
    } else {
      playerMapPos.value = { x: 42, z: 44 }
      morale.value = Math.max(0, morale.value - 10)
    }
    grantHeroXp(result.experienceGained)
    if (!result.victory && gold.value < 100 && totalHealthyTroops.value < 3) {
      gold.value += 150
      const stack = party.value.find((entry) => entry.troopId === 'militia')
      if (stack) stack.count += 3
      else party.value.push({ troopId: 'militia', count: 3, wounded: 0, xpPool: 0 })
    }
  }

  function grantHeroXp(xp: number): number {
    hero.value.xp += Math.max(0, Math.floor(xp))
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

  function equipItem(itemId: string): boolean {
    const item = getItem(itemId)
    if (!item || !inventory.value.some((entry) => entry.itemId === itemId && entry.quantity > 0)) return false
    if (item.category === 'weapon') {
      if (item.weaponType === 'bow') hero.value.equipment.rangedWeaponId = itemId
      else hero.value.equipment.mainWeaponId = itemId
    } else if (item.category === 'armor') {
      hero.value.equipment.armorId = itemId
    } else if (item.category === 'horse') {
      hero.value.equipment.horseId = itemId
    } else {
      return false
    }
    return true
  }

  function unequipSlot(slot: keyof HeroState['equipment']): boolean {
    if (!hero.value.equipment[slot]) return false
    hero.value.equipment[slot] = null
    return true
  }

  function promoteTroop(fromId: string, toId: string): boolean {
    const from = party.value.find((entry) => entry.troopId === fromId)
    const fromConfig = getTroop(fromId)
    const toConfig = getTroop(toId)
    if (!from || !fromConfig || !toConfig || from.count <= 0 || !fromConfig.upgradesTo.includes(toId)) return false
    const xpRequired = fromConfig.xpToUpgrade || (fromConfig.tier === 1 ? 100 : 260)
    const cost = toConfig.upgradeCost || (fromConfig.tier === 1 ? 30 : 80)
    if (from.xpPool < xpRequired || gold.value < cost) return false
    from.xpPool -= xpRequired
    from.count -= 1
    gold.value -= cost
    const target = party.value.find((entry) => entry.troopId === toId)
    if (target) target.count += 1
    else party.value.push({ troopId: toId, count: 1, wounded: 0, xpPool: 0 })
    checkTutorialProgress({ type: 'promote', targetId: fromId })
    return true
  }

  return {
    hero,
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
    originSelected,
    lastBountyReward,
    totalHealthyTroops,
    totalWoundedTroops,
    totalPartySize,
    partyCapacity,
    dailyFoodCost,
    dailyWageCost,
    cavalryRatio,
    playerPowerScore,
    initFromOrigin,
    advanceTime,
    recruitTroop,
    buyItem,
    sellItem,
    sellAllLoot,
    refillFoodFor7Days,
    restAtInn,
    acceptBounty,
    recordBountyProgress,
    claimBounty,
    checkTutorialProgress,
    applyPostBattleResult,
    grantHeroXp,
    allocateStat,
    equipItem,
    unequipSlot,
    promoteTroop,
    addInventory,
  }
})

import { useWorldStore } from './useWorldStore'

