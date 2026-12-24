import * as THREE from 'three'
import type { Lod0UnitRig, UnitVisualSpec } from '../engine/ProceduralModels'
import { setUnitMounted, setUnitWeapon } from '../engine/ProceduralModels'
import type { InputSnapshot } from '../engine/InputManager'
import type { WeaponType } from '../types/game'
import type { DamageLabel, VFXUnit } from './BattleVFX'
import { BattleVFX } from './BattleVFX'
import { BattleCamera } from './BattleCamera'

export interface CombatUnit extends VFXUnit {
  id: number
  velocity: THREE.Vector3
  spawn: THREE.Vector3
  facing: number
  maxHp: number
  stamina: number
  rage: number
  weapon: WeaponType
  hasShield: boolean
  armor: number
  weaponBaseAtk: number
  might: number
  stagger: number
  invincible: number
  blocking: boolean
  blockAt: number
  cooldown: number
  combo: number
  comboWindow: number
  attackTime: number
  attackDuration: number
  windup: number
  attackKind: 'light' | 'heavy' | 'shot'
  hitPending: boolean
  respawnTime: number
  speed: number
  maxSpeed: number
  charging: boolean
  chargeContactCooldown: number
  dodgeTime: number
  dodgeX: number
  dodgeZ: number
  bowCharge: number
  buffTime: number
  morale: number
  gait: number
}

const projectedTarget = new THREE.Vector3()
const aimDirection = new THREE.Vector3()
const bowAimPoint = new THREE.Vector3()
const WEAPON_ATTACK: Record<WeaponType, number> = { dao: 28, spear: 34, bow: 25 }
const LIGHT_MULTIPLIERS = [1, 1.05, 1.25] as const

// 角度差压到最短弧，用于骑马转向和朝向判定。
function angleDelta(target: number, current: number): number {
  return Math.atan2(Math.sin(target - current), Math.cos(target - current))
}

export class CombatEngine {
  readonly units: CombatUnit[] = []
  hero!: CombatUnit
  time = 0
  announcement = ''
  announcementTime = 0
  hitstop = 0
  aiming = false
  lockedTarget: CombatUnit | null = null
  readonly lockScreen = { x: 0, y: 0, visible: false }
  private wallTime = 0
  private lightBuffer = 0
  private heavyBuffer = 0
  private width = 1
  private height = 1

  constructor(readonly vfx: BattleVFX, readonly camera: BattleCamera) {}

  // 运行体只在入场时分配，位置、速度、重生点在后续帧里原地复用。
  addUnit(rig: Lod0UnitRig, spec: UnitVisualSpec, x: number, z: number): CombatUnit {
    const maxHp = spec.isHero ? 520 : spec.hasShield ? 280 : 220
    const unit: CombatUnit = {
      id: this.units.length, rig, position: rig.root.position, velocity: new THREE.Vector3(),
      spawn: new THREE.Vector3(x, 0, z), facing: spec.faction === 'enemy' ? 0 : Math.PI,
      hp: maxHp, maxHp, stamina: 100, rage: 0, weapon: spec.weapon,
      mounted: spec.mounted, hasShield: spec.hasShield, armor: spec.hasShield ? 28 : 14,
      weaponBaseAtk: WEAPON_ATTACK[spec.weapon], might: spec.isHero ? 30 : 8,
      stagger: 0, invincible: 0, blocking: false, blockAt: -Infinity,
      cooldown: spec.isHero ? 0 : 0.6 + this.units.length * 0.15,
      combo: 0, comboWindow: 0, attackTime: 0, attackDuration: 0, windup: 0,
      attackKind: 'light', hitPending: false, respawnTime: 0,
      flashTime: 0, speed: 0, maxSpeed: spec.mounted ? 12 : 5,
      charging: false, chargeContactCooldown: 0, dodgeTime: 0, dodgeX: 0, dodgeZ: 0,
      bowCharge: 0, buffTime: 0, morale: 60, gait: 0,
      isHero: spec.isHero, team: spec.faction === 'enemy' ? 'enemy' : 'ally',
    }
    unit.position.set(x, 0, z)
    rig.root.rotation.y = unit.facing
    this.units.push(unit)
    if (spec.isHero) this.hero = unit
    return unit
  }

  announce(text: string): void {
    this.announcement = text
    this.announcementTime = 1.5
  }

