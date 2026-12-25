import balanceData from '../config/balance.json'
import troopsData from '../config/troops.json'
import type { BalanceConfig, TroopConfig } from '../types/battle'
import type { HeroOriginId, WeaponType } from '../types/game'
import type { TournamentLoadout, TournamentRound, WeaponSlots } from './CombatTypes'

export const balance = balanceData as BalanceConfig
export const troopById = new Map((troopsData as TroopConfig[]).map((troop) => [troop.id, troop]))

export type BattleScenarioType = 'field' | 'siege_attack' | 'siege_defense' | 'tournament'
export const ARENA_RADIUS = 24

// 玩家编制只包含士兵，英雄始终使用单独的零号槽位。
export interface BattleLaunchConfig {
  playerTroops: string[]
  enemyTroops: string[]
  battleType?: BattleScenarioType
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

// 统率提高伤兵存活率，但不会超过配置上限。
export function calculateWoundedRatio(heroLeadership: number): number {
  return Math.min(
    balance.casualties.maxWoundedRatio,
    balance.casualties.baseWoundedRatio + heroLeadership * balance.casualties.leadershipSurvivalBonus,
  )
}

// 将朝向差压到最短圆弧，供格挡、攻击和骑乘转向共用。
export function angleDelta(target: number, current: number): number {
  return Math.atan2(Math.sin(target - current), Math.cos(target - current))
}
