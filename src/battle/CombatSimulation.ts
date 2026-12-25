import * as THREE from 'three'
import { createLod0Unit, type UnitVisualSpec } from '../engine/ProceduralModels'
import type { InputSnapshot } from '../engine/InputManager'
import { ARENA_RADIUS, troopById } from './CombatConfig'
import { CombatActions } from './CombatActions'
import type { CombatUnit } from './CombatTypes'
import { settleBattle, type BattleOutcome, type SettlementProjection } from './CombatSettlement'
export { simulateSendTroops } from './CombatSettlement'

// 帧推进只调度动作、移动与结算，不再混合英雄输入细节。
export class CombatSimulation extends CombatActions {
  update(dt: number, input: Readonly<InputSnapshot>, width: number, height: number): void {
    this.width = width
    this.height = height
    this.wallTime = performance.now() / 1000
    this.announcementTime = Math.max(0, this.announcementTime - dt)
    this.camera.rotate(input.lookX, input.lookY)
    this.camera.zoom(input.zoom)
    if (input.pressed.overview) this.camera.toggleOverview()
    if (this.battleEnded) return
    // 选槽和按钮边沿在顿帧前接收，避免瞬时输入丢失。
    if (input.weaponSlot !== undefined) this.selectWeaponSlot(input.weaponSlot)
    else if (input.pressed.weapon) {
      // 循环切换时跳过未装备的长杆或弓弩，副手通过快捷栏单独选择。
      const slots = this.hero.weaponSlots
      this.selectWeaponSlot(this.hero.weapon === 'dao' && slots[2] ? 2 : this.hero.weapon !== 'bow' && slots[3] ? 3 : 0)
    }
    if (input.pressed.light) this.lightBuffer = 0.22
    if (input.pressed.heavy) this.heavyBuffer = 0.22
    if ((input.pressed.light || input.pressed.heavy) && input.attackDir) this.nextAttackDir = input.attackDir
    if (input.pressed.block) this.hero.blockAt = input.blockPressedAt
    if (input.held.block && input.blockDir) this.hero.blockDir = input.blockDir
    if (this.hero.hitPending && input.attackDir) this.hero.attackDir = input.attackDir
    this.hero.blocking = input.held.block && this.hero.stagger <= 0 && this.hero.attackTime <= 0 && this.hero.dodgeTime <= 0 && this.hero.stamina > 1
    if (this.hitstop > 0) { this.hitstop = Math.max(0, this.hitstop - dt); return }
    const simulationDelta = dt * this.timeScale
    this.time += simulationDelta
    this.lightBuffer = Math.max(0, this.lightBuffer - simulationDelta)
    this.heavyBuffer = Math.max(0, this.heavyBuffer - simulationDelta)
    this.expireKillFeed()

    // 冷却与硬直只跟随模拟时间，顿帧不会悄悄吞掉闪避无敌帧。
    for (const unit of this.units) {
      if (unit.hp <= 0) continue
      unit.cooldown = Math.max(0, unit.cooldown - simulationDelta)
      unit.stagger = Math.max(0, unit.stagger - simulationDelta)
      unit.invincible = Math.max(0, unit.invincible - simulationDelta)
      unit.comboWindow = Math.max(0, unit.comboWindow - simulationDelta)
      unit.buffTime = Math.max(0, unit.buffTime - simulationDelta)
      unit.chargeContactCooldown = Math.max(0, unit.chargeContactCooldown - simulationDelta)
      unit.couchedCooldown = Math.max(0, unit.couchedCooldown - simulationDelta)
      unit.dodgeTime = Math.max(0, unit.dodgeTime - simulationDelta)
      const regen = unit.isHero ? this.skillModifiers.staminaRegenMul ?? 1 : 1
      unit.stamina = Math.min(100, unit.stamina + simulationDelta * (unit.blocking ? 3 : 15) * regen)
      unit.attackTime = Math.max(0, unit.attackTime - simulationDelta)
      if (unit.hitPending) {
        unit.windup -= simulationDelta
        if (unit.windup <= 0 && unit.stagger <= 0) {
          unit.hitPending = false
          if (unit.attackKind === 'shot') this.fireArrow(unit, 0.65)
          else this.resolveMelee(unit)
        }
      }
      if (unit.stagger > 0) {
        unit.couchedLance = unit.charging = false
        unit.hitPending = false
        unit.blocking = false
        unit.attackTime = 0
      }
    }
    this.updateHero(simulationDelta, input)
    this.unitAI.prepareFormations(this.units)
    // 夜袭时守卫留在火堆旁；任一队员接近或发动攻击才会惊动全营。
    if (!this.campAlerted) {
      for (const member of this.units) {
        if (member.team !== 'ally' || member.hp <= 0) continue
        const count = this.grid.queryRadius(member.position.x, member.position.z, 11, this.candidates)
        for (let i = 0; i < count; i++) {
          const guard = this.units[this.candidates[i]!]!
          if (guard.team === 'enemy' && guard.hp > 0) { this.campAlerted = true; break }
        }
        if (this.campAlerted || member.attackTime > 0) {
          this.campAlerted = true
          this.announce('营地警觉 · 清剿守卫')
          break
        }
      }
    }
    for (const unit of this.units) {
      if (unit.isHero || unit.hp <= 0) continue
      if (!this.campAlerted && unit.team === 'enemy') continue
      this.unitAI.update(
        unit,
        this.units,
        this.grid,
        simulationDelta,
        this.time,
        unit.team === 'ally' ? this.playerMorale : this.battleType === 'hideout' ? 100 : this.enemyMorale,
      )
      // 潜入阶段随队射手默认静默，直到玩家明确下令或队伍被发现。
      if (!this.campAlerted && this.unitAI.shouldShoot && !this.commandedGroups.has(unit.groupId)) continue
      if (this.unitAI.shouldAttack) this.startAttack(unit, this.unitAI.shouldShoot ? 'shot' : unit.id % 4 === 0 ? 'heavy' : 'light')
    }
    this.integrateMovement(simulationDelta, Math.hypot(input.moveX, input.moveY) > 0.1)
    this.updateArrows(simulationDelta)
    this.advanceReinforcements(simulationDelta)
    this.updateBattleState()
  }