  // 战斗公式保持各因子显式可查；护甲在全部增伤之后扣除。
  calculateDamage(attacker: CombatUnit, target: CombatUnit, moveMult: number, counterMult = 1, chargeBonus = 1): number {
    return Math.max(1, (attacker.weaponBaseAtk + attacker.might * 2.5) * moveMult * counterMult * chargeBonus - target.armor * 0.6)
  }

  update(dt: number, input: Readonly<InputSnapshot>, width: number, height: number): void {
    this.width = width
    this.height = height
    this.wallTime = performance.now() / 1000
    this.announcementTime = Math.max(0, this.announcementTime - dt)
    this.camera.rotate(input.lookX, input.lookY)
    this.camera.zoom(input.zoom)
    if (input.pressed.overview) this.camera.toggleOverview()
    if (input.pressed.light) this.lightBuffer = 0.22
    if (input.pressed.heavy) this.heavyBuffer = 0.22
    if (input.pressed.block) this.hero.blockAt = input.blockPressedAt
    if (this.hitstop > 0) { this.hitstop = Math.max(0, this.hitstop - dt); return }
    this.time += dt
    this.lightBuffer = Math.max(0, this.lightBuffer - dt)
    this.heavyBuffer = Math.max(0, this.heavyBuffer - dt)

    // 冷却与硬直只跟随模拟时间，顿帧不会悄悄吞掉闪避无敌帧。
    for (const unit of this.units) {
      if (unit.hp <= 0) {
        unit.respawnTime -= dt
        if (unit.respawnTime <= 0) this.respawn(unit)
        continue
      }
      unit.cooldown = Math.max(0, unit.cooldown - dt)
      unit.stagger = Math.max(0, unit.stagger - dt)
      unit.invincible = Math.max(0, unit.invincible - dt)
      unit.comboWindow = Math.max(0, unit.comboWindow - dt)
      unit.buffTime = Math.max(0, unit.buffTime - dt)
      unit.chargeContactCooldown = Math.max(0, unit.chargeContactCooldown - dt)
      unit.dodgeTime = Math.max(0, unit.dodgeTime - dt)
      unit.stamina = Math.min(100, unit.stamina + dt * (unit.blocking ? 3 : 15))
      unit.attackTime = Math.max(0, unit.attackTime - dt)
      if (unit.hitPending) {
        unit.windup -= dt
        if (unit.windup <= 0 && unit.stagger <= 0) {
          unit.hitPending = false
          if (unit.attackKind === 'shot') this.fireArrow(unit, 0.65)
          else this.resolveMelee(unit)
        }
      }
      if (unit.stagger > 0) {
        unit.hitPending = false
        unit.blocking = false
        unit.attackTime = 0
      }
    }
    this.updateHero(dt, input)
    for (const unit of this.units) if (!unit.isHero && unit.hp > 0) this.updateAI(unit, dt)
    this.integrateMovement(dt)
    this.updateArrows(dt)
  }

