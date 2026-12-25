import { computed, type Ref } from 'vue'
import config from '../config/skills.json'
import type { AttributeId, ClanRole, EquippedHeroState, HeroDevelopment, HeroState, PerkLevel, SkillDefinition,
  SkillId, SkillModifier, SkillModifiers, WeaponSkill } from '../types/game'
import { useWorldStore } from './useWorldStore'
import type { createGameClan } from './gameClan'

export const skillDefinitions = config.skills as SkillDefinition[]
const definitions = new Map(skillDefinitions.map(skill => [skill.id, skill]))
const roleSkills: Partial<Record<SkillId, ClanRole>> = {
  steward: 'quartermasterId', scouting: 'scoutId', medicine: 'surgeonId', engineering: 'engineerId',
}
// 每段经历主修一门、辅修一门，主修同时提高所属属性和专精。
const backgrounds: Record<string, [SkillId, SkillId]> = {
  family_retainers: ['leadership', 'riding'], family_merchants: ['trade', 'steward'],
  family_foresters: ['scouting', 'bow'], family_farmers: ['athletics', 'smithing'],
  childhood_strong: ['twoHanded', 'athletics'], childhood_leader: ['charm', 'leadership'],
  childhood_keen: ['throwing', 'scouting'], childhood_numbers: ['steward', 'engineering'],
  youth_infantry: ['oneHanded', 'polearm'], youth_scout: ['riding', 'scouting'],
  youth_archer: ['bow', 'crossbow'], youth_squire: ['polearm', 'riding'],
  adulthood_rescue: ['medicine', 'charm'], adulthood_caravan: ['tactics', 'trade'],
  adulthood_duel: ['oneHanded', 'twoHanded'], adulthood_survivor: ['roguery', 'medicine'],
  commander: ['leadership', 'polearm'], ranger: ['bow', 'scouting'], noble: ['steward', 'charm'],
}

// 新建角色和旧档使用同一套换算；已有 2.3 数据逐项覆盖，避免读档重复发放经历奖励。
export function heroDevelopment(hero: Pick<HeroState, 'stats' | 'level' | 'statPoints' | 'originId' | 'lifeBackgroundIds'>,
  saved?: Partial<HeroDevelopment>): HeroDevelopment {
  const { might, vitality, leadership } = hero.stats
  const integer = (n: number | undefined, base: number, max = 999) =>
    Math.min(max, Math.max(0, Math.floor(Number.isFinite(n) ? n! : base)))
  const attributes = { vigor: might, control: (might + vitality) / 2, endurance: vitality,
    cunning: (leadership + might) / 2, social: leadership, intelligence: (leadership + vitality) / 2 }
  for (const id of Object.keys(attributes) as AttributeId[]) attributes[id] = Math.max(1, integer(attributes[id] / 2, 2, 10))
  const skills = {} as HeroDevelopment['skills']
  for (const { id, attribute } of skillDefinitions) {
    skills[id] = { level: Math.min(80, (hero.level - 1) * 2 + attributes[attribute] * 2), xp: 0, focus: 0, selectedPerks: {} }
  }
  for (const key of new Set(hero.lifeBackgroundIds?.length ? hero.lifeBackgroundIds : [hero.originId])) {
    const pair = backgrounds[key]
    if (!Array.isArray(pair)) continue
    const [primary, secondary] = pair
    const attr = definitions.get(primary)!.attribute
    attributes[attr] = Math.min(10, attributes[attr] + 1)
    skills[primary].level += 12
    skills[primary].focus = Math.min(5, skills[primary].focus + 1)
    skills[secondary].level += 7
  }
  for (const id of Object.keys(attributes) as AttributeId[]) {
    attributes[id] = Math.max(1, integer(saved?.attributes?.[id], attributes[id], 10))
  }
  for (const { id, perks } of skillDefinitions) {
    const row = skills[id], source = saved?.skills?.[id]
    row.level = integer(source?.level, row.level, 300)
    row.focus = integer(source?.focus, row.focus, 5)
    row.xp = source && Number.isFinite(source.xp) ? Math.max(0, Math.min(100 + row.level * 3, source.xp)) : 0
    for (const { level, options } of perks) {
      const choice = source?.selectedPerks?.[level]
      if (row.level >= level && options.some(option => option.id === choice)) row.selectedPerks[level] = choice
    }
  }
  return { attributes, skills, focusPoints: integer(saved?.focusPoints, hero.level - 1),
    attributePoints: integer(saved?.attributePoints, Math.max(hero.statPoints, Math.floor(hero.level / 3))) }
}

