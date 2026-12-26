import * as THREE from 'three'
import type { AnimatedModelInstance } from '../assets/ModelRegistry'
import type { Lod0UnitRig } from '../engine/UnitRigTypes'
import { getToonMaterial } from '../engine/ToonMaterialFactory'
import type { LodManagedUnit } from '../types/battle'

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
  private readonly plainMaterial = getToonMaterial('#FFFFFF', { rimColor: '#FFF3C4', rimIntensity: 0.26 })
  private readonly coloredMaterial = getToonMaterial('#FFFFFF', { vertexColors: true, rimColor: '#FFF3C4', rimIntensity: 0.26 })

  constructor(
    private readonly scene: THREE.Scene,
    private readonly units: readonly LodManagedUnit[],
    private readonly rigs: readonly Lod0UnitRig[],
  ) { this.rebuild() }

  update(desiredLods: Int8Array, actors: ReadonlyMap<number, { instance: AnimatedModelInstance }>): void {
    if (this.rigs.some((rig, index) => rig !== this.previousRigs[index] || (rig.root.userData.visualVersion ?? 0) !== this.versions[index])) {
      this.rebuild()
    }
    for (const batch of this.batches) {
      let count = 0
      for (const source of batch.sources) {
        const unit = this.units[source.index]!
        const actor = actors.get(source.index)
        if (desiredLods[source.index] === -1 || (unit.hp <= 0 && !actor?.instance.root.visible)) continue
        if (source.kind === 'horse' && !unit.mounted) continue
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
      batch.mesh.instanceMatrix.needsUpdate = true
      if (batch.mesh.instanceColor) batch.mesh.instanceColor.needsUpdate = true
    }
  }

  dispose(): void {
    for (const batch of this.batches) {
      this.scene.remove(batch.mesh)
      batch.mesh.dispose()
    }
    this.batches.length = 0
  }

  private rebuild(): void {
    this.dispose()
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
        mesh.geometry.clearGroups()
        const material = mesh.geometry.hasAttribute('color') ? this.coloredMaterial : this.plainMaterial
        const key = `${mesh.geometry.uuid}:${material.uuid}`
        let batch = byGeometry.get(key)
        if (!batch) {
          batch = { geometry: mesh.geometry, material, sources: [] }
          byGeometry.set(key, batch)
        }
        const original = rig.originalMaterials[partIndex] as THREE.MeshToonMaterial | undefined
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
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.setColorAt(0, this.white)
      if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
      this.scene.add(mesh)
      this.batches.push({ mesh, sources: source.sources })
    }
  }
}
