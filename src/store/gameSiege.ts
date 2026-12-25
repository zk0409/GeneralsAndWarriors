import { computed, ref, type Ref } from 'vue'
import type { SiegeBattleSetup } from '../types/battle'
import type {
  ActiveSiegeCamp,
  EquippedHeroState,
  PendingSiegeOutcome,
  SiegeEngineSlot,
  SiegeEngineType,
  SkillModifiers,
  TroopStack,
  UrgentDefenseAlert,
  WorldFactionId,
} from '../types/game'
import type { TownConfig, TownState } from '../types/overworld'

interface SiegeWorld {
  townStates: Record<string, TownState>
  playerFactionId: WorldFactionId | null
  activeAiSieges: Array<{
    id: string
    townId: string
    attackerLordId: string
    factionId: WorldFactionId
    startDay: number
    progress: number
    defenderFoodDays: number
  }>
  removeAiSiege: (siegeId: string) => void
  getTownConfig: (townId: string) => TownConfig | undefined
  setFactionWar: (a: string, b: string, atWar: boolean) => boolean
  setTownOwnership: (townId: string, ownerId: TownState['ownerId']) => boolean
  getTownDefenseTroops: (townId: string) => TroopStack[]
  isFactionHostile: (factionId: string) => boolean
  worldLords: Array<{ id: string; name: string; factionId: WorldFactionId; troops: TroopStack[] }>
}

interface GameSiegeState {
  world: SiegeWorld
  hero: Ref<EquippedHeroState>
  honor: Ref<number>
  gold: Ref<number>
  day: Ref<number>
  playerMapPos: Ref<{ x: number; z: number }>
  party: Ref<TroopStack[]>
  activeSkillModifiers: Ref<SkillModifiers>
  cultureSiegeBonus: Ref<number>
  lordRelations: Ref<Record<string, number>>
  grantSkillXp: (id: 'engineering', xp: number) => number
  addInventory: (itemId: string, quantity: number) => void
}

const engineBuildHours: Record<SiegeEngineType, number> = { onager: 12, trebuchet: 20, ballista: 8 }
const engineDamage: Record<SiegeEngineType, number> = { onager: 440, trebuchet: 720, ballista: 260 }
const defenseWeapons: SiegeEngineType[] = ['ballista', 'ballista', 'onager', 'ballista']

