import balanceData from '../config/balance.json'
import type { BalanceConfig } from '../types/battle'
import type { CommandState, SquadType } from '../types/game'
import { SpatialGrid } from './SpatialGrid'
import type { AttackDirection, BattleGroupId, FireOrder, FormationOrder, MoveOrder, OrderPosition, TacticalGroupSnapshot, TroopGroupId } from './CombatTypes'

const balance = balanceData as BalanceConfig

export type { SquadType, CommandState }
export type AIState = 'IDLE' | 'ADVANCE' | 'ENGAGE' | 'FLANK' | 'RETREAT' | 'DEAD'

export interface AIUnit {
  id: number
  isHero: boolean
  combatSide: number
  groupId: TroopGroupId
  slotX: number
  slotZ: number
  slotFacing: number
  ammo: number
  attackDir: AttackDirection
  blockDir: AttackDirection
  couchedCooldown: number
  isGeneral: boolean
  team: 'ally' | 'enemy'
  squadType: SquadType
  position: { x: number; y: number; z: number }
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
  // 攻守城系统提供的当前推进点，普通野战不需要此字段。
  siegeWaypoint?: { x: number; z: number } | null
}

// 单例查询缓冲供所有单位轮流索敌，避免每次行为更新创建数组。
const candidateBuffer = new Array<number>(2048)
const groupTypes = ['infantry', 'archer', 'cavalry', 'horse_archer'] as const

export class UnitAI {
  targetIndex = -1
  shouldAttack = false
  shouldShoot = false
  private readonly offscreenInterval = 1 / balance.lod.offscreenLogicHz
  private readonly retreatThreshold = balance.economyAndMorale.retreatMoraleThreshold
  private readonly targets = new Int32Array(2048).fill(-1)
  private readonly targetExpires = new Float64Array(2048)
  private activeUnitCount = 0
  // 索引按兵组编号减一，战术状态与敌方 AI 完全隔离。
  private readonly groups: TacticalGroupSnapshot[] = groupTypes.map((type, i) => ({
    groupId: (i + 1) as TroopGroupId, type, alive: 0, moveOrder: 'FOLLOW', formation: 'LINE',
    fireOrder: 'FIRE_AT_WILL', holdX: 0, holdZ: 0, holdFacing: Math.PI,
  }))
  private readonly ordinals = new Uint8Array(5)
  private readonly sharedHold = new Uint8Array(5)
  private flankTarget = -1
  private throughFlank = false

  // 战场与槽位复用时清空目标，避免沿用上一场的军令和仇恨。
  reset(): void {
    this.targets.fill(-1)
    this.targetExpires.fill(0)
    for (const group of this.groups) {
      group.alive = group.holdX = group.holdZ = 0
      group.holdFacing = Math.PI
      group.moveOrder = 'FOLLOW'
      group.formation = 'LINE'
      group.fireOrder = 'FIRE_AT_WILL'
    }
    this.sharedHold.fill(0)
    this.flankTarget = -1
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
    this.issueGroupMoveOrder(squad === 'infantry' ? 1 : squad === 'archer' ? 2 : 3, command)
    if (squad === 'cavalry') this.issueGroupMoveOrder(4, command)
  }

  getSquadCommand(squad: SquadType): CommandState {
    return this.groups[squad === 'infantry' ? 0 : squad === 'archer' ? 1 : 2]!.moveOrder
  }

  // 单位补位时直接读取当前军令，不为单个援军构造 HUD 快照。
  getGroupMoveOrder(id: TroopGroupId): MoveOrder { return this.groups[id - 1]!.moveOrder }

  // 只在下达坚守令时复制坐标，避免锚点随主角引用漂移。
  issueGroupMoveOrder(id: BattleGroupId, order: MoveOrder, pos?: OrderPosition, facing = Math.PI): void {
    for (const group of this.groups) {
      if (id && group.groupId !== id) continue
      group.moveOrder = order
      if (group.groupId === 3) this.flankTarget = -1
      if (order !== 'HOLD') continue
      this.sharedHold[group.groupId] = Number(id === 0)
      group.holdX = pos?.x ?? 0
      group.holdZ = pos?.z ?? 0
      group.holdFacing = pos?.facing ?? facing
    }
  }

