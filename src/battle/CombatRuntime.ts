import * as THREE from 'three'
import { setUnitMounted, setUnitWeapon, type Lod0UnitRig, type UnitVisualSpec } from '../engine/ProceduralModels'
import { audioSynth } from '../engine/AudioSynth'
import type { CommandState, SquadType } from '../types/game'
import type { BattleKillFeedItem } from '../types/battle'
import { BattleVFX } from './BattleVFX'
import { BattleCamera } from './BattleCamera'
import { SpatialGrid } from './SpatialGrid'
import { UnitAI } from './UnitAI'
import { angleDelta, balance, createSkirmish50v50Config, troopById, type BattleLaunchConfig, type BattleScenarioType } from './CombatConfig'
import type { AttackDirection, BattleGroupId, CombatUnit, FireOrder, FormationOrder, MoveOrder, OrderPosition, TacticalGroupSnapshot, WeaponSlots } from './CombatTypes'
import type { BattleOutcome } from './CombatSettlement'

// 统一管理战场槽位、编制计数和对外共享状态。
export class CombatRuntime {
  readonly units: CombatUnit[] = []
  readonly killFeed: BattleKillFeedItem[] = []
  readonly grid = new SpatialGrid(4, 80, 256)
  readonly unitAI = new UnitAI()
  hero!: CombatUnit
  time = 0
  timeScale: 1 | 3 = 1
  playerMorale = 100
  enemyMorale = 100
  playerReinforcements = 0
  enemyReinforcements = 0
  heroDown = false
  heroStreak = 0
  highestHeroStreak = 0
  battleEnded = false
  battleType: BattleScenarioType = 'field'
  result: BattleOutcome | null = null
  protected enemyLordId: string | null = null
  protected nextAttackDir?: AttackDirection
  protected nextBlockDir?: AttackDirection
  // 主动架枪仅短时维持向前策马，碰撞与重整仍沿用速度判定。
  protected lanceSprint = 0
  announcement = ''
  announcementTime = 0
  hitstop = 0
  aiming = false
  lockedTarget: CombatUnit | null = null
  readonly lockScreen = { x: 0, y: 0, visible: false }
  protected wallTime = 0
  protected lightBuffer = 0
  protected heavyBuffer = 0
  protected width = 1
  protected height = 1
  protected heroLeadership = 10
  protected playerUnitCount = 1
  protected readonly playerReserve: string[] = []
  protected readonly enemyReserve: string[] = []
  protected readonly playerCasualtyTotals: Record<string, number> = {}
  protected readonly enemyCasualtyTotals: Record<string, number> = {}
  protected readonly playerDeployedByTroop: Record<string, number> = {}
  protected readonly playerWithdrawnByTroop: Record<string, number> = {}
  protected readonly enemyWithdrawnByTroop: Record<string, number> = {}
  protected readonly candidates = new Array<number>(256)
  protected readonly gridOrigin = new THREE.Vector3()
  protected playerReinforcementTimer = 0
  protected enemyReinforcementTimer = 0
  protected lastHeroKillTime = -Infinity

  constructor(readonly vfx: BattleVFX, readonly camera: BattleCamera) {}

  // 开局只清空计数对象，避免跨战斗串用伤亡或撤离状态。
  protected clearCounts(counts: Record<string, number>): void {
    for (const troopId of Object.keys(counts)) delete counts[troopId]
  }