  private updateHero(dt: number, input: Readonly<InputSnapshot>): void {
    const hero = this.hero
    if (hero.hp <= 0) { this.cancelAim(); return }
    if (input.pressed.weapon && hero.stagger <= 0) {
      this.cancelAim()
      this.vfx.restoreFlash(hero)
      hero.weapon = hero.weapon === 'dao' ? 'spear' : hero.weapon === 'spear' ? 'bow' : 'dao'
      hero.weaponBaseAtk = WEAPON_ATTACK[hero.weapon]
      hero.attackTime = hero.cooldown = 0
      hero.hitPending = false
      setUnitWeapon(hero.rig, hero.weapon)
      this.announce(hero.weapon === 'dao' ? '环首刀 · 近身连斩' : hero.weapon === 'spear' ? '长枪 · 破阵突刺' : '长弓 · 按住轻击蓄力')
    }
    if (input.pressed.mount && hero.stagger <= 0) {
      hero.mounted = !hero.mounted
      hero.maxSpeed = hero.mounted ? 12 : 5
      hero.speed = 0
      setUnitMounted(hero.rig, hero.mounted)
      this.announce(hero.mounted ? '上马 · 铁骑踏阵' : '下马 · 步战迎敌')
    }
    hero.blocking = input.held.block && hero.stagger <= 0 && hero.attackTime <= 0 && hero.dodgeTime <= 0 && hero.stamina > 1
    if (hero.blocking) hero.stamina = Math.max(0, hero.stamina - dt * 5)
    const moving = Math.hypot(input.moveX, input.moveY)
    // 相机朝向决定移动坐标系；W 始终朝屏幕深处移动。
    const sin = Math.sin(this.camera.yaw)
    const cos = Math.cos(this.camera.yaw)
    const moveX = input.moveX * cos - input.moveY * sin
    const moveZ = -input.moveX * sin - input.moveY * cos
    if (input.pressed.dodge && hero.stamina >= 20 && hero.stagger <= 0 && hero.dodgeTime <= 0) {
      hero.stamina -= 20
      hero.dodgeTime = hero.invincible = hero.mounted ? 0.4 : 0.3
      hero.dodgeX = moving > 0.1 ? moveX / moving : Math.sin(hero.facing)
      hero.dodgeZ = moving > 0.1 ? moveZ / moving : Math.cos(hero.facing)
      hero.blocking = false
      hero.hitPending = false
      hero.attackTime = 0
      this.cancelAim()
      if (hero.mounted) {
        hero.speed = Math.max(hero.speed, 9)
        for (const target of this.units) {
          if (target.team === hero.team || target.hp <= 0 || target.position.distanceToSquared(hero.position) > 9) continue
          this.knockback(hero, target, 8)
          target.stagger = 0.45
        }
        this.vfx.wave(hero.position)
        this.announce('策马突围')
      }
    }
    if (hero.stagger > 0) { this.cancelAim(); return }
    if (hero.mounted) {
      if (moving > 0.1) hero.facing += THREE.MathUtils.clamp(angleDelta(Math.atan2(moveX, moveZ), hero.facing), -2.4 * dt, 2.4 * dt)
      const desiredSpeed = moving > 0.1 ? hero.maxSpeed * moving * (hero.blocking ? 0.4 : 1) : 0
      hero.speed = THREE.MathUtils.damp(hero.speed, desiredSpeed, moving > 0.1 ? 2.5 : 4, dt)
      hero.velocity.x += Math.sin(hero.facing) * hero.speed * dt * 12
      hero.velocity.z += Math.cos(hero.facing) * hero.speed * dt * 12
      hero.charging = hero.speed > hero.maxSpeed * 0.6
    } else {
      hero.charging = false
      const speed = hero.blocking ? 2.2 : this.aiming ? 2.7 : hero.attackTime > 0 ? 2.8 : 5
      hero.velocity.x += moveX * speed * dt * 12
      hero.velocity.z += moveZ * speed * dt * 12
      if (moving > 0.1 && hero.attackTime <= 0 && !this.aiming) hero.facing += angleDelta(Math.atan2(moveX, moveZ), hero.facing) * Math.min(1, dt * 16)
    }
    if (hero.dodgeTime > 0 && !hero.mounted) {
      hero.velocity.x = hero.dodgeX * 13
      hero.velocity.z = hero.dodgeZ * 13
    }
    if (input.pressed.rage && hero.rage >= 100 && hero.dodgeTime <= 0) this.releaseRage()
    if (hero.blocking || hero.dodgeTime > 0) { this.cancelAim(); return }

    if (hero.weapon === 'bow') {
      if (input.held.light && hero.cooldown <= 0) {
        this.aiming = true
        hero.bowCharge = Math.min(1.3, hero.bowCharge + dt)
        this.camera.setAimZoom(true)
        this.scanBowTarget()
      }
      if (input.released.light && this.aiming) {
        this.fireArrow(hero, Math.min(1, hero.bowCharge / 1.1))
        hero.cooldown = 0.4
        hero.attackTime = hero.attackDuration = 0.3
        hero.attackKind = 'shot'
        this.cancelAim()
      } else if (!input.held.light && !input.released.light) this.cancelAim()
      this.lightBuffer = 0
    } else if (hero.cooldown <= 0 && hero.attackTime <= 0) {
      if (this.heavyBuffer > 0 && hero.stamina >= 18) {
        this.startAttack(hero, 'heavy')
        this.heavyBuffer = 0
      } else if (this.lightBuffer > 0 && hero.stamina >= 6) {
        this.startAttack(hero, 'light')
        this.lightBuffer = 0
      }
    }
  }

