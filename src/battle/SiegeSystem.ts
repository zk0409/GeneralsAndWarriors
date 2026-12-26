import * as THREE from 'three'
import { boxGeometry, composeGeometry, coneGeometry, cylinderGeometry, type GeometryPart } from '../engine/ProceduralGeometry'
import { getModularNode } from '../engine/ModularAssetRegistry'
import { getToonMaterial } from '../engine/ToonMaterialFactory'
import { createSiegeSurfaceMaterial } from './BattleEnvironment'
import type { BattleVFX } from './BattleVFX'
import type { SiegeActor, SiegeBattleSetup, SiegeEngineKind, SiegeHudSnapshot, SiegeMode, SiegeSide } from './SiegeTypes'

export type { SiegeBattleSetup, SiegeHudSnapshot } from './SiegeTypes'
export const SIEGE_WALL_Y = 4
const clamp = THREE.MathUtils.clamp
const sideX = { left: -22, right: 22 }
interface SiegeVehicle { x: number; z: number; hp: number; maxHp: number; docked: boolean; side?: SiegeSide }
interface SiegeEngine {
  kind: SiegeEngineKind
  team: SiegeActor['team']
  x: number
  y: number
  z: number
  hp: number
  maxHp: number
  cooldown: number
  playerCooldown: number
  recoil: number
}
interface SiegeProjectile {
  active: boolean
  owner: SiegeActor
  team: SiegeActor['team']
  kind: SiegeEngineKind
  from: THREE.Vector3
  to: THREE.Vector3
  position: THREE.Vector3
  elapsed: number
  duration: number
  height: number
  damage: number
  radius: number
}
type SiegeDamage = (attacker: SiegeActor, target: SiegeActor, amount: number) => void

// 城防物理和器械使用同一份坐标；六个实例批次承载整个立体城防。
export class SiegeSystem {
  readonly root = new THREE.Group()
  active = false
  mode: SiegeMode = 'siege_attack'
  setup!: SiegeBattleSetup
  outerGateHp = 0
  outerGateMaxHp = 0
  innerGateHp = 0
  innerGateMaxHp = 0
  ram: SiegeVehicle | null = null
  readonly towers: SiegeVehicle[] = []
  readonly ladders: Array<{ side: SiegeSide; x: number; z: number; raised: boolean }> = []
  readonly engines: SiegeEngine[] = []
  readonly projectiles: SiegeProjectile[] = []
  private ramTimer = 0
  private boostTime = 0
  private readonly gateAttackTimers = new Map<number, number>()
  private readonly transform = new THREE.Object3D()
  private readonly color = new THREE.Color()
  private readonly impact = new THREE.Vector3()
  private readonly previous = new THREE.Vector3()
  private readonly batches: THREE.InstancedMesh[] = []
  private readonly modularBatches = new Map<string, THREE.InstancedMesh>()
  private readonly modularLocal = new THREE.Matrix4()
  private readonly modularRoot = new THREE.Matrix4()
  private readonly modularRotation = new THREE.Quaternion()
  private readonly modularHingeAxis = new THREE.Vector3(1, 0, 0)
  private readonly modularHinge = new THREE.Quaternion()
  private staticBoxes?: THREE.InstancedMesh
  private rubble?: THREE.InstancedMesh
  private movingBoxes?: THREE.InstancedMesh
  private wheels?: THREE.InstancedMesh
  private stones?: THREE.InstancedMesh
  private bolts?: THREE.InstancedMesh
  private stoneMaterial?: THREE.MeshToonMaterial
  private woodMaterial?: THREE.MeshToonMaterial
  private modularStoneMaterial?: THREE.MeshToonMaterial
  private modularWoodMaterial?: THREE.MeshToonMaterial
  private gateDecorations?: THREE.Mesh
  private gateMaterial?: THREE.MeshToonMaterial

  // 未传战役营地配置时提供冲车、单塔、另一侧云梯及双方火力支援。
  reset(mode?: string, setup?: SiegeBattleSetup): void {
    this.active = mode === 'siege_attack' || mode === 'siege_defense'
    this.root.visible = this.active
    this.mode = mode === 'siege_defense' ? mode : 'siege_attack'
    const defaults: SiegeBattleSetup = {
      hasRam: true, leftTower: true, rightTower: false, leftWallBreached: false, rightWallBreached: false,
      attackerRangedEngines: [{ kind: 'onager', hp: 700, maxHp: 700 }, { kind: 'ballista', hp: 500, maxHp: 500 }],
      defenderRangedEngines: [{ kind: 'onager', hp: 650, maxHp: 650 }, { kind: 'ballista', hp: 500, maxHp: 500 }],
      wallLevel: 2,
    }
    this.setup = { ...defaults, ...setup,
      attackerRangedEngines: (setup?.attackerRangedEngines ?? defaults.attackerRangedEngines).slice(0, 4).map(e => ({ ...e })),
      defenderRangedEngines: (setup?.defenderRangedEngines ?? defaults.defenderRangedEngines).slice(0, 4).map(e => ({ ...e })),
    }
    this.root.clear()
    for (const batch of this.batches) this.root.add(batch)
    if (this.gateDecorations) this.root.add(this.gateDecorations)
    const level = clamp(this.setup.wallLevel ?? 2, 1, 3)
    this.outerGateHp = this.outerGateMaxHp = this.active ? 1400 + (level - 1) * 500 : 0
    this.innerGateHp = this.innerGateMaxHp = this.active ? 1100 + (level - 1) * 350 : 0
    this.ram = this.active && this.setup.hasRam ? { x: 0, z: 36, hp: 1800, maxHp: 1800, docked: false } : null
    this.towers.length = this.ladders.length = this.engines.length = this.projectiles.length = 0
    this.ramTimer = this.boostTime = 0
    this.gateAttackTimers.clear()
    if (!this.active) return
    for (const side of ['left', 'right'] as const) {
      if (side === 'left' ? this.setup.leftTower : this.setup.rightTower) {
        this.towers.push({ side, x: sideX[side], z: 36, hp: 1500, maxHp: 1500, docked: false })
      } else if (!this.isBreached(side)) {
        for (const offset of [-1.4, 1.4]) this.ladders.push({ side, x: sideX[side] + offset, z: 8, raised: false })
      }
    }
    for (const attacking of [true, false]) {
      const list = attacking ? this.setup.attackerRangedEngines : this.setup.defenderRangedEngines
      list.forEach((engine, index) => {
        const maxHp = Number.isFinite(engine.maxHp) ? Math.max(1, engine.maxHp) : 600
        this.engines.push({
          kind: engine.kind, hp: clamp(Number.isFinite(engine.hp) ? engine.hp : maxHp, 0, maxHp), maxHp,
          team: attacking ? this.attackerTeam : this.defenderTeam,
          x: attacking ? (index - (list.length - 1) / 2) * 12 : (index % 2 ? 1 : -1) * (38 + Math.floor(index / 2) * 16),
          y: attacking ? 0 : 4.2, z: attacking ? 44 : -0.8,
          cooldown: 3 + index * 1.35, playerCooldown: 0, recoil: 0,
        })
      })
    }
    this.buildFortifications()
    this.updateVisuals(0)
  }