  // 入场、增援和训练复活共用装备重置，切换武器本身不会修复盾牌或补箭。
  protected resetLoadout(unit: CombatUnit, profile?: BattleLaunchConfig['heroProfile']): void {
    const tournament = this.battleType === 'tournament'
    const troop = troopById.get(unit.troopId) ?? troopById.get('militia')!
    unit.groupId = unit.mounted ? unit.weapon === 'bow' ? 4 : 3 : unit.weapon === 'bow' ? 2 : 1
    unit.attackDir = unit.weapon === 'spear' ? 'down' : 'right'
    unit.blockDir = 'up'
    unit.couchedLance = false
    unit.couchedCooldown = 0
    unit.activeWeaponSlot = unit.weapon === 'bow' ? 3 : unit.weapon === 'spear' ? 2 : 0
    if (unit.isHero) {
      // 克隆外部槽位，防止消耗弹药污染再次入场的战役配置。
      const defaults: WeaponSlots = [
        { weapon: 'dao', name: '骑士单手剑', itemId: 'sword_arming', attack: 28 },
        { weapon: 'shield', name: '骑士鸢盾', itemId: 'shield_kite', attack: 0 },
        { weapon: 'spear', name: '骑士长枪', itemId: 'lance_knight', attack: 34 },
        { weapon: 'bow', name: '复合弓', itemId: 'bow_composite', attack: 25, ammo: 24, maxAmmo: 24 },
      ]
      for (const index of [0, 1, 2, 3] as const) {
        const slot = profile?.weaponSlots?.[index]
        // 战役中显式卸下的槽位保持为空，演武沿用默认武器。
        unit.weaponSlots[index] = slot ? { ...slot } : profile?.weaponSlots ? null : defaults[index]
      }
      const main = unit.weaponSlots[unit.activeWeaponSlot] ?? defaults[unit.activeWeaponSlot]!
      if (tournament || profile && !profile.weaponSlots) main.attack = unit.weaponBaseAtk
      if (profile?.hasBow && !profile.weaponSlots && profile.bowWeaponBonusAtk) unit.weaponSlots[3]!.attack = profile.bowWeaponBonusAtk
      unit.weaponBaseAtk = main.attack
      unit.hasBow = !!unit.weaponSlots[3]
      unit.antiCavalry = false
      unit.squadType = unit.mounted ? 'cavalry' : unit.weapon === 'bow' ? 'archer' : 'infantry'
    }
    unit.maxAmmo = unit.isHero ? unit.weaponSlots[3]?.maxAmmo ?? 0 : unit.weapon === 'bow' ? 24 : 0
    unit.ammo = Math.max(0, Math.min(unit.maxAmmo, unit.weaponSlots[3]?.ammo ?? unit.maxAmmo))
    unit.maxShieldHp = unit.isHero ? profile?.shieldHp ?? 280 : troop.hasShield ? 120 + (unit.tier - 1) * 40 : 0
    unit.shieldHp = unit.maxShieldHp
    unit.shieldBroken = false
    unit.hasShield = unit.shieldHp > 0 && (unit.isHero || tournament ? unit.weapon === 'dao' : unit.weapon !== 'bow')
    setUnitWeapon(unit.rig, unit.weapon, unit.hasShield)
    setUnitMounted(unit.rig, unit.mounted)
  }

  // 运行体只在入场时分配，位置、速度、重生点在后续帧里原地复用。

