import { computed, ref, toRef, type Ref } from 'vue'
import templates from '../config/quests.json'
import towns from '../config/settlements.json'
import troops from '../config/troops.json'
import type { EquippedHeroState, SaveData, SkillId, SkillModifiers, TroopStack } from '../types/game'
import type { ActiveQuest, QuestOffer, QuestType } from '../types/overworld'
import { useWorldStore } from './useWorldStore'

const cities = towns.filter(town => town.settlementType === 'town')
const troopScores = new Map(troops.map(troop => [troop.id, troop.powerScore]))
const distance = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)

export function createGameQuests(state: {
  hero: Ref<EquippedHeroState>; day: Ref<number>; timeOfDay: Ref<number>; gold: Ref<number>; food: Ref<number>
  renown: Ref<number>; playerMapPos: Ref<{ x: number; z: number }>; party: Ref<TroopStack[]>
  inventory: Ref<SaveData['inventory']>; lordRelations: Ref<Record<string, number>>; activeSkillModifiers: Ref<SkillModifiers>
  grantSkillXp: (id: SkillId, xp: number) => number; removeInventory: (id: string, count: number) => number
}) {
  const world = useWorldStore()
  const { day, playerMapPos, grantSkillXp } = state
  const activeQuests = ref<ActiveQuest[]>([])
  const questCooldowns = ref<Record<string, number>>({})
  const notables = toRef(world, 'notables')
  const banditHideouts = toRef(world, 'banditHideouts')
  const questCaravans = toRef(world, 'questCaravans')

  // 每三日轮换委托，编号绑定发布者和周期，避免刷新界面重掷条件、重复领奖。
  const availableQuests = computed(() => {
    const cycle = Math.floor((day.value - 1) / 3)
    const offers: QuestOffer[] = []
    const busy = (id: string) => questCooldowns.value[id]! > day.value || activeQuests.value.some(q => q.giverId === id)
    function offer(giverId: string, origin: typeof towns[number], type: QuestType, seed: number) {
      if (busy(giverId) || world.townStates[origin.id]?.ownerId === 'enemy' || world.townStates[origin.id]?.raidedUntilDay > day.value) return
      const template = templates.sandbox.find(row => row.type === type)!
      const { name, description, durationDays, rewardGold, rewardRenown, rewardRelation } = template
      const quest: QuestOffer = { id: `quest_${cycle}_${giverId}`, type, name, description, giverId, townId: origin.id,
        targetTownId: origin.id, required: 1, durationDays, rewardGold, rewardRenown, rewardRelation }
      if (type === 'escort_caravan') {
        const target = cities.filter(town => town.id !== origin.id && world.isOpenCity(town.id))
          .sort((a, b) => distance(a, origin) - distance(b, origin))[0]
        if (!target) return
        quest.targetTownId = target.id
      } else if (type === 'deliver_goods') {
        const goods = template.goods![(seed + cycle) % template.goods!.length]!
        const item = world.getItem(goods.itemId)!
        Object.assign(quest, goods)
        quest.rewardGold += goods.required * item.basePrice
        quest.name = `采购${goods.required}份${item.name}`
      } else if (type === 'hideout') {
        const camp = banditHideouts.value.find(c => world.getTownConfig(c.townId)?.culture === origin.culture)
        if (!camp || camp.respawnDay > day.value || activeQuests.value.some(q => q.targetId === camp.id)) return
        quest.name = `清剿${camp.name}`
      } else if (type === 'lord_errand') {
        const targets = towns.filter(t => t.id !== origin.id && t.culture === origin.culture
          && world.townStates[t.id]?.ownerId !== 'enemy' && world.townStates[t.id]?.raidedUntilDay <= day.value)
        if (!targets.length) return
        quest.targetTownId = targets[(seed + cycle) % targets.length]!.id
        quest.name = (seed + cycle) % 2 ? '代收封地税款' : '递送领主密信'
      }
      offers.push(quest)
    }
    for (const [townId, people] of Object.entries(notables.value)) {
      const town = towns.find(t => t.id === townId)!
      const types: QuestType[] = town.settlementType === 'town' ? ['escort_caravan', 'hideout', 'deliver_goods']
        : ['village_bandits', 'deliver_goods', 'hideout']
      people.forEach((person, i) => offer(person.id, town, types[(i + cycle) % types.length]!, towns.indexOf(town) + i))
    }
    // 野外和驻城领主同用真实身份；被俘、阵亡、休整或敌对时不再发布新任务。
    world.worldLords.forEach((lord, i) => {
      if (lord.action === 'resting' || world.isFactionHostile(lord.factionId)) return
      const home = towns.filter(t => world.townStates[t.id]?.ownerFactionId === lord.factionId)
        .sort((a, b) => distance(a, lord) - distance(b, lord))[0]
      if (home) offer(lord.id, home, 'lord_errand', i)
    })
    return offers
  })

  function acceptQuest(offer: string | QuestOffer): boolean {
    if (activeQuests.value.length >= 3) return false
    const row = availableQuests.value.find(q => q.id === (typeof offer === 'string' ? offer : offer.id))
    if (!row) return false
    const quest: ActiveQuest = { ...row, expiresDay: day.value + row.durationDays }
    const town = world.getTownConfig(row.townId)!
    if (row.type === 'hideout') {
      const camp = banditHideouts.value.find(c => world.getTownConfig(c.townId)?.culture === town.culture)!
      camp.discovered = true
      quest.targetId = camp.id
    } else if (row.type === 'village_bandits') {
      quest.targetId = `extortion_${row.id}`
      world.worldEnemies.push({ id: quest.targetId, templateId: 'bandit_small', questId: row.id,
        ...world.getSafePosition(town.x + 9, town.z - 7),
        troops: [{ troopId: 'looter', count: 12, wounded: 0, xpPool: 0 }] })
    } else if (row.type === 'escort_caravan') {
      quest.targetId = `escort_${row.id}`
      questCaravans.value.push({ id: quest.targetId, questId: row.id, name: `前往${world.getTownConfig(row.targetTownId)!.name}的商队`,
        destinationId: row.targetTownId, guards: 6, ambushed: false, attackProgress: 0, ...world.getSafePosition(town.x, town.z + 3) })
    }
    activeQuests.value.push(quest)
    return true
  }

  // 统一释放发布者和任务实体；失败与过期不会走奖励分支。
  function closeQuest(quest: ActiveQuest, success: boolean): void {
    activeQuests.value.splice(activeQuests.value.indexOf(quest), 1)
    questCooldowns.value[quest.giverId] = day.value + 3
    world.worldEnemies = world.worldEnemies.filter(enemy => enemy.questId !== quest.id)
    questCaravans.value = questCaravans.value.filter(group => group.questId !== quest.id)
    let relation = success ? Math.ceil(quest.rewardRelation * (1 + state.activeSkillModifiers.value.relationBonus)) : -5
    if (success) {
      const { charm, roguery } = state.hero.value.skills
      const errand = quest.type === 'lord_errand'
      if (errand && charm.level >= 40) relation += 5
      state.gold.value += quest.rewardGold + (errand && roguery.level >= 40 ? 120 : 0)
      state.renown.value += quest.rewardRenown
      grantSkillXp('charm', 60 + relation * 2)
    }
    if (!world.changeNotableRelation(quest.giverId, relation)) {
      const scores = state.lordRelations.value
      scores[quest.giverId] = Math.max(-100, Math.min(100, (scores[quest.giverId] ?? 0) + relation))
    }
  }

  // 战斗按实体而非模板编号结算；护送检查存活和距离；物资交付必须到场且一次扣足。
  function completeQuest(id: string): boolean {
    const quest = activeQuests.value.find(q => q.id === id)
    if (!quest || day.value >= quest.expiresDay) return false
    const town = world.getTownConfig(quest.targetTownId)!
    if (quest.type === 'hideout') {
      if (!banditHideouts.value.some(c => c.id === quest.targetId && c.respawnDay > day.value)) return false
    } else if (quest.type === 'village_bandits') {
      if (!world.worldEnemies.some(enemy => enemy.id === quest.targetId && enemy.defeated)) return false
    } else if (quest.type === 'escort_caravan') {
      const caravan = questCaravans.value.find(group => group.id === quest.targetId)
      if (!caravan || caravan.guards < 1 || distance(caravan, town) > 4.2 || !world.isOpenCity(town.id)) return false
    } else {
      const target = world.townStates[town.id]!
      if (distance(playerMapPos.value, town) > 4.2 || target.ownerId === 'enemy' || target.raidedUntilDay > day.value) return false
      if (quest.type === 'deliver_goods') {
        const item = world.getItem(quest.itemId!)!
        if (item.category === 'food') {
          // 谷物购入后按旧经济规则并入军粮，交付同样从粮草扣减。
          if (state.food.value < quest.required) return false
          state.food.value -= quest.required
        } else {
          const entry = state.inventory.value.find(row => row.itemId === item.id)
          if (!entry || entry.quantity < quest.required) return false
          state.removeInventory(item.id, quest.required)
        }
        target.marketStock[item.id] = (target.marketStock[item.id] ?? 0) + quest.required
      }
    }
    closeQuest(quest, true)
    return true
  }

  function processQuestDay(): void {
    for (const quest of [...activeQuests.value]) if (day.value >= quest.expiresDay) closeQuest(quest, false)
    for (const camp of banditHideouts.value) {
      if (camp.respawnDay && camp.respawnDay <= day.value) {
        const home = world.getTownConfig(camp.townId)!
        const angle = day.value * 2.4
        Object.assign(camp, world.getSafePosition(home.x + Math.cos(angle) * 25, home.z + Math.sin(angle) * 25))
        camp.discovered = false
        camp.respawnDay = 0
      }
    }
  }

  // 夜袭仅挑选健康精锐，编制为快照，实际扣损仍由战后结算统一处理。
  function startHideoutRaid(id: string) {
    const camp = banditHideouts.value.find(c => c.id === id)
    if (!camp?.discovered || camp.respawnDay || distance(playerMapPos.value, camp) > 4.2
      || (state.timeOfDay.value >= 5 && state.timeOfDay.value < 20)) return null
    let remaining = 9, power = state.hero.value.level * 20
    world.raidParty = []
    for (const stack of [...state.party.value].sort((a, b) => (troopScores.get(b.troopId) ?? 0) - (troopScores.get(a.troopId) ?? 0))) {
      const count = Math.min(remaining, stack.count)
      if (!count) continue
      world.raidParty.push({ ...stack, count, wounded: 0 })
      power += count * (troopScores.get(stack.troopId) ?? 0)
      remaining -= count
      if (!remaining) break
    }
    world.raidTargetId = id
    return world.assessEncounter(id, power)
  }

  // 世界状态入账后再推进任务；NPC 劫村不触发玩家熟练度。
  world.$onAction(action => {
    if (action.name === 'markEnemyDefeated') {
      const [id] = action.args
      action.after(() => {
        const quest = activeQuests.value.find(q => q.targetId === id)
        if (quest) completeQuest(quest.id)
      })
    } else if (action.name === 'raidVillage' && action.args[1] !== false) {
      action.after(ok => { if (ok) grantSkillXp('roguery', 85) })
    }
  })

  function updateEscort(id: string): void {
    const caravan = questCaravans.value.find(group => group.id === id)
    const quest = activeQuests.value.find(q => q.targetId === id)
    if (!caravan || !quest) return
    if (caravan.guards < 1 || !world.isOpenCity(caravan.destinationId)) closeQuest(quest, false)
    else completeQuest(quest.id)
  }

  function restoreQuests(data: Partial<SaveData> = {}): void {
    activeQuests.value = data.activeQuests ?? []
    questCooldowns.value = data.questCooldowns ?? {}
    processQuestDay()
  }

  return { notables, banditHideouts, questCaravans, activeQuests, availableQuests, questCooldowns, acceptQuest,
    completeQuest, startHideoutRaid, updateEscort, processQuestDay, restoreQuests, changeNotableRelation: world.changeNotableRelation }
}
