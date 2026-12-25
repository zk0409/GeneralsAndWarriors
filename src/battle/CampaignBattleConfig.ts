import itemsJson from '../config/items.json'
import originsJson from '../config/origins.json'
import type { Companion, HeroState, SkillModifiers, TroopStack } from '../types/game'
import type { ItemConfig, OriginConfig, WorldEnemyEntity } from '../types/overworld'
import { createHideoutBattleConfig, createTournamentConfig, weaponStyle, type BattleLaunchConfig } from './CombatConfig'
import type { BattleSkillModifiers, CompanionBattleProfile, WeaponSlots, WeaponSubType } from './CombatTypes'
import type { SiegeBattleSetup as CampSiegeBattleSetup } from '../types/battle'
import type { SiegeBattleSetup as CombatSiegeBattleSetup } from './SiegeTypes'
export { createHideoutBattleConfig, createTournamentConfig } from './CombatConfig'
export type { BattleSkillModifiers, BattleSkillUsageStats, CompanionBattleProfile } from './CombatTypes'
import troopsJson from '../config/troops.json'
import { useWorldStore } from '../store/useWorldStore'

// 兼容尚未标注细分武器和备弹的旧物品表。
type BattleItem = ItemConfig & { weaponSubType?: WeaponSubType; ammo?: number; maxAmmo?: number }
const items = itemsJson as BattleItem[]
const origins = originsJson as OriginConfig[]

// 将大地图围城营地状态转换为 3D 战场可读取的攻守器械配置。
export function toBattleSiegeSetup(campSetup: CampSiegeBattleSetup): CombatSiegeBattleSetup {
  return {
    hasRam: campSetup.ramBuilt,
    leftTower: campSetup.leftTowerBuilt,
    rightTower: campSetup.rightTowerBuilt,
    leftWallBreached: campSetup.leftWallBreached,
    rightWallBreached: campSetup.rightWallBreached,
    wallLevel: Math.min(3, Math.max(1, campSetup.wallLevel || 1)) as 1 | 2 | 3,
    attackerRangedEngines: campSetup.attackerEngines
      .filter((engine) => engine.active)
      .map((engine) => ({ kind: engine.type, hp: 500, maxHp: 500 })),
    defenderRangedEngines: campSetup.defenderEngines
      .filter((engine) => engine.active && engine.type !== 'trebuchet')
      .map((engine) => ({
        kind: engine.type === 'onager' ? 'onager' : 'ballista',
        hp: 520,
        maxHp: 520,
      })),
  }
}

// 战役记录的是增量；战场伤害、攻速和耐久使用倍率，概率与工程仍使用增量。
export function battleModifiers(m: SkillModifiers): BattleSkillModifiers & {
  polearmSpeedMul: number; crossbowSpeedMul: number; throwingSpeedMul: number
} {
  return {
    oneHandedDamageMul: 1 + m.oneHandedDamage, oneHandedSpeedMul: 1 + m.oneHandedSpeed,
    twoHandedDamageMul: 1 + m.twoHandedDamage, twoHandedSpeedMul: 1 + m.twoHandedSpeed,
    polearmDamageMul: 1 + m.polearmDamage, polearmSpeedMul: 1 + m.polearmSpeed,
    bowDamageMul: 1 + m.bowDamage, bowDrawSpeedMul: 1 + m.bowSpeed,
    crossbowDamageMul: 1 + m.crossbowDamage, crossbowSpeedMul: 1 + m.crossbowSpeed,
    throwingDamageMul: 1 + m.throwingDamage, throwingSpeedMul: 1 + m.throwingSpeed,
    shieldHpMul: 1 + m.shieldDurability, ridingSpeedMul: 1 + m.mountedSpeed,
    chargeKnockbackMul: 1 + m.chargeDamage, polearmChargeMul: 1 + m.chargeDamage,
    tacticsAutoResolveMul: 1 + m.tacticsPower, surgeonWoundedRatioBonus: m.survival,
    engineeringSiegeBonus: m.siegeBonus,
  }
}