  addUnit(rig: Lod0UnitRig, spec: UnitVisualSpec, x: number, z: number, troopId = spec.isHero ? 'heavy_cav' : 'militia'): CombatUnit {
    const troop = troopById.get(troopId) ?? troopById.get('militia')!
    const maxHp = spec.isHero ? 520 : troop.maxHp
    const unit: CombatUnit = {
      id: this.units.length, faction: spec.faction === 'enemy' ? 'enemy' : 'player',
      combatSide: spec.faction === 'enemy' ? 1 : 0, groupId: 1, slotX: x, slotZ: z, slotFacing: 0,
      troopId, troopName: spec.isHero ? '先锋将领' : troop.name, squadType: troop.squadType,
      tier: troop.tier, inFrustum: false, lod: 2, aiState: spec.isHero ? 'IDLE' : 'ADVANCE',
      command: 'FOLLOW', offscreenAccum: 0, antiCavalry: troop.antiCavalry ?? false,
      armorPierce: troop.armorPierce ?? 0, attackRange: troop.attackRange,
      attackCooldownBase: troop.attackCooldown, moveSpeedBase: troop.moveSpeed,
      powerScore: troop.powerScore, isGeneral: spec.faction === 'enemy' && spec.isHero, routed: false,
      withdrawn: false,
      rig, position: rig.root.position, velocity: new THREE.Vector3(),
      spawn: new THREE.Vector3(x, 0, z), facing: spec.faction === 'enemy' ? 0 : Math.PI,
      hp: maxHp, maxHp, stamina: 100, rage: 0, weapon: troop.weapon,
      weaponSlots: [null, null, null, null], activeWeaponSlot: 0, ammo: 0, maxAmmo: 0,
      primaryWeapon: troop.weapon, hasBow: true, canMount: true, freeWeaponSwap: true,
      primaryWeaponBaseAtk: troop.attack, bowWeaponBaseAtk: troop.attack,
      ...(spec.accentColor ? { accentColor: spec.accentColor } : {}),
      mounted: troop.mounted, hasShield: troop.hasShield, armor: troop.armor,
      shieldHp: 0, maxShieldHp: 0, shieldBroken: false, attackDir: 'right', blockDir: 'up',
      couchedLance: false, couchedCooldown: 0,
      weaponBaseAtk: troop.attack, might: spec.isHero ? 30 : 8,
      stagger: 0, invincible: 0, blocking: false, blockAt: -Infinity,
      cooldown: spec.isHero ? 0 : 0.6 + this.units.length * 0.15,
      combo: 0, comboWindow: 0, attackTime: 0, attackDuration: 0, windup: 0,
      attackKind: 'light', hitPending: false, respawnTime: 0,
      flashTime: 0, speed: 0, maxSpeed: troop.moveSpeed,
      charging: false, chargeContactCooldown: 0, dodgeTime: 0, dodgeX: 0, dodgeZ: 0,
      bowCharge: 0, buffTime: 0, morale: 60, gait: 0,
      isHero: spec.isHero, team: spec.faction === 'enemy' ? 'enemy' : 'ally',
      reinforcementTime: 0,
    }
    unit.position.set(x, 0, z)
    unit.weapon = spec.weapon
    unit.mounted = spec.mounted
    this.resetLoadout(unit)
    rig.root.rotation.y = unit.facing
    this.units.push(unit)
    if (spec.isHero) this.hero = unit
    this.grid.insert(unit.id, x, z)
    return unit
  }

  // 英雄固定占零号槽；友军士兵最多四十九名，其余保留为援军。

