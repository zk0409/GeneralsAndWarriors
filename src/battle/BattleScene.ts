import * as THREE from 'three'
import { BIOME_PALETTES, disposeAll, getToonMaterial, setOutlinesVisible } from '../engine/ToonMaterialFactory'
import { createLod0Unit, createPalisadeSegment, createPineTreeGeometry, createRockGeometry, disposeProceduralGeometries, type UnitVisualSpec } from '../engine/ProceduralModels'
import type { RendererManager } from '../engine/RendererManager'
import type { WeaponType } from '../types/game'
import type { CombatUnit } from './CombatEngine'
import { CombatEngine } from './CombatEngine'
import { BattleCamera } from './BattleCamera'
import { BattleVFX } from './BattleVFX'

export class BattleScene {
  readonly scene = new THREE.Scene()
  readonly camera: BattleCamera
  readonly vfx: BattleVFX
  readonly combat: CombatEngine
  private readonly world = new THREE.Group()
  private readonly sceneGeometries: THREE.BufferGeometry[] = []
  private outlineEnabled: boolean
  private frameTime = 0
  private disposed = false

  constructor(private readonly manager: RendererManager, width: number, height: number, outlineEnabled: boolean, particleDensity: number) {
    this.outlineEnabled = outlineEnabled
    this.scene.background = new THREE.Color('#9CB8A2')
    this.scene.fog = new THREE.Fog('#9CB8A2', 65, 185)
    this.camera = new BattleCamera(width / Math.max(1, height))
    this.scene.add(this.world)
    this.scene.add(new THREE.HemisphereLight('#F5EFE2', '#355748', 2.25))
    const key = new THREE.DirectionalLight('#FFE0A3', 3)
    key.position.set(-34, 65, 26)
    this.scene.add(key)
    this.buildGround()
    this.buildDecorations()
    this.vfx = new BattleVFX(13, particleDensity)
    this.scene.add(this.vfx.root)
    this.combat = new CombatEngine(this.vfx, this.camera)
    this.createForces()
  }

  // 草地、石路和栅栏共享现有卡通材质，不再引入第二套模型工厂。
  private buildGround(): void {
    const palette = BIOME_PALETTES.plains
    const groundGeometry = new THREE.PlaneGeometry(160, 160)
    this.sceneGeometries.push(groundGeometry)
    const ground = new THREE.Mesh(groundGeometry, getToonMaterial(palette.grass))
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.08
    this.world.add(ground)
    const roadGeometry = new THREE.PlaneGeometry(11, 138)
    this.sceneGeometries.push(roadGeometry)
    const road = new THREE.Mesh(roadGeometry, getToonMaterial(palette.land))
    road.rotation.x = -Math.PI / 2
    road.position.set(0, -0.055, -1)
    this.world.add(road)
    for (let index = 0; index < 40; index++) {
      const stoneGeometry = new THREE.CircleGeometry(0.13 + (index % 4) * 0.035, 5)
      this.sceneGeometries.push(stoneGeometry)
      const stone = new THREE.Mesh(stoneGeometry, getToonMaterial(index % 3 ? '#C9B28B' : '#AD9777'))
      stone.rotation.x = -Math.PI / 2
      stone.position.set((index % 5 - 2) * 1.1 + (index % 2) * 0.3, -0.025, -19 + Math.floor(index / 5) * 8.6)
      this.world.add(stone)
    }
    for (let index = 0; index < 76; index++) {
      const segment = createPalisadeSegment()
      const side = Math.floor(index / 19)
      const offset = (index % 19) * 8 - 72
      if (side < 2) {
        segment.position.set(side === 0 ? -80 : 80, 0, offset)
        segment.scale.x = 3.8
        segment.rotation.y = Math.PI / 2
      } else {
        segment.position.set(offset, 0, side === 2 ? -80 : 80)
        segment.scale.x = 3.8
      }
      this.world.add(segment)
    }
  }

