import * as THREE from 'three'
import balanceData from '../config/balance.json'
import {
  createLod0Unit,
  getLod1Geometry,
  getLod2Geometry,
  type Lod0UnitRig,
  type Lod1Archetype,
} from '../engine/ProceduralModels'
import { getHitFlashMaterial, getToonMaterial, setOutlinesVisible } from '../engine/ToonMaterialFactory'
import type { BalanceConfig, LodLevel, LodManagedUnit } from '../types/battle'
import type { QualityLevel } from '../types/game'
import { Lod0InstanceBatches } from './Lod0InstanceBatches'
import { LodHealthBars } from './LodHealthBars'

const balance = balanceData as BalanceConfig
const FACTION_COLOR_VALUES = {
  player: 0xc83e37,
  enemy: 0x2b4c7e,
  bandit: 0x4a4e59,
  neutral: 0x3a8c7d,
} as const

// 所有帧内矩阵和视锥工作空间只初始化一次，供整个管理器重复使用。
const worldUp = new THREE.Vector3(0, 1, 0)

export class LODManager {
  private readonly lod0Rigs: Lod0UnitRig[]
  private readonly lod0Pools = new Map<string, Lod0UnitRig[]>()
  private readonly lod0Instances: Lod0InstanceBatches
  private readonly desiredLods: Int8Array
  private readonly lastLods: Int8Array
  private readonly candidateIndices: Int32Array
  private readonly distanceSquared: Float64Array
  private readonly frustum = new THREE.Frustum()
  private readonly frustumMatrix = new THREE.Matrix4()
  private readonly sphere = new THREE.Sphere()
  private readonly transform = new THREE.Object3D()
  private readonly factionColor = new THREE.Color()
  private readonly white = new THREE.Color(0xffffff)
  private readonly factionColors = {
    player: new THREE.Color(FACTION_COLOR_VALUES.player),
    enemy: new THREE.Color(FACTION_COLOR_VALUES.enemy),
    bandit: new THREE.Color(FACTION_COLOR_VALUES.bandit),
    neutral: new THREE.Color(FACTION_COLOR_VALUES.neutral),
  }
  private readonly lod1Meshes: Record<Lod1Archetype, THREE.InstancedMesh>
  private readonly lod2Meshes: { foot: THREE.InstancedMesh; mounted: THREE.InstancedMesh }
  private readonly healthBars: LodHealthBars
  private readonly lod1Material = getToonMaterial(0xffffff)
  private readonly lod0Material = getToonMaterial(0xffffff)
  private readonly lod0VertexColorMaterial = getToonMaterial(0xffffff, { vertexColors: true })
  private readonly outlineMaterial = new THREE.MeshBasicMaterial({
    color: 0x1f1e1c,
    side: THREE.BackSide,
    toneMapped: false,
  })
  private readonly hitFlashMaterial = getHitFlashMaterial()
  private readonly lod1Interval = 1 / balance.lod.lod1UpdateHz
  private readonly lod2Interval = 1 / balance.lod.lod2UpdateHz
  private quality: QualityLevel
  private qualityCap: number | undefined
  private outlineEnabled = true
  private lod1Elapsed = Number.POSITIVE_INFINITY
  private lod2Elapsed = Number.POSITIVE_INFINITY
  private readonly stats = { lod0: 0, lod1: 0, lod2: 0, culled: 0 }
  private disposed = false