  get attackerTeam(): SiegeActor['team'] { return this.mode === 'siege_attack' ? 'ally' : 'enemy' }
  get defenderTeam(): SiegeActor['team'] { return this.mode === 'siege_defense' ? 'ally' : 'enemy' }
  isBreached(side: SiegeSide): boolean { return side === 'left' ? this.setup.leftWallBreached : this.setup.rightWallBreached }

  // 城内在负 Z，守城时玩家与敌军的出生线随攻守身份互换。
  deployUnit(unit: SiegeActor, reinforcement = false): void {
    if (!this.active) return
    delete unit.siegeClimb
    const attacking = unit.team === this.attackerTeam
    const index = unit.id % 50
    unit.position.x = unit.isHero ? 0 : (index % 10 - 4.5) * 2.8
    unit.position.z = attacking ? reinforcement ? 65 : unit.isHero ? 31 : 33 + Math.floor(index / 10) * 2 : reinforcement ? -24 : -8 - Math.floor(index / 10) * 2
    if (unit.team === 'ally' && !unit.isHero) {
      // 整个左右半阵各外移一米，保留列距，同时给主角与马匹留出中路。
      unit.position.x += Math.sign(unit.position.x) * 1
      // 前排整体后撤，避免守城开场与主角站在同一条线上。
      if (!reinforcement) unit.position.z += attacking ? 2.2 : -2.2
    }
    unit.position.y = 0
    if (!attacking && unit.weapon === 'bow' && !reinforcement) {
      unit.position.x = (index % 2 ? 1 : -1) * (8 + index % 17 * 3.4)
      if (this.isBreached(unit.position.x < 0 ? 'left' : 'right') && Math.abs(Math.abs(unit.position.x) - 22) < 5) unit.position.x *= 1.6
      unit.position.z = -0.4
      unit.position.y = SIEGE_WALL_Y
    }
    unit.siegePreviousX = unit.position.x
    unit.siegePreviousZ = unit.position.z
  }

  // 走道、城内石阶、缺口碎石和攀登设施都从渲染尺寸计算可站立高度。
  getSiegeSurfaceY(x: number, z: number, unit?: Pick<SiegeActor, 'position' | 'mounted'>): number {
    if (!this.active) return 0
    for (const side of ['left', 'right'] as const) {
      if (this.isBreached(side) && Math.abs(x - sideX[side]) <= 4.2 && Math.abs(z) <= 9) return 1.2 * (1 - Math.abs(z) / 9)
    }
    if (!unit?.mounted) {
      for (const tower of this.towers) {
        if (tower.hp <= 0 || !tower.docked || Math.abs(x - tower.x) > 2.1) continue
        if (z >= -0.8 && z <= tower.z) return 4
        if (z > tower.z && z <= tower.z + 9) return 4 * (tower.z + 9 - z) / 9
      }
      for (const ladder of this.ladders) {
        if (ladder.raised && Math.abs(x - ladder.x) < 0.68 && z >= 0.8 && z <= ladder.z) return 4 * (ladder.z - z) / (ladder.z - 0.8)
      }
    }
    if (Math.abs(Math.abs(x) - 12) <= 2.5 && z >= -14 && z <= -2) return 4 * (z + 14) / 12
    if ((unit?.position.y ?? 0) >= 3.4 && Math.abs(x) <= 78.5 && z >= -2.25 && z <= 2.25) return 4
    return 0
  }