  private startAttack(unit: CombatUnit, kind: 'light' | 'heavy' | 'shot'): void {
    if (unit.isHero) {
      unit.stamina -= kind === 'heavy' ? 18 : 6
      if (kind === 'light') {
        unit.combo = unit.comboWindow > 0 ? unit.combo % 3 + 1 : 1
        unit.comboWindow = 1.05
        // 4 米、总夹角 75° 内选择最近敌人，垫步距离最多 0.65 米。
        let nearest: CombatUnit | null = null
        let nearestDistance = 16
        for (const target of this.units) {
          if (target.team === unit.team || target.hp <= 0) continue
          const dx = target.position.x - unit.position.x
          const dz = target.position.z - unit.position.z
          const distance = dx * dx + dz * dz
          if (distance > nearestDistance || Math.abs(angleDelta(Math.atan2(dx, dz), unit.facing)) > Math.PI * 75 / 360) continue
          nearest = target
          nearestDistance = distance
        }
        if (nearest) {
          const dx = nearest.position.x - unit.position.x
          const dz = nearest.position.z - unit.position.z
          const distance = Math.sqrt(nearestDistance)
          unit.facing = Math.atan2(dx, dz)
          const step = Math.min(0.65, Math.max(0, distance - (unit.weapon === 'spear' ? 2.4 : 1.6)))
          if (distance > 0) { unit.position.x += dx / distance * step; unit.position.z += dz / distance * step }
        }
      }
    }
    const speedBuff = unit.buffTime > 0 ? 0.75 : 1
    unit.attackKind = kind
    unit.attackDuration = (unit.isHero ? kind === 'heavy' ? 0.62 : 0.34 : kind === 'shot' ? 1 : 0.9) * speedBuff
    unit.attackTime = unit.attackDuration
    unit.windup = (unit.isHero ? kind === 'heavy' ? 0.27 : 0.11 : 0.55) * speedBuff
    unit.cooldown = unit.attackDuration + (unit.isHero ? 0 : 0.65 + unit.id % 3 * 0.18)
    unit.hitPending = true
    unit.blocking = false
  }

  private resolveMelee(attacker: CombatUnit): void {
    const heavy = attacker.attackKind === 'heavy'
    const range = attacker.weapon === 'spear' ? 3.35 : attacker.mounted ? 2.7 : 2.2
    const multiplier = heavy ? 1.6 : attacker.isHero ? LIGHT_MULTIPLIERS[Math.max(0, attacker.combo - 1)]! : 1
    this.vfx.slash(attacker.position, attacker.facing, heavy ? 'heavy' : 'light')
    for (const target of this.units) {
      if (target.team === attacker.team || target.hp <= 0) continue
      const dx = target.position.x - attacker.position.x
      const dz = target.position.z - attacker.position.z
      if (dx * dx + dz * dz > range * range || Math.abs(angleDelta(Math.atan2(dx, dz), attacker.facing)) > (heavy ? 1.4 : 1.05)) continue
      this.damage(attacker, target, this.calculateDamage(attacker, target, multiplier, 1, attacker.charging ? 1.3 : 1), heavy, false)
      if (attacker.stagger > 0) break
    }
  }

