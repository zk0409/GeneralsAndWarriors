import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { ACTOR_MODEL_IDS, modelRegistry, type ActorModelId } from '../assets/ModelRegistry'
import type { LodManagedUnit } from '../types/battle'

export function actorModelId(unit: LodManagedUnit): ActorModelId {
  const hero = unit.isHero || (unit as LodManagedUnit & { isGeneral?: boolean }).isGeneral === true
  const enemy = unit.faction === 'enemy' || unit.faction === 'bandit'
  return hero ? enemy ? 'hero_enemy' : 'hero_ally' : enemy ? 'troop_enemy' : 'troop_ally'
}

export function unitSpeed(unit: LodManagedUnit): number {
  const animated = unit as LodManagedUnit & { velocity?: THREE.Vector3; speed?: number }
  return animated.velocity ? Math.hypot(animated.velocity.x, animated.velocity.z) : animated.speed ?? 0
}

interface PoseBatch {
  geometry: THREE.BufferGeometry
  mesh: THREE.InstancedMesh
  motion: THREE.InstancedBufferAttribute
}
interface ActorBatch {
  root: THREE.Object3D
  materials: Set<THREE.MeshToonMaterial>
  idle: PoseBatch
  run: PoseBatch
}

// 每种贴图角色提供Idle/Run低模姿势；单位仅写入其中一个姿势批次。
export class ActorLodBatches {
  private readonly batches = new Map<ActorModelId, ActorBatch>()
  private readonly transform = new THREE.Object3D()
  private readonly time = { value: 0 }
  private disposed = false
  ready = false

  constructor(private readonly scene: THREE.Scene, private readonly units: readonly LodManagedUnit[]) {
    void Promise.all(ACTOR_MODEL_IDS.map(id => this.load(id)))
      .then(results => { this.ready = !this.disposed && results.every(Boolean) })
      .catch(() => { this.ready = false })
  }

  update(desiredLods: Int8Array, animatedIndices: ReadonlySet<number>, time: number): number {
    this.time.value = time
    let total = 0
    for (const [id, variant] of this.batches) {
      let idleCount = 0
      let runCount = 0
      for (let index = 0; index < this.units.length; index++) {
        const unit = this.units[index]!
        if (desiredLods[index] === -1 || animatedIndices.has(index) || unit.hp <= 0 || actorModelId(unit) !== id) continue
        const speed = unitSpeed(unit)
        const running = THREE.MathUtils.clamp(speed / 2.8, 0, 1)
        const runPose = running > 0.12
        const count = runPose ? runCount++ : idleCount++
        const pose = runPose ? variant.run : variant.idle
        const phase = index * 2.39996
        this.transform.position.copy(unit.position)
        this.transform.position.y += unit.mounted ? 0.9 : runPose ? Math.abs(Math.sin(time * 10.8 + phase)) * running * 0.035 : 0
        this.transform.rotation.set(unit.mounted ? -0.045 : -0.035 * running, unit.facing, Math.sin(time * 5.4 + phase) * running * 0.012)
        this.transform.scale.setScalar(1)
        this.transform.updateMatrix()
        pose.mesh.setMatrixAt(count, this.transform.matrix)
        pose.motion.setXYZW(count, runPose ? running : 0, phase, unit.mounted ? 1 : 0, unit.flashTime && unit.flashTime > 0 ? 1 : 0)
      }
      for (const [pose, count] of [[variant.idle, idleCount], [variant.run, runCount]] as const) {
        pose.mesh.count = count
        pose.mesh.instanceMatrix.needsUpdate = true
        pose.motion.needsUpdate = true
      }
      total += idleCount + runCount
    }
    return total
  }

  dispose(): void {
    this.disposed = true
    for (const batch of this.batches.values()) {
      this.disposePose(batch.idle)
      this.disposePose(batch.run)
      for (const material of batch.materials) material.dispose()
      modelRegistry.releaseModel(batch.root)
    }
    this.batches.clear()
  }

  private async load(id: ActorModelId): Promise<boolean> {
    const root = await modelRegistry.loadModel(`${id}_lod`)
    if (!root) return false
    if (this.disposed) { modelRegistry.releaseModel(root); return false }
    root.updateMatrixWorld(true)
    const idleMaterial = this.firstMaterial(this.poseNode(root, 'Actor_LOD_Idle'))
    const runMaterial = this.firstMaterial(this.poseNode(root, 'Actor_LOD_Run'))
    const idleGeometry = this.extractPoseGeometry(root, 'Actor_LOD_Idle')
    const runGeometry = this.extractPoseGeometry(root, 'Actor_LOD_Run')
    if (!idleMaterial || !runMaterial || !idleGeometry || !runGeometry) {
      idleGeometry?.dispose()
      runGeometry?.dispose()
      modelRegistry.releaseModel(root)
      return false
    }
    const idle = this.createMaterial(idleMaterial)
    const run = idleMaterial === runMaterial ? idle : this.createMaterial(runMaterial)
    this.batches.set(id, {
      root,
      materials: new Set([idle, run]),
      idle: this.createPose(id, 'Idle', idleGeometry, idle),
      run: this.createPose(id, 'Run', runGeometry, run),
    })
    return true
  }