  // 扫掠分段约束可阻止高速冲刺、击退和低帧率位移穿越墙体或独立门板。
  resolveMovement(unit: SiegeActor, dt: number): void {
    if (!this.active || unit.hp <= 0) return
    const climb = unit.siegeClimb
    if (climb) {
      climb.elapsed = Math.min(climb.duration, climb.elapsed + dt)
      const t = climb.elapsed / climb.duration
      unit.position.x = climb.x
      unit.position.z = THREE.MathUtils.lerp(climb.fromZ, climb.toZ, t)
      unit.position.y = 4 * t
      unit.velocity.x = unit.velocity.y = unit.velocity.z = 0
      if (t === 1) delete unit.siegeClimb
      unit.siegePreviousX = unit.position.x
      unit.siegePreviousZ = unit.position.z
      return
    }
    const startX = unit.siegePreviousX ?? unit.position.x
    const startZ = unit.siegePreviousZ ?? unit.position.z
    const dx = unit.position.x - startX, dz = unit.position.z - startZ
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.3))
    let x = startX, z = startZ, y = unit.position.y
    for (let step = 1; step <= steps; step++) {
      const nx = clamp(startX + dx * step / steps, -78, 78)
      const nz = clamp(startZ + dz * step / steps, -78, 78)
      const ny = this.getSiegeSurfaceY(nx, nz, unit)
      const breach = (this.setup.leftWallBreached && Math.abs(nx + 22) <= 4.2)
        || (this.setup.rightWallBreached && Math.abs(nx - 22) <= 4.2)
      const facility = ny > 0 && ny - y <= 0.55 && !unit.mounted
      const wall = Math.abs(nx) > 3.15 && nz > -2.45 && nz < 2.45 && ny < 3.4 && !breach && !facility
      const gate = Math.abs(nx) < 3.45 && ny < 3.5 && (
        this.outerGateHp > 0 && Math.abs(nz - 1.8) < 0.55
        || this.innerGateHp > 0 && Math.abs(nz + 3.6) < 0.55)
      if (wall || gate || ny - y > 0.65) {
        // 沿墙滑行仍保留横向分量，让拥堵队列能对齐门洞与梯脚。
        const slideY = this.getSiegeSurfaceY(nx, z, unit)
        if (!gate && Math.abs(z) >= 2.45 && slideY - y <= 0.55) x = nx
        unit.velocity.z = 0
        break
      }
      x = nx; z = nz; y = ny
      unit.position.y = y
    }
    unit.position.x = x
    unit.position.z = z
    unit.position.y = y
    unit.siegePreviousX = x
    unit.siegePreviousZ = z
  }

  // 高处守军获得射程优势；掩体减伤只作用于从城外射向箭垛的远程命中。
  getRangedRangeMultiplier(unit: SiegeActor): number {
    return this.active && unit.position.y >= 3.4 ? 1.2 : 1
  }
  getRangedDamageMultiplier(attacker: SiegeActor, target: SiegeActor): number {
    return this.active && target.team === this.defenderTeam && target.position.y >= 3.4
      && target.position.z >= -2.3 && target.position.z <= 2.3
      && attacker.position.z > target.position.z && attacker.position.y < target.position.y - 1 ? 0.55 : 1
  }

  // 稳定槽位将步兵分配到冲车、塔、云梯和缺口；登城后通过内侧石阶进入广场。
  getAiWaypoint(unit: SiegeActor, target?: { position: { x: number; y: number; z: number } }): { x: number; z: number } | null {
    if (!this.active || unit.siegeClimb) return null
    const p = unit.position
    if (target && Math.abs(target.position.y - p.y) < 1.6
      && Math.hypot(target.position.x - p.x, target.position.z - p.z) < 6
      && !this.traceFortification(p, target.position)) return null
    if (unit.team === this.defenderTeam) {
      if (unit.weapon === 'bow') {
        if (p.y >= 3.4) return { x: p.x, z: p.z }
        const x = p.x < 0 ? -12 : 12
        return { x, z: Math.abs(p.x - x) > 1.8 ? -14 : -1.5 }
      }
      const side = unit.id % 2 ? 'left' : 'right'
      const threatened = this.isBreached(side) || this.towers.some(t => t.side === side && t.docked && t.hp > 0)
        || this.ladders.some(l => l.side === side && l.raised)
      if (threatened && unit.id % 3 !== 0) {
        if (this.isBreached(side)) return { x: sideX[side] + (unit.id % 3 - 1) * 0.8, z: -4 }
        if (p.y < 3.4) return { x: p.x < 0 ? -12 : 12, z: Math.abs(Math.abs(p.x) - 12) > 1.8 ? -14 : -1.5 }
        return { x: sideX[side], z: -0.6 }
      }
      if (this.innerGateHp <= 0 && this.outerGateHp <= 0 && target) return { x: target.position.x, z: target.position.z }
      return { x: (unit.id % 5 - 2) * 1.1, z: -6.8 - Math.floor(unit.id % 10 / 5) }
    }
    if (unit.weapon === 'bow') return { x: (unit.id % 12 - 5.5) * 2.7, z: 23 + unit.id % 3 * 1.8 }
    if (p.y >= 3.4 && p.z <= 2.3) {
      const x = p.x < 0 ? -12 : 12
      return { x, z: Math.abs(p.x - x) > 1.8 ? -1 : -15 }
    }
    if (p.z < -4.5) return target ? { x: target.position.x, z: target.position.z } : { x: 0, z: -18 }
    const breaches = (['left', 'right'] as const).filter(side => this.isBreached(side))
    if (breaches.length && unit.id % 5 !== 0) {
      const x = sideX[breaches[unit.id % breaches.length]!]
      return { x, z: Math.abs(p.x - x) > 2.5 && p.z > 8 ? 10 : -12 }
    }
    const role = unit.id % 6
    if (this.ram && this.ram.hp > 0 && this.innerGateHp > 0 && role < 2) return { x: (unit.id % 3 - 1) * 1.6, z: this.ram.z + 2.2 }
    if (this.outerGateHp <= 0 && this.innerGateHp <= 0) return { x: Math.abs(p.x) > 2.3 && p.z > 3 ? 0 : p.x * 0.2, z: Math.abs(p.x) > 2.3 && p.z > 3 ? 5 : -12 }
    const side: SiegeSide = role % 2 ? 'left' : 'right'
    const tower = this.towers.find(t => t.side === side && t.hp > 0) ?? this.towers.find(t => t.hp > 0)
    if (tower) {
      if (!tower.docked) return { x: tower.x + (unit.id % 2 ? -1.7 : 1.7), z: tower.z + 2.6 }
      return { x: tower.x, z: Math.abs(p.x - tower.x) > 1.7 && p.z > tower.z + 8 ? tower.z + 9 : -0.5 }
    }
    const ladder = this.ladders.filter(l => l.side === side)[unit.id % 2] ?? this.ladders[unit.id % this.ladders.length]
    if (ladder && !unit.mounted) {
      if (Math.hypot(p.x - ladder.x, p.z - ladder.z) < 2.2) ladder.raised = true
      return { x: ladder.x, z: Math.abs(p.x - ladder.x) > 0.45 && p.z > 7 ? ladder.z + 0.4 : 0.8 }
    }
    return { x: 0, z: this.outerGateHp > 0 ? 3 : -2.2 }
  }

  // 线段命中城防的首个位置供普通箭矢、弩炮及石弹共用。
  traceFortification(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }, hit?: THREE.Vector3): boolean {
    if (!this.active) return false
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z)
    const steps = Math.max(1, Math.ceil(length / 0.45))
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      const x = THREE.MathUtils.lerp(from.x, to.x, t), y = THREE.MathUtils.lerp(from.y, to.y, t), z = THREE.MathUtils.lerp(from.z, to.z, t)
      const breach = this.setup.leftWallBreached && Math.abs(x + 22) < 4.2 || this.setup.rightWallBreached && Math.abs(x - 22) < 4.2
      const wall = Math.abs(x) > 3.2 && Math.abs(x) <= 78.5 && Math.abs(z) < 2 && y < 4 && !breach
      const gate = Math.abs(x) <= 3.2 && y < 3.8 && (
        this.outerGateHp > 0 && Math.abs(z - 1.8) < 0.35 || this.innerGateHp > 0 && Math.abs(z + 3.6) < 0.35)
      if (wall || gate) { hit?.set(x, y, z); return true }
    }
    return false
  }

  // 近战和远射都能摧毁敌方器械，无冲车或冲车被毁时步兵仍可砍破双门。
  damageStructures(attacker: SiegeActor, amount: number, range = 3.2, point = attacker.position): boolean {
    if (!this.active || attacker.hp <= 0) return false
    let hit = false
    if (attacker.team === this.attackerTeam && point.y < 6) {
      const gateZ = this.outerGateHp > 0 ? 1.8 : -3.6
      if (Math.hypot(point.x, point.z - gateZ) < range && Math.abs(point.y) < 3) {
        if (this.outerGateHp > 0) this.outerGateHp = Math.max(0, this.outerGateHp - amount)
        else this.innerGateHp = Math.max(0, this.innerGateHp - amount)
        hit = true
      }
    }
    for (const engine of this.engines) {
      if (engine.team === attacker.team || engine.hp <= 0 || Math.abs(engine.y - point.y) > range) continue
      if (Math.hypot(engine.x - point.x, engine.z - point.z) < range + 1.5) {
        engine.hp = Math.max(0, engine.hp - amount); hit = true
      }
    }
    if (attacker.team === this.defenderTeam) {
      for (const vehicle of [...this.towers, ...(this.ram ? [this.ram] : [])]) {
        if (vehicle.hp > 0 && Math.hypot(vehicle.x - point.x, vehicle.z - point.z) < range + 2) {
          vehicle.hp = Math.max(0, vehicle.hp - amount); hit = true
        }
      }
    }
    return hit
  }

  // 玩家只能操作己方器械；云梯一次交互启动可见的连续攀登，火炮按独立八秒冷却。
  triggerHeroInteract(hero: SiegeActor, units: readonly SiegeActor[], aim?: { x: number; y: number; z: number }): boolean {
    const hint = this.getHudSnapshot(hero).heroInteractHint
    if (!this.active || hero.hp <= 0 || hero.withdrawn || !hint?.ready || hero.siegeClimb) return false
    if (hint.kind === 'catapult') {
      const engine = this.engines.find(e => e.hp > 0 && e.team === hero.team
        && Math.abs(e.y - hero.position.y) < 1.5 && Math.hypot(e.x - hero.position.x, e.z - hero.position.z) < 4)
      if (!engine || engine.playerCooldown > 0) return false
      const fired = this.fireEngine(engine, units, hero, aim)
      if (fired) { engine.playerCooldown = 8; engine.cooldown = Math.max(engine.cooldown, 3) }
      return fired
    }
    if (hint.kind === 'ladder') {
      const ladder = this.ladders.find(l => Math.hypot(l.x - hero.position.x, l.z - hero.position.z) < 3.2)
      if (!ladder || hero.mounted) return false
      ladder.raised = true
      hero.siegeClimb = { x: ladder.x, fromZ: ladder.z, toZ: 0.8, elapsed: 0, duration: 1.6 }
      return true
    }
    this.boostTime = 4
    return true
  }

  // 全部器械共享弹池；发射时锁定落点，弹丸飞行期间敌人仍可躲出爆炸半径。
  private fireEngine(engine: SiegeEngine, units: readonly SiegeActor[], operator?: SiegeActor, aim?: { x: number; y: number; z: number }): boolean {
    const owner = operator ?? units.find(u => u.team === engine.team && u.hp > 0 && !u.withdrawn && !u.routed)
    if (!owner || engine.hp <= 0) return false
    let target: SiegeActor | undefined
    let best = -Infinity
    for (const candidate of units) {
      if (candidate.hp <= 0 || candidate.withdrawn || candidate.team === engine.team) continue
      const distance = Math.hypot(candidate.position.x - engine.x, candidate.position.z - engine.z)
      if (distance > 145) continue
      let density = 0
      for (const other of units) {
        if (other.hp > 0 && !other.withdrawn && other.team !== engine.team
          && Math.hypot(candidate.position.x - other.position.x, candidate.position.z - other.position.z) < 5) density++
      }
      const aimScore = aim ? ((candidate.position.x - engine.x) * aim.x + (candidate.position.z - engine.z) * aim.z) / Math.max(1, distance) * 3 : 0
      const score = density + aimScore - distance * 0.015
      if (score > best) { best = score; target = candidate }
    }
    if (!target && !aim) return false
    let shot = this.projectiles.find(p => !p.active)
    if (!shot) {
      if (this.projectiles.length >= 32) return false
      shot = { active: false, owner, team: engine.team, kind: engine.kind, from: new THREE.Vector3(), to: new THREE.Vector3(),
        position: new THREE.Vector3(), elapsed: 0, duration: 1, height: 0, damage: 0, radius: 0 }
      this.projectiles.push(shot)
    }
    shot.owner = owner
    shot.team = engine.team
    shot.kind = engine.kind
    shot.from.set(engine.x, engine.y + 1.7, engine.z + (engine.team === this.attackerTeam ? -1.5 : 1.5))
    if (target) shot.to.set(target.position.x, target.position.y + (engine.kind === 'ballista' ? 1 : 0.15), target.position.z)
    else shot.to.set(engine.x + aim!.x * 65, Math.max(0, engine.y + aim!.y * 65), engine.z + aim!.z * 65)
    const distance = shot.from.distanceTo(shot.to)
    shot.duration = engine.kind === 'ballista' ? Math.max(0.4, distance / 38) : Math.max(1.5, distance / 22)
    shot.height = engine.kind === 'ballista' ? 0.7 : engine.kind === 'trebuchet' ? 19 : 13
    shot.damage = (operator ? 220 : 125) * (engine.kind === 'ballista' ? 1.2 : engine.kind === 'trebuchet' ? 1.3 : 1)
    shot.radius = engine.kind === 'ballista' ? 2.1 : operator ? 6.5 : 5
    shot.position.copy(shot.from)
    shot.elapsed = 0
    shot.active = true
    engine.recoil = 0.8
    return true
  }

  // 推进依赖实际存活推手；英雄靠近自动提供 2.2 倍推进，主动交互再维持四秒助推。
  update(dt: number, units: readonly SiegeActor[], hero: SiegeActor, damage: SiegeDamage, vfx?: Pick<BattleVFX, 'siegeExplosion' | 'siegeTrail'>, engineering = 1): void {
    if (!this.active) return
    this.boostTime = Math.max(0, this.boostTime - dt)
    this.ramTimer = Math.max(0, this.ramTimer - dt)
    for (const vehicle of [...this.towers, ...(this.ram ? [this.ram] : [])]) {
      if (vehicle.hp <= 0 || vehicle.docked && vehicle !== this.ram) continue
      let pushers = 0
      for (const unit of units) {
        if (unit.team === this.attackerTeam && unit.hp > 0 && !unit.routed && !unit.withdrawn && unit.position.y < 1.5
          && Math.hypot(unit.position.x - vehicle.x, unit.position.z - vehicle.z) < 6) pushers++
      }
      const heroNear = hero.hp > 0 && !hero.withdrawn && hero.team === this.attackerTeam && hero.position.y < 1.5
        && Math.hypot(hero.position.x - vehicle.x, hero.position.z - vehicle.z) < 6
      if (pushers === 0) continue
      const destination = vehicle === this.ram && this.outerGateHp <= 0 ? -1.9 : 3.5
      vehicle.z = Math.max(destination, vehicle.z - dt * (vehicle === this.ram ? 1.15 : 0.95)
        * Math.min(1.5, 0.65 + pushers * 0.16) * (heroNear ? 2.2 : 1) * (heroNear && this.boostTime > 0 ? 1.3 : 1))
      vehicle.docked = vehicle.z <= destination + 0.01
      if (vehicle === this.ram && vehicle.docked && this.ramTimer <= 0 && (this.outerGateHp > 0 || this.innerGateHp > 0)) {
        const amount = 260 * Math.max(0.1, engineering)
        if (this.outerGateHp > 0) this.outerGateHp = Math.max(0, this.outerGateHp - amount)
        else this.innerGateHp = Math.max(0, this.innerGateHp - amount)
        this.ramTimer = 1.6
        vfx?.siegeExplosion(new THREE.Vector3(0, 1.4, this.outerGateHp > 0 ? 1.8 : -3.6), 2, false)
      }
    }
    for (const unit of units) {
      if (unit.team !== this.attackerTeam || unit.hp <= 0 || unit.routed || unit.withdrawn || unit.weapon === 'bow' || unit.position.y > 2) continue
      const cooldown = Math.max(0, (this.gateAttackTimers.get(unit.id) ?? 0) - dt)
      this.gateAttackTimers.set(unit.id, cooldown)
      const gateZ = this.outerGateHp > 0 ? 1.8 : -3.6
      if (cooldown <= 0 && Math.hypot(unit.position.x, unit.position.z - gateZ) < 3.1) {
        this.damageStructures(unit, 18 * engineering, 3.2)
        this.gateAttackTimers.set(unit.id, 1.1)
      }
    }
    for (const engine of this.engines) {
      engine.cooldown = Math.max(0, engine.cooldown - dt)
      engine.playerCooldown = Math.max(0, engine.playerCooldown - dt)
      engine.recoil = Math.max(0, engine.recoil - dt)
      if (engine.hp > 0 && engine.cooldown <= 0 && this.fireEngine(engine, units)) engine.cooldown = engine.kind === 'trebuchet' ? 11 : engine.kind === 'ballista' ? 6 : 8.5
    }
    for (const shot of this.projectiles) {
      if (!shot.active) continue
      this.previous.copy(shot.position)
      shot.elapsed = Math.min(shot.duration, shot.elapsed + dt)
      const t = shot.elapsed / shot.duration
      shot.position.lerpVectors(shot.from, shot.to, t)
      shot.position.y += 4 * shot.height * t * (1 - t)
      vfx?.siegeTrail(shot.position, shot.kind !== 'ballista', dt)
      const collided = this.traceFortification(this.previous, shot.position, this.impact)
      if (!collided && t < 1) continue
      if (collided) shot.position.copy(this.impact)
      shot.active = false
      vfx?.siegeExplosion(shot.position, shot.radius, shot.kind !== 'ballista')
      for (const target of units) {
        if (target.hp <= 0 || target.withdrawn || target.team === shot.team) continue
        const distance = Math.hypot(target.position.x - shot.position.x, target.position.y + 0.8 - shot.position.y, target.position.z - shot.position.z)
        if (distance > shot.radius) continue
        damage(shot.owner, target, shot.damage * Math.max(0.25, 1 - distance / (shot.radius * 1.4)))
        const dx = target.position.x - shot.position.x, dz = target.position.z - shot.position.z
        const length = Math.max(0.1, Math.hypot(dx, dz))
        target.velocity.x += dx / length * 15
        target.velocity.z += dz / length * 15
      }
      this.damageStructures(shot.owner, shot.damage * 1.5, shot.radius, shot.position)
    }
    this.updateVisuals(dt)
  }

  // HUD 每次返回独立对象，旧快照不会被下一帧原地修改。
  getHudSnapshot(hero?: SiegeActor): SiegeHudSnapshot {
    let hint: SiegeHudSnapshot['heroInteractHint'] = null
    let nearest = Infinity
    if (this.active && hero && hero.hp > 0 && !hero.withdrawn && !hero.siegeClimb) {
      for (const engine of this.engines) {
        const distance = Math.hypot(engine.x - hero.position.x, engine.z - hero.position.z)
        if (engine.hp <= 0 || engine.team !== hero.team || Math.abs(engine.y - hero.position.y) > 1.5 || distance >= 4) continue
        if (distance < nearest) {
          nearest = distance
          hint = { kind: 'catapult', label: engine.kind === 'ballista' ? 'G · 操控弩炮' : 'G · 发射火石', ready: engine.playerCooldown <= 0, cooldown: engine.playerCooldown }
        }
      }
      if (hero.team === this.attackerTeam && hero.position.y < 1.5) {
        for (const ladder of this.ladders) {
          const distance = Math.hypot(ladder.x - hero.position.x, ladder.z - hero.position.z)
          if (distance < 3.2 && distance < nearest) {
            nearest = distance
            hint = { kind: 'ladder', label: hero.mounted ? '请下马后攀登云梯' : ladder.raised ? 'G · 快速攀登' : 'G · 架梯登城', ready: !hero.mounted, cooldown: 0 }
          }
        }
        for (const vehicle of [...this.towers, ...(this.ram ? [this.ram] : [])]) {
          const distance = Math.hypot(vehicle.x - hero.position.x, vehicle.z - hero.position.z)
          if (vehicle.hp > 0 && !vehicle.docked && distance < 6 && distance < nearest) {
            nearest = distance
            hint = { kind: vehicle === this.ram ? 'ram' : 'tower', label: vehicle === this.ram ? 'G · 加速推动冲车' : 'G · 加速推动攻城塔', ready: true, cooldown: 0 }
          }
        }
      }
    }
    return {
      active: this.active, mode: this.mode, outerGateHp: this.outerGateHp, outerGateMaxHp: this.outerGateMaxHp,
      innerGateHp: this.innerGateHp, innerGateMaxHp: this.innerGateMaxHp,
      ramProgress: this.ram ? clamp((36 - this.ram.z) / 32.5, 0, 1) : 0, ramHp: this.ram?.hp ?? 0,
      ramMaxHp: this.ram?.maxHp ?? 0, ramDeployed: !!this.ram && this.ram.hp > 0 && this.ram.z <= 3.51,
      towers: this.towers.map(t => ({ side: t.side!, progress: clamp((36 - t.z) / 32.5, 0, 1), docked: t.docked && t.hp > 0, hp: t.hp, maxHp: t.maxHp })),
      ladders: this.ladders.map(l => ({ ...l })), breaches: { left: !!this.setup?.leftWallBreached, right: !!this.setup?.rightWallBreached },
      attackerEnginesAlive: this.engines.filter(e => e.team === this.attackerTeam && e.hp > 0).length,
      defenderEnginesAlive: this.engines.filter(e => e.team === this.defenderTeam && e.hp > 0).length, heroInteractHint: hint,
    }
  }

  // 静态城防合批：实墙、箭垛、门楼、城内台阶、炮台与掩体共用一个箱体批次。
  private buildFortifications(): void {
    if (!this.staticBoxes) {
      this.stoneMaterial = createSiegeSurfaceMaterial('stone')
      this.woodMaterial = createSiegeSurfaceMaterial('wood')
      const material = getToonMaterial(0xffffff)
      const wedge = new THREE.BufferGeometry()
      wedge.setAttribute('position', new THREE.Float32BufferAttribute([
        -1,0,1, 1,0,1, 1,1,-1, -1,0,1, 1,1,-1, -1,1,-1,
        -1,0,1, -1,1,-1, -1,0,-1, 1,0,1, 1,0,-1, 1,1,-1,
        -1,0,-1, -1,1,-1, 1,1,-1, -1,0,-1, 1,1,-1, 1,0,-1,
        -1,0,1, -1,0,-1, 1,0,-1, -1,0,1, 1,0,-1, 1,0,1,
      ], 3))
      wedge.computeVertexNormals()
      const rubbleGeometry = composeGeometry('siege:p4:rubble', [{ geometry: wedge }])
      wedge.dispose()
      this.staticBoxes = new THREE.InstancedMesh(boxGeometry(1, 1, 1), this.stoneMaterial, 768)
      this.rubble = new THREE.InstancedMesh(rubbleGeometry, this.stoneMaterial, 4)
      this.movingBoxes = new THREE.InstancedMesh(boxGeometry(1, 1, 1), this.woodMaterial, 512)
      this.wheels = new THREE.InstancedMesh(cylinderGeometry(0.48, 0.48, 0.22, 8), this.woodMaterial, 32)
      this.stones = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.38, 0), material, 32)
      this.bolts = new THREE.InstancedMesh(boxGeometry(0.12, 0.12, 2.5), material, 32)
      this.batches.push(this.staticBoxes, this.rubble, this.movingBoxes, this.wheels, this.stones, this.bolts)
      const names = ['城防石墙箭垛台阶', '城墙缺口碎石坡', '双门与可动攻城器械', '攻城车轮', '燃烧石弹', '重弩矢']
      this.batches.forEach((mesh, i) => {
        mesh.name = names[i]!
        mesh.count = 0
        mesh.frustumCulled = false
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        mesh.setColorAt(0, this.color.setHex(0xffffff))
        mesh.receiveShadow = true
        this.root.add(mesh)
      })
    }
    this.staticBoxes.count = this.rubble!.count = 0
    for (let x = -76; x <= 76; x += 4) {
      const breach = this.setup.leftWallBreached && Math.abs(x + 22) < 6 || this.setup.rightWallBreached && Math.abs(x - 22) < 6
      if (Math.abs(x) < 7 || breach) continue
      this.box(this.staticBoxes, x, 2, 0, 4, 4, 4, '#F0E7D1')
      this.box(this.staticBoxes, x, 4.32, 1.9, 4, 0.64, 0.32, '#FFF1D7')
      for (const offset of [-1.35, 1.35]) this.box(this.staticBoxes, x + offset, 4.95, 1.9, 1.25, 0.8, 0.5, '#FFF1D7')
      this.box(this.staticBoxes, x, 4.15, -2, 4, 0.3, 0.25, '#DED9C5')
    }
    this.box(this.staticBoxes, 0, 4.1, -0.9, 13.6, 0.3, 6.2, '#F0E7D1')
    for (const side of [-1, 1]) {
      this.box(this.staticBoxes, side * 5.1, 2, -1, 2.5, 4, 6.6, '#E5DDC8')
      for (let step = 0; step < 24; step++) {
        const h = (step + 1) / 24 * 4
        this.box(this.staticBoxes, side * 12, h / 2, -13.75 + step * 0.5, 5, h, 0.5, '#EEE5CF')
      }
      for (const x of [38, 54]) {
        if (!this.hasModularBase('battlement-tower', 'SM_battlement_tower')) {
          this.box(this.staticBoxes, side * x, 2.1, -0.8, 7, 4.2, 5.6, '#E3DCC7')
          this.box(this.staticBoxes, side * x, 4.6, 2, 7, 0.8, 0.4, '#FFF1D7')
        }
      }
      for (let row = 0; row < 3; row++) {
        this.box(this.staticBoxes, side * (21 + row * 13), 2, -28 - row % 2 * 8, 8, 4, 8, '#E8DEC5')
        this.box(this.staticBoxes, side * (21 + row * 13), 4.2, -28 - row % 2 * 8, 9, 0.7, 9, '#719898')
      }
    }
    for (const side of ['left', 'right'] as const) {
      if (!this.isBreached(side)) continue
      for (const direction of [-1, 1]) {
        this.transform.position.set(sideX[side], 0, direction * 4.5)
        this.transform.rotation.set(0, direction < 0 ? Math.PI : 0, 0)
        this.transform.scale.set(4.2, 1.2, 4.5)
        this.transform.updateMatrix()
        this.rubble!.setMatrixAt(this.rubble!.count, this.transform.matrix)
        this.rubble!.setColorAt(this.rubble!.count++, this.color.set('#827C70'))
      }
      for (let i = 0; i < 12; i++) this.box(this.staticBoxes, sideX[side] + (i % 4 - 1.5) * 1.9, 0.2, (Math.floor(i / 4) - 1) * 4, 1.1, 0.45, 1.3, '#989080')
    }
    this.staticBoxes.instanceMatrix.needsUpdate = this.rubble!.instanceMatrix.needsUpdate = true
    if (this.staticBoxes.instanceColor) this.staticBoxes.instanceColor.needsUpdate = true
    if (this.rubble!.instanceColor) this.rubble!.instanceColor.needsUpdate = true
    this.buildGateDecorations()
  }

  private buildGateDecorations(): void {
    if (this.gateDecorations) return
    const parts: GeometryPart[] = []
    const temporary: THREE.BufferGeometry[] = []
    for (const side of [-1, 1]) {
      const bannerRoot = new THREE.Matrix4().makeScale(2.7, 2.7, 2.7).setPosition(side * 5.2, 8.1, -0.9)
      for (const name of ['Banner_Staff', 'Banner_Flag']) {
        const node = getModularNode('faction-banner', name)
        if (!(node instanceof THREE.Mesh)) continue
        node.updateMatrix()
        const geometry = node.geometry.clone()
        geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(bannerRoot, node.matrix))
        // 统一 GLB 与程序几何的顶点属性，保留 UV 以匹配 Cylinder/Cone 的标准属性。
        if (geometry.hasAttribute('color') && geometry.getAttribute('color').itemSize !== 3) {
          const sourceColor = geometry.getAttribute('color')
          const colors = new Float32Array(sourceColor.count * 3)
          for (let index = 0; index < sourceColor.count; index++) {
            colors[index * 3] = sourceColor.getX(index)
            colors[index * 3 + 1] = sourceColor.getY(index)
            colors[index * 3 + 2] = sourceColor.getZ(index)
          }
          geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
        }
        if (!geometry.hasAttribute('uv')) {
          geometry.setAttribute('uv', new THREE.Float32BufferAttribute(
            new Float32Array(geometry.getAttribute('position').count * 2), 2,
          ))
        }
        temporary.push(geometry)
        parts.push({ geometry })
      }
      const x = side * 8.3
      parts.push(
        { geometry: cylinderGeometry(0.12, 0.27, 0.65, 6), position: new THREE.Vector3(x, 4.42, 1.1), color: new THREE.Color('#696252') },
        { geometry: cylinderGeometry(0.47, 0.25, 0.25, 8), position: new THREE.Vector3(x, 4.82, 1.1), color: new THREE.Color('#8B7353') },
        { geometry: coneGeometry(0.29, 0.9, 7), position: new THREE.Vector3(x, 5.31, 1.1), color: new THREE.Color('#FA913C') },
        { geometry: coneGeometry(0.17, 0.62, 6), position: new THREE.Vector3(x + 0.04, 5.18, 1.16), color: new THREE.Color('#FFE4A0') },
      )
    }
    const geometry = composeGeometry('siege:v41:gate-banners-braziers', parts)
    for (const item of temporary) item.dispose()
    const source = getToonMaterial('#FFFFFF', { vertexColors: true, side: THREE.DoubleSide, rimIntensity: 0.08 })
    const material = source.clone()
    const baseCompile = source.onBeforeCompile
    material.onBeforeCompile = (shader, renderer) => {
      baseCompile(shader, renderer)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float battleFlame = smoothstep(1.4,2.2,vColor.r/max(vColor.g,0.015))
            * step(0.88,vColor.r) * (1.0-step(0.34,vColor.b));
          totalEmissiveRadiance += vColor.rgb * battleFlame * 0.6;`,
      )
    }
    material.customProgramCacheKey = () => 'battle-v41-gate-banner-brazier'
    this.gateMaterial = material
    this.gateDecorations = new THREE.Mesh(geometry, material)
    this.gateDecorations.name = 'GLB military banners and warm gate braziers'
    this.gateDecorations.frustumCulled = false
    this.root.add(this.gateDecorations)
  }

  // Reuse the cached GLB geometry and instance matrix while preserving each
  // mesh node's authored pivot and vertex palette.
  private modularBatch(assetId: string, nodeName: string, capacity: number): THREE.InstancedMesh | undefined {
    const key = `${assetId}/${nodeName}`
    const cached = this.modularBatches.get(key)
    if (cached) return cached
    const node = getModularNode(assetId, nodeName)
    if (!(node instanceof THREE.Mesh)) return undefined
    const material = assetId === 'battlement-tower'
      ? this.modularStoneMaterial ??= createSiegeSurfaceMaterial('stone', true)
      : this.modularWoodMaterial ??= createSiegeSurfaceMaterial('wood', true)
    const mesh = new THREE.InstancedMesh(node.geometry, material, capacity)
    mesh.name = `Siege GLB ${key}`
    mesh.count = 0
    mesh.frustumCulled = false
    // Large battlement and machinery shadows duplicated every GLB draw call.
    // Existing unit shadows provide contact; siege scenery uses painted depth.
    mesh.castShadow = false
    mesh.receiveShadow = true
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.modularBatches.set(key, mesh)
    this.batches.push(mesh)
    this.root.add(mesh)
    return mesh
  }

  private hasModularBase(assetId: string, nodeName: string): boolean {
    return this.modularBatch(assetId, nodeName, assetId === 'mantlet-18deg' ? 24 : 8) !== undefined
  }

  private addModularInstance(
    assetId: string,
    nodeName: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scaleX: number,
    scaleY: number,
    scaleZ: number,
    hingeAngle = 0,
  ): void {
    const batch = this.modularBatch(assetId, nodeName, assetId === 'mantlet-18deg' ? 24 : 8)
    const node = getModularNode(assetId, nodeName)
    if (!batch || !(node instanceof THREE.Mesh) || batch.count >= batch.instanceMatrix.count) return
    this.transform.position.set(x, y, z)
    this.transform.rotation.set(0, yaw, 0)
    this.transform.scale.set(scaleX, scaleY, scaleZ)
    this.transform.updateMatrix()
    this.modularRotation.copy(node.quaternion)
    if (hingeAngle !== 0) {
      this.modularHinge.setFromAxisAngle(this.modularHingeAxis, hingeAngle)
      this.modularRotation.premultiply(this.modularHinge)
    }
    this.modularLocal.compose(node.position, this.modularRotation, node.scale)
    this.modularRoot.multiplyMatrices(this.transform.matrix, this.modularLocal)
    batch.setMatrixAt(batch.count++, this.modularRoot)
  }

  private updateModularVisuals(): void {
    for (const batch of this.modularBatches.values()) batch.count = 0
    if (this.hasModularBase('battlement-tower', 'SM_battlement_tower')) {
      for (const x of [-54, -38, 38, 54]) {
        this.addModularInstance('battlement-tower', 'SM_battlement_tower', x, 0, -0.8, 0, 1, 0.78, 1)
      }
      // Both gateway crowns retain the existing Blender tower silhouette.
      // Their bases overlap the lintel by 9 cm and leave the 6.3 m gate clear.
      for (const side of [-1, 1]) this.addModularInstance('battlement-tower', 'SM_battlement_tower', side * 5.2, 4.16, -0.9, 0, 0.9, 0.64, 0.95)
    }
    if (this.hasModularBase('mantlet-18deg', 'SM_mantlet_18deg')) {
      for (const side of [-1, 1]) for (let index = 0; index < 6; index++) {
        this.addModularInstance('mantlet-18deg', 'SM_mantlet_18deg', side * (4 + index * 3), 0.02, 20, 0, 1.15, 1.15, 1.15)
      }
    }
    for (const vehicle of [...this.towers, ...(this.ram ? [this.ram] : [])]) {
      if (vehicle.hp <= 0) continue
      if (vehicle === this.ram) {
        if (this.hasModularBase('covered-ram', 'SM_covered_ram')) {
          // The authored +Z lion faces back toward the gate as the ram advances.
          this.addModularInstance(
            'covered-ram', 'SM_covered_ram', vehicle.x, 0.204,
            vehicle.z + 1.04 - (this.ramTimer > 1.25 ? 0.20 : 0),
            Math.PI, 2.4, 2.4, 2.4,
          )
        }
        continue
      }
      if (this.hasModularBase('siege-tower', 'SM_siege_tower')) {
        this.addModularInstance('siege-tower', 'SM_siege_tower', vehicle.x, 0, vehicle.z, Math.PI, 1.65, 1, 1.7)
      }
    }
    for (const engine of this.engines) {
      if (engine.hp <= 0) continue
      const yaw = engine.team === this.attackerTeam ? Math.PI : 0
      const scale = 1.8
      const rootY = engine.y
      if (!this.hasModularBase(engine.kind, `SM_${engine.kind}`)) continue
      this.addModularInstance(engine.kind, `SM_${engine.kind}`, engine.x, rootY, engine.z, yaw, scale, scale, scale)
      const armName = `Siege_Arm_${engine.kind}`
      if (this.hasModularBase(engine.kind, armName)) {
        const hingeAngle = engine.kind === 'ballista' ? 0 : -0.55 + engine.recoil * 1.4
        this.addModularInstance(engine.kind, armName, engine.x, rootY, engine.z, yaw, scale, scale, scale, hingeAngle)
      }
    }
    for (const batch of this.modularBatches.values()) {
      batch.instanceMatrix.needsUpdate = true
    }
  }

  // 箱体统一写入实例矩阵和颜色，禁止为门板、梯级或器械部件额外挂载 Mesh。
  private box(mesh: THREE.InstancedMesh, x: number, y: number, z: number, w: number, h: number, d: number, color: string, angle = 0): void {
    this.transform.position.set(x, y, z)
    this.transform.rotation.set(angle, 0, 0)
    this.transform.scale.set(w, h, d)
    this.transform.updateMatrix()
    mesh.setMatrixAt(mesh.count, this.transform.matrix)
    mesh.setColorAt(mesh.count++, this.color.set(color))
  }

  // 运动部件逐帧只更新固定实例缓冲；破门与器械损毁直接从下一帧实例中移除。
  updateVisuals(_dt: number): void {
    if (!this.active || !this.movingBoxes) return
    this.updateModularVisuals()
    const mesh = this.movingBoxes
    mesh.count = this.wheels!.count = this.stones!.count = this.bolts!.count = 0
    for (const [hp, z] of [[this.outerGateHp, 1.8], [this.innerGateHp, -3.6]] as const) {
      if (hp <= 0) continue
      this.box(mesh, 0, 1.8, z, 6.3, 3.6, 0.45, '#6C4228')
      for (const y of [0.55, 1.8, 3]) this.box(mesh, 0, y, z + 0.26, 6.35, 0.2, 0.13, '#4E5961')
    }
    for (const vehicle of [...this.towers, ...(this.ram ? [this.ram] : [])]) {
      if (vehicle.hp <= 0) continue
      const tower = vehicle !== this.ram
      const vehicleModel = tower
        ? this.hasModularBase('siege-tower', 'SM_siege_tower')
        : this.hasModularBase('covered-ram', 'SM_covered_ram')
      if (!vehicleModel) {
        this.box(mesh, vehicle.x, 0.55, vehicle.z, tower ? 4 : 3.2, 0.4, 4.8, '#775130')
        for (const side of [-1, 1]) {
          this.box(mesh, vehicle.x + side * (tower ? 1.85 : 1.4), tower ? 2.8 : 1.8, vehicle.z, 0.2, tower ? 5 : 2.6, 4, '#644329')
          for (const dz of [-1.6, 1.6]) {
            this.transform.position.set(vehicle.x + side * (tower ? 2.15 : 1.7), 0.48, vehicle.z + dz)
            this.transform.rotation.set(0, 0, Math.PI / 2)
            this.transform.scale.setScalar(1)
            this.transform.updateMatrix()
            this.wheels!.setMatrixAt(this.wheels!.count, this.transform.matrix)
            this.wheels!.setColorAt(this.wheels!.count++, this.color.set('#4C3525'))
          }
        }
      }
      if (tower) {
        if (!vehicleModel) this.box(mesh, vehicle.x, 4, vehicle.z, 4.1, 0.25, 4.6, '#9A7048')
        // 内梯由十六级木踏板构成，尾端地面与四米平台连续相接。
        for (let i = 0; i < 16; i++) this.box(mesh, vehicle.x, i / 15 * 4, vehicle.z + 9 - i / 15 * 9, 2.8, 0.16, 0.68, '#9A7048')
        const length = vehicle.docked ? Math.max(0.8, vehicle.z + 0.8) : 3.4
        this.box(mesh, vehicle.x, vehicle.docked ? 4.02 : 5.5, vehicle.docked ? (vehicle.z - 0.8) / 2 : vehicle.z - 2, 3.7, 0.18, length, '#AF8150')
      } else if (!vehicleModel) {
        this.box(mesh, 0, 3, vehicle.z, 3.4, 0.35, 4.9, '#514B43')
        this.box(mesh, 0, 1.45, vehicle.z - (this.ramTimer > 1.25 ? 0.55 : 0), 0.55, 0.55, 4.1, '#A37644')
        this.box(mesh, 0, 1.45, vehicle.z - 2 - (this.ramTimer > 1.25 ? 0.55 : 0), 0.7, 0.7, 0.45, '#61676B')
      }
    }
    for (const ladder of this.ladders) {
      const angle = ladder.raised ? Math.atan2(4, 6.9) : 0
      const length = Math.hypot(4, 6.9)
      const z = ladder.raised ? 4.55 : 11.5
      for (const dx of [-0.5, 0.5]) this.box(mesh, ladder.x + dx, ladder.raised ? 2 : 0.15, z, 0.12, 0.12, length, '#BD935C', angle)
      for (let i = 0; i < 15; i++) {
        const t = i / 14
        this.box(mesh, ladder.x, ladder.raised ? t * 4 : 0.15, ladder.raised ? 8 - 6.9 * t : z + length * (0.5 - t), 1.05, 0.1, 0.12, '#C29C69')
      }
    }
    for (const engine of this.engines) {
      if (engine.hp <= 0) continue
      if (this.hasModularBase(engine.kind, `SM_${engine.kind}`)) continue
      this.box(mesh, engine.x, engine.y + 0.5, engine.z, 3, 0.35, 3.6, '#775130')
      for (const dx of [-1, 1]) this.box(mesh, engine.x + dx, engine.y + 1.25, engine.z, 0.2, 1.8, 0.3, '#644329')
      if (engine.kind === 'ballista') {
        this.box(mesh, engine.x, engine.y + 1.65, engine.z, 4, 0.18, 0.25, '#AF8150')
        this.box(mesh, engine.x, engine.y + 1.65, engine.z, 0.2, 0.2, 3.8, '#A38157')
      } else {
        this.box(mesh, engine.x, engine.y + 2, engine.z, 0.28, 0.25, engine.kind === 'trebuchet' ? 5.8 : 3.8, '#AF8150', -0.55 + engine.recoil * 1.4)
        this.box(mesh, engine.x, engine.y + 1.2, engine.z + 1.2, 1, 1.1, 0.9, '#575B58')
      }
    }
    for (const shot of this.projectiles) {
      if (!shot.active) continue
      const batch = shot.kind === 'ballista' ? this.bolts! : this.stones!
      this.transform.position.copy(shot.position)
      this.transform.rotation.set(0, Math.atan2(shot.to.x - shot.from.x, shot.to.z - shot.from.z), 0)
      this.transform.scale.setScalar(1)
      this.transform.updateMatrix()
      batch.setMatrixAt(batch.count, this.transform.matrix)
      batch.setColorAt(batch.count++, this.color.set(shot.kind === 'ballista' ? '#BEA279' : '#FF7E2D'))
    }
    for (const batch of [mesh, this.wheels!, this.stones!, this.bolts!]) {
      batch.instanceMatrix.needsUpdate = true
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true
    }
  }

  // 实例缓冲归本系统所有，共享程序几何与材质仍由场景级缓存统一释放。
  dispose(): void {
    for (const batch of this.batches) batch.dispose()
    this.stones?.geometry.dispose()
    this.batches.length = 0
    this.root.removeFromParent()
    this.root.clear()
    this.modularBatches.clear()
    this.gateMaterial?.dispose()
    this.gateDecorations = undefined
    this.gateMaterial = undefined
    this.stoneMaterial = this.woodMaterial = this.modularStoneMaterial = this.modularWoodMaterial = undefined
    this.staticBoxes = this.rubble = this.movingBoxes = this.wheels = this.stones = this.bolts = undefined
    this.projectiles.length = 0
  }
}
