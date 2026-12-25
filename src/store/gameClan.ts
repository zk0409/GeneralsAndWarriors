import { computed, ref, toRef, type Ref } from 'vue'
import companionsJson from '../config/companions.json'
import towns from '../config/settlements.json'
import type { ClanRole, ClanRoles, Companion, EquippedHeroState, KingdomState, PoliticalRank, SaveData, TroopStack } from '../types/game'
import type { ClanParty } from '../types/overworld'
import { useWorldStore } from './useWorldStore'

export const clanThresholds = [0, 50, 150, 350, 900, 2350, 6150]
const roster = companionsJson as Companion[]
const cities = towns.filter(town => town.settlementType === 'town')
const roles = { quartermasterId: 'steward', scoutId: 'scouting', surgeonId: 'medicine', engineerId: 'engineering' } as const
const roleIds = Object.keys(roles) as ClanRole[]
const defaults = { quartermasterId: 'hero', scoutId: 'hero', surgeonId: 'hero', engineerId: 'hero' }

export function createGameClan(state: {
  hero: Ref<EquippedHeroState>; gold: Ref<number>; day: Ref<number>; renown: Ref<number>; kingdom: Ref<KingdomState | null>
  playerMapPos: Ref<{ x: number; z: number }>; party: Ref<TroopStack[]>
  addInventory: (id: string, count: number) => void; removeInventory: (id: string, count: number) => number
}) {
  const world = useWorldStore()
  const { hero, gold, day, party, kingdom } = state
  const clanTier = computed(() => Math.max(0, clanThresholds.filter(threshold => state.renown.value >= threshold).length - 1))
  const maxCompanions = computed(() => 3 + clanTier.value)
  const maxWorkshops = computed(() => 1 + clanTier.value)
  const maxCaravans = computed(() => 1 + Math.floor(clanTier.value / 2))
  const maxClanParties = computed(() => Math.min(4, Math.floor((clanTier.value + 1) / 2)))
  const canBeMercenary = computed(() => clanTier.value >= 1)
  const canBeVassal = computed(() => clanTier.value >= 2)
  const canFoundOwnKingdom = computed(() => clanTier.value >= 4)
  const politicalRank = ref<PoliticalRank>('independent')
  const companions = ref<Companion[]>([])
  const dismissedEquipment = ref<Record<string, Companion['equipment']>>({})
  const clanRoles = ref<ClanRoles>({ ...defaults })
  const clanParties = toRef(world, 'clanParties')
  const partyCompanions = computed(() => companions.value.filter(member => !member.governorTownId
    && !clanParties.value.some(group => group.leaderId === member.id)))

  // 每五日沿六城轮换，已解雇者保留离队时的装备，不能靠重雇复制物品。
  const tavernCompanions = computed(() => roster.filter(candidate => !companions.value.some(c => c.id === candidate.id))
    .map(candidate => {
      const home = cities.findIndex(town => town.id === candidate.townId)
      const townId = cities[(home + Math.floor((day.value - 1) / 5)) % cities.length]!.id
      return { ...candidate, townId, equipment: dismissedEquipment.value[candidate.id] ?? candidate.equipment }
    }))

  function hireCompanion(companionId: string, townId: string): boolean {
    const member = tavernCompanions.value.find(c => c.id === companionId && c.townId === townId)
    if (!member || !world.isOpenCity(townId) || gold.value < member.hireCost || companions.value.length >= maxCompanions.value) return false
    gold.value -= member.hireCost
    companions.value.push({ ...member, equipment: { ...member.equipment }, skills: { ...member.skills },
      attributes: { ...member.attributes }, perks: [...member.perks] })
    delete dismissedEquipment.value[companionId]
    return true
  }

  // 离队、领军或外派总督时，空出的军职即刻交回主角。
  function vacateRoles(memberId: string): void {
    for (const role of roleIds) if (clanRoles.value[role] === memberId) clanRoles.value[role] = 'hero'
  }

  function dismissCompanion(companionId: string): boolean {
    const member = partyCompanions.value.find(c => c.id === companionId)
    if (!member) return false
    vacateRoles(companionId)
    dismissedEquipment.value[companionId] = { ...member.equipment }
    companions.value.splice(companions.value.indexOf(member), 1)
    return true
  }

  // 同伴装备为独立实物；换入前从背包扣除，换下归还，避免与主角共用同一件装备。
  function equipCompanionItem(companionId: string, itemId: string): boolean {
    const member = partyCompanions.value.find(c => c.id === companionId), item = world.getItem(itemId)
    if (!member || !item) return false
    const slot = item.isShield ? 'offhandShieldId' : item.category === 'horse' ? 'horseId' : item.category === 'armor' ? 'armorId'
      : item.category !== 'weapon' ? null : item.weaponType === 'spear' ? 'polearmWeaponId'
        : item.weaponType === 'bow' ? 'rangedWeaponId' : 'mainWeaponId'
    if (!slot || member.equipment[slot] === itemId || !state.removeInventory(itemId, 1)) return false
    const old = member.equipment[slot]
    if (old) state.addInventory(old, 1)
    member.equipment[slot] = itemId
    return true
  }

  function unequipCompanionSlot(companionId: string, slot: keyof Companion['equipment']): boolean {
    const member = partyCompanions.value.find(c => c.id === companionId)
    if (!member || !Object.hasOwn(member.equipment, slot)) return false
    const itemId = member.equipment[slot]
    if (!itemId) return false
    state.addInventory(itemId, 1)
    member.equipment[slot] = null
    return true
  }

  function assignClanRole(role: ClanRole, memberId: string): boolean {
    if (!roleIds.includes(role) || (memberId !== 'hero' && !partyCompanions.value.some(c => c.id === memberId))) return false
    if (memberId !== 'hero') vacateRoles(memberId)
    clanRoles.value[role] = memberId
    return true
  }

  function getRoleCompanion(role: ClanRole) {
    return partyCompanions.value.find(member => member.id === clanRoles.value[role])
  }

  function getActiveRoleSkillLevel(role: ClanRole): number {
    return getRoleCompanion(role)?.skills[roles[role]] ?? hero.value.skills[roles[role]].level
  }

  function assignCompanionGovernor(companionId: string, townId: string | null): boolean {
    const member = companions.value.find(c => c.id === companionId)
    if (!member || clanParties.value.some(group => group.leaderId === companionId)) return false
    if (townId !== null) {
      if (world.townStates[townId]?.ownerId !== 'player' || world.getTownConfig(townId)?.settlementType === 'village') return false
      vacateRoles(companionId)
      // 与旧王国部将共用一个总督席位。
      for (const other of companions.value) if (other.governorTownId === townId) other.governorTownId = null
      for (const other of kingdom.value?.generals ?? []) {
        if (other.townId === townId) { other.townId = null; other.appointment = null }
      }
    }
    member.governorTownId = townId
    return true
  }

  // 封地失守时解除任命，避免同伴被永久留在敌方城内。
  world.$onAction(action => {
    if (action.name !== 'setTownOwnership' || action.args[1] === 'player') return
    action.after(changed => {
      if (!changed) return
      for (const member of companions.value) {
        if (member.governorTownId && world.townStates[member.governorTownId]?.ownerId !== 'player') member.governorTownId = null
      }
    })
  })

  // 先合并重复拨兵请求并整体校验，成功后再按人数比例转移各栈共享经验。
  function createClanParty(leaderId: string, transfers: Pick<TroopStack, 'troopId' | 'count'>[],
    stance: ClanParty['stance'] = 'balanced'): boolean {
    const leader = partyCompanions.value.find(c => c.id === leaderId)
    if (!leader || clanParties.value.length >= maxClanParties.value || !transfers.length
      || !['aggressive', 'balanced', 'defensive'].includes(stance)) return false
    const requested = new Map<string, number>()
    for (const { troopId, count } of transfers) {
      if (!Number.isSafeInteger(count) || count < 1) return false
      requested.set(troopId, (requested.get(troopId) ?? 0) + count)
    }
    for (const [id, count] of requested) {
      if (count > party.value.reduce((sum, stack) => sum + (stack.troopId === id ? stack.count : 0), 0)) return false
    }
    const troops: TroopStack[] = []
    for (const stack of party.value) {
      const needed = requested.get(stack.troopId) ?? 0
      const count = Math.min(needed, stack.count)
      if (!count) continue
      const xpPool = Math.floor(stack.xpPool * count / (stack.count + stack.wounded))
      troops.push({ troopId: stack.troopId, count, wounded: 0, xpPool })
      stack.count -= count
      stack.xpPool -= xpPool
      requested.set(stack.troopId, needed - count)
    }
    party.value = party.value.filter(stack => stack.count + stack.wounded > 0 || stack.xpPool > 0)
    vacateRoles(leaderId)
    clanParties.value.push({ id: `clan_${leaderId}`, leaderId, name: `${leader.name}的部队`, action: 'patrol',
      stance, troops, ...state.playerMapPos.value })
    return true
  }

  function setClanPartyStance(id: string, stance: ClanParty['stance']): boolean {
    const group = clanParties.value.find(entry => entry.id === id)
    if (!group || !['aggressive', 'balanced', 'defensive'].includes(stance)) return false
    group.stance = stance
    group.targetId = undefined
    return true
  }

  // 即使归队后超编也保留全部伤员和经验，超编期间由正常招募检查阻止扩军。
  function recallClanParty(id: string): boolean {
    const group = clanParties.value.find(entry => entry.id === id)
    if (!group) return false
    for (const stack of group.troops) {
      const own = party.value.find(entry => entry.troopId === stack.troopId)
      if (!own) party.value.push({ ...stack })
      else {
        own.count += stack.count
        own.wounded += stack.wounded
        own.xpPool += stack.xpPool
      }
    }
    clanParties.value.splice(clanParties.value.indexOf(group), 1)
    return true
  }

  // 配置提供身份，存档覆盖装备和职务；先恢复外派，再恢复留队军职。
  function restoreClan(data: Partial<SaveData> = {}): void {
    politicalRank.value = kingdom.value ? 'ruler' : data.politicalRank ?? 'independent'
    companions.value = []
    dismissedEquipment.value = data.dismissedEquipment ?? {}
    clanParties.value = []
    clanRoles.value = { ...defaults }
    for (const saved of data.companions ?? []) {
      const member = roster.find(c => c.id === saved.id)
      if (!member || companions.value.some(c => c.id === member.id)) continue
      companions.value.push({ ...member, townId: saved.townId, equipment: { ...saved.equipment },
        attributes: { ...member.attributes }, skills: { ...member.skills }, perks: [...member.perks] })
      if (saved.governorTownId) assignCompanionGovernor(saved.id, saved.governorTownId)
    }
    for (const group of data.clanParties ?? []) {
      if (partyCompanions.value.some(c => c.id === group.leaderId)) {
        clanParties.value.push({ ...group, ...world.getSafePosition(group.x, group.z), troops: group.troops.map(t => ({ ...t })) })
      }
    }
    for (const role of roleIds) assignClanRole(role, data.clanRoles?.[role] ?? 'hero')
  }

  return { clanTier, clanThresholds, maxCompanions, maxWorkshops, maxCaravans, maxClanParties, canBeMercenary, canBeVassal,
    canFoundOwnKingdom, politicalRank, companions, dismissedEquipment, tavernCompanions, partyCompanions, clanParties, clanRoles,
    hireCompanion, dismissCompanion, equipCompanionItem, unequipCompanionSlot, assignClanRole, getRoleCompanion,
    getActiveRoleSkillLevel, assignCompanionGovernor, createClanParty, setClanPartyStance, recallClanParty, restoreClan }
}
