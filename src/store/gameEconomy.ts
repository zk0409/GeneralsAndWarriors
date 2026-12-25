import { computed, ref, toRef, type Ref } from 'vue'
import townsJson from '../config/towns.json'
import culturesJson from '../config/cultures.json'
import workshops from '../config/workshops.json'
import smithing from '../config/smithingParts.json'
import { useWorldStore } from './useWorldStore'
import type { ForgeParams, HeroState, OwnedWorkshop, SaveData, SmithingOrder, SmithingTemplate, TroopStack } from '../types/game'
import type { CultureConfig, PlayerCaravan, TownConfig } from '../types/overworld'
import type { SkillId, SkillModifiers } from '../types/game'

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
  playerMapPos: Ref<{ x: number; z: number }>
  day: Ref<number>
  renown: Ref<number>
  dailyFoodCost: () => number
  maxWorkshops: Ref<number>
  maxCaravans: Ref<number>
  activeSkillModifiers: Ref<SkillModifiers>
  grantSkillXp: (id: SkillId, xp: number) => number
}

const towns = townsJson as TownConfig[]
const cities = towns.filter((town) => town.settlementType === 'town')
const basicParts = smithing.parts.filter((part) => part.tier === 1).map((part) => part.id)

function getTown(townId: string): TownConfig | undefined {
  return towns.find((town) => town.id === townId)
}

