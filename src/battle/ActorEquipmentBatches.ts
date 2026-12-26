import * as THREE from 'three'
import {
  BoneAtlasBatches, modelRegistry,
  type ActorModelId, type AnimatedModelInstance, type BoneAtlasSource,
} from '../assets/ModelRegistry'
import type { Lod0UnitRig } from '../engine/UnitRigTypes'
import { getToonMaterial } from '../engine/ToonMaterialFactory'
import type { LodManagedUnit } from '../types/battle'
import { actorModelId } from './ActorLodBatches'
import type { StirrupTargets } from '../assets/MountedLegIK'

type EquipmentKind = 'weapon' | 'shield' | 'horse' | 'back'
interface EquipmentSource {
  index: number
  mesh: THREE.Mesh
  kind: EquipmentKind
  color: THREE.Color
}
interface EquipmentBatch {
  mesh: THREE.InstancedMesh
  sources: EquipmentSource[]
}
interface MountedHorse {
  root: THREE.Object3D
  mixer: THREE.AnimationMixer
  meshes: THREE.Mesh[]
  seat: THREE.Object3D | null
  stirrups?: StirrupTargets
  seatPosition: THREE.Vector3
  runWeight: number
  loadingRevision: number
  idle?: THREE.AnimationAction
  gallop?: THREE.AnimationAction
}
function under(object: THREE.Object3D, parent: THREE.Object3D): boolean {
  for (let candidate: THREE.Object3D | null = object; candidate; candidate = candidate.parent) {
    if (candidate === parent) return true
  }
  return false
}

// 近景武器矩阵来自真实手骨；全部武器、盾和马跨角色合批。
export class ActorEquipmentBatches {
  private readonly batches: EquipmentBatch[] = []
  private readonly versions: number[] = []
  private readonly previousRigs: Lod0UnitRig[] = []
  private readonly inverse = new THREE.Matrix4()
  private readonly relative = new THREE.Matrix4()
  private readonly matrix = new THREE.Matrix4()
  private readonly white = new THREE.Color(0xffffff)
  private readonly horses = new Map<number, MountedHorse>()
  private readonly pendingHorses = new Map<number, number>()
  private readonly horseAtlas: BoneAtlasBatches
  private readonly horseSources: BoneAtlasSource[] = []
  private readonly unavailableHorses = new Set<number>()
  private modelRevision = modelRegistry.revision
  private disposedFlag = false
  private readonly plainMaterial = getToonMaterial('#FFFFFF', { rimColor: '#FFF3C4', rimIntensity: 0.26 })
  private readonly coloredMaterial = getToonMaterial('#FFFFFF', { vertexColors: true, rimColor: '#FFF3C4', rimIntensity: 0.26 })

  constructor(
    private readonly scene: THREE.Scene,
    private readonly units: readonly LodManagedUnit[],
    private readonly rigs: readonly Lod0UnitRig[],
  ) {
    this.horseAtlas = new BoneAtlasBatches(scene, Math.max(36, units.length), 'Riderless horse skeleton atlas')
    this.rebuild()
  }