  gatherAllUnitsAroundHero(radius = 12): void {
    const totalAlive = this.playerAlive + this.enemyAlive
    const centerX = this.hero.position.x
    const centerZ = this.hero.position.z
    let slot = 0
    for (const unit of this.units) {
      if (unit.hp <= 0) continue
      if (unit.isHero) {
        unit.velocity.set(0, 0, 0)
        continue
      }
      const angle = slot * 2.399963229728653
      const distance = radius * Math.sqrt((slot + 1) / Math.max(1, totalAlive - 1))
      unit.position.set(
        centerX + Math.cos(angle) * distance,
        0,
        centerZ + Math.sin(angle) * distance,
      )
      unit.velocity.set(0, 0, 0)
      slot++
    }
    this.refreshSpatialGrid()
  }

  // 按存活兵力、援军战力和士气即时推演剩余战局并输出完整结算。

  simulateRemainingBattle(): BattleOutcome {
    if (this.result) return this.result
    let playerPower = 0
    let enemyPower = 0
    for (const unit of this.units) {
      if (unit.hp <= 0 || unit.withdrawn) continue
      if (unit.team === 'ally') {
        playerPower += unit.powerScore
      } else {
        enemyPower += unit.powerScore
      }
    }
    for (const id of this.playerReserve) playerPower += troopById.get(id)?.powerScore ?? 0
    for (const id of this.enemyReserve) enemyPower += troopById.get(id)?.powerScore ?? 0
    // 中途托管同样应用统军和工程加成，尚未出场的匪首按强化后战力估算。
    const skills = this.skillModifiers
    if (this.battleType === 'hideout' && this.enemyReserve.length) {
      const base = troopById.get(this.enemyReserve[this.enemyReserve.length - 1]!)?.powerScore ?? 0
      enemyPower += Math.max(240, base * 3) - base
    }
    const siege = this.battleType === 'siege_attack' || this.battleType === 'siege_defense'
    playerPower *= (skills.tacticsAutoResolveMul ?? 1) * (skills.allyDamageMul ?? 1)
      * (1 + (skills.allyArmorBonus ?? 0) / 100) * (siege ? 1 + (skills.engineeringSiegeBonus ?? 0) : 1)
    const victory = playerPower * this.playerMorale >= enemyPower * this.enemyMorale
    const summary = this.createResult(victory, 'all')
    this.result = summary
    this.battleEnded = true
    this.announce(victory ? this.battleType === 'hideout' ? '匪巢肃清 · 大获全胜' : '战局已定 · 我军获胜' : '战局已定 · 敌军获胜')
    return summary
  }