  private buildDecorations(): void {
    for (const [geometry, color, count, seed, minX, maxX, minZ, maxZ, scale] of [
      [createPineTreeGeometry(), '#38675B', 112, 137, -94, 94, -94, 94, 3.6],
      [createRockGeometry(), '#64786C', 60, 911, -94, 94, -94, 94, 3],
    ] as const) {
      const mesh = new THREE.InstancedMesh(geometry, getToonMaterial(color), count)
      // 种子化线性生成让同类装饰保持稳定的散布形态。
      let state = seed
      const sample = (): number => {
        state = (state * 9301 + 49297) % 233280
        return state / 233280
      }
      for (let index = 0; index < count; index++) {
        let x = minX + sample() * (maxX - minX)
        let z = minZ + sample() * (maxZ - minZ)
        if (Math.abs(x) < 85 && Math.abs(z) < 85) { x = x < 0 ? -88 - sample() * 5 : 88 + sample() * 5; z = (sample() - 0.5) * 190 }
        transformDecoration.position.set(x, 0, z)
        transformDecoration.rotation.set(0, sample() * Math.PI * 2, 0)
        const size = scale * (0.7 + sample() * 0.75)
        transformDecoration.scale.set(size, size, size)
        transformDecoration.updateMatrix()
        mesh.setMatrixAt(index, transformDecoration.matrix)
      }
      this.world.add(mesh)
    }
  }

  private createForces(): void {
    const heroSpec: UnitVisualSpec = { faction: 'player', squadType: 'cavalry', weapon: 'dao', hasShield: false, mounted: false, isHero: true, tier: 3 }
    const heroRig = createLod0Unit(heroSpec, this.outlineEnabled)
    this.world.add(heroRig.root)
    this.combat.addUnit(heroRig, heroSpec, 0, 0)
    const allies = [[-2.4, 1.2], [2.4, 1.2]] as const
    for (let index = 0; index < allies.length; index++) {
      const [x, z] = allies[index]!
      const spec: UnitVisualSpec = { faction: 'player', squadType: 'infantry', weapon: 'spear', hasShield: index === 0, mounted: false, isHero: false, tier: 2 }
      this.addSoldier(spec, x, z)
    }
    const placements: ReadonlyArray<readonly [number, number, 'infantry' | 'archer' | 'cavalry', WeaponType, boolean, boolean]> = [
      [-5, -7, 'infantry', 'dao', false, false], [0, -9, 'infantry', 'spear', false, false], [5, -8, 'infantry', 'dao', true, false],
      [-9, -11, 'archer', 'bow', false, false], [9, -13, 'archer', 'bow', false, false],
      [-3, -15, 'infantry', 'spear', false, false], [3, -17, 'infantry', 'dao', true, false],
      [-10, -19, 'cavalry', 'spear', false, true], [10, -21, 'cavalry', 'spear', false, true],
      [0, -25, 'infantry', 'dao', false, false],
    ]
    for (let index = 0; index < placements.length; index++) {
      const [x, z, squadType, weapon, hasShield, mounted] = placements[index]!
      const spec: UnitVisualSpec = { faction: 'enemy', squadType, weapon, hasShield, mounted, isHero: false, tier: index % 3 === 0 ? 2 : 1, accentColor: '#71809A' }
      this.addSoldier(spec, x, z)
    }
  }

  private addSoldier(spec: UnitVisualSpec, x: number, z: number): CombatUnit {
    const rig = createLod0Unit(spec, this.outlineEnabled)
    this.world.add(rig.root)
    return this.combat.addUnit(rig, spec, x, z)
  }

  get heroPosition(): THREE.Vector3 { return this.combat.hero.position }
  get mounted(): boolean { return this.combat.hero.mounted }
  get isAiming(): boolean { return this.combat.aiming }
  get lockScreen(): Readonly<{ x: number; y: number; visible: boolean }> { return this.combat.lockScreen }
  get announcement(): string { return this.combat.announcement }
  get announcementTime(): number { return this.combat.announcementTime }

  fillHeroRage(): void { this.combat.hero.rage = 100; this.combat.announce('战意已满 · 按战意技出击') }
  respawnTrainingEnemies(): void { this.combat.respawnTrainingEnemies() }
  getHudSnapshot() { return this.combat.hero }