  prepareMounts(deltaSeconds: number, desiredLods: Int8Array): void {
    if (this.modelRevision !== modelRegistry.revision) {
      this.modelRevision = modelRegistry.revision
      this.clearHorses()
      this.horseAtlas.clear()
    }
    this.horseSources.length = 0
    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[index]!
      if (!unit.mounted || unit.hp <= 0 || desiredLods[index] === -1) {
        const horse = this.horses.get(index)
        if (horse) { horse.root.visible = false }
        continue
      }
      const horse = this.horses.get(index)
      if (!horse) {
        if (!this.pendingHorses.has(index) && !this.unavailableHorses.has(index)) void this.loadMountedHorse(index)
        continue
      }
      horse.root.visible = true
      horse.root.position.copy(unit.position)
      horse.root.rotation.set(0, unit.facing, 0)
      const movement = unit as LodManagedUnit & { velocity?: THREE.Vector3; speed?: number }
      const speed = THREE.MathUtils.clamp((movement.velocity
        ? Math.hypot(movement.velocity.x, movement.velocity.z) : movement.speed ?? 0) / 5.2, 0, 1)
      horse.runWeight += (speed - horse.runWeight) * (1 - Math.exp(-Math.max(0, deltaSeconds) * 8))
      horse.idle?.setEffectiveWeight(horse.gallop ? 1 - horse.runWeight : 1)
      horse.gallop?.setEffectiveWeight(horse.idle ? horse.runWeight : 1).setEffectiveTimeScale(0.80 + speed * 0.42)
      horse.mixer.update(Math.max(0, deltaSeconds))
      horse.root.updateMatrixWorld(true)
      horse.seatPosition.copy(unit.position)
      if (horse.seat) horse.seat.getWorldPosition(horse.seatPosition)
      else horse.seatPosition.y += 1.70
      this.horseSources.push({ meshes: horse.meshes })
    }
    this.horseAtlas.update(this.horseSources)
  }

  getMountedSeat(index: number, target: THREE.Vector3): boolean {
    const horse = this.horses.get(index)
    if (!horse?.root.visible) return false
    target.copy(horse.seatPosition)
    return true
  }

  get horseDrawBatches(): number { return this.horseAtlas.drawBatches }

  getStirrups(index: number): StirrupTargets | undefined {
    return this.horses.get(index)?.stirrups
  }

  update(desiredLods: Int8Array, actors: ReadonlyMap<number, { instance: AnimatedModelInstance; modelId: ActorModelId }>): void {
    if (this.rigs.some((rig, index) => rig !== this.previousRigs[index] || (rig.root.userData.visualVersion ?? 0) !== this.versions[index])) {
      this.rebuild()
    }
    for (const batch of this.batches) {
      let count = 0
      for (const source of batch.sources) {
        const unit = this.units[source.index]!
        const actor = actors.get(source.index)
        if (desiredLods[source.index] === -1 || (unit.hp <= 0 && !actor?.instance.root.visible)) continue
        // Both ranger detail levels already include their authored quiver.
        if (source.kind === 'back' && actorModelId(unit).startsWith('ranger_')) continue
        if (source.kind === 'horse' && (!unit.mounted || this.horses.has(source.index))) continue
        if (source.kind === 'shield' && (!unit.hasShield || unit.weapon === 'bow')) continue
        const rig = this.rigs[source.index]!
        const anchor = source.kind === 'weapon' ? actor?.instance.weaponBoneAnchor
          : source.kind === 'shield' ? actor?.instance.shieldBoneAnchor : null
        if (anchor && actor?.instance.root.visible) {
          const oldAnchor = source.kind === 'weapon' ? rig.weaponAnchor : rig.shieldAnchor
          this.inverse.copy(oldAnchor.matrixWorld).invert()
          this.relative.multiplyMatrices(this.inverse, source.mesh.matrixWorld)
          this.matrix.multiplyMatrices(anchor.matrixWorld, this.relative)
        } else this.matrix.copy(source.mesh.matrixWorld)
        batch.mesh.setMatrixAt(count, this.matrix)
        batch.mesh.setColorAt(count, source.color)
        count++
      }
      batch.mesh.count = count
      batch.mesh.visible = count > 0
      batch.mesh.instanceMatrix.needsUpdate = true
      if (batch.mesh.instanceColor) batch.mesh.instanceColor.needsUpdate = true
    }
  }

  dispose(): void {
    this.disposedFlag = true
    for (const batch of this.batches) {
      this.scene.remove(batch.mesh)
      batch.mesh.dispose()
    }
    this.batches.length = 0
    this.clearHorses()
    this.horseAtlas.dispose()
  }

  private rebuild(): void {
    for (const batch of this.batches) {
      this.scene.remove(batch.mesh)
      batch.mesh.dispose()
    }
    this.batches.length = 0
    const byGeometry = new Map<string, {
      geometry: THREE.BufferGeometry
      material: THREE.Material
      sources: EquipmentSource[]
    }>()
    for (let index = 0; index < this.rigs.length; index++) {
      const rig = this.rigs[index]!
      for (let partIndex = 0; partIndex < rig.meshes.length; partIndex++) {
        const mesh = rig.meshes[partIndex]!
        let kind: EquipmentKind | null = under(mesh, rig.weaponAnchor) ? 'weapon'
          : under(mesh, rig.shieldAnchor) ? 'shield'
          : rig.horse && under(mesh, rig.horse.horseRoot) ? 'horse'
          : mesh.geometry.userData.modularAssetId === 'feather-quiver' ? 'back' : null
        if (!kind) continue
        // 身体、头发、旧披风和装饰冠不进入任何渲染批次。
        const original = rig.originalMaterials[partIndex] as THREE.MeshToonMaterial | undefined
        const material = original?.map || original?.alphaMap ? original
          : mesh.geometry.hasAttribute('color') ? this.coloredMaterial : this.plainMaterial
        const key = `${mesh.geometry.uuid}:${material.uuid}`
        let batch = byGeometry.get(key)
        if (!batch) {
          batch = { geometry: mesh.geometry, material, sources: [] }
          byGeometry.set(key, batch)
        }
        batch.sources.push({ index, mesh, kind, color: original?.color?.clone() ?? this.white.clone() })
      }
      this.versions[index] = rig.root.userData.visualVersion ?? 0
      this.previousRigs[index] = rig
    }
    for (const [key, source] of byGeometry) {
      const mesh = new THREE.InstancedMesh(source.geometry, source.material, Math.max(1, source.sources.length))
      mesh.name = `VRM hand equipment and mounts ${key}`
      mesh.count = 0
      mesh.frustumCulled = false
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.setColorAt(0, this.white)
      if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
      this.scene.add(mesh)
      this.batches.push({ mesh, sources: source.sources })
    }
  }

  private async loadMountedHorse(index: number): Promise<void> {
    const revision = modelRegistry.revision
    this.pendingHorses.set(index, revision)
    const root = await modelRegistry.loadModel('horse')
    if (!root) {
      if (this.pendingHorses.get(index) === revision) this.pendingHorses.delete(index)
      if (revision === modelRegistry.revision && !this.disposedFlag) this.unavailableHorses.add(index)
      return
    }
    if (this.pendingHorses.get(index) !== revision || revision !== modelRegistry.revision || this.disposedFlag) {
      modelRegistry.releaseModel(root)
      if (this.pendingHorses.get(index) === revision) this.pendingHorses.delete(index)
      return
    }
    const clips = root.animations ?? []
    const idleClip = clips.find(clip => /idle|stand|rest/i.test(clip.name))
    const gallopClip = clips.find(clip => /gallop|run|canter/i.test(clip.name))
    const mixer = new THREE.AnimationMixer(root)
    const idle = idleClip ? mixer.clipAction(idleClip).play() : undefined
    const gallop = gallopClip ? mixer.clipAction(gallopClip).setEffectiveWeight(0).play() : undefined
    if (idle && idleClip) idle.time = index * 0.193 % Math.max(0.01, idleClip.duration)
    if (gallop && gallopClip) gallop.time = index * 0.193 % Math.max(0.01, gallopClip.duration)
    let seat: THREE.Object3D | null = null
    const meshes: THREE.Mesh[] = []
    root.traverse(object => {
      if (!seat && /^(?:SaddleSeat|seat_mount|rider_seat)$/i.test(object.name)) seat = object
      if (object instanceof THREE.Mesh && object.visible) {
        object.castShadow = true
        object.receiveShadow = true
        meshes.push(object)
      }
    })
    if (!meshes.length) { mixer.stopAllAction(); modelRegistry.releaseModel(root); this.pendingHorses.delete(index); return }
    const left = root.getObjectByName('Stirrup_L')
    const right = root.getObjectByName('Stirrup_R')
    const stirrups = left && right ? { left, right } : undefined
    const horse: MountedHorse = { root, mixer, meshes, seat, stirrups, seatPosition: new THREE.Vector3(), runWeight: 0, loadingRevision: revision, idle, gallop }
    this.horses.set(index, horse)
    this.pendingHorses.delete(index)
  }

  private clearHorses(): void {
    for (const horse of this.horses.values()) {
      horse.mixer.stopAllAction()
      horse.mixer.uncacheRoot(horse.root)
      modelRegistry.releaseModel(horse.root)
    }
    this.horses.clear()
    this.pendingHorses.clear()
    this.unavailableHorses.clear()
    this.horseSources.length = 0
  }

}