// 围城核心状态机集中处理建造、炮击、断粮、突围损耗和攻克处置。
export function createGameSiege(state: GameSiegeState) {
  const activeSiegeCamp = ref<ActiveSiegeCamp | null>(null)
  const pendingSiegeOutcome = ref<PendingSiegeOutcome | null>(null)
  const siegeReliefLordId = ref<string | null>(null)
  let hourAccumulator = 0
  const urgentDefenseAlerts = computed<UrgentDefenseAlert[]>(() => state.world.activeAiSieges.flatMap((siege) => {
    const town = state.world.getTownConfig(siege.townId)
    const owner = state.world.townStates[siege.townId]?.ownerFactionId
    const lord = state.world.worldLords.find((entry) => entry.id === siege.attackerLordId)
    if (!town || !owner || (owner !== 'player' && owner !== state.world.playerFactionId)) return []
    return [{ ...siege, townName: town.name, besiegerName: lord?.name ?? '敌方领主' }]
  }))

  // 工程师技能、专长和文化加成共同计算每小时的归一化施工进度。
  const buildRatePerHour = computed(() => 1 + state.hero.value.skills.engineering.level * 0.006
    + state.activeSkillModifiers.value.siegeBonus + state.cultureSiegeBonus.value)

  function addLog(message: string): void {
    const camp = activeSiegeCamp.value
    if (!camp) return
    camp.log.push(`第${state.day.value}天：${message}`)
    if (camp.log.length > 60) camp.log.splice(0, camp.log.length - 60)
  }

  // 校验城镇类型、自动宣战，并初始化攻守器械槽、城墙耐久和守军粮草。
  function startSiegeCamp(townId: string): boolean {
    const town = state.world.getTownConfig(townId)
    const target = state.world.townStates[townId]
    if (!town || (town.settlementType !== 'town' && town.settlementType !== 'castle') || !target) return false
    if (activeSiegeCamp.value) return activeSiegeCamp.value.townId === townId
    const attackerFaction = state.world.playerFactionId ?? 'player'
    if (target.ownerFactionId === attackerFaction) return false
    if (target.ownerFactionId !== attackerFaction && !state.world.isFactionHostile(target.ownerFactionId)
      && !state.world.setFactionWar(attackerFaction, target.ownerFactionId, true)) return false
    if (target.garrison.length === 0) target.garrison = state.world.getTownDefenseTroops(townId)
    const defenders = target.garrison.reduce((sum, stack) => sum + stack.count + stack.wounded, 0)
      || (town.level ?? 2) * 30
    if (target.siegeFoodReserve <= 0) target.siegeFoodReserve = defenders * 0.2 * (4 + Math.random() * 3)
    const wallHp = Math.max(900, (target.wallLevel || town.level || 1) * 900)
    hourAccumulator = 0
    activeSiegeCamp.value = {
      townId,
      attackerFactionId: attackerFaction,
      startedDay: state.day.value,
      elapsedHours: 0,
      ramProgress: 0,
      leftTowerProgress: 0,
      rightTowerProgress: 0,
      attackerEngines: Array.from({ length: 4 }, (_, slotIndex) => ({
        slotIndex, type: null, status: 'building', progress: 0, hp: 500,
      })),
      defenderEngines: defenseWeapons.map((type, slotIndex) => ({
        slotIndex, type, status: 'building', progress: 0, hp: 520,
      })),
      leftWallHp: wallHp,
      rightWallHp: wallHp,
      leftWallBreached: false,
      rightWallBreached: false,
      starving: false,
      log: [`第${state.day.value}天：在${town.name}附近扎营，围城开始。`],
    }
    return true
  }

  // 撤营后恢复普通大地图时间流，不保留未完成的小时进度。
  function liftSiegeCamp(): void {
    activeSiegeCamp.value = null
    hourAccumulator = 0
  }

  // 空槽只能选择建造三类远程器械之一，工程加成会在后续小时推进中生效。
  function buildSiegeEngine(slotIndex: number, type: SiegeEngineType): boolean {
    const slot = activeSiegeCamp.value?.attackerEngines[slotIndex]
    if (!slot || slot.type || !['onager', 'trebuchet', 'ballista'].includes(type)) return false
    slot.type = type
    slot.status = 'building'
    slot.progress = 0
    addLog(`开始建造${type === 'trebuchet' ? '重型抛石机' : type === 'onager' ? '轻型投石机' : '攻城弩炮'}（槽位${slotIndex + 1}）。`)
    return true
  }

  // 将已完工器械隐藏到安全预备队，停止开火并免受守军反击。
  function moveSiegeEngineToReserve(slotIndex: 0 | 1 | 2 | 3): boolean {
    const slot = activeSiegeCamp.value?.attackerEngines[slotIndex]
    if (!slot || slot.status !== 'active' || !slot.type) return false
    slot.status = 'reserved'
    addLog(`攻方器械${slotIndex + 1}转入预备队，避开守军炮火。`)
    return true
  }

  // 结算单次炮击对守军器械和左右城墙的伤害及缺口日志。
  function breachWall(side: 'left' | 'right', damage: number): number {
    const camp = activeSiegeCamp.value
    if (!camp || damage <= 0) return 0
    const hpKey = side === 'left' ? 'leftWallHp' : 'rightWallHp'
    const breachedKey = side === 'left' ? 'leftWallBreached' : 'rightWallBreached'
    if (camp[breachedKey]) return damage
    const applied = Math.min(camp[hpKey], damage)
    camp[hpKey] -= applied
    if (camp[hpKey] <= 0) {
      camp[hpKey] = 0
      camp[breachedKey] = true
      addLog(`${side === 'left' ? '左' : '右'}侧城墙被砸塌，已形成缺口！`)
    }
    return damage - applied
  }

  // 一次齐射先逐台摧毁守方器械，溢出的炮火再按左右城墙依次结算。
  function fireAttackerVolley(slots: SiegeEngineSlot[]): void {
    const camp = activeSiegeCamp.value
    if (!camp) return
    for (const attacker of slots) {
      if (!attacker.type) continue
      let damage = engineDamage[attacker.type]
      for (const defender of camp.defenderEngines) {
        if (defender.status === 'destroyed' || defender.status === 'building') continue
        const hit = Math.min(defender.hp, damage)
        defender.hp -= hit
        damage -= hit
        if (defender.hp <= 0) {
          defender.hp = 0
          defender.status = 'destroyed'
          addLog(`攻方器械摧毁了守军第${defender.slotIndex + 1}台城防器械。`)
        }
        if (damage <= 0) break
      }
      if (damage > 0) {
        const side = camp.leftWallHp <= camp.rightWallHp ? 'left' : 'right'
        const overflow = breachWall(side, damage)
        if (overflow > 0) breachWall(side === 'left' ? 'right' : 'left', overflow)
      }
    }
  }

  function deployReservedSiegeEngine(slotIndex: number): boolean {
    const slot = activeSiegeCamp.value?.attackerEngines[slotIndex]
    if (!slot || slot.status !== 'reserved' || !slot.type) return false
    slot.status = 'active'
    fireAttackerVolley([slot])
    return true
  }

  // 凑齐三台以上重型抛石机后同时部署，确保它们在同一轮守军反击前齐射。
  function deployAllReservedEngines(): boolean {
    const slots = activeSiegeCamp.value?.attackerEngines.filter((slot) => slot.status === 'reserved' && slot.type) ?? []
    if (slots.length < 3 || slots.filter((slot) => slot.type === 'trebuchet').length < 3) return false
    for (const slot of slots) slot.status = 'active'
    fireAttackerVolley(slots)
    addLog(`${slots.length}台预备重炮同时齐射，守军城防遭到集中打击。`)
    return true
  }

  // 按整小时推进施工、双方炮击和守军粮草，保留不足一小时的时间余量。
  function advanceSiegeHours(hours: number): void {
    const camp = activeSiegeCamp.value
    if (!camp || !Number.isFinite(hours) || hours <= 0) return
    hourAccumulator += hours
    while (hourAccumulator >= 1) {
      hourAccumulator -= 1
      const target = state.world.townStates[camp.townId]
      if (!target) return
      camp.elapsedHours += 1
      const rate = buildRatePerHour.value
      const previousRamProgress = camp.ramProgress
      const previousLeftTowerProgress = camp.leftTowerProgress
      const previousRightTowerProgress = camp.rightTowerProgress
      camp.ramProgress = Math.min(1, camp.ramProgress + rate / 14)
      camp.leftTowerProgress = Math.min(1, camp.leftTowerProgress + rate / 20)
      camp.rightTowerProgress = Math.min(1, camp.rightTowerProgress + rate / 20)
      if (previousRamProgress < 1 && camp.ramProgress >= 1) state.grantSkillXp('engineering', 65)
      if (previousLeftTowerProgress < 1 && camp.leftTowerProgress >= 1) state.grantSkillXp('engineering', 65)
      if (previousRightTowerProgress < 1 && camp.rightTowerProgress >= 1) state.grantSkillXp('engineering', 65)
      for (const slot of camp.attackerEngines) {
        if (slot.type && slot.status === 'building') {
          slot.progress = Math.min(1, slot.progress + rate / engineBuildHours[slot.type])
          if (slot.progress >= 1) {
            slot.status = 'active'
            state.grantSkillXp('engineering', 65)
            addLog(`攻方第${slot.slotIndex + 1}台器械建造完成。`)
          }
        }
      }
      for (const slot of camp.defenderEngines) {
        if (slot.status === 'building') {
          slot.progress = Math.min(1, slot.progress + 1 / engineBuildHours[slot.type!])
          if (slot.progress >= 1) slot.status = 'active'
        }
      }
      const targetSlot = camp.attackerEngines.find((slot) => slot.status === 'active')
      const defendingEngine = camp.defenderEngines.find((slot) => slot.status === 'active')
      if (defendingEngine) {
        if (targetSlot) {
          targetSlot.hp -= 40
          if (targetSlot.hp <= 0) {
            targetSlot.hp = 0
            targetSlot.status = 'destroyed'
            addLog(`守军城防器械摧毁了攻方第${targetSlot.slotIndex + 1}台器械。`)
          }
        } else if (camp.attackerEngines.some((slot) => slot.status === 'reserved')) {
          // 预备队保持隐藏，守方不能把炮火打到未部署的器械上。
        } else breachWall(camp.elapsedHours % 2 ? 'left' : 'right', 70)
      }
      const attackers = camp.attackerEngines.filter((slot) => slot.status === 'active' && slot.type)
      if (attackers.length) fireAttackerVolley(attackers)
      if (camp.ramProgress >= 1 && (camp.leftTowerProgress >= 1 || camp.rightTowerProgress >= 1)) {
        breachWall(camp.leftWallHp <= camp.rightWallHp ? 'left' : 'right', 55)
      }
      const garrisonSize = target.garrison.reduce((sum, stack) => sum + stack.count + stack.wounded, 0)
      target.siegeFoodReserve = Math.max(0, target.siegeFoodReserve - garrisonSize * 0.2 / 24)
      camp.starving = target.siegeFoodReserve <= 0
      if (camp.elapsedHours % 24 === 0 && camp.starving) {
        for (const stack of target.garrison) {
          const losses = Math.min(stack.count, Math.ceil(stack.count * 0.11))
          stack.count -= losses
          stack.wounded = Math.max(0, stack.wounded - Math.ceil(stack.wounded * 0.11))
        }
        target.garrison = target.garrison.filter((stack) => stack.count > 0 || stack.wounded > 0)
        addLog('守军断粮，今日有约一成兵力伤亡或溃散。')
      }
    }
  }

  // 为总攻导出器械状态、冲车/攻城塔完工状态和左右城墙缺口。
  function buildSiegeBattleSetupFromCamp(): SiegeBattleSetup | null {
    const camp = activeSiegeCamp.value
    const town = camp && state.world.getTownConfig(camp.townId)
    if (!camp || !town) return null
    return {
      townId: camp.townId,
      wallLevel: state.world.townStates[camp.townId]?.wallLevel ?? town.level ?? 1,
      ramBuilt: camp.ramProgress >= 1,
      leftTowerBuilt: camp.leftTowerProgress >= 1,
      rightTowerBuilt: camp.rightTowerProgress >= 1,
      attackerEngines: camp.attackerEngines.flatMap((slot) => slot.type
        && (slot.status === 'active' || slot.status === 'reserved')
        ? [{ slotIndex: slot.slotIndex, type: slot.type, active: slot.status === 'active', reserved: slot.status === 'reserved' }]
        : []),
      defenderEngines: camp.defenderEngines.flatMap((slot) => slot.type && slot.status === 'active'
        ? [{ slotIndex: slot.slotIndex, type: slot.type, active: slot.status === 'active' }]
        : []),
      leftWallBreached: camp.leftWallBreached,
      rightWallBreached: camp.rightWallBreached,
    }
  }

  // 攻克据点先保存旧王国并交给玩家，处置选择由独立结果步骤完成。
  function resolveSiegeConquest(townId = activeSiegeCamp.value?.townId): boolean {
    if (!townId) return false
    const town = state.world.getTownConfig(townId)
    const target = state.world.townStates[townId]
    if (!town || !target) return false
    pendingSiegeOutcome.value = { townId, townName: town.name, prevFactionId: target.ownerFactionId }
    const prosperity = target.prosperity
    state.world.setTownOwnership(townId, 'player')
    target.prosperity = prosperity
    liftSiegeCamp()
    return true
  }

  // 按仁慈、劫掠或摧毁选项一次性结算金钱、繁荣、忠诚和荣誉。
  function resolveSiegeOutcome(choice: 'mercy' | 'pillage' | 'devastate'): boolean {
    const outcome = pendingSiegeOutcome.value
    const town = outcome && state.world.townStates[outcome.townId]
    if (!outcome || !town) return false
    if (choice === 'mercy') {
      town.loyalty = Math.min(100, town.loyalty + 10)
      state.honor.value += 10
      state.gold.value += 200
    } else if (choice === 'pillage') {
      state.gold.value += 900 + Math.floor(Math.random() * 701)
      town.prosperity = Math.max(0, town.prosperity - 15)
      town.loyalty = Math.max(0, town.loyalty - 15)
      state.honor.value -= 5
      state.addInventory('armor_heavy', 1 + Math.floor(Math.random() * 2))
    } else {
      state.gold.value += 1800 + Math.floor(Math.random() * 1201)
      town.wallLevel = Math.max(0, town.wallLevel - 2)
      town.prosperity = Math.max(0, town.prosperity - 30)
      town.loyalty = Math.max(0, town.loyalty - 30)
      state.honor.value -= 20
      state.addInventory('armor_heavy', 3 + Math.floor(Math.random() * 3))
      for (const id of Object.keys(state.lordRelations.value)) {
        state.lordRelations.value[id] = Math.max(-100, state.lordRelations.value[id]! - 10)
      }
    }
    pendingSiegeOutcome.value = null
    return true
  }

  // 用敌我驻军比例与战术技能计算轻伤为主的杀入损耗快照。
  function calculateBreakInCost(townId: string, attackerLordId: string) {
    const defenderCount = Math.max(1, state.world.townStates[townId]?.garrison
      .reduce((sum, stack) => sum + stack.count, 0) ?? 1)
    const attackerCount = state.world.worldLords.find((lord) => lord.id === attackerLordId)
      ?.troops.reduce((sum, stack) => sum + stack.count, 0) ?? 1
    const tactics = state.hero.value.skills.tactics.level
    const ratio = Math.min(0.12, Math.max(0.05, 0.06 + attackerCount / defenderCount * 0.04 - tactics * 0.0002))
    const casualtiesByTroop: Record<string, { wounded: number; killed: number }> = {}
    const totalHealthy = state.party.value.reduce((sum, stack) => sum + stack.count, 0)
    const totalLoss = Math.min(totalHealthy, Math.round(totalHealthy * ratio))
    const allocated = state.party.value.map((stack) => Math.min(stack.count,
      totalHealthy > 0 ? Math.floor(totalLoss * stack.count / totalHealthy) : 0))
    let remainingLoss = totalLoss - allocated.reduce((sum, count) => sum + count, 0)
    for (let index = 0; remainingLoss > 0 && state.party.value.length; index = (index + 1) % state.party.value.length) {
      if (allocated[index]! >= state.party.value[index]!.count) continue
      allocated[index]! += 1
      remainingLoss -= 1
    }
    let wounded = 0
    let killed = 0
    for (const [index, stack] of state.party.value.entries()) {
      const loss = allocated[index] ?? 0
      const deaths = Math.floor(loss * 0.2)
      casualtiesByTroop[stack.troopId] = { wounded: loss - deaths, killed: deaths }
      wounded += loss - deaths
      killed += deaths
    }
    return { wounded, killed, total: wounded + killed, casualtiesByTroop }
  }

  // 应用突围损耗后保留伤兵，供后续守城战结果继续结算。
  function applyBreakInCasualties(townId: string, attackerLordId: string): ReturnType<typeof calculateBreakInCost> {
    const cost = calculateBreakInCost(townId, attackerLordId)
    for (const stack of state.party.value) {
      const casualties = cost.casualtiesByTroop[stack.troopId]
      if (!casualties) continue
      stack.count = Math.max(0, stack.count - casualties.killed - casualties.wounded)
      stack.wounded += casualties.wounded
    }
    state.party.value = state.party.value.filter((stack) => stack.count > 0 || stack.wounded > 0)
    return cost
  }

  // 为协助守城导出墙级与四台自动部署的城防器械。
  function buildSiegeDefenseSetup(townId: string): SiegeBattleSetup | null {
    const town = state.world.getTownConfig(townId)
    const target = state.world.townStates[townId]
    if (!town || !target) return null
    return {
      townId,
      wallLevel: target.wallLevel,
      ramBuilt: false,
      leftTowerBuilt: false,
      rightTowerBuilt: false,
      attackerEngines: [],
      defenderEngines: defenseWeapons.map((type, slotIndex) => ({ slotIndex, type, active: true })),
      leftWallBreached: false,
      rightWallBreached: false,
    }
  }

  // 计算并应用突围伤亡，再返回可直接交给守城战的配置快照。
  function breakInToHelpDefenders(townId: string, attackerLordId: string) {
    const setup = buildSiegeDefenseSetup(townId)
    if (!setup) return null
    const casualties = applyBreakInCasualties(townId, attackerLordId)
    return { battleType: 'siege_defense' as const, setup, casualties }
  }

  // 载入前复制数组，防止本次运行态改动污染解析后的存档对象。
  function hydrateSiegeState(
    camp: ActiveSiegeCamp | null | undefined,
    pending: PendingSiegeOutcome | null | undefined,
  ): void {
    activeSiegeCamp.value = camp ? {
      ...camp,
      attackerEngines: camp.attackerEngines.map((slot) => ({ ...slot })),
      defenderEngines: camp.defenderEngines.map((slot) => ({ ...slot })),
      log: [...camp.log],
    } : null
    pendingSiegeOutcome.value = pending ? { ...pending } : null
  }

  // 玩家解围成功撤销 AI 围城，失败则削减敌军围城进度。
  function resolveAiSiegeBattle(alert: UrgentDefenseAlert, won: boolean): void {
    const siege = state.world.activeAiSieges.find((entry) => entry.id === alert.id)
    if (won) {
      state.world.removeAiSiege(alert.id)
      return
    }
    if (siege) siege.progress = Math.max(0, siege.progress - 0.2)
  }

  // 标记来解围的领主，胜利保留营地，突围失败则撤销当前围城。
  function markSiegeReliefEncounter(lordId: string): void {
    if (activeSiegeCamp.value) siegeReliefLordId.value = lordId
  }

  function resolveSiegeReliefEncounter(lordId: string, won: boolean): void {
    if (siegeReliefLordId.value !== lordId) return
    siegeReliefLordId.value = null
    if (!won) liftSiegeCamp()
  }

  return {
    activeSiegeCamp,
    pendingSiegeOutcome,
    urgentDefenseAlerts,
    buildRatePerHour,
    startSiegeCamp,
    liftSiegeCamp,
    buildSiegeEngine,
    moveSiegeEngineToReserve,
    deployReservedSiegeEngine,
    deployAllReservedEngines,
    advanceSiegeHours,
    buildSiegeBattleSetupFromCamp,
    buildSiegeDefenseSetup,
    breakInToHelpDefenders,
    resolveSiegeConquest,
    resolveSiegeOutcome,
    calculateBreakInCost,
    applyBreakInCasualties,
    hydrateSiegeState,
    resolveAiSiegeBattle,
    siegeReliefLordId,
    markSiegeReliefEncounter,
    resolveSiegeReliefEncounter,
  }
}
