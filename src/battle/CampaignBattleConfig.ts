import itemsJson from '../config/items.json'
import originsJson from '../config/origins.json'
import type { HeroState, TroopStack } from '../types/game'
import type { ItemConfig, OriginConfig, WorldEnemyEntity } from '../types/overworld'
import type { BattleLaunchConfig } from './CombatEngine'

const items = itemsJson as ItemConfig[]
const origins = originsJson as OriginConfig[]

// 战役编制只展开健康士兵，主角资料单独传入，由战场分配独立槽位。
export function buildBattleConfig(
  game: { party: TroopStack[]; hero: HeroState; commandMorale?: number; companionMightBonus?: number },
  enemy?: WorldEnemyEntity,
  options?: {
    battleType?: 'field' | 'siege_attack' | 'siege_defense'
    enemyStacks?: TroopStack[]
    allyGarrisonStacks?: TroopStack[]
  },
): BattleLaunchConfig {
  const playerTroops: string[] = []
  for (const stack of game.party) {
    for (let index = 0; index < Math.max(0, Math.floor(stack.count)); index++) playerTroops.push(stack.troopId)
  }
  for (const stack of options?.allyGarrisonStacks ?? []) {
    for (let index = 0; index < Math.max(0, Math.floor(stack.count)); index++) playerTroops.push(stack.troopId)
  }
  const enemyTroops: string[] = []
  const sourceEnemyStacks = options?.enemyStacks ?? enemy?.troops ?? []
  for (const stack of sourceEnemyStacks) {
    for (let index = 0; index < Math.max(0, Math.floor(stack.count)); index++) enemyTroops.push(stack.troopId)
  }
  const equipment = game.hero.equipment
  const mainWeapon = items.find((item) => item.id === equipment.mainWeaponId)
  const rangedWeapon = items.find((item) => item.id === equipment.rangedWeaponId)
  const armor = items.find((item) => item.id === equipment.armorId)
  const origin = origins.find((entry) => entry.id === game.hero.originId)
  const primaryWeapon = mainWeapon?.weaponType ?? (rangedWeapon?.weaponType === 'bow' ? 'bow' : 'dao')
  return {
    playerTroops,
    enemyTroops,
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
      hasBow: mainWeapon?.weaponType === 'bow' || rangedWeapon?.weaponType === 'bow',
      weaponBonusAtk: mainWeapon?.atk ?? rangedWeapon?.atk ?? 0,
      bowWeaponBonusAtk: rangedWeapon?.weaponType === 'bow'
        ? rangedWeapon.atk ?? 0
        : mainWeapon?.weaponType === 'bow' ? mainWeapon.atk ?? 0 : 0,
      armorBonus: armor?.armor ?? 0,
      hasHorse: items.some((item) => item.id === equipment.horseId && item.category === 'horse'),
      accentColor: origin?.theme.primary,
      originId: game.hero.originId,
    },
  }
}