  // 撤离按战败结算，并沿用常规败方伤亡推演。

  retreatBattle(): BattleOutcome {
    if (this.result) return this.result
    const summary = this.createResult(false, 'deployed')
    this.result = summary
    this.battleEnded = true
    this.announce('撤离战场 · 我军败退')
    return summary
  }

  private integrateMovement(dt: number, moving = false): void {
    for (const unit of this.units) {
      if (unit.hp <= 0) continue
      // 只量取自主移动在边界内的实际位移，排除击退、挤压、传送和原地撞墙。
      if (unit.isHero && unit.stagger <= 0 && (moving || unit.dodgeTime > 0 || this.lanceSprint > 0)) {
        const bound = this.battleType === 'hideout' ? 24 : 78
        const dx = THREE.MathUtils.clamp(unit.position.x + unit.velocity.x * dt, -bound, bound) - unit.position.x
        const dz = THREE.MathUtils.clamp(unit.position.z + unit.velocity.z * dt, -bound, bound) - unit.position.z
        if (!unit.mounted) this.usageStats.footCombatDist += Math.hypot(dx, dz)
        else if (unit.charging) this.usageStats.mountedCombatDist += Math.hypot(dx, dz)
      }
      unit.position.x += unit.velocity.x * dt
      unit.position.z += unit.velocity.z * dt
      unit.velocity.multiplyScalar(Math.exp(-12 * dt))
      unit.gait += Math.hypot(unit.velocity.x, unit.velocity.z) * dt
    }
    this.refreshSpatialGrid()
    // 枪尖先于马身接敌，只取正前方最近的对手，一次命中后同时锁住普通冲撞。
    for (const rider of this.units) {
      rider.couchedLance = rider.hp > 0 && rider.mounted && rider.weapon === 'spear' && rider.couchedCooldown <= 0
        && rider.speed >= rider.maxSpeed * 0.72 && !rider.blocking && rider.attackTime <= 0 && rider.dodgeTime <= 0
        && rider.stagger <= 0 && (rider.isHero || rider.charging)
      if (!rider.couchedLance) continue
      const sin = Math.sin(rider.facing), cos = Math.cos(rider.facing)
      const count = this.grid.queryRadius(rider.position.x, rider.position.z, 3.4, this.candidates)
      let victim: CombatUnit | undefined
      let nearest = 3.4
      for (let i = 0; i < count; i++) {
        const target = this.units[this.candidates[i]!]!
        if (target.combatSide === rider.combatSide || target.hp <= 0 || target.invincible > 0) continue
        const dx = target.position.x - rider.position.x, dz = target.position.z - rider.position.z
        const forward = dx * sin + dz * cos
        if (forward <= 0 || forward > nearest || Math.abs(dx * cos - dz * sin) > (target.mounted ? 1.05 : 0.8)) continue
        nearest = forward
        victim = target
      }
      if (!victim) continue
      const amount = this.calculateDamage(rider, victim, 1, 1, 3.2 + rider.speed / rider.maxSpeed * 0.85, 0.72)
      this.damage(rider, victim, amount, true, true)
      this.knockback(rider, victim, 8)
      rider.couchedLance = false
      rider.couchedCooldown = 3.5
      rider.chargeContactCooldown = 0.65
      if (rider.isHero || victim.isHero) {
        this.camera.triggerShake(0.42, 0.28)
        this.announce('架枪冲刺 · 破甲重创！')
      }
    }
    for (let first = 0; first < this.units.length; first++) {
      const a = this.units[first]!
      if (a.hp <= 0) continue
      const nearbyCount = this.grid.queryRadius(a.position.x, a.position.z, 1.6, this.candidates)
      for (let candidate = 0; candidate < nearbyCount; candidate++) {
        const second = this.candidates[candidate]!
        if (second <= first) continue
        const b = this.units[second]!
        if (b.hp <= 0) continue
        let dx = b.position.x - a.position.x
        let dz = b.position.z - a.position.z
        let distance = Math.hypot(dx, dz)
        const radius = (a.mounted ? 0.8 : 0.4) + (b.mounted ? 0.8 : 0.4)
        if (distance >= radius) continue
        // 冲锋伤害先于分离判定，策马突围时跳过身体阻挡。
        if (a.combatSide !== b.combatSide) {
          if (a.charging && !a.couchedLance && !b.mounted && a.chargeContactCooldown <= 0) {
            this.damage(a, b, this.calculateDamage(a, b, 1, 1, 1.45, 0, false), true, true, 'charge')
            a.chargeContactCooldown = 0.32
          }
          if (b.charging && !b.couchedLance && !a.mounted && b.chargeContactCooldown <= 0) {
            this.damage(b, a, this.calculateDamage(b, a, 1, 1, 1.45, 0, false), true, true, 'charge')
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
    // 所有位移、垫步和推挤之后执行硬钳制，攻守城模式下同时约束城墙与中门通道。
    const hasSiegeWall = this.battleType === 'siege_attack' || this.battleType === 'siege_defense'
    // 任一攻方单位接近中门即可掩护冲车；远射编队停在射程内时仍有后续器械支援。
    if (this.gateHp > 0) {
      this.ramTimer -= dt
      const attackingSide = this.battleType === 'siege_attack' ? 'ally' : 'enemy'
      if (this.ramTimer <= 0 && (this.time >= 6 || this.units.some(unit => unit.team === attackingSide && unit.hp > 0
        && Math.abs(unit.position.x) < 10 && Math.abs(unit.position.z) < 5))) {
        this.gateHp = Math.max(0, this.gateHp - this.ramDamage)
        this.ramTimer = 1.6
        this.announce(this.gateHp > 0 ? `冲车撞门 · 剩余门防 ${Math.ceil(this.gateHp)}` : '城门已破 · 争夺门楼')
      }
    }
    for (const unit of this.units) {
      if (unit.hp <= 0 || unit.withdrawn) continue
      // 演武场为圆形，击退、闪避、挤压都不得穿过护栏。
      if (this.battleType === 'tournament') {
        const radius = Math.hypot(unit.position.x, unit.position.z)
        if (radius > ARENA_RADIUS) unit.position.multiplyScalar(ARENA_RADIUS / radius)
      }
      if (this.gateHp > 0 && Math.abs(unit.position.x) <= 8.2 && Math.abs(unit.position.z) < 2.2) {
        unit.position.z = unit.team === 'ally' ? 2.2 : -2.2
      } else if (hasSiegeWall && Math.abs(unit.position.x) > 8.2 && Math.abs(unit.position.z) < 2.2) {
        unit.position.z = unit.position.z >= 0 ? 2.2 : -2.2
        if (!unit.isHero) {
          unit.position.x -= Math.sign(unit.position.x) * Math.min(0.45, Math.abs(unit.position.x) - 7.8) * dt * 6
        }
      }
      const bound = this.battleType === 'hideout' ? 24 : 78
      unit.position.x = THREE.MathUtils.clamp(unit.position.x, -bound, bound)
      unit.position.z = THREE.MathUtils.clamp(unit.position.z, -bound, bound)
      unit.position.y = 0
      // 撤离者到达任意边界即离场，不扣作战损或继续阻塞胜负判断。
      if (
        unit.command === 'RETREAT'
        && !unit.isHero
        && (this.battleType === 'tournament' ? unit.position.length() >= ARENA_RADIUS - 0.1 : Math.abs(unit.position.x) >= bound - 1 || Math.abs(unit.position.z) >= bound - 1)
      ) {
        unit.withdrawn = true
        unit.routed = true
        unit.hp = 0
        unit.hitPending = false
        unit.blocking = false
        unit.velocity.set(0, 0, 0)
        unit.rig.root.visible = false
        this.unitAI.invalidate(unit.id)
        if (unit.companionId !== undefined) continue
        const withdrawn = unit.team === 'ally' ? this.playerWithdrawnByTroop : this.enemyWithdrawnByTroop
        withdrawn[unit.troopId] = (withdrawn[unit.troopId] ?? 0) + 1
      }
    }
    // 推挤与撤离落定后统一刷新，箭矢和下一帧索敌都读取最终坐标。
    this.refreshSpatialGrid()
  }

  // 移除过期播报，长时间没有击杀时终止当前连斩。
  private expireKillFeed(): void {
    for (let index = this.killFeed.length - 1; index >= 0; index--) {
      if (this.time - this.killFeed[index]!.timestamp > 2) this.killFeed.splice(index, 1)
    }
    if (this.time - this.lastHeroKillTime > 5) this.heroStreak = 0
  }

  // 两边各自按间隔从底线复用阵亡槽位，保持场上活动单位不超过五十人。

  private advanceReinforcements(dt: number): void {
    if (this.playerReserve.length > 0) {
      this.playerReinforcementTimer -= dt
      if (this.playerReinforcementTimer <= 0) {
        let slot: CombatUnit | undefined
        for (const unit of this.units) {
          if (unit.team === 'ally' && !unit.isHero && unit.companionId === undefined && !unit.withdrawn && unit.hp <= 0) {
            slot = unit
            break
          }
        }
        if (slot) {
          this.spawnReinforcement(slot, this.playerReserve.shift()!)
          this.playerReinforcementTimer = 2.5
        }
      }
    }
    // 最后一名守卫倒地才释放头目槽，避免敌军短暂归零被误判为胜利。
    const chief = this.battleType === 'hideout' && this.enemyReserve.length === 1
    if (this.enemyReserve.length > 0 && (!chief || this.enemyAlive === 0)) {
      this.enemyReinforcementTimer -= dt
      if (this.enemyReinforcementTimer <= 0) {
        let slot: CombatUnit | undefined
        for (const unit of this.units) {
          if (unit.team === 'enemy' && !unit.withdrawn && unit.hp <= 0) {
            slot = unit
            break
          }
        }
        if (slot) {
          this.spawnReinforcement(slot, this.enemyReserve.shift()!)
          if (chief) {
            this.deployBanditChief(slot)
            this.campAlerted = true
            this.enemyMorale = 100
            this.refreshSpatialGrid()
            this.announce('匪首现身 · 击败头目')
          }
          this.enemyReinforcementTimer = 2.5
        }
      }
    }
    this.playerReinforcements = this.playerReserve.length
    this.enemyReinforcements = this.enemyReserve.length
  }

  // 将援军兵种属性灌入阵亡槽位，并安排在所属战线后方入场。

  private spawnReinforcement(unit: CombatUnit, troopId: string): void {
    this.unitAI.invalidate(unit.id)
    this.vfx.restoreFlash(unit)
    for (const arrow of this.vfx.arrows) {
      if (arrow.active && arrow.owner === unit.id) this.vfx.recycleArrow(arrow)
    }
    if (this.lockedTarget === unit) {
      this.lockedTarget = null
      this.lockScreen.visible = false
    }
    const troop = troopById.get(troopId) ?? troopById.get('militia')!
    const accentColor = unit.team === 'enemy' ? '#71809A' : undefined
    const hideout = this.battleType === 'hideout'
    const mounted = !hideout && troop.mounted
    const needsHorse = mounted || troop.squadType === 'cavalry'
    const rigMatches =
      unit.squadType === troop.squadType
      && unit.tier === troop.tier
      && unit.weapon === troop.weapon
      && unit.hasShield === troop.hasShield
      && unit.mounted === mounted
      && unit.accentColor === accentColor
      && Boolean(unit.rig.horse) === needsHorse
    if (!rigMatches) {
      const spec: UnitVisualSpec = {
        faction: unit.team === 'enemy' ? 'enemy' : 'player',
        squadType: troop.squadType,
        weapon: troop.weapon,
        hasShield: troop.hasShield,
        mounted,
        isHero: false,
        tier: troop.tier,
        ...(accentColor ? { accentColor } : {}),
      }
      const rig = createLod0Unit(spec, unit.rig.root.userData.outlinesVisible !== false)
      rig.root.position.copy(unit.position)
      unit.rig.root.removeFromParent()
      unit.rig = rig
    }
    unit.troopId = troop.id
    unit.troopName = troop.name
    unit.squadType = troop.squadType
    unit.tier = troop.tier
    unit.weapon = troop.weapon
    unit.mounted = mounted
    unit.hasShield = troop.hasShield
    unit.armor = troop.armor + (unit.team === 'ally' ? this.skillModifiers.allyArmorBonus ?? 0 : 0)
    unit.weaponBaseAtk = troop.attack
    unit.primaryWeaponBaseAtk = troop.attack
    unit.bowWeaponBaseAtk = troop.attack
    unit.primaryWeapon = troop.weapon
    unit.hasBow = troop.weapon === 'bow'
    unit.canMount = mounted
    unit.freeWeaponSwap = false
    if (accentColor) unit.accentColor = accentColor
    else delete unit.accentColor
    unit.attackRange = troop.attackRange
    unit.attackCooldownBase = troop.attackCooldown
    unit.maxSpeed = unit.moveSpeedBase = hideout ? Math.min(5, troop.moveSpeed) : troop.moveSpeed
    unit.powerScore = troop.powerScore
    unit.antiCavalry = troop.antiCavalry ?? false
    unit.armorPierce = troop.armorPierce ?? 0
    unit.maxHp = troop.maxHp
    unit.hp = troop.maxHp
    unit.position.set((unit.id % 10 - 4.5) * 1.5, 0, hideout ? -18 : unit.team === 'ally' ? 70 : -70)
    unit.spawn.copy(unit.position)
    unit.velocity.set(0, 0, 0)
    unit.facing = unit.team === 'ally' ? Math.PI : 0
    unit.cooldown = 1
    unit.speed = 0
    unit.stamina = unit.morale = 100
    unit.rage = unit.combo = unit.comboWindow = unit.bowCharge = unit.buffTime = unit.gait = 0
    unit.stagger = unit.invincible = unit.attackTime = unit.attackDuration = unit.windup = 0
    unit.dodgeTime = unit.dodgeX = unit.dodgeZ = unit.chargeContactCooldown = 0
    unit.respawnTime = unit.reinforcementTime = 0
    unit.blockAt = -Infinity
    unit.attackKind = 'light'
    unit.blocking = unit.charging = unit.hitPending = false
    unit.routed = false
    unit.withdrawn = false
    unit.aiState = 'ADVANCE'
    unit.offscreenAccum = 0
    unit.inFrustum = false
    unit.lod = 2
    unit.flashTime = 0
    unit.isHero = unit.isGeneral = false
    unit.rig.root.visible = false
    this.resetLoadout(unit)
    unit.command = unit.team === 'ally' ? this.unitAI.getGroupMoveOrder(unit.groupId) : 'CHARGE'
    this.unitAI.prepareFormations(this.units)
    if (unit.team === 'ally') {
      this.playerDeployedByTroop[troop.id] = (this.playerDeployedByTroop[troop.id] ?? 0) + 1
    }
    this.grid.insert(unit.id, unit.position.x, unit.position.z)
  }

  // 双方兵力与援军归零时生成自动结算。

  private updateBattleState(): void {
    if (this.battleEnded) return
    let playerCanReinforce = false
    let enemyCanReinforce = false
    for (const unit of this.units) {
      if (unit.isHero || unit.companionId !== undefined || unit.withdrawn) continue
      if (unit.team === 'ally') playerCanReinforce = true
      else enemyCanReinforce = true
    }
    // 撤离的队列不再返场；没有可复用槽位时，候补不阻塞胜负结算。
    const playerRemaining = this.playerAlive + (playerCanReinforce ? this.playerReserve.length : 0)
    const enemyRemaining = this.enemyAlive + (enemyCanReinforce ? this.enemyReserve.length : 0)
    if (playerRemaining > 0 && enemyRemaining > 0) return
    this.battleEnded = true
    this.result = this.createResult(playerRemaining > 0, 'none')
    this.announce(playerRemaining > 0 ? this.battleType === 'hideout' ? '匪巢肃清 · 大获全胜' : '战局已定 · 我军获胜' : '战局已定 · 敌军获胜')
  }

  // 只传入结算所需快照，避免结算逻辑反向修改战斗运行体。
  private createResult(victory: boolean, projection: SettlementProjection): BattleOutcome {
    return settleBattle({
      tournament: this.battleType === 'tournament',
      skillModifiers: this.skillModifiers,
      usageStats: this.usageStats,
      enemyLordId: this.enemyLordId,
      units: this.units,
      playerReserve: this.playerReserve,
      enemyReserve: this.enemyReserve,
      playerCasualties: this.playerCasualtyTotals,
      enemyCasualties: this.enemyCasualtyTotals,
      playerWithdrawn: this.playerWithdrawnByTroop,
      enemyWithdrawn: this.enemyWithdrawnByTroop,
      playerDeployed: this.playerDeployedByTroop,
      heroLeadership: this.heroLeadership,
      highestHeroStreak: this.highestHeroStreak,
      time: this.time,
      killFeed: this.killFeed,
    }, victory, projection)
  }

  private respawn(unit: CombatUnit): void {
    this.unitAI.invalidate(unit.id)
    this.vfx.restoreFlash(unit)
    unit.hp = unit.maxHp
    unit.position.copy(unit.spawn)
    unit.velocity.set(0, 0, 0)
    unit.stagger = unit.attackTime = unit.attackDuration = unit.windup = unit.speed = 0
    unit.dodgeTime = unit.dodgeX = unit.dodgeZ = unit.buffTime = unit.bowCharge = 0
    unit.rage = unit.combo = unit.comboWindow = unit.gait = unit.chargeContactCooldown = 0
    unit.respawnTime = unit.reinforcementTime = unit.offscreenAccum = 0
    unit.cooldown = 1 + unit.id * 0.06
    unit.invincible = 0.8
    unit.stamina = 100
    unit.morale = 100
    unit.facing = unit.team === 'ally' ? Math.PI : 0
    unit.blockAt = -Infinity
    this.resetLoadout(unit)
    unit.routed = unit.withdrawn = false
    unit.blocking = unit.charging = unit.hitPending = false
    unit.command = 'FOLLOW'
    unit.aiState = 'ADVANCE'
    unit.inFrustum = false
    unit.lod = 2
    unit.rig.root.visible = false
    this.grid.insert(unit.id, unit.position.x, unit.position.z)
  }

  respawnTrainingEnemies(): void {
    for (const unit of this.units) if (unit.team === 'enemy') this.respawn(unit)
    this.clearCounts(this.enemyCasualtyTotals)
    this.clearCounts(this.enemyWithdrawnByTroop)
    this.enemyMorale = 100
    this.battleEnded = false
    this.result = null
    this.killFeed.length = 0
    for (const arrow of this.vfx.arrows) this.vfx.recycleArrow(arrow)
    this.cancelAim()
  }
}