  private damage(attacker: CombatUnit, target: CombatUnit, amount: number, heavy: boolean, unblockable: boolean): void {
    if (target.hp <= 0 || target.invincible > 0) return
    let label: DamageLabel = ''
    const incoming = Math.atan2(attacker.position.x - target.position.x, attacker.position.z - target.position.z)
    const frontBlocked = target.blocking && Math.abs(angleDelta(incoming, target.facing)) < Math.PI * 0.48
    if (frontBlocked && !unblockable) {
      if (target.isHero && this.wallTime - target.blockAt <= 0.25) {
        attacker.stagger = 1.2
        attacker.hitPending = false
        attacker.attackTime = 0
        target.rage = Math.min(100, target.rage + 20)
        this.hitstop = 0.055
        this.camera.triggerShake(0.16, 0.18)
        this.vfx.slash(target.position, target.facing, 'parry')
        this.vfx.showDamage(target.position, 0, true, '弹反')
        this.announce('精准弹反')
        return
      }
      if (heavy) {
        target.blocking = false
        target.stagger = 1
        label = '破防'
        this.announce('破防')
        this.vfx.slash(target.position, incoming, 'parry')
      } else {
        amount *= 0.3
        target.stamina = Math.max(0, target.stamina - 12)
        if (target.stamina <= 0) { target.blocking = false; target.stagger = 1; label = '破防' }
      }
    }
    target.hp = Math.max(0, target.hp - amount)
    target.rage = Math.min(100, target.rage + (target.isHero ? 8 : 3))
    attacker.rage = Math.min(100, attacker.rage + (attacker.isHero ? 10 : 3))
    target.stagger = Math.max(target.stagger, frontBlocked && !heavy ? 0 : heavy ? 0.45 : 0.18)
    this.knockback(attacker, target, heavy || unblockable ? 6.5 : 2.7)
    this.vfx.flash(target)
    this.vfx.showDamage(target.position, amount, heavy || unblockable, label)
    if (attacker.isHero || target.isHero) {
      this.hitstop = Math.max(this.hitstop, heavy || unblockable ? 0.055 : 0.045)
      this.camera.triggerShake(heavy || unblockable ? 0.23 : 0.1, 0.16)
    }
    if (target.isHero) {
      const dx = attacker.position.x - target.position.x
      const dz = attacker.position.z - target.position.z
      const right = dx * Math.cos(this.camera.yaw) - dz * Math.sin(this.camera.yaw)
      const depth = dx * Math.sin(this.camera.yaw) + dz * Math.cos(this.camera.yaw)
      this.vfx.hitDirection(Math.abs(right) > Math.abs(depth) ? right > 0 ? 'right' : 'left' : depth > 0 ? 'bottom' : 'top', 0.7)
    }
    if (target.hp <= 0) {
      target.respawnTime = 4
      target.hitPending = false
      target.blocking = false
      if (target.isHero) { this.cancelAim(); this.announce('胜败乃兵家常事 · 四秒后再战') }
    }
  }

  private knockback(source: CombatUnit, target: CombatUnit, force: number): void {
    let dx = target.position.x - source.position.x
    let dz = target.position.z - source.position.z
    const length = Math.hypot(dx, dz)
    if (length < 0.001) { dx = Math.sin(source.facing); dz = Math.cos(source.facing) }
    else { dx /= length; dz /= length }
    target.velocity.x += dx * force
    target.velocity.z += dz * force
  }

  private releaseRage(): void {
    const hero = this.hero
    hero.rage = 0
    hero.invincible = 0.6
    hero.attackTime = hero.attackDuration = 0.55
    hero.hitPending = false
    this.cancelAim()
    this.vfx.slash(hero.position, hero.facing, 'rage')
    this.vfx.wave(hero.position)
    this.announce('战意爆发')
    for (const target of this.units) {
      if (target.hp <= 0 || target.position.distanceToSquared(hero.position) > 4.5 * 4.5) continue
      if (target.team === hero.team) {
        target.buffTime = 6
        target.morale = Math.min(100, target.morale + 25)
      } else this.damage(hero, target, this.calculateDamage(hero, target, 2.4), true, true)
    }
    // 爆发的命中不会立刻返还战意，下一轮由后续正常战斗积累。
    hero.rage = 0
    this.hitstop = 0.055
    this.camera.triggerShake(0.35, 0.3)
  }

  private scanBowTarget(): void {
    let bestScore = 0.15
    this.lockedTarget = null
    this.lockScreen.visible = false
    for (const target of this.units) {
      if (target.team === this.hero.team || target.hp <= 0 || target.position.distanceToSquared(this.hero.position) > 50 * 50) continue
      projectedTarget.copy(target.position)
      projectedTarget.y += target.mounted ? 1.5 : 1.1
      projectedTarget.project(this.camera.camera)
      if (projectedTarget.z <= -1 || projectedTarget.z >= 1) continue
      const score = projectedTarget.x * projectedTarget.x + projectedTarget.y * projectedTarget.y
      if (score >= bestScore) continue
      bestScore = score
      this.lockedTarget = target
      this.lockScreen.x = (projectedTarget.x * 0.5 + 0.5) * this.width
      this.lockScreen.y = (-projectedTarget.y * 0.5 + 0.5) * this.height
      this.lockScreen.visible = true
    }
    if (this.lockedTarget) this.hero.facing = Math.atan2(this.lockedTarget.position.x - this.hero.position.x, this.lockedTarget.position.z - this.hero.position.z)
    else this.hero.facing = this.camera.yaw + Math.PI
  }

