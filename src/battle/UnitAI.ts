import balanceData from '../config/balance.json'
import type { BalanceConfig } from '../types/battle'
import type { CommandState, SquadType } from '../types/game'
import { SpatialGrid } from './SpatialGrid'

const balance = balanceData as BalanceConfig

export type { SquadType, CommandState }
export type AIState = 'IDLE' | 'ADVANCE' | 'ENGAGE' | 'FLANK' | 'RETREAT' | 'DEAD'

export interface AIUnit {
  id: number
  isGeneral: boolean
  team: 'ally' | 'enemy'
  squadType: SquadType
  position: { x: number; z: number }
  velocity: { x: number; z: number }
  hp: number
  morale: number
  facing: number
  speed: number
  maxSpeed: number
  moveSpeedBase: number
  mounted: boolean
  hasShield: boolean
  weapon: string
  attackRange: number
  cooldown: number
  attackTime: number
  stagger: number
  blocking: boolean
  charging: boolean
  inFrustum: boolean
  offscreenAccum: number
  command: CommandState
  routed: boolean
  aiState: AIState
}

// 单例查询缓冲供所有单位轮流索敌，避免每次行为更新创建数组。
const candidateBuffer = new Array<number>(2048)
const squadCommands: Record<SquadType, CommandState> = {
  infantry: 'FOLLOW',
  archer: 'FOLLOW',
  cavalry: 'FOLLOW',
}

export class UnitAI {
  targetIndex = -1
  shouldAttack = false
  private readonly offscreenInterval = 1 / balance.lod.offscreenLogicHz
  private readonly retreatThreshold = balance.economyAndMorale.retreatMoraleThreshold

  setSquadCommand(squad: SquadType, command: CommandState): void {
    squadCommands[squad] = command
  }

  getSquadCommand(squad: SquadType): CommandState {
    return squadCommands[squad]
  }

