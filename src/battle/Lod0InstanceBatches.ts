import * as THREE from 'three'
import type { Lod0UnitRig } from '../engine/UnitRigTypes'
import type { LodManagedUnit } from '../types/battle'

interface Lod0InstanceSource {
  unitIndex: number
  mesh: THREE.Mesh
  color: THREE.Color
  horsePart: boolean
  vertexColored: boolean
}

interface Lod0InstanceBatch {
  mesh: THREE.InstancedMesh
  outline: boolean
  sources: Lod0InstanceSource[]
}

// 近景静态 rig 以几何签名合批，装备版本变化时重建来源表。
export class Lod0InstanceBatches {
  private readonly batches: Lod0InstanceBatch[] = []
  private readonly versionByRig: number[]
  private readonly rigByIndex: Lod0UnitRig[]
  private readonly white = new THREE.Color(0xffffff)
  private readonly hitFlash = new THREE.Color(2.5, 2.5, 2.5)

  constructor(
    private readonly scene: THREE.Scene,
    private readonly units: readonly LodManagedUnit[],
    private readonly rigs: readonly Lod0UnitRig[],
    private readonly lod0Material: THREE.Material,
    private readonly lod0VertexColorMaterial: THREE.Material,
    private readonly outlineMaterial: THREE.Material,
    private readonly maximumInstances: number,
  ) {
    this.versionByRig = rigs.map((rig) => rig.root.userData.visualVersion ?? 0)
    this.rigByIndex = [...rigs]
    this.rebuildSources()
  }

  // 描边批次整体切换，LOD0 实体网格不受影响。
  setOutlineEnabled(enabled: boolean): void {
    for (const batch of this.batches) {
      if (batch.outline) batch.mesh.visible = enabled
    }
  }

  // 装备替换会调整实体数组，此处刷新来源并扩容真实实例上限。
  update(desiredLods: Int8Array, outlineEnabled: boolean): void {
    let changed = false
    for (let index = 0; index < this.rigs.length; index++) {
      if (
        this.rigs[index] !== this.rigByIndex[index]
        || (this.rigs[index]!.root.userData.visualVersion ?? 0) !== this.versionByRig[index]
      ) {
        changed = true
        break
      }
    }
    if (changed) this.rebuildSources()

    for (const batch of this.batches) {
      let count = 0
      for (const source of batch.sources) {
        const unit = this.units[source.unitIndex]!
        if (
          desiredLods[source.unitIndex] !== 0
          || unit.isHero
          || unit.hp <= 0
          || (source.horsePart && !unit.mounted)
        ) continue
        batch.mesh.setMatrixAt(count, source.mesh.matrixWorld)
        if (!batch.outline && batch.mesh.instanceColor) {
          batch.mesh.setColorAt(count, unit.flashTime && unit.flashTime > 0
            ? (source.vertexColored ? this.hitFlash : this.white)
            : source.color)
        }
        count++
      }
      batch.mesh.count = count
      batch.mesh.instanceMatrix.needsUpdate = true
      if (batch.mesh.instanceColor) batch.mesh.instanceColor.needsUpdate = true
      batch.mesh.visible = !batch.outline || outlineEnabled
    }
  }

  // 实例网格只释放自身缓冲，模型几何继续由场景级缓存持有。
  dispose(): void {
    for (const batch of this.batches) {
      this.scene.remove(batch.mesh)
      batch.mesh.dispose()
    }
    this.batches.length = 0
  }