  private fireArrow(attacker: CombatUnit, charge: number): void {
    const speed = 26 + charge * 16
    const originY = attacker.mounted ? 2.1 : 1.45
    const target = attacker.isHero ? this.lockedTarget : this.findNearestOpponent(attacker)
    if (target && target.hp > 0) {
      const flight = attacker.position.distanceTo(target.position) / speed
      // 只施加有限提前量，保留玩家用走位躲箭的空间。
      bowAimPoint.set(
        target.position.x + target.velocity.x * flight * 0.65,
        target.mounted ? 1.5 : 1.05,
        target.position.z + target.velocity.z * flight * 0.65,
      )
      aimDirection.copy(bowAimPoint).sub(attacker.position)
      aimDirection.y -= originY
      aimDirection.y += 0.5 * 3 * flight * flight
      aimDirection.normalize()
    } else if (attacker.isHero) this.camera.camera.getWorldDirection(aimDirection)
    else aimDirection.set(Math.sin(attacker.facing), 0, Math.cos(attacker.facing))
    const damage = (attacker.weaponBaseAtk + attacker.might * 2.5) * (0.65 + charge * 1.1)
    this.vfx.spawnArrow(attacker.id, attacker.position.x, originY, attacker.position.z, aimDirection.x * speed, aimDirection.y * speed, aimDirection.z * speed, damage)
  }

  private updateArrows(dt: number): void {
    for (const arrow of this.vfx.arrows) {
      if (!arrow.active) continue
      const position = arrow.mesh.position
      arrow.previousX = position.x
      arrow.previousY = position.y
      arrow.previousZ = position.z
      arrow.vy -= 3 * dt
      position.x += arrow.vx * dt
      position.y += arrow.vy * dt
      position.z += arrow.vz * dt
      arrow.life -= dt
      if (arrow.life <= 0 || position.y < 0 || Math.abs(position.x) > 80 || Math.abs(position.z) > 80) { this.vfx.recycleArrow(arrow); continue }
      const attacker = this.units[arrow.owner]!
      const sx = position.x - arrow.previousX
      const sy = position.y - arrow.previousY
      const sz = position.z - arrow.previousZ
      const segmentLength = sx * sx + sy * sy + sz * sz
      // 线段扫掠而非终点检测，低帧率下箭矢也不会穿过目标。
      for (const target of this.units) {
        if (target.team === attacker.team || target.hp <= 0) continue
        const tx = target.position.x - arrow.previousX
        const ty = (target.mounted ? 1.5 : 1.05) - arrow.previousY
        const tz = target.position.z - arrow.previousZ
        const t = THREE.MathUtils.clamp((tx * sx + ty * sy + tz * sz) / Math.max(0.0001, segmentLength), 0, 1)
        const dx = tx - sx * t
        const dy = ty - sy * t
        const dz = tz - sz * t
        if (dx * dx + dy * dy + dz * dz > (target.mounted ? 0.85 : 0.62) ** 2) continue
        this.damage(attacker, target, Math.max(1, arrow.damage - target.armor * 0.6), false, false)
        this.vfx.recycleArrow(arrow)
        break
      }
    }
  }

  private findNearestOpponent(unit: CombatUnit): CombatUnit | null {
    let nearest: CombatUnit | null = null
    let nearestDistance = Infinity
    for (const target of this.units) {
      if (target.team === unit.team || target.hp <= 0) continue
      // 训练敌兵优先接近主角，但护卫仍能吸引近处敌人的仇恨。
      const distance = target.position.distanceToSquared(unit.position) * (target.isHero ? 0.72 : 1)
      if (distance < nearestDistance) { nearestDistance = distance; nearest = target }
    }
    return nearest
  }

