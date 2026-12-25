import * as THREE from 'three'
import { setUnitMounted, setUnitShieldVisible, setUnitWeapon } from '../engine/ProceduralModels'
import { audioSynth } from '../engine/AudioSynth'
import type { InputSnapshot } from '../engine/InputManager'
import { balance, angleDelta, weaponStyle } from './CombatConfig'
import type { DamageLabel, PooledArrow } from './BattleVFX'
import { CombatRuntime } from './CombatRuntime'
import type { AttackDirection, CombatUnit, WeaponSlotIndex, WeaponSubType } from './CombatTypes'

const projectedTarget = new THREE.Vector3()
const aimDirection = new THREE.Vector3()
const bowAimPoint = new THREE.Vector3()
const DIRECTIONS = ['up', 'left', 'right', 'down'] as const
const LIGHT_MULTIPLIERS = [1, 1.05, 1.25] as const
// 伤害与命中数使用同一个来源，避免飞行中切换武器导致错记。
const usageKeys = {
  one_handed: ['oneHandedDamageDealt', 'oneHandedHits'], two_handed: ['twoHandedDamageDealt', 'twoHandedHits'],
  polearm: ['polearmDamageDealt', 'polearmHits'], bow: ['bowDamageDealt', 'bowHits'],
  crossbow: ['crossbowDamageDealt', 'crossbowHits'], throwing: ['throwingDamageDealt', 'throwingHits'],
} as const

// 英雄操作、近战判定与箭矢命中共用同一伤害入口。
export class CombatActions extends CombatRuntime {
  // 复用箭池对象存储本次发射的弹种，不增加每帧分配。
  private readonly projectileStyles = new WeakMap<PooledArrow, WeaponSubType>()

  // 一键催马时可继续用摇杆转向，受击、格挡或切换武器会中断。
  couchLance(): void {
    const hero = this.hero
    if (this.battleEnded || hero.hp <= 0 || !hero.mounted || hero.weapon !== 'spear' || hero.couchedCooldown > 0
      || hero.couchedLance || hero.attackTime > 0 || hero.blocking || hero.stagger > 0 || hero.dodgeTime > 0) return
    this.lanceSprint = 1
    hero.speed = Math.max(hero.speed, hero.maxSpeed * 0.75)
    this.announce('架枪冲刺')
  }

  // 显式方向优先于摇杆，下一次出招后恢复自动判向。
  setAttackDirection(dir: AttackDirection): void {
    this.nextAttackDir = dir
    if (this.hero.attackTime <= 0) this.hero.attackDir = dir
  }

  setBlockDirection(dir: AttackDirection): void {
    this.hero.blockDir = this.nextBlockDir = dir
  }

  selectWeaponSlot(slotIndex: WeaponSlotIndex): void {
    const hero = this.hero
    if (this.battleEnded || hero.hp <= 0 || hero.stagger > 0) return
    const slot = hero.weaponSlots[slotIndex]
    if (!slot) return
    if (slot.weapon === 'shield' && hero.shieldBroken) { this.announce('盾牌已破'); return }
    // 单选副手会同时拔出单手武器，破盾后再次切换不可恢复耐久。
    const main = slot.weapon === 'shield' ? hero.weaponSlots[0] : slot
    if (!main || main.weapon === 'shield') return
    const style = weaponStyle(main.weapon, main.itemId, main.weaponSubType)
    if (slot.weapon === 'shield' && style !== 'one_handed') { this.announce('双手武器无法持盾'); return }
    const previous = hero.weaponSlots[hero.activeWeaponSlot]
    hero.activeWeaponSlot = slotIndex
    if ((previous?.weapon === 'shield' ? hero.weaponSlots[0] : previous) === main && hero.weaponSubType === style) return
    this.cancelAim()
    this.vfx.restoreFlash(hero)
    hero.weapon = main.weapon
    hero.weaponSubType = style
    hero.weaponBaseAtk = main.attack
    if (main.weapon === 'bow') {
      hero.maxAmmo = main.maxAmmo ?? 0
      hero.ammo = main.ammo ?? hero.maxAmmo
    }
    hero.squadType = hero.mounted ? 'cavalry' : hero.weapon === 'bow' ? 'archer' : 'infantry'
    hero.hasShield = style === 'one_handed' && !hero.shieldBroken && hero.shieldHp > 0 && hero.weaponSlots[1]?.weapon === 'shield'
    hero.couchedLance = hero.hitPending = hero.blocking = false
    hero.attackTime = hero.windup = this.lightBuffer = this.heavyBuffer = 0
    hero.attackDir = hero.weapon === 'spear' ? 'down' : 'right'
    setUnitWeapon(hero.rig, hero.weapon, hero.hasShield, style)
    this.announce(hero.weapon === 'bow' ? hero.ammo ? `${main.name} · ${hero.ammo}/${hero.maxAmmo}` : '弹药耗尽 · 请切换近战' : main.name)
  }