export function createGameSkills(hero: Ref<EquippedHeroState>, clan: ReturnType<typeof createGameClan>) {
  const world = useWorldStore()
  const skills = computed(() => hero.value.skills)
  const attributes = computed(() => hero.value.attributes)
  const focusPoints = computed(() => hero.value.focusPoints)
  const attributePoints = computed(() => hero.value.attributePoints)

  // 自铸双手武器与旧战斧仍沿用刀类动画，弩和飞斧仍占用远程槽。
  function getWeaponSkill(itemId?: string | null): WeaponSkill {
    const item = world.getItem(itemId ?? '')
    if (item?.weaponSkill) return item.weaponSkill
    if (item && 'templateType' in item && item.templateType === 'two_handed') return 'twoHanded'
    return item?.weaponType === 'spear' ? 'polearm' : item?.weaponType === 'bow' ? 'bow' : 'oneHanded'
  }

  function getSkillLearning(id: SkillId) {
    const { level, focus } = skills.value[id]
    const attr = attributes.value[definitions.get(id)!.attribute]
    const learningLimit = Math.min(300, attr * 18 + focus * 40)
    // 过了高效区仍可慢练至上限，满属性、满专精时可以真正达到 300。
    const learningRate = level >= learningLimit ? 0 : Math.max(0.05, (attr * 14 + focus * 30 - level) / 25)
    return { learningRate, learningLimit, xpToNext: 100 + level * 3 }
  }

  // 按每级当时的倍率消耗原始经验，批量结算与分次训练等价。
  function grantSkillXp(id: SkillId, rawXp: number): number {
    if (!definitions.has(id) || !Number.isFinite(rawXp) || rawXp <= 0) return 0
    const row = skills.value[id], before = row.level
    while (rawXp > 0) {
      const { learningRate, xpToNext } = getSkillLearning(id)
      if (!learningRate) break
      const needed = (xpToNext - row.xp) / learningRate
      if (rawXp < needed) {
        row.xp += rawXp * learningRate
        break
      }
      rawXp -= needed
      row.xp = 0
      row.level++
    }
    return row.level - before
  }

  function allocateFocus(id: SkillId): boolean {
    if (!definitions.has(id) || !focusPoints.value || skills.value[id].focus >= 5) return false
    hero.value.focusPoints--
    skills.value[id].focus++
    return true
  }

  // 原三围与属性共用同一份可用点数，两个入口不能重复消费。
  function allocateAttribute(id: AttributeId): boolean {
    const current = hero.value
    if (!current.attributePoints || !Object.hasOwn(current.attributes, id) || current.attributes[id] >= 10) return false
    current.attributes[id]++
    current.statPoints = --current.attributePoints
    if (id === 'vigor') current.stats.might++
    if (id === 'social') current.stats.leadership++
    if (id === 'endurance') {
      current.stats.vitality++
      current.hp += 10
      current.maxHp += 10
    }
    return true
  }

  function selectPerk(id: SkillId, level: PerkLevel, choice: string): boolean {
    const group = definitions.get(id)?.perks.find(entry => entry.level === level)
    const row = skills.value[id]
    const option = group?.options.find(entry => entry.id === choice || entry.id === `${id}_${level}_${choice.toLowerCase()}`)
    if (!option || row.level < level || row.selectedPerks[level]) return false
    row.selectedPerks[level] = option.id
    // 生命按新增点数入账一次，存档中的最大生命已包含该增量。
    hero.value.maxHp += option.modifiers.maxHp ?? 0
    hero.value.hp += option.modifiers.maxHp ?? 0
    return true
  }

  const activeSkillModifiers = computed<SkillModifiers>(() => {
    const bonuses: SkillModifiers = {
      oneHandedDamage: 0, oneHandedSpeed: 0, twoHandedDamage: 0, twoHandedSpeed: 0, polearmDamage: 0, polearmSpeed: 0,
      bowDamage: 0, bowSpeed: 0, crossbowDamage: 0, crossbowSpeed: 0, throwingDamage: 0, throwingSpeed: 0,
      armor: 0, maxHp: 0, shieldDurability: 0, mountedSpeed: 0, chargeDamage: 0, mapSpeed: 0, vision: 0,
      tradeDiscount: 0, workshopIncome: 0, caravanIncome: 0, partyWageReduction: 0, garrisonWageReduction: 0,
      partyCapacity: 0, prisonerCapacity: 0, conformity: 0, survival: 0, healing: 0, tacticsPower: 0, siegeBonus: 0,
      relationBonus: 0, smithingStaminaReduction: 0,
    }
    // 主角专长始终保留，军职同伴只贡献所任职能的专长，主角兼任不叠算。
    for (const skill of skillDefinitions) {
      const role = roleSkills[skill.id]
      const member = role ? clan.getRoleCompanion(role) : undefined
      const row = skills.value[skill.id]
      for (const group of skill.perks) {
        for (const option of group.options) {
          const count = Number(row.selectedPerks[group.level] === option.id && row.level >= group.level)
            + Number(!!member && member.skills[skill.id] >= group.level && member.perks.includes(option.id))
          if (!count) continue
          for (const key of Object.keys(option.modifiers) as SkillModifier[]) bonuses[key] += option.modifiers[key]! * count
        }
      }
    }
    const scout = clan.getActiveRoleSkillLevel('scoutId'), surgeon = clan.getActiveRoleSkillLevel('surgeonId')
    bonuses.partyCapacity += Math.floor(clan.getActiveRoleSkillLevel('quartermasterId') / 4)
    bonuses.mapSpeed += scout * 0.0004
    bonuses.vision += scout * 0.0015
    bonuses.survival += surgeon * 0.001
    bonuses.healing += surgeon * 0.0008
    bonuses.siegeBonus += clan.getActiveRoleSkillLevel('engineerId') * 0.0015
    bonuses.tacticsPower += skills.value.tactics.level * 0.001
    return bonuses
  })
  return { skills, attributes, focusPoints, attributePoints, skillDefinitions, attributeDefinitions: config.attributes,
    getWeaponSkill, getSkillLearning, grantSkillXp, allocateFocus, allocateAttribute, selectPerk, activeSkillModifiers }
}