  constructor(
    private readonly scene: THREE.Scene,
    private readonly units: readonly LodManagedUnit[],
    quality: QualityLevel = 'high',
  ) {
    this.quality = quality
    this.desiredLods = new Int8Array(units.length)
    this.desiredLods.fill(-1)
    this.lastLods = new Int8Array(units.length)
    this.lastLods.fill(-1)
    this.candidateIndices = new Int32Array(units.length)
    this.distanceSquared = new Float64Array(units.length)
    this.lod0Rigs = new Array<Lod0UnitRig>(units.length)

    for (let index = 0; index < units.length; index++) {
      const unit = units[index]!
      const signature = this.appearanceSignature(unit)
      const rig = unit.rig ?? createLod0Unit(unit, this.outlineEnabled)
      rig.root.visible = false
      for (const part of rig.meshes) part.geometry.clearGroups()
      if (unit.isHero) this.scene.add(rig.root)
      else rig.root.removeFromParent()
      this.lod0Rigs[index] = rig
      unit.rig = rig
      const pool = this.lod0Pools.get(signature)
      if (pool) pool.push(rig)
      else this.lod0Pools.set(signature, [rig])
    }
    this.lod0Instances = new Lod0InstanceBatches(
      scene,
      units,
      this.lod0Rigs,
      this.lod0Material,
      this.lod0VertexColorMaterial,
      this.outlineMaterial,
      Math.max(1, ...Object.values(balance.lod.lod0BudgetCap)),
    )
    this.healthBars = new LodHealthBars(scene, units)

    const capacity = Math.max(1, units.length)
    this.lod1Meshes = {
      infantry: this.createInstanceMesh(getLod1Geometry('infantry'), this.lod1Material, capacity),
      shield: this.createInstanceMesh(getLod1Geometry('shield'), this.lod1Material, capacity),
      archer: this.createInstanceMesh(getLod1Geometry('archer'), this.lod1Material, capacity),
      cavalry: this.createInstanceMesh(getLod1Geometry('cavalry'), this.lod1Material, capacity),
    }
    this.lod2Meshes = {
      foot: this.createInstanceMesh(getLod2Geometry(false), this.lod1Material, capacity),
      mounted: this.createInstanceMesh(getLod2Geometry(true), this.lod1Material, capacity),
    }
  }

  // 每帧更新可见性和低模选择；低模矩阵按配置频率刷新。
  update(camera: THREE.Camera, focus: THREE.Vector3, deltaSeconds: number): void {
    if (this.disposed) return
    camera.updateMatrixWorld()
    this.frustumMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(this.frustumMatrix)

    const maximumDistanceSquared = balance.lod.lod0MaxDistance ** 2
    const lod1DistanceSquared = balance.lod.lod1MaxDistance ** 2
    let candidateCount = 0
    let heroIndex = -1
    let rigChanged = false

    // 先确定主将索引，确保他优先占用近景模型预算。
    for (let index = 0; index < this.units.length; index++) {
      if (this.units[index]!.isHero) {
        heroIndex = index
        break
      }
    }

    // 复用球体与距离缓存，集中更新视锥结果和候选单位距离。
    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[index]!
      const currentRig = unit.rig
      if (currentRig && currentRig !== this.lod0Rigs[index]) {
        // 援军可能换兵种重建外观；保留 unit.position 原引用并同步到新 root。
        this.lod0Rigs[index]!.root.visible = false
        this.lod0Rigs[index]!.root.removeFromParent()
        currentRig.root.visible = false
        currentRig.root.position.copy(unit.position)
        currentRig.root.rotation.y = unit.facing
        for (const part of currentRig.meshes) part.geometry.clearGroups()
        setOutlinesVisible(currentRig.root, this.outlineEnabled)
        if (unit.isHero) this.scene.add(currentRig.root)
        else currentRig.root.removeFromParent()
        this.lod0Rigs[index] = currentRig
        rigChanged = true
      }
      this.desiredLods[index] = -1
      unit.inFrustum = unit.hp > 0 && this.frustum.intersectsSphere(this.sphere
        .set(unit.position, unit.mounted ? 2.35 : 1.65))
      if (!unit.inFrustum) {
        unit.lod = 2
        this.lod0Rigs[index]!.root.visible = false
        this.distanceSquared[index] = Number.POSITIVE_INFINITY
        continue
      }

      const dx = unit.position.x - focus.x
      const dz = unit.position.z - focus.z
      this.distanceSquared[index] = unit.isHero ? 0 : dx * dx + dz * dz
    }

    if (heroIndex >= 0 && this.units[heroIndex]!.inFrustum) {
      this.candidateIndices[candidateCount++] = heroIndex
    }
    const firstSortedIndex = candidateCount
    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[index]!
      if (
        unit.isHero ||
        !unit.inFrustum ||
        this.distanceSquared[index]! > maximumDistanceSquared
      ) continue