// 经济模块从世界商店读取真实城镇库存，玩家资源统一由这里结算。
export function createGameEconomy(
  state: EconomyState,
  advanceTime: (deltaHours: number) => void,
  getTownOwner: (townId: string) => TownConfig['faction'] | undefined = (townId) => getTown(townId)?.faction,
) {
  const { hero, gold, food, morale, party, inventory, dailyFoodCost, day, renown, playerMapPos } = state
  const world = useWorldStore()
  const { getItem } = world
  const customWeapons = toRef(world, 'customWeapons')
  const playerCaravans = toRef(world, 'playerCaravans')
  const caravanReports = toRef(world, 'caravanReports')
  const ownedWorkshops = ref<OwnedWorkshop[]>([])
  const { maxWorkshops, maxCaravans, activeSkillModifiers, grantSkillXp } = state
  const tradeCosts = ref<NonNullable<SaveData['tradeCosts']>>({})
  const smithingStamina = ref(100)
  const unlockedSmithingParts = ref<string[]>([...basicParts])
  const smithingOrders = ref<Record<string, SmithingOrder[]>>({})
  // 旧集市只传单价，依据进城半径定位；显式传入据点时按该城实时报价。
  const currentTownId = computed(() => towns.find((town) => Math.hypot(
    town.x - playerMapPos.value.x, town.z - playerMapPos.value.z,
  ) < 4.2)?.id)

  // 同类物品合并数量，食物仍单独计入军粮。
  function addInventory(itemId: string, quantity: number): void {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) return
    const entry = inventory.value.find((item) => item.itemId === itemId)
    if (entry) entry.quantity += quantity
    else inventory.value.push({ itemId, quantity })
  }

  // 扣除可用数量并删除归零条目。
  function removeInventory(itemId: string, quantity: number): number {
    const entry = inventory.value.find((item) => item.itemId === itemId)
    if (!entry || !Number.isFinite(quantity) || quantity <= 0) return 0
    const removed = Math.min(entry.quantity, Math.floor(quantity))
    // 非出售途径消耗材料时也要同步冲减成本，不能把旧成本留给下一批货。
    const basis = tradeCosts.value[itemId]
    if (basis && basis.quantity <= removed) delete tradeCosts.value[itemId]
    else if (basis) {
      basis.cost *= (basis.quantity - removed) / basis.quantity
      basis.quantity -= removed
    }
    entry.quantity -= removed
    if (entry.quantity <= 0) {
      inventory.value = inventory.value.filter((item) => item.itemId !== itemId)
      // 出售、熔炼或交付最后一件装备时同步卸下，避免留下悬空引用。
      for (const slot of Object.keys(hero.value.equipment) as Array<keyof HeroState['equipment']>) {
        if (hero.value.equipment[slot] === itemId) unequipSlot(slot)
      }
    }
    return removed
  }

  // 批量交易逐件沿供需曲线计价，防止整仓低价买入、原地高价卖回。
  function settleTrade(itemId: string, unitPrice: number, qty: number, mode: 'buy' | 'sell', townId?: string) {
    const id = townId ?? currentTownId.value
    const stock = id ? world.townStates[id]?.marketStock : undefined
    const buying = mode === 'buy'
    const reduction = (culturesJson.cultures as CultureConfig[]).find((culture) => culture.id === hero.value.cultureId)?.passives.tradePenaltyReduction ?? 0
    const discount = Math.min(0.15, reduction * 0.3 + activeSkillModifiers.value.tradeDiscount)
    const marketPrice = id && world.getItemTownPrice(id, itemId, mode)
    if (id && (!stock || !marketPrice)) return 0
    let remaining = Math.min(Math.floor(qty), buying ? stock?.[itemId] ?? (townId ? 0 : Infinity)
      : inventory.value.find((entry) => entry.itemId === itemId)?.quantity ?? 0)
    if (!Number.isSafeInteger(remaining) || remaining < 1) return 0
    const start = stock?.[itemId] ?? 0
    // 老接口仍可传入活动赠品等特殊报价，正常集市交易则沿实时价格曲线结算。
    const quoted = id && stock && (townId || (itemId in stock && unitPrice === marketPrice))
    let total = 0
    let traded = 0
    while (remaining > 0) {
      const amount = start + (buying ? -traded : traded)
      const info = quoted ? world.getItemPriceInfo(id!, itemId, mode, amount) : null
      const price = info?.price ?? unitPrice
      let adjusted = Math.round(price * (buying ? 1 - discount : 1 + discount))
      // 折扣不能突破最低价，回收价也不能高于同档买价。
      if (info && discount) {
        const floor = Math.ceil(info.basePrice * 0.55)
        adjusted = buying ? Math.max(floor, adjusted) : Math.min(adjusted, Math.max(floor,
          Math.round(world.getItemPriceInfo(id!, itemId, 'buy', amount + 1).price * (1 - discount))))
      }
      // 折扣后的实付价也须触底才能合并；库存高于最大目标量（军粮 80）的四倍时始终触底。
      let batch = !info || (!buying && adjusted === Math.ceil(info.basePrice * 0.55)) ? remaining : 1
      if (buying && info && amount > 320) batch = Math.min(remaining, amount - 320)
      if (buying && adjusted > 0) batch = Math.min(batch, Math.floor((gold.value - total) / adjusted))
      if (batch <= 0) break
      total += adjusted * batch
      traded += batch
      remaining -= batch
    }
    if (stock && traded && (!buying || itemId in stock)) stock[itemId] = start + (buying ? -traded : traded)
    gold.value += buying ? -total : total
    // 按动态成交总价记录加权成本，只有真正卖出获利的已购货物授予交易经验。
    const item = getItem(itemId)
    if (traded && item?.category === 'trade') {
      const basis = tradeCosts.value[itemId] ?? { quantity: 0, cost: 0 }
      if (buying) tradeCosts.value[itemId] = { quantity: basis.quantity + traded, cost: basis.cost + total }
      else if (basis.quantity > 0) {
        const margin = (total / traded - basis.cost / basis.quantity) * Math.min(basis.quantity, traded)
        if (margin > 0) grantSkillXp('trade', margin * 0.6)
      }
    }
    if (!buying && item?.category === 'loot') grantSkillXp('roguery', traded * 8)
    return traded
  }

  // 只入账实际买到的数量，军粮仍与普通物品分开保存。
  function buyItem(itemId: string, unitPrice: number, qty: number, townId?: string): number {
    const item = getItem(itemId)
    if (!item || !Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isFinite(qty)) return 0
    const bought = settleTrade(itemId, unitPrice, qty, 'buy', townId)
    if (item.category === 'food') food.value += bought
    else addInventory(itemId, bought)
    return bought
  }

  // 食物不可出售，其他物品按库存实数结算。
  function sellItem(itemId: string, unitPrice: number, qty: number, townId?: string): number {
    const item = getItem(itemId)
    if (!item || item.category === 'food' || !Number.isFinite(unitPrice) || unitPrice < 0) return 0
    return removeInventory(itemId, settleTrade(itemId, unitPrice, qty, 'sell', townId))
  }

  function isEquipped(itemId: string): boolean {
    return Object.values(hero.value.equipment).includes(itemId)
  }

  // 出售整批低价战利品，保留装备、粮草和跑商货物。
  function sellAllLoot(priceMultiplier = 0.7): { soldCount: number; totalGold: number } {
    const multiplier = Number.isFinite(priceMultiplier) ? Math.max(0, priceMultiplier) : 0.7
    let soldCount = 0
    let totalGold = 0
    const stock = currentTownId.value ? world.townStates[currentTownId.value]?.marketStock : undefined
    for (const entry of [...inventory.value]) {
      const item = getItem(entry.itemId)
      if (!item || isEquipped(entry.itemId) || item.category === 'trade' || item.category === 'food') continue
      const shouldSell = item.category === 'loot' || (
        (item.category === 'weapon' || item.category === 'armor' || item.category === 'horse')
        && item.basePrice <= 180
      )
      if (!shouldSell) continue
      const sold = removeInventory(entry.itemId, entry.quantity)
      if (stock) stock[item.id] = (stock[item.id] ?? 0) + sold
      soldCount += sold
      totalGold += Math.floor(sold * item.basePrice * multiplier)
    }
    gold.value += totalGold
    grantSkillXp('roguery', soldCount * 8)
    return { soldCount, totalGold }
  }

  // 按日粮消耗补足七天，价格无效时不改动资源。
  function refillFoodFor7Days(unitPrice: number): { quantity: number; spent: number; foodAfter: number } {
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      return { quantity: 0, spent: 0, foodAfter: food.value }
    }
    const missing = Math.max(0, dailyFoodCost() * 7 - food.value)
    const stock = currentTownId.value ? world.townStates[currentTownId.value]?.marketStock : undefined
    const quantity = Math.min(missing, Math.floor(gold.value / unitPrice), stock?.food_ration ?? Infinity)
    if (stock && 'food_ration' in stock) stock.food_ration -= quantity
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
    smithingStamina.value = 100
    hero.value.hp = hero.value.maxHp
    for (const stack of party.value) {
      grantSkillXp('medicine', stack.wounded * 12)
      stack.count += stack.wounded
      stack.wounded = 0
    }
    morale.value = Math.min(100, morale.value + 5)
    return true
  }

  // 装备只接受背包中已有的可装备物品。
  function equipItem(itemId: string, slot?: 'mainWeaponId' | 'polearmWeaponId'): boolean {
    const item = getItem(itemId)
    if (!item || !inventory.value.some((entry) => entry.itemId === itemId && entry.quantity > 0)) return false
    const gear = hero.value.equipment
    if (item.category === 'weapon') {
      if (slot === 'polearmWeaponId' && item.weaponType !== 'spear') return false
      if (item.weaponType === 'bow') gear.rangedWeaponId = itemId
      else if (item.weaponType === 'spear' && slot !== 'mainWeaponId') {
        if (gear.mainWeaponId === itemId) gear.mainWeaponId = null
        gear.polearmWeaponId = itemId
      } else {
        if (gear.polearmWeaponId === itemId) gear.polearmWeaponId = null
        gear.mainWeaponId = itemId
      }
    } else if (item.isShield) {
      gear.offhandShieldId = itemId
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

  // 每城保留一份基础订单，另按轮次分配进阶委托；过期前不会重置已交付状态。
  function refreshSmithingOrders(): void {
    const cycle = Math.floor((day.value - 1) / 4)
    for (const [index, town] of cities.entries()) {
      if (smithingOrders.value[town.id]?.[0]?.expiresDay > day.value) continue
      const offset = index + cycle
      smithingOrders.value[town.id] = Array.from({ length: 2 + offset % 2 }, (_, level) => {
        const template = smithing.orders[((offset + level) % 3) * 3 + level]!
        return { ...template, templateType: template.templateType as SmithingTemplate,
          id: `${town.id}_${cycle}_${level}`, completed: false, expiresDay: (cycle + 1) * 4 + 1 }
      })
    }
  }

  // 载入旧档和开新局时清空上一角色的产业、体力与部件进度。
  function restoreEconomy(data: Partial<SaveData> = {}): void {
    tradeCosts.value = data.tradeCosts ?? {}
    ownedWorkshops.value = data.ownedWorkshops ?? []
    smithingStamina.value = data.smithingStamina ?? 100
    unlockedSmithingParts.value = [...new Set([...basicParts, ...(data.unlockedSmithingParts ?? [])])]
    smithingOrders.value = data.smithingOrders ?? {}
    refreshSmithingOrders()
  }
  restoreEconomy()

  // 先检查整张配方，材料或体力不足时不产生部分扣费。
  function consumeSmithingInputs(inputs: InventoryEntry[], cost: number): boolean {
    const baseCost = cost
    cost = Math.ceil(cost * (1 - activeSkillModifiers.value.smithingStaminaReduction))
    if (smithingStamina.value < cost || inputs.some(({ itemId, quantity }) =>
      !inventory.value.some((entry) => entry.itemId === itemId && entry.quantity >= quantity))) return false
    for (const input of inputs) removeInventory(input.itemId, input.quantity)
    smithingStamina.value -= cost
    grantSkillXp('smithing', baseCost * 2)
    return true
  }

  function refineMaterial(recipeId: string): boolean {
    const recipe = smithing.recipes.find((entry) => entry.id === recipeId)
    if (!recipe || !consumeSmithingInputs(recipe.inputs, recipe.stamina)) return false
    addInventory(recipe.output.itemId, recipe.output.quantity)
    return true
  }

  // 只从尚未掌握的部件中抽取，避免重复解锁。
  function discoverPart(): void {
    const candidates = smithing.parts.filter((part) => !unlockedSmithingParts.value.includes(part.id))
    if (candidates.length) unlockedSmithingParts.value.push(candidates[Math.floor(Math.random() * candidates.length)]!.id)
  }

  function smeltWeapon(itemId: string): boolean {
    const item = getItem(itemId)
    if (item?.category !== 'weapon' || !consumeSmithingInputs([
      { itemId, quantity: 1 }, { itemId: 'charcoal', quantity: 1 },
    ], 15)) return false
    const attack = item.atk ?? 0
    addInventory(attack >= 40 ? 'calradian_steel' : attack >= 26 ? 'steel' : attack >= 18 ? 'pig_iron' : 'iron', 1)
    discoverPart()
    return true
  }

  // 预览和锻造共用部件校验、攻击与用料计算，禁止跨模板或跨槽位混装。
  function previewCustomWeapon(params: ForgeParams) {
    if (!Number.isFinite(params.sizeScale) || params.sizeScale < 0.8 || params.sizeScale > 1.2) return null
    let tier = 1
    let attack = params.templateType === 'two_handed' ? 6 : params.templateType === 'polearm' ? 4 : 0
    for (const slot of ['blade', 'guard', 'grip', 'pommel'] as const) {
      const id = params[`${slot}Id` as const]
      const part = smithing.parts.find((entry) => entry.id === id && entry.slot === slot && entry.templateType === params.templateType)
      if (!part || !unlockedSmithingParts.value.includes(id)) return null
      tier = Math.max(tier, part.tier)
      attack += part.attack
    }
    const metal = ['iron', 'pig_iron', 'steel', 'steel', 'calradian_steel'][tier - 1]!
    const inputs = [{ itemId: 'charcoal', quantity: 1 }, { itemId: metal, quantity: tier === 4 ? 2 : 1 }]
    if (params.templateType === 'polearm') inputs.push({ itemId: 'hardwood', quantity: 1 })
    return { atk: Math.round(attack * params.sizeScale), inputs, stamina: 25 }
  }

  function forgeCustomWeapon(params: ForgeParams): string | null {
    const preview = previewCustomWeapon(params)
    if (!preview || typeof params.customName !== 'string' || !consumeSmithingInputs(preview.inputs, preview.stamina)) return null
    // 已交付的兵器也保留图鉴，读档后序号继续递增。
    let serial = Object.keys(customWeapons.value).length + 1
    while (customWeapons.value[`custom_wpn_${serial}`]) serial++
    const id = `custom_wpn_${serial}`
    const name = params.customName.trim().slice(0, 24) || `无铭兵器·${serial}`
    customWeapons.value[id] = {
      ...params, id, name, customName: name, category: 'weapon', atk: preview.atk,
      weaponType: params.templateType === 'polearm' ? 'spear' : 'dao', basePrice: preview.atk * 12,
      description: `${hero.value.name}亲手打造，尺寸 ${Math.round(params.sizeScale * 100)}%。`,
    }
    addInventory(id, 1)
    if (Math.random() < 0.6) discoverPart()
    return id
  }

  // 只接受背包中、由玩家锻造且类型和攻击力达标的武器。
  function fulfillSmithingOrder(townId: string, orderId: string, itemId: string): boolean {
    const order = smithingOrders.value[townId]?.find((entry) => entry.id === orderId)
    const item = customWeapons.value[itemId]
    if (!order || order.completed || day.value >= order.expiresDay || !world.isOpenCity(townId)
      || !item || item.templateType !== order.templateType || item.atk < order.minAttack || !removeInventory(itemId, 1)) return false
    order.completed = true
    gold.value += order.rewardGold
    renown.value += order.rewardRenown
    return true
  }

  // 同城最多两处作坊；地块编号不随买卖顺序变化。
  function buyWorkshop(townId: string, type: string): boolean {
    const config = workshops.find((workshop) => workshop.id === type)
    const lots = ownedWorkshops.value.filter((workshop) => workshop.townId === townId)
    if (!config || !world.isOpenCity(townId) || gold.value < config.price
      || lots.length >= 2 || ownedWorkshops.value.length >= maxWorkshops.value) return false
    const id = `${townId}_workshop_${lots.some((entry) => entry.id === `${townId}_workshop_1`) ? 2 : 1}`
    gold.value -= config.price
    ownedWorkshops.value.push({ id, townId, type, lastDailyProfit: 0 })
    return true
  }

  // 改建需支付工费及差价，不能通过低价购入再改建套利。
  function convertWorkshop(id: string, type: string): boolean {
    const workshop = ownedWorkshops.value.find((entry) => entry.id === id)
    const config = workshops.find((entry) => entry.id === type)
    if (!workshop || !config || workshop.type === type || !world.isOpenCity(workshop.townId)) return false
    const cost = 250 + Math.max(0, config.price - workshops.find((entry) => entry.id === workshop.type)!.price)
    if (gold.value < cost) return false
    gold.value -= cost
    workshop.type = type
    workshop.lastDailyProfit = 0
    return true
  }

  function sellWorkshop(id: string): boolean {
    const workshop = ownedWorkshops.value.find((entry) => entry.id === id)
    if (!workshop || !world.isOpenCity(workshop.townId)) return false
    gold.value += Math.floor(workshops.find((entry) => entry.id === workshop.type)!.price * 0.7)
    ownedWorkshops.value.splice(ownedWorkshops.value.indexOf(workshop), 1)
    return true
  }

  // 优先采购本地有价差的特产。途中宣战时改投仍开放的市场，不重复装货。
  function planCaravanRoute(caravan: PlayerCaravan): boolean {
    const origin = getTown(caravan.originId)!
    const destinations = cities.filter((city) => city.id !== origin.id && world.isOpenCity(city.id))
    const stock = world.townStates[origin.id]!.marketStock
    let bestMargin = -Infinity
    let destination: TownConfig | undefined
    let load = caravan.cargo
    const offers = caravan.cargo ? [caravan.cargo.itemId] : origin.shopItemIds ?? []
    for (const itemId of offers) {
      if (getItem(itemId)?.category !== 'trade') continue
      const unitCost = caravan.cargo?.unitCost ?? world.getItemTownPrice(origin.id, itemId, 'buy')
      const available = caravan.cargo?.quantity ?? Math.min(stock[itemId] ?? 0, Math.ceil(caravan.guards / 2))
      if (!unitCost || !available) continue
      for (const city of destinations) {
        const spread = world.getItemTownPrice(city.id, itemId, 'sell') - unitCost
        if (spread <= 0 && !caravan.cargo) continue
        const quantity = caravan.cargo?.quantity ?? Math.min(available, Math.ceil(150 / spread))
        const margin = quantity * spread / Math.max(1, Math.hypot(city.x - caravan.x, city.z - caravan.z))
        if (margin <= bestMargin) continue
        bestMargin = margin
        destination = city
        load = { itemId, quantity, unitCost }
      }
    }
    // 没有正价差时空车调往下一个市场，孤城则原地等待通商。
    caravan.destinationId = destination?.id ?? destinations[0]?.id ?? origin.id
    if (!caravan.cargo && load) {
      stock[load.itemId] -= load.quantity
      caravan.cargo = load
    }
    return caravan.destinationId !== origin.id
  }

  // 启动费包含聘用领队、护卫和首批周转金；增聘护卫另付费用。
  function startCaravan(townId: string, leaderName = `商队长${playerCaravans.value.length + 1}`, guards = 15): boolean {
    const town = getTown(townId)
    if (!town || !world.isOpenCity(townId) || !leaderName.trim() || !Number.isInteger(guards) || guards < 1 || guards > 30
      || playerCaravans.value.length >= maxCaravans.value || !cities.some((other) => other.id !== townId && world.isOpenCity(other.id))) return false
    const cost = 1500 + Math.max(0, guards - 15) * 50
    if (gold.value < cost) return false
    let index = 1
    while (playerCaravans.value.some((entry) => entry.id === `caravan_${index}`)) index++
    const leader = leaderName.trim().slice(0, 18)
    const caravan: PlayerCaravan = {
      id: `caravan_${index}`, name: `${leader}的商队`, leaderName: leader, guards,
      ...world.getSafePosition(town.x, town.z), originId: townId, destinationId: townId, cargo: null,
      lastDailyProfit: 0, totalProfit: 0, pendingProfit: 0, lastTravelDay: 0, lastAttackDay: 0,
    }
    planCaravanRoute(caravan)
    gold.value -= cost
    playerCaravans.value.push(caravan)
    return true
  }

  // 卸货按到达时的实际市价结算，利润在日终统一扣除运输开支后汇入。
  function tradeCaravan(caravan: PlayerCaravan): void {
    const destination = getTown(caravan.destinationId)
    if (!destination || !world.isOpenCity(destination.id) || destination.id === caravan.originId
      || Math.hypot(destination.x - caravan.x, destination.z - caravan.z) > 4.2) return
    const cargo = caravan.cargo
    if (cargo) {
      const price = world.getItemTownPrice(destination.id, cargo.itemId, 'sell')
      const stock = world.townStates[destination.id]!.marketStock
      stock[cargo.itemId] = (stock[cargo.itemId] ?? 0) + cargo.quantity
      caravan.pendingProfit += (price - cargo.unitCost) * cargo.quantity
      caravan.cargo = null
    }
    caravan.originId = destination.id
    planCaravanRoute(caravan)
  }

  // 在库存副本上顺序预演同城工坊，账本和跨日结算使用同一批产量与利润。
  const dailyBusiness = computed(() => {
    const stocks: Record<string, Record<string, number>> = {}
    const production = ownedWorkshops.value.map(workshop => {
      const config = workshops.find((entry) => entry.id === workshop.type)!
      const town = world.townStates[workshop.townId]!
      const stock = stocks[workshop.townId] ??= { ...town.marketStock }
      const input = config.inputs.reduce((best, id) => (stock[id] ?? 0) > (stock[best] ?? 0) ? id : best)
      const conditions = world.getMarketConditions(workshop.townId, input)
      const quantity = world.isOpenCity(workshop.townId) ? Math.min(3, stock[input] ?? 0) : 0
      const gross = 45 + town.prosperity + (conditions.supplied ? 35 : 0)
      const modifier = (conditions.war ? 0.7 : 1) * (1 - Math.min(0.6, conditions.disrupted * 0.2))
      const profit = Math.round(gross * modifier * quantity / 3 * (1 + activeSkillModifiers.value.workshopIncome))
      if (quantity) {
        stock[input] -= quantity
        stock[config.output] = (stock[config.output] ?? 0) + 1
      }
      return { workshop, profit, input, output: config.output, quantity }
    })
    // 客栈等无地图帧的整日补算一次在途货物，已在地图上移动的商队仅结算已实现利润。
    const routes = playerCaravans.value.map(caravan => {
      const destination = caravan.destinationId
      const travel = caravan.lastTravelDay < day.value && destination !== caravan.originId && world.isOpenCity(destination)
      const cargo = caravan.cargo
      let net = caravan.pendingProfit
      if (travel && cargo) {
        const stock = stocks[destination] ??= { ...world.townStates[destination]!.marketStock }
        const price = world.getItemPriceInfo(destination, cargo.itemId, 'sell', stock[cargo.itemId]).price
        net += (price - cargo.unitCost) * cargo.quantity
        stock[cargo.itemId] = (stock[cargo.itemId] ?? 0) + cargo.quantity
      }
      const profit = Math.round(Math.min(220, Math.max(0, net * 0.85)) * (1 + activeSkillModifiers.value.caravanIncome))
      return { caravan, profit, travel }
    })
    return { production, routes, workshopIncome: production.reduce((sum, row) => sum + row.profit, 0),
      caravanIncome: routes.reduce((sum, row) => sum + row.profit, 0) }
  })

  // 这里只更新产业和库存，主商店按净额统一计入现金，避免收入或支出重复入账。
  function processDailyBusiness(): void {
    const { production, routes } = dailyBusiness.value
    smithingStamina.value = 100
    for (const { workshop, profit, input, output, quantity } of production) {
      workshop.lastDailyProfit = profit
      if (!quantity) continue
      const stock = world.townStates[workshop.townId]!.marketStock
      stock[input] -= quantity
      stock[output] = (stock[output] ?? 0) + 1
    }
    for (const { caravan, travel, profit } of routes) {
      if (travel) {
        const town = getTown(caravan.destinationId)!
        Object.assign(caravan, world.getSafePosition(town.x, town.z))
        tradeCaravan(caravan)
      } else if (!world.isOpenCity(caravan.destinationId) || caravan.destinationId === caravan.originId) planCaravanRoute(caravan)
      caravan.lastDailyProfit = profit
      caravan.pendingProfit = 0
      caravan.totalProfit += profit
    }
  }

  return {
    ownedWorkshops, tradeCosts, buyWorkshop, convertWorkshop, sellWorkshop,
    playerCaravans, caravanReports, startCaravan, planCaravanRoute, tradeCaravan,
    currentTownId, dailyBusiness, processDailyBusiness, refreshSmithingOrders,
    getItem, customWeapons, smithingStamina, smithingOrders, unlockedSmithingParts,
    refineMaterial, smeltWeapon, previewCustomWeapon, forgeCustomWeapon, fulfillSmithingOrder,
    restoreEconomy,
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