  setOutlineEnabled(value: boolean): void {
    this.outlineEnabled = value
    for (const unit of this.combat.units) setOutlinesVisible(unit.rig.root, value)
  }

  setParticleDensity(value: number): void { this.vfx.setParticleDensity(value) }

  update(dt: number, input: Parameters<CombatEngine['update']>[1], width: number, height: number): void {
    this.combat.update(dt, input, width, height)
    this.camera.update(dt, this.heroPosition, this.mounted)
    this.vfx.update(dt, this.camera.camera, width, height, this.combat.units)
    this.animateUnits(dt)
    let activeUnits = 0
    let deadUnits = 0
    for (const unit of this.combat.units) {
      if (unit.hp > 0) activeUnits++
      else deadUnits++
    }
    this.manager.stats.lod0 = activeUnits
    this.manager.stats.lod1 = 0
    this.manager.stats.lod2 = 0
    this.manager.stats.culled = deadUnits
    this.manager.stats.activeChunks = 1
  }

  // 骨骼动作直接修改模型已有节点，阵亡单位仍保留实例以支持四秒重生。
  private animateUnits(dt: number): void {
    this.frameTime += dt
    for (const unit of this.combat.units) {
      const { rig } = unit
      if (unit.hp <= 0) {
        unit.rig.root.visible = false
        continue
      }
      rig.root.visible = true
      rig.root.rotation.y = unit.facing
      const speed = Math.min(1, Math.hypot(unit.velocity.x, unit.velocity.z) / 4)
      const gait = unit.gait * (unit.mounted ? 0.9 : 1.6)
      const attack = unit.attackTime > 0 ? 1 - unit.attackTime / Math.max(0.01, unit.attackDuration) : 0
      const slashPose = attack > 0 ? Math.sin(attack * Math.PI) : 0
      const stagger = unit.stagger > 0 ? Math.sin(this.frameTime * 29 + unit.id) * Math.min(1, unit.stagger * 4) : 0
      const guard = unit.blocking ? 1 : 0
      const draw = unit.isHero && this.combat.aiming ? 1 : 0
      rig.bodyPivot.rotation.x = THREE.MathUtils.damp(rig.bodyPivot.rotation.x, stagger * 0.3 - speed * 0.12 + slashPose * 0.12, 8, dt)
      rig.bodyPivot.rotation.z = THREE.MathUtils.damp(rig.bodyPivot.rotation.z, stagger * 0.15, 8, dt)
      rig.leftLeg.rotation.x = Math.sin(gait) * speed * (unit.mounted ? 0.22 : 0.78)
      rig.rightLeg.rotation.x = Math.sin(gait + Math.PI) * speed * (unit.mounted ? 0.22 : 0.78)
      rig.leftArm.rotation.x = Math.sin(gait + Math.PI) * speed * 0.58 - guard * 0.8
      rig.rightArm.rotation.x = -Math.sin(gait) * speed * 0.58 + draw * 0.48
      rig.rightArm.rotation.z = unit.weapon === 'bow' ? -draw * 0.42 : -slashPose * (unit.attackKind === 'heavy' ? 1.45 : 1.05)
      rig.leftArm.rotation.z = guard * 0.48
      rig.head.rotation.z = -stagger * 0.1
      if (rig.horse) {
        rig.horse.horseHead.rotation.z = Math.sin(gait * 0.5) * 0.08
        for (let index = 0; index < rig.horse.horseLegs.length; index++) {
          rig.horse.horseLegs[index]!.rotation.z = Math.sin(gait + (index < 2 ? 0 : Math.PI) + (index % 2 ? Math.PI : 0)) * speed * 0.8
        }
        rig.horse.horseRoot.position.y = Math.abs(Math.sin(gait)) * speed * 0.1
      }
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const unit of this.combat.units) {
      this.vfx.restoreFlash(unit)
      unit.rig.root.removeFromParent()
    }
    this.vfx.dispose()
    for (const geometry of this.sceneGeometries) geometry.dispose()
    this.sceneGeometries.length = 0
    this.world.clear()
    this.scene.clear()
    disposeProceduralGeometries()
    disposeAll()
  }
}

const transformDecoration = new THREE.Object3D()
