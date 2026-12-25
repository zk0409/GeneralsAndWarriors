import type { Ref } from 'vue'
import itemsJson from '../config/items.json'
import townsJson from '../config/towns.json'
import culturesJson from '../config/cultures.json'
import type { HeroState, TroopStack } from '../types/game'
import type { CultureConfig, ItemConfig, TownConfig } from '../types/overworld'

export interface InventoryEntry {
  itemId: string
  quantity: number
}

interface EconomyState {
  hero: Ref<HeroState>
  gold: Ref<number>
  food: Ref<number>
  morale: Ref<number>
  party: Ref<TroopStack[]>
  inventory: Ref<InventoryEntry[]>
  dailyFoodCost: () => number
}

const items = itemsJson as ItemConfig[]
const towns = townsJson as TownConfig[]

function getItem(itemId: string): ItemConfig | undefined {
  return items.find((item) => item.id === itemId)
}

function getTown(townId: string): TownConfig | undefined {
  return towns.find((town) => town.id === townId)
}

// 经济模块只依赖显式传入的状态，避免与游戏、世界商店互相初始化。
export function createGameEconomy(
  state: EconomyState,
  advanceTime: (deltaHours: number) => void,
  getTownOwner: (townId: string) => TownConfig['faction'] | undefined = (townId) => getTown(townId)?.faction,
) {
  const { hero, gold, food, morale, party, inventory, dailyFoodCost } = state

  // 同类物品合并数量，食物仍单独计入军粮。
  function addInventory(itemId: string, quantity: number): void {
    if (quantity <= 0) return
    const entry = inventory.value.find((item) => item.itemId === itemId)
    if (entry) entry.quantity += quantity
    else inventory.value.push({ itemId, quantity })
  }

  // 扣除可用数量并删除归零条目。
  function removeInventory(itemId: string, quantity: number): number {
    const entry = inventory.value.find((item) => item.itemId === itemId)
    if (!entry || !Number.isFinite(quantity) || quantity <= 0) return 0
    const removed = Math.min(entry.quantity, Math.floor(quantity))
    entry.quantity -= removed
    if (entry.quantity <= 0) {
      inventory.value = inventory.value.filter((item) => item.itemId !== itemId)
    }
    return removed
  }

  // 免费物品无需参与余额除法，避免 NaN 并完整返回购买数量。
  function buyItem(itemId: string, unitPrice: number, qty: number): number {
    const item = getItem(itemId)
    if (!item || !Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isFinite(qty)) return 0
    const quantity = Math.max(0, Math.floor(qty))
    if (quantity === 0) return 0
    // 阿塞莱文化缩小买卖价差，调用方仍可直接传入旧式集市报价。
    const reduction = (culturesJson.cultures as CultureConfig[]).find((culture) => culture.id === hero.value.cultureId)?.passives.tradePenaltyReduction ?? 0
    unitPrice = Math.max(0, Math.round(unitPrice * (1 - reduction * 0.3)))
    const bought = unitPrice === 0 ? quantity : Math.min(quantity, Math.floor(gold.value / unitPrice))
    if (bought === 0) return 0
    gold.value -= bought * unitPrice
    if (item.category === 'food') food.value += bought
    else addInventory(itemId, bought)
    return bought
  }

  // 食物不可出售，其他物品按库存实数结算。
  function sellItem(itemId: string, unitPrice: number, qty: number): number {
    const item = getItem(itemId)
    if (!item || item.category === 'food' || !Number.isFinite(unitPrice) || unitPrice < 0) return 0
    const sold = removeInventory(itemId, qty)
    const reduction = (culturesJson.cultures as CultureConfig[]).find((culture) => culture.id === hero.value.cultureId)?.passives.tradePenaltyReduction ?? 0
    gold.value += sold * Math.round(unitPrice * (1 + reduction * 0.3))
    return sold
  }

  function isEquipped(itemId: string): boolean {
    return Object.values(hero.value.equipment).includes(itemId)
  }

  // 出售整批低价战利品，保留装备、粮草和跑商货物。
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

  // 按日粮消耗补足七天，价格无效时不改动资源。
  function refillFoodFor7Days(unitPrice: number): { quantity: number; spent: number; foodAfter: number } {
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      return { quantity: 0, spent: 0, foodAfter: food.value }
    }
    const missing = Math.max(0, dailyFoodCost() * 7 - food.value)
    const quantity = Math.min(missing, Math.floor(gold.value / unitPrice))
    const spent = quantity * unitPrice
    gold.value -= spent
    food.value += quantity
    return { quantity, spent, foodAfter: food.value }
  }

  // 客栈先推进时间，再恢复主角、伤兵和士气。
  function restAtInn(townId: string): boolean {
    const town = getTown(townId)
    const owner = getTownOwner(townId) ?? town?.faction
    if (!town || owner === 'enemy' || (town.hasShop === false && owner !== 'player')) return false
    const cost = 20
    if (gold.value < cost) return false
    gold.value -= cost
    advanceTime(town.innHealHours || 8)
    hero.value.hp = hero.value.maxHp
    for (const stack of party.value) {
      stack.count += stack.wounded
      stack.wounded = 0
    }
    morale.value = Math.min(100, morale.value + 5)
    return true
  }

  // 装备只接受背包中已有的可装备物品。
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

  // 卸下槽位只清空装备引用，不销毁背包物品。
  function unequipSlot(slot: keyof HeroState['equipment']): boolean {
    if (!hero.value.equipment[slot]) return false
    hero.value.equipment[slot] = null
    return true
  }

  return {
    addInventory,
    removeInventory,
    buyItem,
    sellItem,
    sellAllLoot,
    refillFoodFor7Days,
    restAtInn,
    equipItem,
    unequipSlot,
  }
}
