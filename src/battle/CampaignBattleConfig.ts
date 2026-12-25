import itemsJson from '../config/items.json'
import originsJson from '../config/origins.json'
import type { HeroState, TroopStack } from '../types/game'
import type { ItemConfig, OriginConfig, WorldEnemyEntity } from '../types/overworld'
import { createTournamentConfig, type BattleLaunchConfig } from './CombatConfig'
export { createTournamentConfig } from './CombatConfig'
import troopsJson from '../config/troops.json'
import { useWorldStore } from '../store/useWorldStore'

const items = itemsJson as ItemConfig[]
const origins = originsJson as OriginConfig[]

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
  game: { party: TroopStack[]; hero: HeroState; commandMorale?: number; companionMightBonus?: number; getItem?: (id: string) => ItemConfig | undefined },
  enemy?: WorldEnemyEntity,
  options?: {
    battleType?: BattleLaunchConfig['battleType']
    tournamentRound?: BattleLaunchConfig['tournamentRound']
    tournamentLoadout?: BattleLaunchConfig['tournamentLoadout']
    enemyStacks?: TroopStack[]
    allyGarrisonStacks?: TroopStack[]
  },
): BattleLaunchConfig {
  // 竞技场使用独立名册，不消耗战役兵力或触发领主宣战。
  if (options?.battleType === 'tournament') return createTournamentConfig(options.tournamentRound, options.tournamentLoadout)
  const playerTroops: string[] = []
  for (const stack of game.party) {
    for (let index = 0; index < Math.max(0, Math.floor(stack.count)); index++) playerTroops.push(stack.troopId)
  }
  for (const stack of options?.allyGarrisonStacks ?? []) {
    for (let index = 0; index < Math.max(0, Math.floor(stack.count)); index++) playerTroops.push(stack.troopId)
  }
  const enemyTroops: string[] = []
  // 旧界面只从野怪列表取敌军，领主遭遇需从独立的领主编制补齐。
  const world = !enemy && !options?.enemyStacks ? useWorldStore() : undefined
  const lord = world?.worldLords.find((entry) => entry.id === world.encounterLordId)
  if (lord && world) {
    world.setFactionWar(world.playerFactionId ?? 'player', lord.factionId, true)
    world.encounterLordId = null
  }
  const sourceEnemyStacks = options?.enemyStacks ?? enemy?.troops ?? lord?.troops ?? []
  for (const stack of sourceEnemyStacks) {
    for (let index = 0; index < Math.max(0, Math.floor(stack.count)); index++) enemyTroops.push(stack.troopId)
  }
  const equipment = game.hero.equipment
  // 通过战役物品表解析自铸兵器；旧配置没有副手与长杆字段时仍沿用演武套装。
  const lookup = game.getItem ?? ((id: string) => items.find(item => item.id === id))
  const mainWeapon = lookup(equipment.mainWeaponId ?? '')
  const rangedWeapon = lookup(equipment.rangedWeaponId ?? '')
  const armor = items.find((item) => item.id === equipment.armorId)
  const origin = origins.find((entry) => entry.id === game.hero.originId)
  const legacy = equipment.offhandShieldId === undefined && equipment.polearmWeaponId === undefined
  const sword = mainWeapon?.weaponType === 'dao' ? mainWeapon : legacy ? lookup('sword_arming') : undefined
  const shield = lookup(equipment.offhandShieldId ?? (legacy ? 'shield_kite' : ''))
  const lance = lookup(equipment.polearmWeaponId ?? '') ?? (mainWeapon?.weaponType === 'spear' ? mainWeapon : legacy ? lookup('lance_knight') : undefined)
  const bow = rangedWeapon?.weaponType === 'bow' ? rangedWeapon : mainWeapon?.weaponType === 'bow' ? mainWeapon : legacy ? lookup('bow_composite') : undefined
  const primaryWeapon = mainWeapon?.weaponType ?? (lance ? 'spear' : bow ? 'bow' : 'dao')
  return {
    playerTroops,
    enemyTroops,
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
      weapon: primaryWeapon,
      weaponSlots: [
        // 无主手时提供低伤备用刀，避免空装或耗尽箭矢后无法作战。
        sword ? { itemId: sword.id, name: sword.name, weapon: 'dao', attack: sword.atk ?? 22 }
          : { itemId: 'backup', name: '备用短刀', weapon: 'dao', attack: 5 },
        shield?.isShield ? { itemId: shield.id, name: shield.name, weapon: 'shield', attack: 0 } : null,
        lance ? { itemId: lance.id, name: lance.name, weapon: 'spear', attack: lance.atk ?? 30 } : null,
        bow ? { itemId: bow.id, name: bow.name, weapon: 'bow', attack: bow.atk ?? 28, ammo: 24, maxAmmo: 24 } : null,
      ],
      shieldHp: shield?.isShield ? 120 + (shield.armor ?? 0) * 8 : 0,
      hasBow: Boolean(bow),
      weaponBonusAtk: mainWeapon?.atk ?? lance?.atk ?? rangedWeapon?.atk ?? 0,
      bowWeaponBonusAtk: bow?.atk ?? 0,
      armorBonus: armor?.armor ?? 0,
      hasHorse: items.some((item) => item.id === equipment.horseId && item.category === 'horse'),
      accentColor: game.hero.banner?.bgColor ?? origin?.theme.primary,
      originId: game.hero.originId,
    },
  }
}