// 六国精锐混编演武：英雄占玩家一侧首位，双方士兵总数仍保持 50 对 50。
export function createSkirmish50v50Config(): BattleLaunchConfig {
  const available = troopsJson.filter((troop) => !('legacyAliasFor' in troop) && troop.tier >= 4)
  // 演武借调库赛特骑射手，保证四个指挥组开局均有士兵。
  const playerRoster = available.filter((troop) => ['empire', 'vlandia', 'aserai'].includes(troop.culture) || troop.isHorseArcher).map((troop) => troop.id)
  const enemyRoster = available.filter((troop) => ['khuzait', 'sturgia', 'battania'].includes(troop.culture)).map((troop) => troop.id)
  const repeat = (source: string[], size: number): string[] => new Array(size).fill(0).map((_, index) => source[index % source.length]!)
  return {
    playerTroops: repeat(playerRoster, 49),
    enemyTroops: repeat(enemyRoster, 50),
    heroLeadership: 10,
  }
}

// 战役编制只展开健康士兵，主角资料单独传入，由战场分配独立槽位。
export function buildBattleConfig(
  game: {
    party: TroopStack[]
    hero: HeroState
    commandMorale?: number
    companionMightBonus?: number
    activeSkillModifiers?: SkillModifiers
    partyCompanions?: Companion[]
    woundedCompanionIds?: string[]
    battleSkillModifiers?: BattleSkillModifiers
    companionBattleProfiles?: CompanionBattleProfile[]
    kingdom?: { generals: Array<{ id: string; name: string; appointment: string | null }> } | null
    getItem?: (id: string) => BattleItem | undefined
  },
  enemy?: WorldEnemyEntity,
  options?: {
    battleType?: BattleLaunchConfig['battleType']
    // 攻守城共用战役围城结果，未提供时由战场自动补齐。
    siegeSetup?: BattleLaunchConfig['siegeSetup']
    tournamentRound?: BattleLaunchConfig['tournamentRound']
    tournamentLoadout?: BattleLaunchConfig['tournamentLoadout']
    enemyStacks?: TroopStack[]
    playerStacks?: TroopStack[]
    allyGarrisonStacks?: TroopStack[]
    skillModifiers?: BattleSkillModifiers
    companions?: CompanionBattleProfile[]
  },
): BattleLaunchConfig {
  // 竞技场使用独立名册，不消耗战役兵力或触发领主宣战。
  if (options?.battleType === 'tournament') return createTournamentConfig(options.tournamentRound, options.tournamentLoadout)
  const playerTroops: string[] = []
  for (const stack of options?.playerStacks ?? game.party) {
    for (let index = 0; index < Math.max(0, Math.floor(stack.count)); index++) playerTroops.push(stack.troopId)
  }
  for (const stack of options?.allyGarrisonStacks ?? []) {
    for (let index = 0; index < Math.max(0, Math.floor(stack.count)); index++) playerTroops.push(stack.troopId)
  }
  const enemyTroops: string[] = []
  // 旧界面只从野怪列表取敌军，领主遭遇需从独立的领主编制补齐。
  const world = !enemy && !options?.enemyStacks && options?.battleType !== 'hideout' ? useWorldStore() : undefined
  const lord = world?.worldLords.find((entry) => entry.id === world.encounterLordId)
  if (lord && world) {
    world.setFactionWar(world.playerFactionId ?? 'player', lord.factionId, true)
    world.encounterLordId = null
  }
  const sourceEnemyStacks = options?.enemyStacks ?? enemy?.troops ?? lord?.troops ?? []
  for (const stack of sourceEnemyStacks) {
    for (let index = 0; index < Math.max(0, Math.floor(stack.count)); index++) enemyTroops.push(stack.troopId)
  }
  // 通过战役物品表解析自铸兵器；旧配置没有副手与长杆字段时仍沿用演武套装。
  const lookup = game.getItem ?? ((id: string) => items.find(item => item.id === id))
  const origin = origins.find((entry) => entry.id === game.hero.originId)
  // 主角和副将逐件解析各自装备，弩、投掷与自铸双手武器不能只看动画大类。
  function loadout(equipment: HeroState['equipment'], member?: Companion) {
    const main = lookup(equipment.mainWeaponId ?? '')
    const legacy = equipment.offhandShieldId === undefined && equipment.polearmWeaponId === undefined
    const sword = main?.weaponType === 'dao' ? main : legacy ? lookup('sword_arming') : undefined
    const shield = lookup(equipment.offhandShieldId ?? (legacy ? 'shield_kite' : ''))
    const lance = lookup(equipment.polearmWeaponId ?? '') ?? (main?.weaponType === 'spear' ? main : legacy ? lookup('lance_knight') : undefined)
    const bow = lookup(equipment.rangedWeaponId ?? '') ?? (main?.weaponType === 'bow' ? main : legacy ? lookup('bow_composite') : undefined)
    const style = bow && weaponStyle('bow', bow.id, bow.weaponSubType ?? (bow.weaponSkill === 'throwing' || bow.weaponSkill === 'crossbow' ? bow.weaponSkill : undefined))
    const maxAmmo = bow?.maxAmmo ?? bow?.ammo ?? (style === 'throwing' ? 6 : style === 'crossbow' ? 16 : 24)
    const heavy = sword?.weaponSkill === 'twoHanded' || (sword && 'templateType' in sword && sword.templateType === 'two_handed')
    const weaponSlots: WeaponSlots = [
      sword ? { itemId: sword.id, name: sword.name, weapon: 'dao', weaponSubType: heavy ? 'two_handed' : sword.weaponSubType ?? 'one_handed', attack: sword.atk ?? 22 }
        : { itemId: 'backup', name: '备用短刀', weapon: 'dao', attack: 5 },
      shield?.isShield ? { itemId: shield.id, name: shield.name, weapon: 'shield', attack: 0 } : null,
      lance ? { itemId: lance.id, name: lance.name, weapon: 'spear', weaponSubType: 'polearm', attack: lance.atk ?? 30 } : null,
      bow ? { itemId: bow.id, name: bow.name, weapon: 'bow', weaponSubType: style, attack: bow.atk ?? 28, ammo: bow.ammo ?? maxAmmo, maxAmmo } : null,
    ]
    // 副将由电脑操控，优先使用其最擅长且确实带在身上的武器。
    let primary = main ?? lance ?? bow
    if (member) {
      const choices = [
        { item: sword, level: heavy ? member.skills.twoHanded : member.skills.oneHanded },
        { item: lance, level: member.skills.polearm },
        { item: bow, level: member.skills[bow?.weaponSkill ?? 'bow'] },
      ]
      primary = choices.filter(c => c.item).sort((a,b) => b.level - a.level)[0]?.item
    }
    return { weapon: primary?.weaponType ?? 'dao' as const, weaponSlots, hasBow: !!bow,
      shieldHp: shield?.isShield ? 120 + (shield.armor ?? 0) * 8 : 0,
      weaponBonusAtk: primary?.atk ?? 5, bowWeaponBonusAtk: bow?.atk ?? 0,
      armorBonus: (lookup(equipment.armorId ?? '')?.armor ?? 0) + (member ? 0 : game.activeSkillModifiers?.armor ?? 0),
      hasHorse: lookup(equipment.horseId ?? '')?.category === 'horse', accentColor: game.hero.banner?.bgColor ?? origin?.theme.primary }
  }
  // 负伤、驻城、领军同伴不占部署槽；保留旧王国任命的随军副将。
  const companions: CompanionBattleProfile[] = options?.companions ?? game.companionBattleProfiles ?? [
    ...(game.partyCompanions ?? []).filter(c => !game.woundedCompanionIds?.includes(c.id)).map(c => ({
      id: c.id, name: c.name, might: c.attributes.vigor * 3, maxHp: 150 + c.attributes.endurance * 15, ...loadout(c.equipment, c),
    })),
    ...(game.kingdom?.generals ?? []).filter(g => g.appointment === 'companion' && !game.woundedCompanionIds?.includes(g.id))
      .map(({ id, name }) => ({ id, name, accentColor: game.hero.banner?.bgColor })),
  ]
  const config: BattleLaunchConfig = {
    playerTroops,
    enemyTroops,
    siegeSetup: options?.siegeSetup,
    companions,
    skillModifiers: options?.skillModifiers ?? game.battleSkillModifiers ?? (game.activeSkillModifiers && battleModifiers(game.activeSkillModifiers)),
    enemyLordId: lord?.id ?? null,
    ...(options?.battleType ? { battleType: options.battleType } : {}),
    heroLeadership: game.hero.stats.leadership,
    playerMorale: game.commandMorale,
    heroProfile: {
      might: game.hero.stats.might + (game.companionMightBonus ?? 0),
      leadership: game.hero.stats.leadership,
      vitality: game.hero.stats.vitality,
      maxHp: game.hero.maxHp,
      hp: game.hero.hp,
      ...loadout(game.hero.equipment),
      originId: game.hero.originId,
    },
  }
  return config.battleType === 'hideout' ? createHideoutBattleConfig(config) : config
}
