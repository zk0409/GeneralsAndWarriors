import balanceData from '../config/balance.json'
import troopsData from '../config/troops.json'
import type { BalanceConfig, TroopConfig } from '../types/battle'
import type { HeroOriginId, WeaponType } from '../types/game'
import type { BattleSkillModifiers, CompanionBattleProfile, TournamentLoadout, TournamentRound, WeaponSlots, WeaponSubType } from './CombatTypes'
import type { SiegeBattleSetup } from './SiegeTypes'
export type { SiegeBattleSetup, SiegeHudSnapshot } from './SiegeTypes'
export type { BattleSkillModifiers, BattleSkillUsageStats, CompanionBattleProfile } from './CombatTypes'

export const balance = balanceData as BalanceConfig
export const troopById = new Map((troopsData as TroopConfig[]).map((troop) => [troop.id, troop]))

export type BattleScenarioType = 'field' | 'siege_attack' | 'siege_defense' | 'tournament' | 'hideout'
export const ARENA_RADIUS = 24

// 玩家编制只包含士兵，英雄始终使用单独的零号槽位。
export interface BattleLaunchConfig {
  playerTroops: string[]
  enemyTroops: string[]
  battleType?: BattleScenarioType
  // 围城营地传入器械与缺口，旧存档和演武配置可以省略。
  siegeSetup?: SiegeBattleSetup
  skillModifiers?: BattleSkillModifiers
  companions?: CompanionBattleProfile[]
  tournamentRound?: TournamentRound
  tournamentLoadout?: TournamentLoadout
  enemyLordId?: string | null
  heroLeadership?: number
  playerMorale?: number
  heroProfile?: {
    might: number
    leadership: number
    vitality: number
    maxHp: number
    hp: number
    weapon: WeaponType
    weaponSubType?: WeaponSubType
    weaponSlots?: WeaponSlots
    shieldHp?: number
    hasBow: boolean
    weaponBonusAtk: number
    armorBonus: number
    hasHorse: boolean
    accentColor?: string
    originId?: HeroOriginId
    bowWeaponBonusAtk?: number
  }
}

// 老装备和兵种仍按三种大类读取，弩手别名补上细分类型。
export function weaponStyle(weapon: WeaponType, id: string, subType?: WeaponSubType): WeaponSubType {
  if (subType) return subType
  if (weapon === 'bow') return id.includes('crossbow') || id.includes('sharpshooter') ? 'crossbow' : 'bow'
  return weapon === 'spear' ? 'polearm' : 'one_handed'
}

// 潜入只抽调阶位最高的十名健康士兵，末位匪徒留作压轴头目，不额外增加战役战损。
export function createHideoutBattleConfig(base: Partial<BattleLaunchConfig> = {}): BattleLaunchConfig {
  const playerTroops = [...(base.playerTroops ?? ['heavy_inf', 'heavy_inf', 'shieldman', 'crossbow'])]
  playerTroops.sort((a, b) => (troopById.get(b)?.tier ?? 0) - (troopById.get(a)?.tier ?? 0))
  const enemyTroops = base.enemyTroops?.length ? base.enemyTroops : [
    'looter', 'looter', 'forest_bandit', 'looter', 'forest_bandit', 'sea_raider',
    'looter', 'forest_bandit', 'looter', 'sea_raider', 'forest_bandit', 'sea_raider',
  ]
  return { ...base, battleType: 'hideout', playerTroops: playerTroops.slice(0, 10), enemyTroops, enemyLordId: null }
}

// 场景与模拟层共用部署顺序：零号主角、健康副将、普通士兵，至少给有兵的队伍留一个增援槽。
export function battleRoster(config: BattleLaunchConfig) {
  const hideout = config.battleType === 'hideout'
  const { playerTroops, enemyTroops } = hideout ? createHideoutBattleConfig(config) : config
  const companions = config.battleType === 'tournament' ? [] : (config.companions ?? [])
    .filter(profile => (profile.hp ?? 1) > 0).slice(0, playerTroops.length ? 48 : 49)
    .map(profile => {
      const first = profile.weaponSlots?.find(slot => slot && slot.weapon !== 'shield')?.weapon
      const style = profile.weaponSubType
      const weapon = profile.weapon ?? (style === 'bow' || style === 'crossbow' || style === 'throwing' ? 'bow'
        : style === 'polearm' ? 'spear' : first && first !== 'shield' ? first : 'dao')
      const mounted = !hideout && Boolean(profile.mounted ?? profile.hasHorse)
      const troopId = mounted ? 'heavy_cav' : weapon === 'bow' ? 'archer' : 'heavy_inf'
      return { ...profile, weapon, mounted, troopId }
    })
  const allySlots = 1 + Math.min(49, companions.length + playerTroops.length)
  const enemies = enemyTroops.length ? enemyTroops : ['militia']
  const enemySlots = Math.min(50, hideout && enemies.length > 1 ? enemies.length - 1 : enemies.length)
  return { playerTroops, companions, allySlots, enemies, enemySlots }
}

// 每轮抽取一套统一演武装备，首轮四人各自为战，次轮组队，决赛单挑。
export function createTournamentConfig(round: TournamentRound = 1, loadout?: TournamentLoadout): BattleLaunchConfig {
  const weapon = loadout ?? (['dao', 'spear', 'bow'] as const)[Math.floor(Math.random() * 3)]!
  const troop = weapon === 'spear' ? 'light_cav' : weapon === 'bow' ? 'archer' : 'shieldman'
  return {
    battleType: 'tournament', tournamentRound: round, tournamentLoadout: weapon,
    playerTroops: round === 2 ? [troop] : [],
    enemyTroops: Array<string>(4 - round).fill(troop),
  }
}

// 英雄加四十九名友军对五十名敌军，保持演武总人数为一百人。
export function createSkirmish50v50Config(): BattleLaunchConfig {
  const roster = ['militia', 'shieldman', 'heavy_inf', 'archer', 'crossbow', 'light_cav', 'heavy_cav', 'khuzait_mounted_archer']
  const playerTroops = new Array<string>(49)
  const enemyTroops = new Array<string>(50)
  enemyTroops[0] = 'heavy_cav'
  for (let index = 0; index < 49; index++) {
    playerTroops[index] = roster[index % roster.length]!
    enemyTroops[index + 1] = roster[(index + 3) % roster.length]!
  }
  return { playerTroops, enemyTroops, heroLeadership: 10 }
}

// 原统率上限不变，军医专长可再挽救伤员，总存活率最高九成。
export function calculateWoundedRatio(heroLeadership: number, surgeonBonus = 0): number {
  const base = Math.min(
    balance.casualties.maxWoundedRatio,
    balance.casualties.baseWoundedRatio + heroLeadership * balance.casualties.leadershipSurvivalBonus,
  )
  return Math.max(0, Math.min(0.9, base + surgeonBonus))
}

// 将朝向差压到最短圆弧，供格挡、攻击和骑乘转向共用。
export function angleDelta(target: number, current: number): number {
  return Math.atan2(Math.sin(target - current), Math.cos(target - current))
}
