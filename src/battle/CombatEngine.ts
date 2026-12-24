import * as THREE from 'three'
import balanceData from '../config/balance.json'
import troopsData from '../config/troops.json'
import type { Lod0UnitRig, UnitVisualSpec } from '../engine/ProceduralModels'
import { setUnitMounted, setUnitWeapon } from '../engine/ProceduralModels'
import { audioSynth } from '../engine/AudioSynth'
import type { InputSnapshot } from '../engine/InputManager'
import type { CommandState, SquadType, WeaponType } from '../types/game'
import type { BattleKillFeedItem, BattleResultSummary, BalanceConfig, LodLevel, TroopConfig } from '../types/battle'
import type { DamageLabel, VFXUnit } from './BattleVFX'
import { BattleVFX } from './BattleVFX'
import { BattleCamera } from './BattleCamera'
import { SpatialGrid } from './SpatialGrid'
import { UnitAI, type AIState } from './UnitAI'

const balance = balanceData as BalanceConfig
const troopList = troopsData as TroopConfig[]
const troopById = new Map(troopList.map((troop) => [troop.id, troop]))

export interface BattleLaunchConfig {
  playerTroops: string[]
  enemyTroops: string[]
  heroLeadership?: number
  heroProfile?: {
    might: number
    leadership: number
    vitality: number
    maxHp: number
    hp: number
    weapon: WeaponType
    hasBow: boolean
    weaponBonusAtk: number
    armorBonus: number
    hasHorse: boolean
    accentColor?: string
    originId?: import('../types/game').HeroOriginId
    bowWeaponBonusAtk?: number
  }
}

// 为两边各准备主将与四十九名混编士兵，超出前五十名的兵种留作增援。
export function createSkirmish50v50Config(): BattleLaunchConfig {
  const roster = ['militia', 'shieldman', 'heavy_inf', 'archer', 'crossbow', 'light_cav', 'heavy_cav']
  const playerTroops = new Array<string>(50)
  const enemyTroops = new Array<string>(50)
  playerTroops[0] = 'heavy_cav'
  enemyTroops[0] = 'heavy_cav'
  for (let index = 1; index < 50; index++) {
    playerTroops[index] = roster[(index - 1) % roster.length]!
    enemyTroops[index] = roster[(index + 2) % roster.length]!
  }
  return { playerTroops, enemyTroops, heroLeadership: 10 }
}

// 按统率计算伤兵转化率，并限制在平衡配置的最高值内。
export function calculateWoundedRatio(heroLeadership: number): number {
  return Math.min(
    balance.casualties.maxWoundedRatio,
    balance.casualties.baseWoundedRatio + heroLeadership * balance.casualties.leadershipSurvivalBonus,
  )
}

export interface CombatUnit extends VFXUnit {
  id: number
  faction: 'player' | 'enemy'
  troopId: string
  troopName: string
  squadType: SquadType
  tier: 1 | 2 | 3
  inFrustum: boolean
  lod: LodLevel
  aiState: AIState
  command: CommandState
  offscreenAccum: number
  antiCavalry: boolean
  armorPierce: number
  attackRange: number
  attackCooldownBase: number
  moveSpeedBase: number
  powerScore: number
  isGeneral: boolean
  routed: boolean
  velocity: THREE.Vector3
  spawn: THREE.Vector3
  facing: number
  maxHp: number
  stamina: number
  rage: number
  weapon: WeaponType
  primaryWeapon: WeaponType
  hasBow: boolean
  canMount: boolean
  freeWeaponSwap: boolean
  primaryWeaponBaseAtk: number
  bowWeaponBaseAtk: number
  accentColor?: string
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
  reinforcementTime: number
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
  result: BattleResultSummary | null = null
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
  private heroLeadership = 10
  private playerUnitCount = 50
  private readonly playerReserve: string[] = []
  private readonly enemyReserve: string[] = []
  private readonly playerCasualtyTotals: Record<string, number> = {}
  private readonly enemyCasualtyTotals: Record<string, number> = {}
  private readonly candidates = new Array<number>(256)
  private readonly gridOrigin = new THREE.Vector3()
  private playerReinforcementTimer = 0
  private enemyReinforcementTimer = 0
  private lastHeroKillTime = -Infinity