  startBattle(config: BattleLaunchConfig = createSkirmish50v50Config()): void {
    this.battleType = config.battleType ?? 'field'
    const tournament = this.battleType === 'tournament'
    this.enemyLordId = tournament ? null : config.enemyLordId ?? null
    this.nextAttackDir = this.nextBlockDir = undefined
    this.lanceSprint = 0
    this.playerReserve.length = 0
    this.enemyReserve.length = 0
    for (const troopId of Object.keys(this.playerCasualtyTotals)) delete this.playerCasualtyTotals[troopId]
    for (const troopId of Object.keys(this.enemyCasualtyTotals)) delete this.enemyCasualtyTotals[troopId]
    this.clearCounts(this.playerDeployedByTroop)
    this.clearCounts(this.playerWithdrawnByTroop)
    this.clearCounts(this.enemyWithdrawnByTroop)
    const playerRoster = config.playerTroops
    const enemyRoster = config.enemyTroops.length ? config.enemyTroops : ['militia']
    for (let index = 49; index < playerRoster.length; index++) this.playerReserve.push(playerRoster[index]!)
    for (let index = 50; index < enemyRoster.length; index++) this.enemyReserve.push(enemyRoster[index]!)
    this.playerUnitCount = 1 + Math.min(49, playerRoster.length)
    this.unitAI.reset()
    this.timeScale = 1

    for (const unit of this.units) {
      const enemy = unit.id >= this.playerUnitCount
      const isHero = unit.id === 0
      const roster = enemy ? enemyRoster : playerRoster
      const rosterIndex = enemy ? unit.id - this.playerUnitCount : unit.id - 1
      const troopId = isHero ? tournament ? enemyRoster[0]! : 'heavy_cav' : roster[rosterIndex] ?? 'militia'
      const troop = troopById.get(troopId) ?? troopById.get('militia')!
      unit.faction = enemy ? 'enemy' : 'player'
      unit.team = enemy ? 'enemy' : 'ally'
      unit.combatSide = tournament && (config.tournamentRound ?? 1) === 1 ? unit.id : enemy ? 1 : 0
      unit.isHero = isHero
      unit.isGeneral = !tournament && enemy && unit.id === this.playerUnitCount
      unit.troopId = troop.id
      unit.troopName = unit.isHero ? '先锋将领' : unit.isGeneral ? '敌方主将' : troop.name
      unit.squadType = troop.squadType
      unit.tier = troop.tier
      const heroProfile = unit.isHero && !tournament ? config.heroProfile : undefined
      unit.weapon = heroProfile?.weapon ?? troop.weapon
      unit.primaryWeapon = heroProfile?.weapon ?? unit.weapon
      unit.hasBow = heroProfile ? heroProfile.hasBow : unit.isHero || troop.weapon === 'bow'
      unit.canMount = heroProfile ? heroProfile.hasHorse : (unit.isHero && !tournament) || troop.mounted
      unit.freeWeaponSwap = !heroProfile
      unit.primaryWeaponBaseAtk = heroProfile?.weaponBonusAtk ?? troop.attack
      unit.bowWeaponBaseAtk = heroProfile?.bowWeaponBonusAtk ?? heroProfile?.weaponBonusAtk ?? troop.attack
      unit.mounted = heroProfile ? heroProfile.hasHorse : troop.mounted
      unit.hasShield = heroProfile ? false : troop.hasShield
      unit.armor = heroProfile?.armorBonus ?? troop.armor
      unit.weaponBaseAtk = heroProfile?.weaponBonusAtk ?? troop.attack
      if (enemy) unit.accentColor = '#71809A'
      else if (heroProfile?.accentColor) unit.accentColor = heroProfile.accentColor
      else delete unit.accentColor
      unit.attackRange = troop.attackRange
      unit.attackCooldownBase = troop.attackCooldown
      unit.moveSpeedBase = troop.moveSpeed
      unit.maxSpeed = unit.isHero ? unit.mounted ? 12 : 5 : troop.moveSpeed
      unit.powerScore = troop.powerScore
      unit.antiCavalry = troop.antiCavalry ?? false
      unit.armorPierce = troop.armorPierce ?? 0
      unit.maxHp = heroProfile?.maxHp ?? (unit.isHero && !tournament ? 520 : troop.maxHp)
      unit.hp = heroProfile ? THREE.MathUtils.clamp(heroProfile.hp, 0, unit.maxHp) : unit.maxHp
      unit.might = heroProfile?.might ?? (unit.isHero && !tournament ? 30 : 8)
      unit.morale = 100
      this.vfx.restoreFlash(unit)
      unit.flashTime = 0
      unit.stamina = 100
      unit.rage = 0
      unit.combo = 0
      unit.comboWindow = 0
      unit.bowCharge = 0
      unit.buffTime = 0
      unit.gait = 0
      unit.position.copy(unit.spawn)
      unit.facing = enemy ? 0 : Math.PI
      unit.rig.root.rotation.y = unit.facing
      unit.velocity.set(0, 0, 0)
      unit.speed = 0
      unit.cooldown = unit.isHero ? 0 : 0.6 + unit.id * 0.015
      unit.attackDuration = unit.windup = unit.respawnTime = 0
      unit.attackTime = unit.stagger = unit.invincible = unit.dodgeTime = 0
      unit.dodgeX = unit.dodgeZ = 0
      unit.attackKind = 'light'
      unit.blockAt = -Infinity
      unit.chargeContactCooldown = 0
      unit.hitPending = false
      unit.routed = false
      unit.withdrawn = false
      unit.command = enemy || tournament ? 'CHARGE' : 'FOLLOW'
      unit.aiState = 'ADVANCE'
      unit.inFrustum = false
      unit.lod = 2
      unit.offscreenAccum = 0
      unit.reinforcementTime = 0
      unit.blocking = false
      unit.charging = false
      unit.rig.root.visible = false
      this.resetLoadout(unit, heroProfile)
      if (!enemy && !isHero) {
        this.playerDeployedByTroop[troop.id] = (this.playerDeployedByTroop[troop.id] ?? 0) + 1
      }
    }
    this.hero = this.units[0]!
    if (tournament) this.issueGroupMoveOrder(0, 'CHARGE')
    this.unitAI.prepareFormations(this.units)
    this.heroLeadership = Math.max(0, config.heroLeadership ?? 10)
    audioSynth.playHorn()
    this.playerMorale = Math.max(0, config.playerMorale ?? 100)
    this.enemyMorale = 100
    this.playerReinforcements = this.playerReserve.length
    this.enemyReinforcements = this.enemyReserve.length
    this.playerReinforcementTimer = 0
    this.enemyReinforcementTimer = 0
    this.heroDown = this.hero.hp <= 0
    this.heroStreak = 0
    this.highestHeroStreak = 0
    this.lastHeroKillTime = -Infinity
    this.battleEnded = false
    this.result = null
    this.time = 0
    this.hitstop = this.lightBuffer = this.heavyBuffer = 0
    this.announcement = ''
    this.announcementTime = 0
    this.cancelAim()
    for (const arrow of this.vfx.arrows) this.vfx.recycleArrow(arrow)
    this.killFeed.length = 0
    this.grid.clear()
    for (const unit of this.units) this.grid.insert(unit.id, unit.position.x, unit.position.z)
  }