  issueGroupFormationOrder(id: BattleGroupId, formation: FormationOrder): void {
    for (const group of this.groups) if (!id || group.groupId === id) group.formation = formation
    if (!id || id === 3) this.flankTarget = -1
  }

  issueGroupFireOrder(id: BattleGroupId, order: FireOrder): void {
    for (const group of this.groups) if (!id || group.groupId === id) group.fireOrder = order
  }

  formationOf(unit: AIUnit): FormationOrder {
    return unit.team === 'ally' && !unit.isHero ? this.groups[unit.groupId - 1]!.formation : 'LINE'
  }

  getTacticalGroupsSnapshot(units: readonly AIUnit[]): TacticalGroupSnapshot[] {
    // HUD 可在伤亡和援军入场的同一帧读取独立快照。
    const result = this.groups.map(group => ({ ...group, alive: 0 }))
    for (const unit of units) {
      if (unit.team === 'ally' && !unit.isHero && unit.hp > 0 && !unit.withdrawn) result[unit.groupId - 1]!.alive++
    }
    return result
  }

  // 每帧按稳定的槽位顺序压紧存活队列，不对每个士兵重复遍历全军。
  prepareFormations(units: readonly AIUnit[]): void {
    const hero = units[0]
    if (!hero) return
    this.ordinals.fill(0)
    for (const group of this.groups) group.alive = 0
    let leader: AIUnit | undefined
    for (const unit of units) {
      if (unit.team !== 'ally' || unit.isHero || unit.hp <= 0 || unit.withdrawn) continue
      const group = this.groups[unit.groupId - 1]!
      group.alive++
      if (!leader && unit.groupId === 3) leader = unit
    }
    // 楔形骑兵共用一个侧翼切入点，领骑抵达后转向弓手身后穿阵。
    let flankX = 0, flankZ = 0, flankFacing = 0
    const wedge = this.groups[2]!
    if (leader && wedge.moveOrder === 'CHARGE' && wedge.formation === 'SKEIN') {
      let focus = units[this.flankTarget]
      if (!focus || focus.hp <= 0 || focus.withdrawn) {
        let best = Infinity
        this.throughFlank = false
        this.flankTarget = -1
        for (const enemy of units) {
          if (enemy.team !== 'enemy' || enemy.hp <= 0 || enemy.withdrawn) continue
          const score = Math.hypot(enemy.position.x - leader.position.x, enemy.position.z - leader.position.z) + (enemy.weapon === 'bow' ? 0 : 250)
          if (score < best) { best = score; this.flankTarget = enemy.id; focus = enemy }
        }
      }
      if (focus) {
        const side = focus.position.x > 0 ? -1 : 1
        flankX = focus.position.x + side * 5
        flankZ = focus.position.z + 2
        if (Math.hypot(flankX - leader.position.x, flankZ - leader.position.z) < 3) this.throughFlank = true
        if (this.throughFlank) { flankX = focus.position.x; flankZ = focus.position.z }
        flankFacing = Math.atan2(flankX - leader.position.x, flankZ - leader.position.z)
      }
    }
    for (const unit of units) {
      if (unit.team !== 'ally' || unit.isHero || unit.hp <= 0 || unit.withdrawn) continue
      const id = unit.groupId
      const group = this.groups[id - 1]!
      const index = this.ordinals[id]++
      const count = group.alive
      const hold = group.moveOrder === 'HOLD'
      const flank = id === 3 && group.moveOrder === 'CHARGE' && group.formation === 'SKEIN' && this.flankTarget >= 0
      const facing = flank ? flankFacing : hold ? group.holdFacing : hero.facing
      const originX = flank ? flankX : hold ? group.holdX : hero.position.x
      const originZ = flank ? flankZ : hold ? group.holdZ : hero.position.z
      const sin = Math.sin(facing), cos = Math.cos(facing)
      const compact = unit.mounted ? 1.64 : 0.85
      const spacing = group.formation === 'SHIELD_WALL' ? compact : (unit.mounted ? 1.95 : 1.35) * (group.formation === 'LOOSE' ? 2.2 : 1)
      const width = Math.ceil(count / 2)
      const rear = index >= width
      let lateral = ((rear ? index - width : index) - ((rear ? count - width : width) - 1) / 2) * spacing
      let depth = rear ? -spacing : 0
      unit.slotFacing = facing
      if (group.formation === 'CIRCLE') {
        // 各组环形防线以主将或旗点为圆心，按兵力保证最小弧长。
        const angle = facing + index * Math.PI * 2 / count
        const radius = Math.max(3, count * spacing / (2 * Math.PI)) + (hold && !this.sharedHold[id] ? 0 : (id - 1) * 2)
        unit.slotX = originX + Math.sin(angle) * radius
        unit.slotZ = originZ + Math.cos(angle) * radius
        unit.slotFacing = angle
        continue
      }
      if (group.formation === 'SKEIN') {
        const rank = Math.ceil(index / 2)
        lateral = (index % 2 ? -1 : 1) * rank * spacing * 0.8
        depth = -rank * spacing
      }
      // 单组精确守点；全军跟随或坚守时步兵在前，远程居后，骑兵分守两翼。
      if (!flank && (!hold || this.sharedHold[id])) {
        if (id >= 3) lateral += id === 3 ? -8 : 8
        depth += id === 1 ? 3.4 : id === 2 ? -3 : id === 3 ? 1 : -3
      }
      unit.slotX = originX + cos * lateral + sin * depth
      unit.slotZ = originZ - sin * lateral + cos * depth
    }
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
    this.shouldShoot = false
    this.activeUnitCount = Math.max(this.activeUnitCount, units.length)
    const previousIndex = this.targets[unit.id] ?? -1
    const previousTarget = units[previousIndex]
    if (previousIndex >= 0 && (!previousTarget || previousTarget.hp <= 0 || previousTarget.withdrawn || previousTarget.combatSide === unit.combatSide)) {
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

    const group = unit.team === 'ally' ? this.groups[unit.groupId - 1] : undefined
    const formation = group?.formation ?? 'LINE'
    const shieldLine = formation === 'SHIELD_WALL' || formation === 'CIRCLE'
    if (!unit.routed) unit.command = group?.moveOrder ?? 'CHARGE'
    if (shieldLine && unit.hasShield) unit.blocking = true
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
        const radius = phase === 0 ? 18 : Math.max(45, unit.attackRange * (unit.position.y >= 3.4 ? 1.2 : 1))
        const candidateCount = grid.queryRadius(unit.position.x, unit.position.z, radius, candidateBuffer)
        let targetScore = Number.POSITIVE_INFINITY
        for (let candidate = 0; candidate < candidateCount; candidate++) {
          const index = candidateBuffer[candidate]!
          const other = units[index]!
          if (other.hp <= 0 || other.withdrawn || other.combatSide === unit.combatSide) continue
          if (Math.abs(other.position.y - unit.position.y) > 2.5 && unit.weapon !== 'bow') continue
          const dx = other.position.x - unit.position.x
          const dz = other.position.z - unit.position.z
          let score = dx * dx + dz * dz
          if (unit.groupId === 3 && other.weapon === 'bow' && unit.command === 'CHARGE' && score > 16) score *= 0.48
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
          if (other.hp <= 0 || other.withdrawn || other.combatSide === unit.combatSide
            || Math.abs(other.position.y - unit.position.y) > 2.5 && unit.weapon !== 'bow') continue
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
    const distance = Math.hypot(dx, dz)
    const bow = unit.weapon === 'bow'
    const attackRange = unit.attackRange * (unit.position.y >= 3.4 ? 1.2 : 1)
    const firing = bow && unit.ammo > 0 && group?.fireOrder !== 'HOLD_FIRE'
    const inRanks = unit.command === 'HOLD' || unit.command === 'FOLLOW' && units[0]!.hp > 0
    const wedge = formation === 'SKEIN' && unit.groupId === 3 && !inRanks
    const reach = unit.weapon === 'spear' ? 3.15 : unit.mounted ? 2.55 : 2.1
    const localEnemy = distance <= reach && (!inRanks || Math.hypot(target.position.x - unit.slotX, target.position.z - unit.slotZ) <= reach + 1.6)
    let walkX = dx, walkZ = dz
    let speed = unit.moveSpeedBase
    let facing = Math.atan2(dx, dz)
    unit.aiState = 'ADVANCE'
    // 坚守和跟随时，阵位优先于索敌；远程归位后才允许原地齐射。
    if (inRanks) {
      walkX = unit.slotX - unit.position.x
      walkZ = unit.slotZ - unit.position.z
      const error = Math.hypot(walkX, walkZ)
      if (error < 0.18) speed = 0
      else speed = Math.min(speed * 1.12, error * 4)
      this.shouldShoot = firing && error < 0.85 && distance <= attackRange && !localEnemy
      if (!localEnemy && !this.shouldShoot) facing = unit.slotFacing
    } else if (unit.groupId === 4 && firing) {
      // 骑射沿目标切线奔驰，径向误差把轨道拉回中距离，骑手独立转身射击。
      const radius = Math.min(19, attackRange * 0.63)
      const correction = Math.max(-2, Math.min(2, (distance - radius) / 4))
      walkX = dx * correction + dz
      walkZ = dz * correction - dx
      unit.aiState = 'FLANK'
      this.shouldShoot = distance <= attackRange && distance > 2
    } else if (firing) {
      // 步弓兵保持射距，近身时使用副武器自卫；停火不消耗箭袋。
      if (distance < 9 && !localEnemy) { walkX = -dx; walkZ = -dz }
      else if (distance <= attackRange * 0.82) speed = 0
      this.shouldShoot = distance <= attackRange && !localEnemy
    } else if (bow && group?.fireOrder === 'HOLD_FIRE') {
      // 冲锋中停火也退回本组队列，不主动追逐敌军。
      walkX = unit.slotX - unit.position.x
      walkZ = unit.slotZ - unit.position.z
      speed = Math.min(speed, Math.hypot(walkX, walkZ) * 4)
    } else if (wedge && distance > 4 && this.flankTarget >= 0 && !this.throughFlank) {
      walkX = unit.slotX - unit.position.x
      walkZ = unit.slotZ - unit.position.z
      facing = Math.atan2(walkX, walkZ)
      unit.aiState = 'FLANK'
    } else if (distance < reach * 0.78 && (!unit.mounted || unit.couchedCooldown > 0)) {
      speed = 0
    }
    if (unit.siegeWaypoint && !localEnemy) {
      // 城门、云梯或缺口优先于城墙另一侧的直线敌人。
      walkX = unit.siegeWaypoint.x - unit.position.x
      walkZ = unit.siegeWaypoint.z - unit.position.z
      speed = Math.min(unit.moveSpeedBase, Math.hypot(walkX, walkZ) * 2)
      this.shouldShoot = firing && distance <= attackRange
      if (!this.shouldShoot) facing = Math.atan2(walkX, walkZ)
    }
    if (formation === 'SHIELD_WALL') speed *= 0.78
    const length = Math.hypot(walkX, walkZ)
    unit.speed = length > 0.01 ? speed : 0
    if (unit.speed > 0) {
      unit.velocity.x += walkX / length * unit.speed * dt * 12
      unit.velocity.z += walkZ / length * unit.speed * dt * 12
    }
    const turn = Math.atan2(Math.sin(facing - unit.facing), Math.cos(facing - unit.facing))
    unit.facing += Math.max(-7 * dt, Math.min(7 * dt, turn))
    unit.charging = unit.mounted && unit.speed > unit.maxSpeed * 0.6 && !inRanks && !bow
    const brace = unit.charging && unit.weapon === 'spear' && unit.couchedCooldown <= 0 && unit.speed >= unit.maxSpeed * 0.72 && !(shieldLine && unit.hasShield)
    unit.blocking = unit.hasShield && (shieldLine || !brace && unit.attackTime <= 0 && (target.weapon === 'bow' || distance < 5))
    if (!unit.hasShield && !bow && target.attackTime > 0 && distance < 3 && unit.attackTime <= 0 && unit.cooldown > 0) {
      // 无盾士兵在收招时尝试读招，保留错向招架的可能。
      unit.blocking = true
      if ((unit.id + Math.floor(now)) % 3 === 0) unit.blockDir = target.attackDir
    }
    if (localEnemy || this.shouldShoot) unit.aiState = 'ENGAGE'
    this.shouldAttack = (this.shouldShoot || localEnemy && !brace) && unit.cooldown <= 0 && unit.attackTime <= 0 && Math.abs(turn) < 0.65
  }
}