  // 所有来源按几何与描边类型分组，容量取真实部件数。
  private rebuildSources(): void {
    const sourcesByKey = new Map<string, { geometry: THREE.BufferGeometry; outline: boolean; sources: Lod0InstanceSource[] }>()
    for (let unitIndex = 0; unitIndex < this.rigs.length; unitIndex++) {
      const unit = this.units[unitIndex]!
      if (unit.isHero) continue
      const rig = this.rigs[unitIndex]!
      for (const part of rig.meshes) {
        part.geometry.clearGroups()
        this.addSource(sourcesByKey, unitIndex, rig, part, false)
        const outline = part.parent?.children.find(
          (child): child is THREE.Mesh => child instanceof THREE.Mesh && child.userData.isOutline === true,
        )
        if (outline && !this.isTinyDecoration(outline.geometry)) {
          this.addSource(sourcesByKey, unitIndex, rig, outline, true)
        }
      }
    }
    for (const batch of this.batches) batch.sources.length = 0
    for (const [key, entry] of sourcesByKey) {
      let batch = this.batches.find((item) => `${item.mesh.geometry.uuid}:${item.outline ? 1 : 0}` === key)
      const partsByUnit = new Map<number, number>()
      for (const source of entry.sources) {
        partsByUnit.set(source.unitIndex, (partsByUnit.get(source.unitIndex) ?? 0) + 1)
      }
      const capacity = Math.max(1, [...partsByUnit.values()]
        .sort((a, b) => b - a)
        .slice(0, this.maximumInstances)
        .reduce((total, parts) => total + parts, 0))
      if (!batch) {
        const mesh = new THREE.InstancedMesh(
          entry.geometry,
          entry.outline ? this.outlineMaterial : entry.geometry.hasAttribute('color') ? this.lod0VertexColorMaterial : this.lod0Material,
          capacity,
        )
        mesh.name = entry.outline ? 'LOD0 outline parts' : 'LOD0 articulated parts'
        mesh.count = 0
        mesh.frustumCulled = false
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        if (!entry.outline) {
          for (let index = 0; index < mesh.instanceMatrix.count; index++) mesh.setColorAt(index, this.white)
        }
        if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
        this.scene.add(mesh)
        batch = { mesh, outline: entry.outline, sources: [] }
        this.batches.push(batch)
      } else if (batch.mesh.instanceMatrix.count < capacity) {
        // 武器批次容量按真实最大并发量增长，不再为每单位乘固定部件常数。
        this.scene.remove(batch.mesh)
        batch.mesh.dispose()
        const mesh = new THREE.InstancedMesh(
          entry.geometry,
          entry.outline ? this.outlineMaterial : entry.geometry.hasAttribute('color') ? this.lod0VertexColorMaterial : this.lod0Material,
          capacity,
        )
        mesh.name = entry.outline ? 'LOD0 outline parts' : 'LOD0 articulated parts'
        mesh.count = 0
        mesh.frustumCulled = false
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        if (!entry.outline) {
          for (let index = 0; index < mesh.instanceMatrix.count; index++) mesh.setColorAt(index, this.white)
        }
        if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
        this.scene.add(mesh)
        batch.mesh = mesh
      }
      batch.sources.push(...entry.sources)
    }
    for (let index = this.batches.length - 1; index >= 0; index--) {
      const batch = this.batches[index]!
      const key = `${batch.mesh.geometry.uuid}:${batch.outline ? 1 : 0}`
      if (sourcesByKey.has(key)) continue
      this.scene.remove(batch.mesh)
      batch.mesh.dispose()
      this.batches.splice(index, 1)
    }
    for (let index = 0; index < this.rigs.length; index++) {
      this.versionByRig[index] = this.rigs[index]!.root.userData.visualVersion ?? 0
      this.rigByIndex[index] = this.rigs[index]!
    }
  }

  // 微小装饰在近景实例中省去独立背面描边批次。
  private isTinyDecoration(geometry: THREE.BufferGeometry): boolean {
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    return (geometry.boundingSphere?.radius ?? 0) <= 0.12
  }

  // 根据实体父链标记战马部件，以便下马时从批次中隐藏。
  private addSource(
    map: Map<string, { geometry: THREE.BufferGeometry; outline: boolean; sources: Lod0InstanceSource[] }>,
    unitIndex: number,
    rig: Lod0UnitRig,
    mesh: THREE.Mesh,
    outline: boolean,
  ): void {
    const key = `${mesh.geometry.uuid}:${outline ? 1 : 0}`
    let entry = map.get(key)
    if (!entry) {
      entry = { geometry: mesh.geometry, outline, sources: [] }
      map.set(key, entry)
    }
    // 批次重建可能恰逢受击闪白，必须从原材质表读取持久颜色。
    const material = rig.originalMaterials[rig.meshes.indexOf(mesh)]
      ?? (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material)
    const vertexColored = mesh.geometry.hasAttribute('color')
    const color = vertexColored
      ? this.white.clone()
      : 'color' in material && material.color instanceof THREE.Color
        ? material.color.clone()
        : this.white.clone()
    let parent: THREE.Object3D | null = mesh
    let horsePart = false
    while (parent && parent !== rig.root) {
      if (parent === rig.horse?.horseRoot) {
        horsePart = true
        break
      }
      parent = parent.parent
    }
    entry.sources.push({ unitIndex, mesh, color, horsePart, vertexColored })
  }
}