  private createMaterial(sourceMaterial: THREE.MeshToonMaterial): THREE.MeshToonMaterial {
    const material = sourceMaterial.clone()
    const sourceCompile = sourceMaterial.onBeforeCompile
    const sourceCacheKey = sourceMaterial.customProgramCacheKey()
    material.onBeforeCompile = (shader, renderer) => {
      sourceCompile(shader, renderer)
      shader.uniforms.actorTime = this.time
      shader.vertexShader = `uniform float actorTime;
attribute vec4 actorMotion;
varying float actorFlash;
${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float actorPhase = actorTime * 10.8 + actorMotion.y;
float actorLeg = 1.0 - smoothstep(0.60, 0.98, position.y);
float actorSide = position.x < 0.0 ? 0.0 : 3.14159265;
float actorStride = sin(actorPhase + actorSide) * actorMotion.x * (1.0 - actorMotion.z);
transformed.z += actorStride * actorLeg * 0.18;
transformed.y += max(0.0, -cos(actorPhase + actorSide)) * actorLeg * actorMotion.x * 0.035;
transformed.x += sin(actorTime * 2.3 + actorMotion.y + position.y * 4.0) * smoothstep(1.18, 1.65, position.y) * 0.006;
actorFlash = actorMotion.w;`,
      )
      shader.fragmentShader = `varying float actorFlash;\n${shader.fragmentShader}`.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.88, 0.69) * actorFlash * 0.62;',
      )
    }
    material.customProgramCacheKey = () => `${sourceCacheKey}-same-source-actor-lod-v3`
    return material
  }

  private firstMaterial(root: THREE.Object3D | undefined): THREE.MeshToonMaterial | null {
    let found: THREE.MeshToonMaterial | null = null
    root?.traverse(object => {
      if (found || !(object instanceof THREE.Mesh)) return
      const material = Array.isArray(object.material) ? object.material[0] : object.material
      if (material instanceof THREE.MeshToonMaterial) found = material
    })
    return found
  }

  private poseNode(root: THREE.Object3D, nodeName: string): THREE.Object3D | undefined {
    let found: THREE.Object3D | undefined
    root.traverse(object => {
      const suffix = object.name.startsWith(nodeName) ? object.name.slice(nodeName.length) : ''
      const exporterSuffix = /^\.\d{3}$/.test(suffix) || /^\d{3}$/.test(suffix)
      if (!found && (object.name === nodeName || exporterSuffix)) found = object
    })
    return found
  }

  private extractPoseGeometry(root: THREE.Object3D, nodeName: string): THREE.BufferGeometry | null {
    // Blender appends .001 when an earlier build left the same object name in its scene.
    const node = this.poseNode(root, nodeName)
    if (!node) return null
    const parts: THREE.BufferGeometry[] = []
    const meshes: THREE.Mesh[] = []
    if (node instanceof THREE.Mesh) meshes.push(node)
    else node.traverse(object => { if (object instanceof THREE.Mesh) meshes.push(object) })
    for (const object of meshes) {
      const geometry = object.geometry.clone()
      for (const name of Object.keys(geometry.attributes)) {
        if (!['position', 'normal', 'uv'].includes(name)) geometry.deleteAttribute(name)
      }
      geometry.clearGroups()
      geometry.applyMatrix4(object.matrixWorld)
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
      parts.push(geometry)
    }
    const merged = parts.length === 1 ? parts[0]! : parts.length > 1 ? mergeGeometries(parts, false) : null
    if (parts.length > 1) for (const part of parts) part.dispose()
    return merged
  }

  private createPose(id: ActorModelId, pose: 'Idle' | 'Run', geometry: THREE.BufferGeometry, material: THREE.MeshToonMaterial): PoseBatch {
    const motion = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, this.units.length) * 4), 4)
    motion.setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute('actorMotion', motion)
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, this.units.length))
    mesh.name = `VRM same-source crowd ${id} ${pose}`
    mesh.userData.sourceModelId = `${id}_lod`
    mesh.userData.actorPose = pose
    mesh.count = 0
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.scene.add(mesh)
    return { geometry, mesh, motion }
  }

  private disposePose(pose: PoseBatch): void {
    this.scene.remove(pose.mesh)
    pose.mesh.dispose()
    pose.geometry.dispose()
  }
}