  private updateAI(unit: CombatUnit, dt: number): void {
    if (unit.stagger > 0) return
    const target = this.findNearestOpponent(unit)
    if (!target) { unit.blocking = false; return }
    const dx = target.position.x - unit.position.x
    const dz = target.position.z - unit.position.z
    const distance = Math.hypot(dx, dz)
    const angle = Math.atan2(dx, dz)
    unit.facing += THREE.MathUtils.clamp(angleDelta(angle, unit.facing), -(unit.mounted ? 2.4 : 6) * dt, (unit.mounted ? 2.4 : 6) * dt)
    const guard = unit.hasShield && unit.attackTime <= 0 && distance < 5 && Math.sin(this.time * 1.6 + unit.id) > -0.25
    unit.blocking = guard
    const desiredRange = unit.weapon === 'bow' ? 12 : unit.weapon === 'spear' ? 2.5 : 1.65
    if (unit.attackTime <= 0 && distance > desiredRange && distance > 0.1) {
      const speed = unit.mounted ? 9 : unit.blocking ? 1.7 : 2.3
      unit.speed = THREE.MathUtils.damp(unit.speed, speed, 2.5, dt)
      unit.velocity.x += (unit.mounted ? Math.sin(unit.facing) : dx / distance) * unit.speed * dt * 12
      unit.velocity.z += (unit.mounted ? Math.cos(unit.facing) : dz / distance) * unit.speed * dt * 12
    } else unit.speed = THREE.MathUtils.damp(unit.speed, 0, 4, dt)
    unit.charging = unit.mounted && unit.speed > unit.maxSpeed * 0.6
    if (unit.cooldown <= 0 && unit.attackTime <= 0 && distance < desiredRange + 0.65 && (!guard || Math.sin(this.time * 2 + unit.id) > 0.7)) {
      this.startAttack(unit, unit.weapon === 'bow' ? 'shot' : unit.id % 4 === 0 ? 'heavy' : 'light')
    }
  }

  private integrateMovement(dt: number): void {
    for (const unit of this.units) {
      if (unit.hp <= 0) continue
      unit.position.x += unit.velocity.x * dt
      unit.position.z += unit.velocity.z * dt
      unit.velocity.multiplyScalar(Math.exp(-12 * dt))
      unit.gait += Math.hypot(unit.velocity.x, unit.velocity.z) * dt
    }
    for (let first = 0; first < this.units.length; first++) {
      const a = this.units[first]!
      if (a.hp <= 0) continue
      for (let second = first + 1; second < this.units.length; second++) {
        const b = this.units[second]!
        if (b.hp <= 0) continue
        let dx = b.position.x - a.position.x
        let dz = b.position.z - a.position.z
        let distance = Math.hypot(dx, dz)
        const radius = (a.mounted ? 0.8 : 0.4) + (b.mounted ? 0.8 : 0.4)
        if (distance >= radius) continue
        // 冲锋伤害先于分离判定，策马突围时跳过身体阻挡。
        if (a.team !== b.team) {
          if (a.charging && !b.mounted && a.chargeContactCooldown <= 0) {
            this.damage(a, b, this.calculateDamage(a, b, 1, 1, 1.45), true, true)
            a.chargeContactCooldown = 0.32
          }
          if (b.charging && !a.mounted && b.chargeContactCooldown <= 0) {
            this.damage(b, a, this.calculateDamage(b, a, 1, 1, 1.45), true, true)
            b.chargeContactCooldown = 0.32
          }
        }
        if (a.dodgeTime > 0 || b.dodgeTime > 0) continue
        if (distance < 0.001) { dx = 1; dz = 0; distance = 1 }
        const push = Math.max(0.03, (radius - distance) * 0.5)
        a.position.x -= dx / distance * push
        a.position.z -= dz / distance * push
        b.position.x += dx / distance * push
        b.position.z += dz / distance * push
      }
    }
    // 所有位移、垫步和推挤之后执行硬钳制，不依赖可见围栏碰撞。
    for (const unit of this.units) {
      unit.position.x = THREE.MathUtils.clamp(unit.position.x, -78, 78)
      unit.position.z = THREE.MathUtils.clamp(unit.position.z, -78, 78)
      unit.position.y = 0
    }
  }

  private respawn(unit: CombatUnit): void {
    this.vfx.restoreFlash(unit)
    unit.hp = unit.maxHp
    unit.position.copy(unit.spawn)
    unit.velocity.set(0, 0, 0)
    unit.stagger = unit.attackTime = unit.speed = unit.dodgeTime = unit.buffTime = unit.bowCharge = 0
    unit.cooldown = 1 + unit.id * 0.06
    unit.invincible = 0.8
    unit.stamina = 100
    unit.blockAt = -Infinity
    unit.blocking = unit.charging = unit.hitPending = false
    unit.rig.root.visible = true
  }

  cancelAim(): void {
    this.aiming = false
    this.hero.bowCharge = 0
    this.lockedTarget = null
    this.lockScreen.visible = false
    this.camera.setAimZoom(false)
  }

  respawnTrainingEnemies(): void {
    for (const unit of this.units) if (unit.team === 'enemy') this.respawn(unit)
  }
}