      const distance = this.distanceSquared[index]!
      let position = candidateCount
      while (
        position > firstSortedIndex &&
        distance < this.distanceSquared[this.candidateIndices[position - 1]!]!
      ) {
        this.candidateIndices[position] = this.candidateIndices[position - 1]!
        position--
      }
      this.candidateIndices[position] = index
      candidateCount++
    }

    const requestedCap = Math.min(
      this.qualityCap ?? balance.lod.lod0BudgetCap[this.quality],
      balance.lod.lod0BudgetCap[this.quality],
    )
    const lod0Budget = Math.max(0, Math.min(this.units.length, Math.floor(requestedCap)))
    const allottedLod0 = Math.min(candidateCount, lod0Budget)
    for (let index = 0; index < allottedLod0; index++) {
      const unitIndex = this.candidateIndices[index]!
      this.desiredLods[unitIndex] = 0
    }

    let lod0Count = 0
    let lod1Count = 0
    let lod2Count = 0
    let culledCount = 0
    let membershipChanged = rigChanged

    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[index]!
      let lod: LodLevel
      if (!unit.inFrustum) {
        culledCount++
        this.desiredLods[index] = -1
        if (this.lastLods[index] !== -1) {
          this.lastLods[index] = -1
          membershipChanged = true
        }
        continue
      }

      if (this.desiredLods[index] === 0) {
        lod = 0
        lod0Count++
        const rig = this.lod0Rigs[index]!
        rig.root.visible = unit.isHero
        rig.root.position.copy(unit.position)
        rig.root.rotation.y = unit.facing
        unit.updateLod0?.(rig, deltaSeconds)
        this.applyHitFlash(unit, rig)
        if (!unit.isHero) rig.root.updateMatrixWorld(true)
      } else if (this.distanceSquared[index]! <= lod1DistanceSquared) {
        lod = 1
        lod1Count++
        this.lod0Rigs[index]!.root.visible = false
      } else {
        lod = 2
        lod2Count++
        this.lod0Rigs[index]!.root.visible = false
      }

      unit.lod = lod
      this.desiredLods[index] = lod
      if (this.lastLods[index] !== lod) {
        this.lastLods[index] = lod
        membershipChanged = true
      }
    }

    this.stats.lod0 = lod0Count
    this.stats.lod1 = lod1Count
    this.stats.lod2 = lod2Count
    this.stats.culled = culledCount

    this.lod1Elapsed += Math.max(0, deltaSeconds)
    this.lod2Elapsed += Math.max(0, deltaSeconds)
    if (membershipChanged || this.lod1Elapsed >= this.lod1Interval) {
      this.updateLod1()
      this.lod1Elapsed = 0
    }
    if (membershipChanged || this.lod2Elapsed >= this.lod2Interval) {
      this.updateLod2()
      this.lod2Elapsed = 0
    }
    this.lod0Instances.update(this.desiredLods, this.outlineEnabled)
    this.healthBars.update(camera)
  }

  // 质量或外部设置改变后仍受最高画质档位预算限制。
  setQualityCap(cap: number): void {
    this.qualityCap = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : 0
    this.lastLods.fill(-1)
  }

  // 切换画质时清除旧预算覆盖，允许近景数量按档位自由升降。
  setQuality(quality: QualityLevel): void {
    this.quality = quality
    this.qualityCap = undefined
    this.lastLods.fill(-1)
  }

  // 实时切换全部近景单位模型的描边。
  setOutlineEnabled(enabled: boolean): void {
    this.outlineEnabled = enabled
    for (let index = 0; index < this.lod0Rigs.length; index++) {
      setOutlinesVisible(this.lod0Rigs[index]!.root, enabled)
    }
    this.lod0Instances.setOutlineEnabled(enabled)
  }

  // 返回最近一帧的可见单位和距离层级统计。
  getStats(): { lod0: number; lod1: number; lod2: number; culled: number } {
    return this.stats
  }

  // 只释放当前管理器拥有的几何、材质和实例网格。
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const rig of this.lod0Rigs) rig.root.removeFromParent()
    this.lod0Instances.dispose()
    for (const mesh of Object.values(this.lod1Meshes)) this.disposeInstanceMesh(mesh)
    for (const mesh of Object.values(this.lod2Meshes)) this.disposeInstanceMesh(mesh)
    this.healthBars.dispose()
    this.outlineMaterial.dispose()
    this.lod0Pools.clear()
  }

  // 初始化时预热 instanceColor，避免第一次渲染产生延迟分配。
  private createInstanceMesh(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    capacity: number,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity)
    mesh.count = 0
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    for (let index = 0; index < capacity; index++) mesh.setColorAt(index, this.white)
    if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    this.scene.add(mesh)
    return mesh
  }

  // 仅在实例数据准备阶段创建外观键，不在渲染帧中生成字符串。
  private appearanceSignature(unit: LodManagedUnit): string {
    const troopId = (unit as LodManagedUnit & { troopId?: string }).troopId
    return `${unit.faction}:${troopId ?? `${unit.squadType}:${unit.weapon}:${unit.hasShield}:${unit.mounted}:tier${unit.tier}`}:${unit.isHero}`
  }

  // 白名单内的近景对象使用原有共享闪白材质，受击结束后还原原始材质。
  private applyHitFlash(unit: LodManagedUnit, rig: Lod0UnitRig): void {
    const flashing = (unit.flashTime ?? 0) > 0
    for (let index = 0; index < rig.meshes.length; index++) {
      const mesh = rig.meshes[index]!
      const original = rig.originalMaterials[index]!
      if (flashing) {
        if (mesh.material !== this.hitFlashMaterial) mesh.material = this.hitFlashMaterial
      } else if (mesh.material !== original) {
        mesh.material = original
      }
    }
  }

  // 把符合兵种外观的单位压紧写入四类低模实例缓冲区。
  private updateLod1(): void {
    this.writeLod1('infantry')
    this.writeLod1('shield')
    this.writeLod1('archer')
    this.writeLod1('cavalry')
  }

  // 每种兵种只扫描固定单位表，按阵营填充位置矩阵和实例色。
  private writeLod1(archetype: Lod1Archetype): void {
    const mesh = this.lod1Meshes[archetype]
    let count = 0
    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[index]!
      if (this.desiredLods[index] !== 1) continue
      const unitArchetype: Lod1Archetype = unit.mounted || unit.squadType === 'cavalry'
        ? 'cavalry'
        : unit.squadType === 'archer'
          ? 'archer'
          : unit.hasShield
            ? 'shield'
            : 'infantry'
      if (unitArchetype !== archetype) continue
      this.setUnitTransform(unit, unitArchetype === 'cavalry' ? 1.8 : 0.72)
      mesh.setMatrixAt(count, this.transform.matrix)
      this.setInstanceFactionColor(mesh, count, unit.faction, 1)
      count++
    }
    mesh.count = count
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }

  // 远景步兵与骑兵分别合批，统一使用低面数剪影几何。
  private updateLod2(): void {
    this.writeLod2(false)
    this.writeLod2(true)
  }

  // 远景实例按是否骑乘压紧写入固定容量的共享网格。
  private writeLod2(mounted: boolean): void {
    const mesh = mounted ? this.lod2Meshes.mounted : this.lod2Meshes.foot
    let count = 0
    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[index]!
      if (this.desiredLods[index] !== 2 || unit.mounted !== mounted) continue
      this.setUnitTransform(unit, mounted ? 0.55 : 0)
      mesh.setMatrixAt(count, this.transform.matrix)
      this.setInstanceFactionColor(mesh, count, unit.faction, 1)
      count++
    }
    mesh.count = count
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }

  // 复用同一变换对象构造骑乘或步行实例矩阵。
  private setUnitTransform(unit: LodManagedUnit, verticalOffset: number): void {
    this.transform.position.set(
      unit.position.x,
      unit.position.y + verticalOffset,
      unit.position.z,
    )
    this.transform.quaternion.setFromAxisAngle(worldUp, unit.facing)
    this.transform.scale.set(1, 1, 1)
    this.transform.updateMatrix()
  }

  // 阵营颜色和暗化后的血条底色通过同一组复用颜色对象写入。
  private setInstanceFactionColor(
    mesh: THREE.InstancedMesh,
    index: number,
    faction: LodManagedUnit['faction'],
    brightness: number,
  ): void {
    this.factionColor.copy(this.factionColors[faction]).multiplyScalar(brightness)
    mesh.setColorAt(index, this.factionColor)
  }

  // 移除网格并释放由当前实例持有的 GPU 资源。
  private disposeInstanceMesh(mesh: THREE.InstancedMesh): void {
    this.scene.remove(mesh)
    mesh.dispose()
  }
}