  // 视野外单位按配置频率执行轻量接敌，其余单位每帧更新阵型与攻击窗口。
  update(
    unit: AIUnit,
    units: readonly AIUnit[],
    grid: SpatialGrid,
    deltaSeconds: number,
    now: number,
    factionMorale: number,
  ): void {
    this.targetIndex = -1
    this.shouldAttack = false
    if (unit.hp <= 0) {
      unit.aiState = 'DEAD'
      return
    }
    if (unit.stagger > 0) {
      unit.blocking = false
      unit.charging = false
      return
    }

    let dt = deltaSeconds
    if (!unit.inFrustum) {
      unit.offscreenAccum += deltaSeconds
      if (unit.offscreenAccum < this.offscreenInterval) return
      dt = unit.offscreenAccum
      unit.offscreenAccum %= this.offscreenInterval
    }

    if (
      unit.command !== 'RETREAT'
      && (unit.morale < this.retreatThreshold || factionMorale < this.retreatThreshold)
      && Math.random() < Math.min(0.2, dt * 0.08)
    ) {
      unit.command = 'RETREAT'
    } else if (unit.command !== 'RETREAT') {
      unit.command = squadCommands[unit.squadType]
    }

    if (unit.command === 'RETREAT') {
      unit.routed = true
      unit.aiState = 'RETREAT'
      unit.blocking = unit.hasShield
      const retreatZ = unit.team === 'ally' ? 1 : -1
      unit.velocity.z += retreatZ * unit.maxSpeed * dt * 12
      unit.speed = unit.maxSpeed
      unit.charging = false
      return
    }

    const candidateCount = grid.queryRadius(unit.position.x, unit.position.z, 120, candidateBuffer)
    let targetIndex = -1
    let targetDistance = Number.POSITIVE_INFINITY
    for (let candidate = 0; candidate < candidateCount; candidate++) {
      const index = candidateBuffer[candidate]!
      const other = units[index]!
      if (other.hp <= 0 || other.team === unit.team) continue
      const dx = other.position.x - unit.position.x
      const dz = other.position.z - unit.position.z
      let score = dx * dx + dz * dz
      if (unit.squadType === 'cavalry' && other.squadType === 'archer') score *= 0.48
      if (other.id === 0 || other.isGeneral) score *= 0.8
      if (score < targetDistance) {
        targetDistance = score
        targetIndex = index
      }
    }
    this.targetIndex = targetIndex
    if (targetIndex < 0) {
      unit.aiState = 'IDLE'
      unit.blocking = false
      unit.speed = 0
      return
    }

    const target = units[targetIndex]!
    const dx = target.position.x - unit.position.x
    const dz = target.position.z - unit.position.z
    const distance = Math.sqrt(dx * dx + dz * dz)
    const angle = Math.atan2(dx, dz)
    unit.facing += Math.max(-6 * dt, Math.min(6 * dt, Math.atan2(Math.sin(angle - unit.facing), Math.cos(angle - unit.facing))))
    unit.blocking = unit.hasShield && unit.attackTime <= 0 && (
      target.squadType === 'archer' || distance < 5
    )

    const command = unit.command
    if (unit.squadType === 'archer') {
      unit.aiState = distance < 7 ? 'RETREAT' : distance > 26 ? 'ADVANCE' : 'ENGAGE'
      if (distance < 7 && distance > 0.01) {
        unit.speed = Math.min(unit.moveSpeedBase, 2.4)
        unit.velocity.x -= dx / distance * unit.speed * dt * 12
        unit.velocity.z -= dz / distance * unit.speed * dt * 12
      } else if (distance > 26 || command === 'CHARGE') {
        unit.speed = Math.min(unit.moveSpeedBase, 3.4)
        unit.velocity.x += dx / Math.max(0.01, distance) * unit.speed * dt * 12
        unit.velocity.z += dz / Math.max(0.01, distance) * unit.speed * dt * 12
      } else {
        unit.speed = 0
      }
      this.shouldAttack = distance >= 12
        && distance <= Math.min(34, unit.attackRange)
        && unit.cooldown <= 0
        && unit.attackTime <= 0
      return
    }

    if (unit.squadType === 'cavalry') {
      unit.aiState = target.squadType === 'archer' || command === 'CHARGE' ? 'FLANK' : 'ADVANCE'
      const side = unit.id % 2 === 0 ? 1 : -1
      const flankX = target.position.x + Math.cos(target.facing) * side * 3.5
      const flankZ = target.position.z - Math.sin(target.facing) * side * 3.5
      const flankDx = flankX - unit.position.x
      const flankDz = flankZ - unit.position.z
      unit.speed = Math.min(unit.moveSpeedBase, 8.5)
      const flankDistance = Math.max(1, Math.hypot(flankDx, flankDz))
      unit.velocity.x += flankDx / flankDistance * unit.speed * dt * 12
      unit.velocity.z += flankDz / flankDistance * unit.speed * dt * 12
      unit.charging = unit.speed > unit.maxSpeed * 0.6
      this.shouldAttack = distance <= 3.2 && unit.cooldown <= 0 && unit.attackTime <= 0
      return
    }

    unit.aiState = distance <= 3.2 ? 'ENGAGE' : 'ADVANCE'
    if (command === 'HOLD') {
      unit.speed = 0
      unit.blocking = unit.hasShield
    } else if (distance > (unit.weapon === 'spear' ? 2.5 : 1.8)) {
      const moveSpeed = unit.blocking ? 1.7 : unit.moveSpeedBase
      unit.speed = moveSpeed
      unit.velocity.x += dx / Math.max(0.01, distance) * unit.speed * dt * 12
      unit.velocity.z += dz / Math.max(0.01, distance) * unit.speed * dt * 12
    } else {
      unit.speed = 0
    }
    this.shouldAttack = distance < (unit.weapon === 'spear' ? 3.2 : 2.5)
      && unit.cooldown <= 0
      && unit.attackTime <= 0
      && (!unit.blocking || command === 'CHARGE' || Math.sin(now * 2 + unit.id) > 0.7)
  }
}