  setSquadCommand(squad: SquadType, command: CommandState): void {
    // 旧三兵种接口中的骑兵同时包含骑射手。
    this.issueGroupMoveOrder(squad === 'infantry' ? 1 : squad === 'archer' ? 2 : 3, command)
    if (squad === 'cavalry') this.issueGroupMoveOrder(4, command)
  }

  getSquadCommand(squad: SquadType): CommandState {
    return this.unitAI.getSquadCommand(squad)
  }

  // 军令立即生效，停火也取消尚未离弦的射击。
  issueGroupMoveOrder(groupId: BattleGroupId, order: MoveOrder, targetPos?: OrderPosition): void {
    this.unitAI.issueGroupMoveOrder(groupId, order, targetPos ?? this.hero.position, this.hero.facing)
    for (const unit of this.units) {
      if (unit.isHero || unit.team !== 'ally' || unit.withdrawn || (groupId && groupId !== unit.groupId)) continue
      unit.command = order
      unit.routed = order === 'RETREAT'
      if (unit.routed) unit.hitPending = false
    }
    this.unitAI.prepareFormations(this.units)
  }

  setGroupHoldPosition(groupId: BattleGroupId, x: number, z: number, facing: number): void {
    this.issueGroupMoveOrder(groupId, 'HOLD', { x, z, facing })
  }

  issueGroupFormationOrder(groupId: BattleGroupId, formation: FormationOrder): void {
    this.unitAI.issueGroupFormationOrder(groupId, formation)
    this.unitAI.prepareFormations(this.units)
  }