  protected updateHero(dt: number, input: Readonly<InputSnapshot>): void {
    const hero = this.hero
    if (this.heroDown || hero.hp <= 0) { this.cancelAim(); return }
    if (input.pressed.mount && hero.stagger <= 0) {
      if (hero.canMount) {
        hero.mounted = !hero.mounted
        hero.squadType = hero.mounted ? 'cavalry' : hero.weapon === 'bow' ? 'archer' : 'infantry'
        hero.maxSpeed = this.heroMoveSpeed(hero.mounted)
        hero.speed = 0
        setUnitMounted(hero.rig, hero.mounted)
        this.announce(hero.mounted ? '上马 · 铁骑踏阵' : '下马 · 步战迎敌')
      } else {
        this.announce('尚未装备战马')
      }
    }
    hero.blocking = input.held.block && hero.stagger <= 0 && hero.attackTime <= 0 && hero.dodgeTime <= 0 && hero.stamina > 1
    // 视角按照屏幕坐标取向，摇杆前推则为上劈；蓄力前摇仍可通过按钮滑动修正。
    const look = Math.max(Math.abs(input.lookX), Math.abs(input.lookY)) >= 2
    const x = look ? input.lookX : input.moveX
    const y = look ? -input.lookY : input.moveY
    const direction = Math.max(Math.abs(x), Math.abs(y)) < 0.15 ? undefined
      : Math.abs(x) > Math.abs(y) ? x > 0 ? 'right' : 'left' : y > 0 ? 'up' : 'down'
    if (input.released.block) this.nextBlockDir = undefined
    if (hero.blocking) hero.blockDir = this.nextBlockDir ?? input.blockDir ?? direction ?? hero.blockDir
    if (hero.hitPending && input.attackDir) hero.attackDir = input.attackDir
    if (hero.attackTime <= 0) hero.attackDir = this.nextAttackDir ?? input.attackDir ?? direction ?? (hero.weapon === 'spear' ? 'down' : 'right')
    if (hero.blocking) hero.stamina = Math.max(0, hero.stamina - dt * 5)
    const moving = Math.hypot(input.moveX, input.moveY)
    // 相机朝向决定移动坐标系；W 始终朝屏幕深处移动。
    const sin = Math.sin(this.camera.yaw)
    const cos = Math.cos(this.camera.yaw)
    const moveX = input.moveX * cos - input.moveY * sin
    const moveZ = -input.moveX * sin - input.moveY * cos
    if (input.pressed.dodge && hero.stamina >= 20 && hero.stagger <= 0 && hero.dodgeTime <= 0) {
      if (!hero.mounted) this.usageStats.footDodges++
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
        const nearbyCount = this.grid.queryRadius(hero.position.x, hero.position.z, 3, this.candidates)
        for (let candidate = 0; candidate < nearbyCount; candidate++) {
          const target = this.units[this.candidates[candidate]!]!
          if (target.combatSide === hero.combatSide || target.hp <= 0) continue
          this.knockback(hero, target, 8)
          target.stagger = 0.45
        }
        this.vfx.wave(hero.position)
        this.announce('策马突围')
      }
    }
    if (!hero.mounted || hero.weapon !== 'spear' || hero.stagger > 0 || hero.blocking || hero.attackTime > 0 || hero.dodgeTime > 0 || hero.couchedCooldown > 0) this.lanceSprint = 0
    if (hero.stagger > 0) { this.cancelAim(); return }
    if (hero.mounted) {
      if (moving > 0.1) hero.facing += THREE.MathUtils.clamp(angleDelta(Math.atan2(moveX, moveZ), hero.facing), -2.4 * dt, 2.4 * dt)
      const desiredSpeed = this.lanceSprint > 0 ? hero.maxSpeed : moving > 0.1 ? hero.maxSpeed * moving * (hero.blocking ? 0.4 : 1) : 0
      this.lanceSprint = Math.max(0, this.lanceSprint - dt)
      hero.speed = THREE.MathUtils.damp(hero.speed, desiredSpeed, moving > 0.1 ? 2.5 : 4, dt)
      hero.velocity.x += Math.sin(hero.facing) * hero.speed * dt * 12
      hero.velocity.z += Math.cos(hero.facing) * hero.speed * dt * 12
      hero.charging = hero.speed > hero.maxSpeed * 0.6
    } else {
      hero.charging = false
      const speed = hero.maxSpeed * (hero.blocking ? 0.44 : this.aiming ? 0.54 : hero.attackTime > 0 ? 0.56 : 1)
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
      if (hero.ammo <= 0) {
        if (input.pressed.light) this.announce('弹药耗尽 · 请切换近战')
        this.cancelAim()
        return
      }
      // 弩与投枪点按即发；上弦通过冷却计时，重新切槽不会清除。
      const instant = hero.weaponSubType === 'crossbow' || hero.weaponSubType === 'throwing'
      const trigger = instant ? this.lightBuffer > 0 : input.held.light
      if (trigger && hero.cooldown <= 0) {
        this.aiming = true
        hero.bowCharge = instant ? 1.1 : Math.min(1.3, hero.bowCharge + dt * (this.skillModifiers.bowDrawSpeedMul ?? 1))
        this.camera.setAimZoom(!instant)
        this.scanBowTarget()
      }
      if ((instant || input.released.light) && this.aiming) {
        if (this.fireArrow(hero, Math.min(1, hero.bowCharge / 1.1))) {
          audioSynth.playBowRelease()
          hero.cooldown = hero.weaponSubType === 'crossbow' ? 1.65 : instant ? 0.78 : 0.4
          hero.attackTime = hero.attackDuration = instant ? 0.5 : 0.3
          hero.attackKind = 'shot'
        }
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

  protected startAttack(unit: CombatUnit, kind: 'light' | 'heavy' | 'shot'): void {
    if (!unit.isHero) unit.attackDir = unit.weapon === 'spear' ? 'down' : DIRECTIONS[(unit.id + Math.floor(this.time)) % 4]!
    if (unit.isHero) {
      this.nextAttackDir = undefined
      if (kind !== 'shot') audioSynth.playSlash(kind === 'heavy')
      unit.stamina -= kind === 'heavy' ? 18 : 6
      if (kind === 'light') {
        unit.combo = unit.comboWindow > 0 ? unit.combo % 3 + 1 : 1
        unit.comboWindow = 1.05
        // 4 米、总夹角 75° 内选择最近敌人，垫步距离最多 0.65 米。
        let nearest: CombatUnit | null = null
        let nearestDistance = 16
        const nearbyCount = this.grid.queryRadius(unit.position.x, unit.position.z, 4, this.candidates)
        for (let candidate = 0; candidate < nearbyCount; candidate++) {
          const target = this.units[this.candidates[candidate]!]!
          if (target.combatSide === unit.combatSide || target.hp <= 0) continue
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
    const twoHanded = unit.weaponSubType === 'two_handed'
    const speedSkill = !unit.isHero ? 1 : twoHanded ? this.skillModifiers.twoHandedSpeedMul ?? 1
      : unit.weaponSubType === 'one_handed' ? this.skillModifiers.oneHandedSpeedMul ?? 1 : 1
    const speedBuff = (unit.buffTime > 0 ? 0.75 : 1) * (twoHanded ? 1.24 : 1) / Math.max(0.1, speedSkill)
    unit.attackKind = kind
    unit.attackDuration = (unit.isHero ? kind === 'heavy' ? 0.62 : 0.34 : kind === 'shot' ? 1 : 0.9) * speedBuff
    unit.attackTime = unit.attackDuration
    unit.windup = (unit.isHero ? kind === 'heavy' ? 0.27 : 0.11 : 0.55) * speedBuff
    unit.cooldown = unit.attackDuration + (unit.isHero ? 0 : unit.attackCooldownBase)
    unit.hitPending = true
    const formation = this.unitAI.formationOf(unit)
    unit.blocking = unit.hasShield && (formation === 'SHIELD_WALL' || formation === 'CIRCLE')
    unit.couchedLance = false
  }

  protected resolveMelee(attacker: CombatUnit): void {
    const heavy = attacker.attackKind === 'heavy'
    const thrust = attacker.attackDir === 'down'
    const overhead = attacker.attackDir === 'up'
    const twoHanded = attacker.weaponSubType === 'two_handed'
    const range = (attacker.weapon === 'spear' ? 3.35 : twoHanded ? 3 : attacker.mounted ? 2.7 : 2.2) + (thrust ? 0.8 : 0)
    // 左右横斩偏向起手一侧；上劈和突刺牺牲覆盖角换取重创或穿甲。
    const arc = thrust ? 0.32 : overhead ? 0.48 : (heavy ? 1.4 : 1.05) + (twoHanded ? 0.55 : 0)
    const facing = attacker.facing + (attacker.attackDir === 'left' ? 0.42 : attacker.attackDir === 'right' ? -0.42 : 0)
    const multiplier = heavy ? 1.6 : attacker.isHero ? LIGHT_MULTIPLIERS[Math.max(0, attacker.combo - 1)]! : 1
    const charge = attacker.charging ? 1.3 : 1
    if (attacker.inFrustum && attacker.lod === 0) {
      this.vfx.slash(attacker.position, attacker.facing, heavy ? 'heavy' : 'light')
    }
    const candidateCount = this.grid.queryRadius(attacker.position.x, attacker.position.z, range, this.candidates)
    for (let candidate = 0; candidate < candidateCount; candidate++) {
      const target = this.units[this.candidates[candidate]!]!
      if (target.combatSide === attacker.combatSide || target.hp <= 0) continue
      const dx = target.position.x - attacker.position.x
      const dz = target.position.z - attacker.position.z
      if (dx * dx + dz * dz > range * range || Math.abs(angleDelta(Math.atan2(dx, dz), facing)) > arc) continue
      const amount = this.calculateDamage(attacker, target, multiplier, overhead ? 1.35 : 1, charge, thrust ? 0.55 : 0)
      this.damage(attacker, target, amount, heavy || overhead, false)
      if (attacker.stagger > 0) break
    }
    // 攻城士兵挥砍距离城门足够近时可直接破门。
    if (this.siege.active && attacker.team === this.siege.attackerTeam) this.siege.damageStructures(attacker, 78 * multiplier, range + 1)
  }

  protected damage(attacker: CombatUnit, target: CombatUnit, amount: number, heavy: boolean, unblockable: boolean,
    source: WeaponSubType | 'charge' | 'rage' = attacker.weaponSubType ?? weaponStyle(attacker.weapon, attacker.troopId), arrowFacing?: number): void {
    if (target.hp <= 0 || target.invincible > 0) return
    const isRanged = arrowFacing !== undefined
    if (!this.campAlerted && target.team === 'enemy') this.campAlerted = true
    let label: DamageLabel = ''
    const incoming = arrowFacing ?? Math.atan2(attacker.position.x - target.position.x, attacker.position.z - target.position.z)
    const frontal = Math.abs(angleDelta(incoming, target.facing)) < Math.PI * 0.48
    const formation = this.unitAI.formationOf(target)
    if (isRanged && formation === 'LOOSE') amount *= 0.7
    if (isRanged && frontal && formation === 'SHIELD_WALL') amount *= 0.45
    const frontBlocked = target.blocking && frontal && !unblockable
    // 箭矢可由正面盾牌被动截获，重斩与战斧对盾面造成额外损耗。
    if (frontal && (target.blocking || isRanged) && !unblockable && target.hasShield && !target.shieldBroken) {
      if (target.isHero && !target.mounted && target.blocking) this.usageStats.footBlocks++
      const axe = source === 'one_handed' && attacker.weaponSlots[0]?.itemId === 'axe_battle'
      const shieldBreak = source === 'throwing' ? 3.5 : source === 'two_handed' ? 2.1 : axe ? 1.5 : 1
      const loss = Math.max(1, Math.ceil(amount * (heavy ? 1.6 : 1) * shieldBreak))
      target.shieldHp = Math.max(0, target.shieldHp - loss)
      if (!target.shieldHp) {
        target.shieldBroken = true
        target.hasShield = false
        setUnitShieldVisible(target.rig, false)
        if (target.isHero || attacker.isHero) {
          audioSynth.playHit(true)
          this.announce(target.isHero ? '盾牌破碎 · 改用武器招架' : '敌盾破碎！')
        }
        this.vfx.showDamage(target.position, loss, true, '破防')
      } else if (target.isHero || attacker.isHero) audioSynth.playParry()
      if (target.inFrustum && target.lod === 0) this.vfx.slash(target.position, incoming, 'parry')
      return
    }
    if (frontBlocked && !isRanged) {
      const elapsed = this.wallTime - target.blockAt
      const perfect = elapsed >= 0 && elapsed <= balance.combat.parryWindowSec
      if (perfect || target.blockDir === attacker.attackDir) {
        if (target.isHero && !target.mounted) this.usageStats.footBlocks++
        attacker.stagger = perfect ? balance.combat.parryStaggerSec : 0.48
        attacker.hitPending = false
        attacker.attackTime = 0
        attacker.charging = attacker.couchedLance = false
        target.rage = Math.min(100, target.rage + (perfect ? balance.combat.parryRageGain : 6))
        if (target.isHero || attacker.isHero) {
          audioSynth.playParry()
          this.hitstop = 0.055
          this.camera.triggerShake(0.16, 0.18)
        }
        if (target.inFrustum && target.lod === 0) this.vfx.slash(target.position, target.facing, 'parry')
        if (perfect) {
          this.vfx.showDamage(target.position, 0, true, '弹反')
          if (target.isHero) this.announce('精准弹反')
          return
        }
        amount *= 0.15
        label = '弹反'
      } else {
        amount *= 0.65
        target.stamina = Math.max(0, target.stamina - 12)
        if (target.stamina <= 0) { target.blocking = false; target.stagger = 1; label = '破防' }
      }
    }
    // 只记真实扣血，排除盾挡、无敌、过量伤害和与武器无关的范围技。
    if (attacker.isHero && amount > 0 && source !== 'rage') {
      if (!isRanged && attacker.mounted && (attacker.charging || source === 'charge' || attacker.couchedLance)) this.usageStats.chargeHits++
      if (source !== 'charge') {
        const [damageKey, hitKey] = usageKeys[source]
        this.usageStats[damageKey] += Math.min(target.hp, amount)
        this.usageStats[hitKey]++
      }
    }
    target.hp = Math.max(0, target.hp - amount)
    if (attacker.isHero || target.isHero) audioSynth.playHit(heavy || unblockable)
    target.rage = Math.min(100, target.rage + (target.isHero ? 8 : 3))
    attacker.rage = Math.min(100, attacker.rage + (attacker.isHero ? 10 : 3))
    target.stagger = Math.max(target.stagger, frontBlocked && !isRanged ? 0 : heavy ? 0.45 : 0.18)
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
      target.respawnTime = 0
      target.hitPending = false
      target.blocking = false
      target.routed = target.command === 'RETREAT'
      if (target.team === 'ally') this.playerMorale = Math.max(0, this.playerMorale - 2)
      else this.enemyMorale = Math.max(0, this.enemyMorale - 2)
      this.unitAI.invalidate(target.id)
      if (target.isHero || target.isGeneral) {
        if (target.team === 'ally') this.playerMorale = Math.max(0, this.playerMorale - 25)
        else this.enemyMorale = Math.max(0, this.enemyMorale - 25)
      }
      // 副将独立结算负伤，敌将仍属于敌军编制。
      if (!target.isHero && target.companionId === undefined && this.battleType !== 'tournament') {
        const casualtyTotals = target.team === 'ally' ? this.playerCasualtyTotals : this.enemyCasualtyTotals
        casualtyTotals[target.troopId] = (casualtyTotals[target.troopId] ?? 0) + 1
      }
      this.recordKill(attacker, target)
      if (target.isHero) {
        this.heroDown = true
        this.cancelAim()
        this.announce('主将倒地 · 战局仍在继续')
      }
    }
  }

  // 仅保留三条两秒内播报，并统计主角五秒连斩称号。

  protected recordKill(attacker: CombatUnit, target: CombatUnit): void {
    // 只累计收到玩家军令且仍在作战的友军兵组协同击杀。
    if (!attacker.isHero && attacker.team === 'ally' && !attacker.routed && this.commandedGroups.has(attacker.groupId)) {
      this.usageStats.formationKills++
    }
    if (attacker.isHero) {
      this.heroStreak = this.time - this.lastHeroKillTime <= 5 ? this.heroStreak + 1 : 1
      this.lastHeroKillTime = this.time
      this.highestHeroStreak = Math.max(this.highestHeroStreak, this.heroStreak)
    }
    this.killFeed.push({
      attackerId: `${attacker.id}`,
      attackerName: attacker.troopName,
      targetId: `${target.id}`,
      targetName: target.troopName,
      timestamp: this.time,
    })
    if (this.killFeed.length > 3) this.killFeed.shift()
    if (!attacker.isHero) return
    const title = this.heroStreak >= 5
      ? '破阵无双'
      : this.heroStreak === 4
        ? '四连斩'
        : this.heroStreak === 3
          ? '三连斩'
          : this.heroStreak === 2
            ? '双斩'
            : ''
    if (title) this.announce(title)
  }

  protected knockback(source: CombatUnit, target: CombatUnit, force: number): void {
    // 楔阵加强骑兵冲击，紧密盾墙与环形防线削弱冲锋击退。
    if (source.charging && source.mounted) {
      if (source.isHero) force *= this.skillModifiers.chargeKnockbackMul ?? 1
      if (this.unitAI.formationOf(source) === 'SKEIN') force *= 1.2
      const formation = this.unitAI.formationOf(target)
      if (formation === 'SHIELD_WALL' || formation === 'CIRCLE') force *= 0.48
    }
    let dx = target.position.x - source.position.x
    let dz = target.position.z - source.position.z
    const length = Math.hypot(dx, dz)
    if (length < 0.001) { dx = Math.sin(source.facing); dz = Math.cos(source.facing) }
    else { dx /= length; dz /= length }
    target.velocity.x += dx * force
    target.velocity.z += dz * force
  }

  protected releaseRage(): void {
    const hero = this.hero
    audioSynth.playRageBurst()
    hero.rage = 0
    hero.invincible = 0.6
    hero.attackTime = hero.attackDuration = 0.55
    hero.hitPending = false
    this.cancelAim()
    if (hero.inFrustum && hero.lod === 0) this.vfx.slash(hero.position, hero.facing, 'rage')
    this.vfx.wave(hero.position)
    this.announce('战意爆发')
    const candidateCount = this.grid.queryRadius(hero.position.x, hero.position.z, balance.combat.rageRadius, this.candidates)
    for (let candidate = 0; candidate < candidateCount; candidate++) {
      const target = this.units[this.candidates[candidate]!]!
      if (target.hp <= 0) continue
      if (target.combatSide === hero.combatSide) {
        target.buffTime = 6
        target.morale = Math.min(100, target.morale + 25)
      } else this.damage(hero, target, this.calculateDamage(hero, target, 2.4, 1, 1, 0, false), true, true, 'rage')
    }
    // 爆发的命中不会立刻返还战意，下一轮由后续正常战斗积累。
    hero.rage = 0
    this.hitstop = 0.055
    this.camera.triggerShake(0.35, 0.3)
  }

  protected scanBowTarget(): void {
    let bestScore = 0.15
    const instant = this.hero.weaponSubType === 'throwing' || this.hero.weaponSubType === 'crossbow'
    this.lockedTarget = null
    this.lockScreen.visible = false
    const candidateCount = this.grid.queryRadius(this.hero.position.x, this.hero.position.z, this.hero.weaponSubType === 'throwing' ? 22 : 50, this.candidates)
    for (let candidate = 0; candidate < candidateCount; candidate++) {
      const target = this.units[this.candidates[candidate]!]!
      if (target.combatSide === this.hero.combatSide || target.hp <= 0) continue
      projectedTarget.copy(target.position)
      projectedTarget.y += target.mounted ? 1.5 : 1.1
      projectedTarget.project(this.camera.camera)
      if (projectedTarget.z <= -1 || projectedTarget.z >= 1) continue
      // 俯视跟随镜头把中距离目标投在准星上方；点射优先选取前方同一瞄准线上的敌人。
      if (instant && (projectedTarget.y < -0.05 || projectedTarget.y > 1 || Math.abs(projectedTarget.x) > 0.3)) continue
      const vertical = instant ? projectedTarget.y * 0.35 : projectedTarget.y
      const score = projectedTarget.x * projectedTarget.x + vertical * vertical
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

  protected fireArrow(attacker: CombatUnit, charge: number): boolean {
    if (attacker.ammo <= 0) return false
    const style = attacker.weaponSubType ?? 'bow'
    const crossbow = style === 'crossbow', throwing = style === 'throwing'
    const speed = crossbow ? 72 : throwing ? 21 : 26 + charge * 16
    const gravity = throwing ? 12 : crossbow ? 1.5 : 3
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
      aimDirection.y += 0.5 * gravity * flight * flight
      aimDirection.normalize()
    } else if (attacker.isHero && (throwing || crossbow)) {
      // 无锁定目标时仍沿镜头水平朝向发射，投枪略抬手以形成自然抛物线。
      aimDirection.set(-Math.sin(this.camera.yaw), throwing ? 0.23 : 0, -Math.cos(this.camera.yaw)).normalize()
    } else if (attacker.isHero) this.camera.camera.getWorldDirection(aimDirection)
    else aimDirection.set(Math.sin(attacker.facing), 0, Math.cos(attacker.facing))
    const damage = (attacker.weaponBaseAtk + attacker.might * balance.combat.mightMultiplier)
      * (throwing ? 2.15 : crossbow ? 1.8 : 0.65 + charge * 1.1) * this.weaponDamageMultiplier(attacker)
    // 箭池按顺序取首个空槽，满池时不扣弹药；改变实例比例区分短弩矢与长投枪。
    const arrow = this.vfx.arrows.find(item => !item.active)
    if (!arrow || !this.vfx.spawnArrow(attacker.id, attacker.position.x, originY, attacker.position.z, aimDirection.x * speed, aimDirection.y * speed, aimDirection.z * speed, damage)) return false
    this.projectileStyles.set(arrow, style)
    arrow.mesh.scale.set(throwing ? 1.5 : 1, throwing ? 1.5 : 1, throwing ? 1.45 : crossbow ? 0.65 : 1)
    attacker.ammo--
    const slot = attacker.weaponSlots[attacker.activeWeaponSlot]
    if (slot?.weapon === 'bow') slot.ammo = attacker.ammo
    if (attacker.isHero && !attacker.ammo) this.announce('弹药耗尽 · 请切换近战')
    return true
  }

  protected updateArrows(dt: number): void {
    for (const arrow of this.vfx.arrows) {
      if (!arrow.active) continue
      const position = arrow.mesh.position
      arrow.previousX = position.x
      arrow.previousY = position.y
      arrow.previousZ = position.z
      const style = this.projectileStyles.get(arrow) ?? 'bow'
      const gravity = style === 'throwing' ? 12 : style === 'crossbow' ? 1.5 : 3
      position.x += arrow.vx * dt
      position.y += (arrow.vy - 0.5 * gravity * dt) * dt
      arrow.vy -= gravity * dt
      position.z += arrow.vz * dt
      arrow.life -= dt
      // 门楼未破时截住穿越门板的平射，越过门楣的高抛仍可命中。
      if (this.siege.traceFortification(
        { x: arrow.previousX, y: arrow.previousY, z: arrow.previousZ },
        position,
      )) {
        this.vfx.recycleArrow(arrow)
        continue
      }
      if (arrow.life <= 0 || position.y < 0 || Math.abs(position.x) > 80 || Math.abs(position.z) > 80) { this.vfx.recycleArrow(arrow); continue }
      const attacker = this.units[arrow.owner]!
      const sx = position.x - arrow.previousX
      const sy = position.y - arrow.previousY
      const sz = position.z - arrow.previousZ
      const segmentLength = sx * sx + sy * sy + sz * sz
      // 线段扫掠而非终点检测，低帧率下箭矢也不会穿过目标。
      this.gridOrigin.set(
        (position.x + arrow.previousX) * 0.5,
        (position.y + arrow.previousY) * 0.5,
        (position.z + arrow.previousZ) * 0.5,
      )
      const candidateCount = this.grid.queryRadius(
        this.gridOrigin.x,
        this.gridOrigin.z,
        Math.sqrt(segmentLength) * 0.5 + 1.2,
        this.candidates,
      )
      for (let candidate = 0; candidate < candidateCount; candidate++) {
        const target = this.units[this.candidates[candidate]!]!
        if (target.combatSide === attacker.combatSide || target.hp <= 0) continue
        const tx = target.position.x - arrow.previousX
        const ty = (target.mounted ? 1.5 : 1.05) - arrow.previousY
        const tz = target.position.z - arrow.previousZ
        const t = THREE.MathUtils.clamp((tx * sx + ty * sy + tz * sz) / Math.max(0.0001, segmentLength), 0, 1)
        const dx = tx - sx * t
        const dy = ty - sy * t
        const dz = tz - sz * t
        if (dx * dx + dy * dy + dz * dz > (target.mounted ? 0.85 : 0.62) ** 2) continue
        // 骑射手可能已绕到目标身后，盾牌朝向只比对箭矢实际飞来的方向。
        const incoming = Math.atan2(-sx, -sz)
        const pierce = style === 'crossbow' ? 0.58 : style === 'throwing' ? 0.18 : 0
        this.damage(attacker, target, this.applyDamageCounters(attacker, target, arrow.damage, pierce, incoming), false, false, style, incoming)
        this.vfx.recycleArrow(arrow)
        break
      }
    }
  }

  protected findNearestOpponent(unit: CombatUnit): CombatUnit | null {
    let nearest: CombatUnit | null = null
    let nearestDistance = Infinity
    const candidateCount = this.grid.queryRadius(unit.position.x, unit.position.z, 50, this.candidates)
    for (let candidate = 0; candidate < candidateCount; candidate++) {
      const target = this.units[this.candidates[candidate]!]!
      if (target.combatSide === unit.combatSide || target.hp <= 0) continue
      // 训练敌兵优先接近主角，但护卫仍能吸引近处敌人的仇恨。
      const distance = target.position.distanceToSquared(unit.position) * (target.isHero ? 0.72 : 1)
      if (distance < nearestDistance) { nearestDistance = distance; nearest = target }
    }
    return nearest
  }
}
