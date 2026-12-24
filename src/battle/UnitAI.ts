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
  withdrawn: boolean
  aiState: AIState
}

// 单例查询缓冲供所有单位轮流索敌，避免每次行为更新创建数组。
const candidateBuffer = new Array<number>(2048)

export class UnitAI {
  targetIndex = -1
  shouldAttack = false
  private readonly offscreenInterval = 1 / balance.lod.offscreenLogicHz
  private readonly retreatThreshold = balance.economyAndMorale.retreatMoraleThreshold
  private readonly targets = new Int32Array(2048).fill(-1)
  private readonly targetExpires = new Float64Array(2048)
  private activeUnitCount = 0
  private readonly squadCommands: Record<SquadType, CommandState> = {
    infantry: 'FOLLOW',
    archer: 'FOLLOW',
    cavalry: 'FOLLOW',
  }

  // 战场与槽位复用时清空目标，避免沿用上一场的军令和仇恨。
  reset(): void {
    this.targets.fill(-1)
    this.targetExpires.fill(0)
    this.squadCommands.infantry = this.squadCommands.archer = this.squadCommands.cavalry = 'FOLLOW'
    this.targetIndex = -1
    this.shouldAttack = false
    this.activeUnitCount = 0
  }

  // 死亡、撤离或援军替换后立即使相关目标缓存失效。
  invalidate(unitId: number): void {
    this.targets[unitId] = -1
    this.targetExpires[unitId] = 0
    for (let index = 0; index < this.activeUnitCount; index++) {
      if (this.targets[index] !== unitId) continue
      this.targets[index] = -1
      this.targetExpires[index] = 0
    }
  }

  setSquadCommand(squad: SquadType, command: CommandState): void {
    this.squadCommands[squad] = command
  }

  getSquadCommand(squad: SquadType): CommandState {
    return this.squadCommands[squad]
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
    this.activeUnitCount = Math.max(this.activeUnitCount, units.length)
    const previousIndex = this.targets[unit.id] ?? -1
    const previousTarget = units[previousIndex]
    if (previousIndex >= 0 && (!previousTarget || previousTarget.hp <= 0 || previousTarget.withdrawn || previousTarget.team === unit.team)) {
      this.targets[unit.id] = -1
      this.targetExpires[unit.id] = 0
    }
    if (unit.hp <= 0 || unit.withdrawn) {
      this.invalidate(unit.id)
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
      unit.command = this.squadCommands[unit.squadType]
    }

    if (unit.command === 'RETREAT') {
      unit.routed = true
      this.targets[unit.id] = -1
      this.targetExpires[unit.id] = 0
      unit.aiState = 'RETREAT'
      unit.blocking = unit.hasShield
      const retreatZ = unit.team === 'ally' ? 1 : -1
      unit.facing = retreatZ > 0 ? 0 : Math.PI
      unit.velocity.z += retreatZ * unit.maxSpeed * dt * 12
      unit.speed = unit.maxSpeed
      unit.charging = false
      return
    }

    let targetIndex = this.targets[unit.id] ?? -1
    if (now >= (this.targetExpires[unit.id] ?? 0)) {
      targetIndex = -1
      // 先检查贴身战圈，再扩展至弓弩射程；缓存只复用 0.35 秒。
      for (let phase = 0; phase < 2; phase++) {
        const radius = phase === 0 ? 18 : Math.max(45, unit.attackRange)
        const candidateCount = grid.queryRadius(unit.position.x, unit.position.z, radius, candidateBuffer)
        let targetScore = Number.POSITIVE_INFINITY
        for (let candidate = 0; candidate < candidateCount; candidate++) {
          const index = candidateBuffer[candidate]!
          const other = units[index]!
          if (other.hp <= 0 || other.withdrawn || other.team === unit.team) continue
          const dx = other.position.x - unit.position.x
          const dz = other.position.z - unit.position.z
          let score = dx * dx + dz * dz
          if (unit.squadType === 'cavalry' && other.squadType === 'archer') score *= 0.48
          if (other.id === 0 || other.isGeneral) score *= 0.8
          if (score < targetScore) {
            targetScore = score
            targetIndex = index
          }
        }
        if (targetIndex >= 0) break
      }
      // 双方相距过远时仍向最近敌军推进，避免脱离局部查询范围后永久待机。
      if (targetIndex < 0) {
        let nearestDistance = Number.POSITIVE_INFINITY
        for (let index = 0; index < units.length; index++) {
          const other = units[index]!
          if (other.hp <= 0 || other.withdrawn || other.team === unit.team) continue
          const distance = (other.position.x - unit.position.x) ** 2 + (other.position.z - unit.position.z) ** 2
          if (distance < nearestDistance) { nearestDistance = distance; targetIndex = index }
        }
      }
      this.targets[unit.id] = targetIndex
      this.targetExpires[unit.id] = now + 0.35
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
      const shootingRange = Math.max(1, unit.attackRange)
      const preferredRange = Math.min(26, shootingRange * 0.85)
      unit.aiState = distance < 12 ? 'RETREAT' : distance > preferredRange ? 'ADVANCE' : 'ENGAGE'
      if (distance < 12 && distance > 0.01) {
        unit.speed = Math.min(unit.moveSpeedBase, 2.4)
        unit.velocity.x -= dx / distance * unit.speed * dt * 12
        unit.velocity.z -= dz / distance * unit.speed * dt * 12
      } else if (distance > preferredRange || command === 'CHARGE') {
        unit.speed = Math.min(unit.moveSpeedBase, 3.4)
        unit.velocity.x += dx / Math.max(0.01, distance) * unit.speed * dt * 12
        unit.velocity.z += dz / Math.max(0.01, distance) * unit.speed * dt * 12
      } else {
        unit.speed = 0
      }
      this.shouldAttack = distance >= 12
        && distance <= shootingRange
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