  issueGroupFireOrder(groupId: BattleGroupId, fireOrder: FireOrder): void {
    this.unitAI.issueGroupFireOrder(groupId, fireOrder)
    if (fireOrder !== 'HOLD_FIRE') return
    for (const unit of this.units) {
      if (unit.team !== 'ally' || unit.isHero || (groupId && groupId !== unit.groupId) || unit.attackKind !== 'shot') continue
      unit.hitPending = false
      unit.attackTime = 0
    }
  }

  getTacticalGroupsSnapshot(): TacticalGroupSnapshot[] {
    return this.unitAI.getTacticalGroupsSnapshot(this.units)
  }

  get playerAlive(): number {
    let count = 0
    for (const unit of this.units) if (unit.team === 'ally' && unit.hp > 0 && !unit.withdrawn) count++
    return count
  }

  get enemyAlive(): number {
    let count = 0
    for (const unit of this.units) if (unit.team === 'enemy' && unit.hp > 0 && !unit.withdrawn) count++
    return count
  }

  // 战场播报由真实时间淡出，不受战斗倍速影响。

  announce(text: string): void {
    this.announcement = text
    this.announcementTime = 1.5
  }

  // 战斗公式保持各因子显式可查；护甲在全部增伤之后扣除。

  calculateDamage(attacker: CombatUnit, target: CombatUnit, moveMult: number, counterMult = 1, chargeBonus = 1, pierce = 0): number {
    // 骑兵楔阵的冲锋、马身碰撞和架枪统一在扣甲前加成一次。
    if (chargeBonus > 1 && attacker.mounted && this.unitAI.formationOf(attacker) === 'SKEIN') chargeBonus *= 1.2
    const rawDamage = (attacker.weaponBaseAtk + attacker.might * balance.combat.mightMultiplier) * moveMult * counterMult * chargeBonus
    return this.applyDamageCounters(attacker, target, rawDamage, pierce)
  }

  // 兵种克制先作用于原始伤害，再按穿甲比例扣除有效护甲。

  protected applyDamageCounters(attacker: CombatUnit, target: CombatUnit, rawDamage: number, pierce = 0, arrowFacing?: number): number {
    const ranged = arrowFacing !== undefined
    let multiplier = 1
    if (!ranged && (attacker.weapon === 'spear' || attacker.antiCavalry) && target.mounted) {
      multiplier *= balance.counters.antiCavalryMultiplier
      target.speed *= 0.25
      target.charging = target.couchedLance = false
    }
    if (attacker.mounted && !ranged && target.weapon === 'bow') {
      multiplier *= balance.counters.cavalryVsRangedMultiplier
    }
    // 箭矢以离弦时的攻击类别结算，途中切换长枪不会触发反骑。
    if (ranged) {
      if (!target.hasShield) multiplier *= balance.counters.rangedVsUnshieldedMultiplier
      else if (Math.abs(angleDelta(arrowFacing, target.facing)) < Math.PI * 0.48) multiplier *= balance.counters.rangedVsShieldFrontMultiplier
    }
    const effectiveArmor = target.armor * balance.combat.armorReduction * Math.max(0, 1 - attacker.armorPierce - pierce)
    return Math.max(1, rawDamage * multiplier - effectiveArmor)
  }

  // 标记被视锥剔除的非主角后，AI 以配置频率推进；查询缓冲也按场上上限复用。

  setUnitVisibility(unitId: number, inFrustum: boolean): void {
    const unit = this.units[unitId]
    if (!unit || unit.isHero) return
    unit.inFrustum = inFrustum
  }

  protected refreshSpatialGrid(): void {
    this.grid.clear()
    for (const unit of this.units) {
      if (unit.hp > 0) this.grid.insert(unit.id, unit.position.x, unit.position.z)
    }
  }

  // 结束拉弓时恢复镜头并清除辅助瞄准状态。
  cancelAim(): void {
    this.aiming = false
    this.hero.bowCharge = 0
    this.lockedTarget = null
    this.lockScreen.visible = false
    this.camera.setAimZoom(false)
  }

}
