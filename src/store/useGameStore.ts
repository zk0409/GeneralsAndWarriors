import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import originsJson from '../config/origins.json'
import troopsJson from '../config/troops.json'
import type { OriginConfig } from '../types/overworld'
import type { HeroOriginId, HeroState, QuestProgress, TroopStack } from '../types/game'
import { createGameEconomy, type InventoryEntry } from './gameEconomy'
import { createGameProgression } from './gameProgression'

interface TroopConfig {
  id: string
  tier: 1 | 2 | 3
  dailyWage: number
  xpToUpgrade: number
  upgradeCost: number
  upgradesTo: string[]
  powerScore: number
  mounted?: boolean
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

function cloneStack(stack: TroopStack): TroopStack {
  return { ...stack }
}

function getTroop(troopId: string): TroopConfig | undefined {
  return troops.find((troop) => troop.id === troopId)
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
  const questsState = ref<QuestProgress>({ tutorialStep: 1, activeBounty: null })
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
    return troopPower + hero.value.stats.might * 12 + hero.value.stats.vitality * 5 + hero.value.level * 20
  })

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
  }

  // 跨日后同步城镇兵池与普通敌军刷新，世界商店不反向依赖游戏商店。
  function advanceTime(deltaHours: number): void {
    if (!Number.isFinite(deltaHours) || deltaHours <= 0) return
    const previousDay = day.value
    timeOfDay.value += deltaHours
    while (timeOfDay.value >= 24) {
      timeOfDay.value -= 24
      processNewDay()
    }
    if (day.value !== previousDay) {
      try {
        const worldStore = useWorldStore()
        worldStore.refreshTownStates(day.value)
        worldStore.maintainWorldEnemies(day.value)
      } catch {
        // 无 Pinia 容器时仍允许纯逻辑测试推进时间。
      }
    }
  }

  const economy = createGameEconomy({
    hero,
    gold,
    food,
    morale,
    party,
    inventory,
    dailyFoodCost: () => dailyFoodCost.value,
  }, advanceTime)
  const progression = createGameProgression({
    hero,
    gold,
    morale,
    party,
    quests: questsState,
    playerMapPos,
    battlesWon,
    lastBountyReward,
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
      if (itemId) economy.addInventory(itemId, 1)
    }
    questsState.value = { tutorialStep: 1, activeBounty: null }
    progression.checkTutorialProgress({ type: 'recruit', amount: totalHealthyTroops.value })
    playerMapPos.value = { x: 42, z: 44 }
    battlesWon.value = 0
    originSelected.value = originId
    lastBountyReward.value = 0
  }

  // 对外保留原双参数招募接口，由主商店提供当前带兵上限。
  function recruitTroop(troopId: string, cost: number): boolean {
    return progression.recruitTroop(troopId, cost, partyCapacity.value)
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
    ...economy,
    ...progression,
    recruitTroop,
    allocateStat,
  }
})

import { useWorldStore } from './useWorldStore'