  constructor(readonly vfx: BattleVFX, readonly camera: BattleCamera) {}

  // 运行体只在入场时分配，位置、速度、重生点在后续帧里原地复用。
  addUnit(rig: Lod0UnitRig, spec: UnitVisualSpec, x: number, z: number, troopId = spec.isHero ? 'heavy_cav' : 'militia'): CombatUnit {
    const troop = troopById.get(troopId) ?? troopById.get('militia')!
    const maxHp = spec.isHero ? 520 : troop.maxHp
    const unit: CombatUnit = {
      id: this.units.length, faction: spec.faction === 'enemy' ? 'enemy' : 'player',
      troopId, troopName: spec.isHero ? '先锋将领' : troop.name, squadType: troop.squadType,
      tier: troop.tier, inFrustum: false, lod: 2, aiState: spec.isHero ? 'IDLE' : 'ADVANCE',
      command: 'FOLLOW', offscreenAccum: 0, antiCavalry: troop.antiCavalry ?? false,
      armorPierce: troop.armorPierce ?? 0, attackRange: troop.attackRange,
      attackCooldownBase: troop.attackCooldown, moveSpeedBase: troop.moveSpeed,
      powerScore: troop.powerScore, isGeneral: spec.faction === 'enemy' && spec.isHero, routed: false,
      rig, position: rig.root.position, velocity: new THREE.Vector3(),
      spawn: new THREE.Vector3(x, 0, z), facing: spec.faction === 'enemy' ? 0 : Math.PI,
      hp: maxHp, maxHp, stamina: 100, rage: 0, weapon: troop.weapon,
      primaryWeapon: troop.weapon, hasBow: true, canMount: true, freeWeaponSwap: true,
      primaryWeaponBaseAtk: troop.attack, bowWeaponBaseAtk: troop.attack,
      ...(spec.accentColor ? { accentColor: spec.accentColor } : {}),
      mounted: troop.mounted, hasShield: troop.hasShield, armor: troop.armor,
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
    rig.root.rotation.y = unit.facing
    this.units.push(unit)
    if (spec.isHero) this.hero = unit
    this.grid.insert(unit.id, x, z)
    return unit
  }

  // 重置双方实际槽位；超过五十人的编制仍保存在援军队列中。
  startBattle(config: BattleLaunchConfig = createSkirmish50v50Config()): void {
    this.playerReserve.length = 0
    this.enemyReserve.length = 0
    for (const troopId of Object.keys(this.playerCasualtyTotals)) delete this.playerCasualtyTotals[troopId]
    for (const troopId of Object.keys(this.enemyCasualtyTotals)) delete this.enemyCasualtyTotals[troopId]
    const playerRoster = config.playerTroops.length ? config.playerTroops : ['militia']
    const enemyRoster = config.enemyTroops.length ? config.enemyTroops : ['militia']
    for (let index = 50; index < playerRoster.length; index++) this.playerReserve.push(playerRoster[index]!)
    for (let index = 50; index < enemyRoster.length; index++) this.enemyReserve.push(enemyRoster[index]!)
    this.playerUnitCount = Math.min(50, Math.max(1, playerRoster.length))

    for (const unit of this.units) {
      const enemy = unit.id >= this.playerUnitCount
      const roster = enemy ? enemyRoster : playerRoster
      const rosterIndex = enemy ? unit.id - this.playerUnitCount : unit.id
      const troop = troopById.get(roster[rosterIndex] ?? 'militia') ?? troopById.get('militia')!
      unit.faction = enemy ? 'enemy' : 'player'
      unit.team = enemy ? 'enemy' : 'ally'
      unit.isHero = unit.id === 0
      unit.isGeneral = unit.id === this.playerUnitCount
      unit.troopId = troop.id
      unit.troopName = unit.isHero ? '先锋将领' : unit.isGeneral ? '敌方主将' : troop.name
      unit.squadType = troop.squadType
      unit.tier = troop.tier
      const heroProfile = unit.isHero ? config.heroProfile : undefined
      unit.weapon = heroProfile?.weapon ?? (unit.isHero ? unit.weapon : troop.weapon)
      unit.primaryWeapon = heroProfile?.weapon ?? unit.weapon
      unit.hasBow = heroProfile ? heroProfile.hasBow : true
      unit.canMount = heroProfile ? heroProfile.hasHorse : true
      unit.freeWeaponSwap = !heroProfile
      unit.primaryWeaponBaseAtk = heroProfile?.weaponBonusAtk ?? troop.attack
      unit.bowWeaponBaseAtk = heroProfile?.bowWeaponBonusAtk ?? heroProfile?.weaponBonusAtk ?? troop.attack
      unit.mounted = heroProfile ? heroProfile.hasHorse : troop.mounted
      unit.hasShield = heroProfile ? false : troop.hasShield
      unit.armor = heroProfile?.armorBonus ?? troop.armor
      unit.weaponBaseAtk = heroProfile?.weaponBonusAtk ?? (unit.isHero ? unit.weaponBaseAtk : troop.attack)
      if (heroProfile?.accentColor) unit.accentColor = heroProfile.accentColor
      else delete unit.accentColor
      unit.attackRange = troop.attackRange
      unit.attackCooldownBase = troop.attackCooldown
      unit.moveSpeedBase = troop.moveSpeed
      unit.maxSpeed = unit.isHero ? unit.mounted ? 12 : 5 : troop.moveSpeed
      unit.powerScore = troop.powerScore
      unit.antiCavalry = troop.antiCavalry ?? false
      unit.armorPierce = troop.armorPierce ?? 0
      unit.maxHp = heroProfile?.maxHp ?? (unit.isHero ? 520 : troop.maxHp)
      unit.hp = heroProfile ? THREE.MathUtils.clamp(heroProfile.hp, 0, unit.maxHp) : unit.maxHp
      if (heroProfile) unit.might = heroProfile.might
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
      unit.velocity.set(0, 0, 0)
      unit.speed = 0
      unit.cooldown = unit.isHero ? 0 : 0.6 + unit.id * 0.015
      unit.attackTime = unit.stagger = unit.invincible = unit.dodgeTime = 0
      unit.hitPending = false
      unit.routed = false
      unit.command = 'FOLLOW'
      unit.aiState = 'ADVANCE'
      unit.inFrustum = false
      unit.lod = 2
      unit.offscreenAccum = 0
      unit.reinforcementTime = 0
      unit.blocking = false
      unit.charging = false
      unit.rig.root.visible = false
      setUnitWeapon(unit.rig, unit.weapon)
      setUnitMounted(unit.rig, unit.mounted)
    }
    this.hero = this.units[0]!
    this.heroLeadership = Math.max(0, config.heroLeadership ?? 10)
    audioSynth.playHorn()
    this.playerMorale = 100
    this.enemyMorale = 100
    this.playerReinforcements = this.playerReserve.length
    this.enemyReinforcements = this.enemyReserve.length
    this.playerReinforcementTimer = 0
    this.enemyReinforcementTimer = 0
    this.heroDown = false
    this.heroStreak = 0
    this.highestHeroStreak = 0
    this.lastHeroKillTime = -Infinity
    this.battleEnded = false
    this.result = null
    this.time = 0
    this.killFeed.length = 0
    this.grid.clear()
    for (const unit of this.units) this.grid.insert(unit.id, unit.position.x, unit.position.z)
  }

  setSquadCommand(squad: SquadType, command: CommandState): void {
    this.unitAI.setSquadCommand(squad, command)
  }

  getSquadCommand(squad: SquadType): CommandState {
    return this.unitAI.getSquadCommand(squad)
  }

  get playerAlive(): number {
    let count = 0
    for (const unit of this.units) if (unit.team === 'ally' && unit.hp > 0) count++
    return count
  }

  get enemyAlive(): number {
    let count = 0
    for (const unit of this.units) if (unit.team === 'enemy' && unit.hp > 0) count++
    return count
  }

  // 将存活单位压到主角附近，供调试界面检查百人同屏实例批次。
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
  simulateRemainingBattle(): BattleResultSummary {
    let playerPower = 0
    let enemyPower = 0
    let playerSurvivors = 0
    let enemySurvivors = 0
    for (const unit of this.units) {
      if (unit.hp <= 0) continue
      if (unit.team === 'ally') {
        playerPower += unit.powerScore
        playerSurvivors++
      } else {
        enemyPower += unit.powerScore
        enemySurvivors++
      }
    }
    for (const id of this.playerReserve) playerPower += troopById.get(id)?.powerScore ?? 0
    for (const id of this.enemyReserve) enemyPower += troopById.get(id)?.powerScore ?? 0
    const victory = playerPower * this.playerMorale >= enemyPower * this.enemyMorale
    const summary = this.createResult(victory, playerSurvivors, enemySurvivors, true)
    this.result = summary
    this.battleEnded = true
    this.announce(victory ? '战局已定 · 我军获胜' : '战局已定 · 敌军获胜')
    return summary
  }

  // 撤离按战败结算，并沿用常规败方伤亡推演。
  retreatBattle(): BattleResultSummary {
    const summary = this.createResult(false, this.playerAlive, this.enemyAlive, true)
    this.result = summary
    this.battleEnded = true
    this.announce('撤离战场 · 我军败退')
    return summary
  }

  announce(text: string): void {
    this.announcement = text
    this.announcementTime = 1.5
  }

  // 战斗公式保持各因子显式可查；护甲在全部增伤之后扣除。
  calculateDamage(attacker: CombatUnit, target: CombatUnit, moveMult: number, counterMult = 1, chargeBonus = 1): number {
    const rawDamage = (attacker.weaponBaseAtk + attacker.might * balance.combat.mightMultiplier) * moveMult * counterMult * chargeBonus
    return this.applyDamageCounters(attacker, target, rawDamage)
  }

  // 兵种克制先作用于原始伤害，再按穿甲比例扣除有效护甲。
  private applyDamageCounters(attacker: CombatUnit, target: CombatUnit, rawDamage: number): number {
    let multiplier = 1
    if ((attacker.weapon === 'spear' || attacker.antiCavalry) && target.mounted) {
      multiplier *= balance.counters.antiCavalryMultiplier
      target.speed *= 0.25
      target.charging = false
    }
    if (attacker.squadType === 'cavalry' && target.squadType === 'archer') {
      multiplier *= balance.counters.cavalryVsRangedMultiplier
    }
    if (attacker.squadType === 'archer' || attacker.weapon === 'bow') {
      if (!target.hasShield) multiplier *= balance.counters.rangedVsUnshieldedMultiplier
      else {
        const incoming = Math.atan2(attacker.position.x - target.position.x, attacker.position.z - target.position.z)
        if (Math.abs(angleDelta(incoming, target.facing)) < Math.PI * 0.48) {
          multiplier *= balance.counters.rangedVsShieldFrontMultiplier
        }
      }
    }
    const effectiveArmor = target.armor * balance.combat.armorReduction * (1 - attacker.armorPierce)
    return Math.max(1, rawDamage * multiplier - effectiveArmor)
  }

  // 标记被视锥剔除的非主角后，AI 以配置频率推进；查询缓冲也按场上上限复用。
  setUnitVisibility(unitId: number, inFrustum: boolean): void {
    const unit = this.units[unitId]
    if (!unit || unit.isHero) return
    unit.inFrustum = inFrustum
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
    const simulationDelta = dt * this.timeScale
    this.time += simulationDelta
    this.lightBuffer = Math.max(0, this.lightBuffer - simulationDelta)
    this.heavyBuffer = Math.max(0, this.heavyBuffer - simulationDelta)
    this.refreshSpatialGrid()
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
      unit.dodgeTime = Math.max(0, unit.dodgeTime - simulationDelta)
      unit.stamina = Math.min(100, unit.stamina + simulationDelta * (unit.blocking ? 3 : 15))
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
        unit.hitPending = false
        unit.blocking = false
        unit.attackTime = 0
      }
    }
    this.updateHero(simulationDelta, input)
    for (const unit of this.units) {
      if (unit.isHero || unit.hp <= 0) continue
      this.unitAI.update(
        unit,
        this.units,
        this.grid,
        simulationDelta,
        this.time,
        unit.team === 'ally' ? this.playerMorale : this.enemyMorale,
      )
      if (this.unitAI.shouldAttack) this.startAttack(unit, unit.weapon === 'bow' ? 'shot' : unit.id % 4 === 0 ? 'heavy' : 'light')
    }
    this.integrateMovement(simulationDelta)
    this.updateArrows(simulationDelta)
    this.advanceReinforcements(simulationDelta)
    this.updateBattleState()
  }

  private updateHero(dt: number, input: Readonly<InputSnapshot>): void {
    const hero = this.hero
    if (this.heroDown || hero.hp <= 0) { this.cancelAim(); return }
    if (input.pressed.weapon && hero.stagger <= 0) {
      this.cancelAim()
      this.vfx.restoreFlash(hero)
      if (!hero.hasBow) {
        this.announce('尚未装备长弓')
      } else {
        hero.weapon = hero.freeWeaponSwap
          ? hero.weapon === 'dao' ? 'spear' : hero.weapon === 'spear' ? 'bow' : 'dao'
          : hero.weapon === 'bow' ? hero.primaryWeapon : 'bow'
        hero.weaponBaseAtk = hero.freeWeaponSwap
          ? WEAPON_ATTACK[hero.weapon]
          : hero.weapon === 'bow' ? hero.bowWeaponBaseAtk : hero.primaryWeaponBaseAtk
        hero.attackTime = hero.cooldown = 0
        hero.hitPending = false
        setUnitWeapon(hero.rig, hero.weapon)
        this.announce(hero.weapon === 'bow' ? '长弓 · 按住轻击蓄力' : hero.weapon === 'dao' ? '环首刀 · 近身连斩' : '长枪 · 破阵突刺')
      }
    }
    if (input.pressed.mount && hero.stagger <= 0) {
      if (hero.canMount) {
        hero.mounted = !hero.mounted
        hero.maxSpeed = hero.mounted ? 12 : 5
        hero.speed = 0
        setUnitMounted(hero.rig, hero.mounted)
        this.announce(hero.mounted ? '上马 · 铁骑踏阵' : '下马 · 步战迎敌')
      } else {
        this.announce('尚未装备战马')
      }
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
        const nearbyCount = this.grid.queryRadius(hero.position.x, hero.position.z, 3, this.candidates)
        for (let candidate = 0; candidate < nearbyCount; candidate++) {
          const target = this.units[this.candidates[candidate]!]!
          if (target.team === hero.team || target.hp <= 0) continue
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
        audioSynth.playBowRelease()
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
    unit.cooldown = unit.attackDuration + (unit.isHero ? 0 : unit.attackCooldownBase)
    unit.hitPending = true
    unit.blocking = false
  }

  private resolveMelee(attacker: CombatUnit): void {
    const heavy = attacker.attackKind === 'heavy'
    const range = attacker.weapon === 'spear' ? 3.35 : attacker.mounted ? 2.7 : 2.2
    const multiplier = heavy ? 1.6 : attacker.isHero ? LIGHT_MULTIPLIERS[Math.max(0, attacker.combo - 1)]! : 1
    if (attacker.inFrustum && attacker.lod === 0) {
      this.vfx.slash(attacker.position, attacker.facing, heavy ? 'heavy' : 'light')
    }
    const candidateCount = this.grid.queryRadius(attacker.position.x, attacker.position.z, range, this.candidates)
    for (let candidate = 0; candidate < candidateCount; candidate++) {
      const target = this.units[this.candidates[candidate]!]!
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
        audioSynth.playParry()
        this.hitstop = 0.055
        this.camera.triggerShake(0.16, 0.18)
        if (target.inFrustum && target.lod === 0) this.vfx.slash(target.position, target.facing, 'parry')
        this.vfx.showDamage(target.position, 0, true, '弹反')
        this.announce('精准弹反')
        return
      }
      if (heavy) {
        target.blocking = false
        target.stagger = 1
        label = '破防'
        this.announce('破防')
        if (target.inFrustum && target.lod === 0) this.vfx.slash(target.position, incoming, 'parry')
      } else {
        amount *= 0.3
        target.stamina = Math.max(0, target.stamina - 12)
        if (target.stamina <= 0) { target.blocking = false; target.stagger = 1; label = '破防' }
      }
    }
    target.hp = Math.max(0, target.hp - amount)
    if (attacker.isHero || target.isHero) audioSynth.playHit(heavy || unblockable)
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
      target.respawnTime = 0
      target.hitPending = false
      target.blocking = false
      target.routed = target.command === 'RETREAT'
      if (target.team === 'ally') this.playerMorale = Math.max(0, this.playerMorale - 2)
      else this.enemyMorale = Math.max(0, this.enemyMorale - 2)
      const casualtyTotals = target.team === 'ally' ? this.playerCasualtyTotals : this.enemyCasualtyTotals
      casualtyTotals[target.troopId] = (casualtyTotals[target.troopId] ?? 0) + 1
      this.recordKill(attacker, target)
      if (target.isHero) {
        this.heroDown = true
        this.cancelAim()
        this.announce('主将倒地 · 战局仍在继续')
      }
    }
  }

  // 仅保留三条两秒内播报，并统计主角五秒连斩称号。
  private recordKill(attacker: CombatUnit, target: CombatUnit): void {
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
    const candidateCount = this.grid.queryRadius(this.hero.position.x, this.hero.position.z, 50, this.candidates)
    for (let candidate = 0; candidate < candidateCount; candidate++) {
      const target = this.units[this.candidates[candidate]!]!
      if (target.team === this.hero.team || target.hp <= 0) continue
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
        if (target.team === attacker.team || target.hp <= 0) continue
        const tx = target.position.x - arrow.previousX
        const ty = (target.mounted ? 1.5 : 1.05) - arrow.previousY
        const tz = target.position.z - arrow.previousZ
        const t = THREE.MathUtils.clamp((tx * sx + ty * sy + tz * sz) / Math.max(0.0001, segmentLength), 0, 1)
        const dx = tx - sx * t
        const dy = ty - sy * t
        const dz = tz - sz * t
        if (dx * dx + dy * dy + dz * dz > (target.mounted ? 0.85 : 0.62) ** 2) continue
        this.damage(attacker, target, this.applyDamageCounters(attacker, target, arrow.damage), false, false)
        this.vfx.recycleArrow(arrow)
        break
      }
    }
  }

  private findNearestOpponent(unit: CombatUnit): CombatUnit | null {
    let nearest: CombatUnit | null = null
    let nearestDistance = Infinity
    const candidateCount = this.grid.queryRadius(unit.position.x, unit.position.z, 50, this.candidates)
    for (let candidate = 0; candidate < candidateCount; candidate++) {
      const target = this.units[this.candidates[candidate]!]!
      if (target.team === unit.team || target.hp <= 0) continue
      // 训练敌兵优先接近主角，但护卫仍能吸引近处敌人的仇恨。
      const distance = target.position.distanceToSquared(unit.position) * (target.isHero ? 0.72 : 1)
      if (distance < nearestDistance) { nearestDistance = distance; nearest = target }
    }
    return nearest
  }

  private integrateMovement(dt: number): void {
    for (const unit of this.units) {
      if (unit.hp <= 0) continue
      unit.position.x += unit.velocity.x * dt
      unit.position.z += unit.velocity.z * dt
      unit.velocity.multiplyScalar(Math.exp(-12 * dt))
      unit.gait += Math.hypot(unit.velocity.x, unit.velocity.z) * dt
    }
    this.refreshSpatialGrid()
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
    this.refreshSpatialGrid()
  }

  // 每帧将存活单位坐标写回空间网格，供寻敌、箭矢和推挤共用。
  private refreshSpatialGrid(): void {
    this.grid.clear()
    for (const unit of this.units) {
      if (unit.hp > 0) this.grid.insert(unit.id, unit.position.x, unit.position.z)
    }
  }

  // 移除超过两秒的播报，并在五秒无新击杀后清空当前连斩。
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
          if (unit.team === 'ally' && !unit.isHero && unit.hp <= 0) {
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
    if (this.enemyReserve.length > 0) {
      this.enemyReinforcementTimer -= dt
      if (this.enemyReinforcementTimer <= 0) {
        let slot: CombatUnit | undefined
        for (const unit of this.units) {
          if (unit.team === 'enemy' && !unit.isGeneral && unit.hp <= 0) {
            slot = unit
            break
          }
        }
        if (slot) {
          this.spawnReinforcement(slot, this.enemyReserve.shift()!)
          this.enemyReinforcementTimer = 2.5
        }
      }
    }
    this.playerReinforcements = this.playerReserve.length
    this.enemyReinforcements = this.enemyReserve.length
  }

  // 将援军兵种属性灌入阵亡槽位，并安排在所属战线后方入场。
  private spawnReinforcement(unit: CombatUnit, troopId: string): void {
    const troop = troopById.get(troopId) ?? troopById.get('militia')!
    unit.troopId = troop.id
    unit.troopName = troop.name
    unit.squadType = troop.squadType
    unit.tier = troop.tier
    unit.weapon = troop.weapon
    unit.mounted = troop.mounted
    unit.hasShield = troop.hasShield
    unit.armor = troop.armor
    unit.weaponBaseAtk = troop.attack
    unit.primaryWeaponBaseAtk = troop.attack
    unit.bowWeaponBaseAtk = troop.attack
    unit.primaryWeapon = troop.weapon
    unit.hasBow = troop.weapon === 'bow'
    unit.canMount = troop.mounted
    unit.freeWeaponSwap = false
    delete unit.accentColor
    unit.attackRange = troop.attackRange
    unit.attackCooldownBase = troop.attackCooldown
    unit.moveSpeedBase = troop.moveSpeed
    unit.maxSpeed = troop.moveSpeed
    unit.powerScore = troop.powerScore
    unit.antiCavalry = troop.antiCavalry ?? false
    unit.armorPierce = troop.armorPierce ?? 0
    unit.maxHp = troop.maxHp
    unit.hp = troop.maxHp
    unit.position.set((unit.id % 10 - 4.5) * 1.5, 0, unit.team === 'ally' ? 70 : -70)
    unit.spawn.copy(unit.position)
    unit.velocity.set(0, 0, 0)
    unit.facing = unit.team === 'ally' ? Math.PI : 0
    unit.cooldown = 1
    unit.speed = 0
    unit.stagger = unit.invincible = unit.attackTime = 0
    unit.blocking = unit.charging = unit.hitPending = false
    unit.routed = false
    unit.aiState = 'ADVANCE'
    unit.command = 'FOLLOW'
    unit.offscreenAccum = 0
    unit.inFrustum = false
    unit.lod = 2
    unit.flashTime = 0
    unit.isHero = unit.isGeneral = false
    unit.rig.root.visible = false
    setUnitWeapon(unit.rig, unit.weapon)
    setUnitMounted(unit.rig, unit.mounted)
    this.refreshSpatialGrid()
  }

  // 双方兵力与援军归零时生成自动结算。
  private updateBattleState(): void {
    if (this.battleEnded) return
    const playerRemaining = this.playerAlive + this.playerReserve.length
    const enemyRemaining = this.enemyAlive + this.enemyReserve.length
    if (playerRemaining > 0 && enemyRemaining > 0) return
    this.battleEnded = true
    this.result = this.createResult(playerRemaining > 0, this.playerAlive, this.enemyAlive, false)
    this.announce(playerRemaining > 0 ? '战局已定 · 我军获胜' : '战局已定 · 敌军获胜')
  }

  // 生成含兵种伤亡、伤兵比例、奖励、战利品和连斩记录的结算快照。
  private createResult(
    victory: boolean,
    currentPlayerSurvivors: number,
    currentEnemySurvivors: number,
    project: boolean,
  ): BattleResultSummary {
    const woundedRatio = calculateWoundedRatio(this.heroLeadership)
    const playerCasualties: Record<string, { wounded: number; killed: number }> = {}
    const enemyCasualties: Record<string, { wounded: number; killed: number }> = {}
    for (const troopId of Object.keys(this.playerCasualtyTotals)) {
      playerCasualties[troopId] = { wounded: 0, killed: this.playerCasualtyTotals[troopId]! }
    }
    for (const troopId of Object.keys(this.enemyCasualtyTotals)) {
      enemyCasualties[troopId] = { wounded: 0, killed: this.enemyCasualtyTotals[troopId]! }
    }

    let playerSurviving = currentPlayerSurvivors + this.playerReserve.length
    let enemySurviving = currentEnemySurvivors + this.enemyReserve.length
    if (project) {
      const losingSide = victory ? 'enemy' : 'ally'
      const losingSurvivors = losingSide === 'ally' ? playerSurviving : enemySurviving
      const projectedLosses = Math.min(losingSurvivors, Math.ceil(losingSurvivors * 0.65))
      let left = projectedLosses
      for (const unit of this.units) {
        if (left <= 0 || unit.team !== losingSide || unit.hp <= 0) continue
        const casualties = losingSide === 'ally' ? playerCasualties : enemyCasualties
        const item = casualties[unit.troopId] ?? (casualties[unit.troopId] = { wounded: 0, killed: 0 })
        item.killed++
        left--
      }
      const reserves = losingSide === 'ally' ? this.playerReserve : this.enemyReserve
      for (let index = 0; left > 0 && index < reserves.length; index++, left--) {
        const troopId = reserves[index]!
        const item = (losingSide === 'ally' ? playerCasualties : enemyCasualties)[troopId]
          ?? ((losingSide === 'ally' ? playerCasualties : enemyCasualties)[troopId] = { wounded: 0, killed: 0 })
        item.killed++
      }
      if (losingSide === 'ally') playerSurviving -= projectedLosses
      else enemySurviving -= projectedLosses
    }
    let playerWounded = 0
    let playerKilled = 0
    let enemyWounded = 0
    let enemyKilled = 0
    for (const casualties of [playerCasualties, enemyCasualties]) {
      for (const item of Object.values(casualties)) {
        const total = item.killed
        item.wounded = Math.floor(total * woundedRatio + 1e-9)
        item.killed = total - item.wounded
      }
    }
    for (const item of Object.values(playerCasualties)) {
      playerWounded += item.wounded
      playerKilled += item.killed
    }
    for (const item of Object.values(enemyCasualties)) {
      enemyWounded += item.wounded
      enemyKilled += item.killed
    }
    const totalEnemyCasualties = enemyWounded + enemyKilled
    if (victory) audioSynth.playVictory()
    else audioSynth.playDefeat()
    return {
      victory,
      player: {
        wounded: playerWounded,
        killed: playerKilled,
        surviving: Math.max(0, playerSurviving),
        casualtiesByTroop: playerCasualties,
      },
      enemy: {
        wounded: enemyWounded,
        killed: enemyKilled,
        surviving: Math.max(0, enemySurviving),
        casualtiesByTroop: enemyCasualties,
      },
      experienceGained: totalEnemyCasualties * 10,
      copperGained: totalEnemyCasualties * 12,
      loot: [{ itemId: victory ? 'battleSpoils' : 'fieldSupplies', quantity: Math.max(1, Math.floor(totalEnemyCasualties / 5)) }],
      killStreak: this.highestHeroStreak,
      durationSec: this.time,
      killFeed: this.killFeed.slice(),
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
