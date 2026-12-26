import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  ACTOR_MODEL_IDS, BoneAtlasBatches, modelRegistry,
  type ActorModelId, type AnimatedModelInstance, type BoneAtlasSource,
} from '../assets/ModelRegistry'
import type { LodManagedUnit } from '../types/battle'

export function actorModelId(unit: LodManagedUnit): ActorModelId {
  const hero = unit.isHero || (unit as LodManagedUnit & { isGeneral?: boolean }).isGeneral === true
  const enemy = unit.faction === 'enemy' || unit.faction === 'bandit'
  const ranged = unit.squadType === 'archer' || unit.weapon === 'bow'
    || (unit as LodManagedUnit & { weaponSubType?: string }).weaponSubType === 'crossbow'
  return hero ? enemy ? 'hero_enemy' : 'hero_ally'
    : ranged ? enemy ? 'ranger_enemy' : 'ranger_ally'
      : enemy ? 'troop_enemy' : 'troop_ally'
}

export function unitSpeed(unit: LodManagedUnit): number {
  const animated = unit as LodManagedUnit & { velocity?: THREE.Vector3; speed?: number }
  return animated.velocity ? Math.hypot(animated.velocity.x, animated.velocity.z) : animated.speed ?? 0
}

interface ActorBatch {
  root: THREE.Object3D
  materials: THREE.MeshToonMaterial[]
  geometry: THREE.BufferGeometry
  mesh: THREE.InstancedMesh
  motion: THREE.InstancedBufferAttribute
  combat: THREE.InstancedBufferAttribute
}

interface ActorPose {
  geometry: THREE.BufferGeometry
  materials: THREE.MeshToonMaterial[]
}

export type MountedSeatReader = (index: number, target: THREE.Vector3) => boolean

// Same-source distant actors use one continuous animated surface. Near actors
// keep their own AnimationMixer and actual GLB skeleton, drawn through an atlas.
export class ActorLodBatches {
  private readonly batches = new Map<ActorModelId, ActorBatch>()
  private readonly animated: BoneAtlasBatches
  private readonly transform = new THREE.Object3D()
  private readonly seat = new THREE.Vector3()
  private readonly time = { value: 0 }
  private readonly runWeights: Float32Array
  private readonly attackWeights: Float32Array
  private readonly blockWeights: Float32Array
  private readonly mountWeights: Float32Array
  private readonly animatedSources: BoneAtlasSource[] = []
  private readonly shadowTransform = new THREE.Object3D()
  private readonly contactShadows: THREE.InstancedMesh
  private readonly contactTexture: THREE.DataTexture
  private revision = modelRegistry.revision
  private loadGeneration = 0
  private disposed = false
  ready = false

  constructor(private readonly scene: THREE.Scene, private readonly units: readonly LodManagedUnit[]) {
    this.animated = new BoneAtlasBatches(scene, Math.max(1, Math.min(36, units.length)), 'Real skeleton actor atlas')
    this.runWeights = new Float32Array(units.length)
    this.attackWeights = new Float32Array(units.length)
    this.blockWeights = new Float32Array(units.length)
    this.mountWeights = new Float32Array(units.length)
    this.contactTexture = this.createContactTexture()
    const contactGeometry = new THREE.CircleGeometry(0.5, 24)
    contactGeometry.rotateX(-Math.PI / 2)
    const contactMaterial = new THREE.MeshBasicMaterial({
      color: '#373849', map: this.contactTexture, transparent: true, opacity: 0.34,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
    })
    this.contactShadows = new THREE.InstancedMesh(contactGeometry, contactMaterial, Math.max(1, units.length))
    this.contactShadows.name = 'Soft instanced actor contact shadows'
    this.contactShadows.count = 0
    this.contactShadows.castShadow = false
    this.contactShadows.receiveShadow = false
    this.contactShadows.frustumCulled = false
    this.contactShadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.scene.add(this.contactShadows)
    this.loadCrowd()
  }

  updateAnimated(actors: ReadonlyMap<number, { instance: AnimatedModelInstance }>, outlined: ReadonlySet<number>): void {
    this.animatedSources.length = 0
    for (const [index, { instance }] of actors) {
      if (!instance.root.visible) continue
      instance.setBatchedRendering(true)
      const parts = outlined.has(index) ? [...instance.renderMeshes, ...instance.outlineMeshes] : instance.renderMeshes
      this.animatedSources.push({
        meshes: parts,
        flash: Math.min(1, Math.max(0, this.units[index]!.flashTime ?? 0) * 9),
      })
    }
    this.animated.update(this.animatedSources)
  }

  update(desiredLods: Int8Array, animatedIndices: ReadonlySet<number>, time: number, seatReader?: MountedSeatReader): number {
    if (this.revision !== modelRegistry.revision) {
      this.revision = modelRegistry.revision
      this.clearCrowd()
      this.animated.clear()
      this.loadCrowd()
    }
    const dt = Math.max(0, Math.min(0.1, time - this.time.value))
    this.time.value = time
    const blend = 1 - Math.exp(-dt * 10)
    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[index]!
      const action = unit as LodManagedUnit & { attackTime?: number; attackDuration?: number; blocking?: boolean }
      const running = THREE.MathUtils.clamp(unitSpeed(unit) / 2.8, 0, 1)
      this.runWeights[index] += (running - this.runWeights[index]!) * blend
      this.attackWeights[index] += (Number((action.attackTime ?? 0) > 0) - this.attackWeights[index]!) * blend
      this.blockWeights[index] += (Number(action.blocking === true) - this.blockWeights[index]!) * blend
      this.mountWeights[index] += (Number(unit.mounted) - this.mountWeights[index]!) * blend
    }
    let total = 0
    for (const [id, batch] of this.batches) {
      let count = 0
      for (let index = 0; index < this.units.length; index++) {
        const unit = this.units[index]!
        if (desiredLods[index] === -1 || animatedIndices.has(index) || unit.hp <= 0 || actorModelId(unit) !== id) continue
        const running = this.runWeights[index]!
        const phase = index * 2.39996
        const action = unit as LodManagedUnit & { attackTime?: number; attackDuration?: number }
        const duration = Math.max(0.08, action.attackDuration ?? 0.5)
        const progress = THREE.MathUtils.clamp(1 - (action.attackTime ?? 0) / duration, 0, 1)
        this.transform.position.copy(unit.position)
        if (unit.mounted) {
          this.transform.position.y += seatReader?.(index, this.seat) ? this.seat.y - unit.position.y - 0.88 : 0.76
        }
        this.transform.rotation.set(0, unit.facing, 0)
        this.transform.scale.setScalar(1)
        this.transform.updateMatrix()
        batch.mesh.setMatrixAt(count, this.transform.matrix)
        batch.motion.setXYZW(count, running, phase, this.mountWeights[index]!, Math.min(1, (unit.flashTime ?? 0) * 9))
        batch.combat.setXYZW(count, progress, this.attackWeights[index]!, this.blockWeights[index]!, 0)
        count++
      }
      batch.mesh.count = count
      batch.mesh.visible = count > 0
      if (count > 0) {
        batch.mesh.instanceMatrix.needsUpdate = true
        batch.motion.needsUpdate = true
        batch.combat.needsUpdate = true
      }
      total += count
    }
    this.updateContactShadows(desiredLods)
    return total
  }

  get animatedDrawBatches(): number { return this.animated.drawBatches }

  dispose(): void {
    this.disposed = true
    this.loadGeneration++
    this.clearCrowd()
    this.animated.dispose()
    this.contactShadows.removeFromParent()
    this.contactShadows.dispose()
    this.contactTexture.dispose()
    this.contactShadows.geometry.dispose()
    const contactMaterial = this.contactShadows.material as THREE.Material
    contactMaterial.dispose()
  }

  private clearCrowd(): void {
    for (const batch of this.batches.values()) {
      batch.mesh.removeFromParent()
      batch.mesh.customDepthMaterial?.dispose()
      batch.mesh.customDistanceMaterial?.dispose()
      batch.mesh.dispose()
      batch.geometry.dispose()
      for (const material of batch.materials) material.dispose()
      modelRegistry.releaseModel(batch.root)
    }
    this.batches.clear()
    this.ready = false
  }

  private loadCrowd(): void {
    const generation = ++this.loadGeneration
    void Promise.all(ACTOR_MODEL_IDS.map(id => this.load(id, generation)))
      .then(results => { if (generation === this.loadGeneration) this.ready = !this.disposed && results.every(Boolean) })
      .catch(() => { if (generation === this.loadGeneration) this.ready = false })
  }

  private async load(id: ActorModelId, generation: number): Promise<boolean> {
    const root = await modelRegistry.loadModel(`${id}_lod`)
    if (!root) return false
    if (this.disposed || generation !== this.loadGeneration) { modelRegistry.releaseModel(root); return false }
    root.updateMatrixWorld(true)
    const idle = this.extractPose(root, 'Actor_LOD_Idle')
    if (!idle) {
      modelRegistry.releaseModel(root)
      return false
    }
    const { geometry, materials: sourceMaterials } = idle
    const run = this.extractPose(root, 'Actor_LOD_Run')
    const dualPose = run !== null && this.matchingTopology(geometry, run.geometry)
    if (run && dualPose) {
      geometry.setAttribute('actorRunPosition', run.geometry.getAttribute('position').clone())
      geometry.setAttribute('actorRunNormal', run.geometry.getAttribute('normal').clone())
    }
    run?.geometry.dispose()
    const materials = sourceMaterials.map(source => {
      const material = source.clone()
      this.installCrowdMotion(material, dualPose, source)
      return material
    })
    const motion = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, this.units.length) * 4), 4).setUsage(THREE.DynamicDrawUsage)
    const combat = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, this.units.length) * 4), 4).setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute('actorMotion', motion)
    geometry.setAttribute('actorCombat', combat)
    const mesh = new THREE.InstancedMesh(geometry, materials.length > 1 ? materials : materials[0]!, Math.max(1, this.units.length))
    mesh.name = `Continuous same-source crowd ${id}`
    mesh.userData.sourceModelId = `${id}_lod`
    mesh.userData.continuousAnimation = dualPose ? 'same-topology-pose-morph-and-gait' : 'same-source-continuous-gait'
    mesh.count = 0
    mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
    mesh.customDistanceMaterial = new THREE.MeshDistanceMaterial()
    this.installCrowdMotion(mesh.customDepthMaterial, dualPose)
    this.installCrowdMotion(mesh.customDistanceMaterial, dualPose)
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.scene.add(mesh)
    this.batches.set(id, { root, materials, geometry, mesh, motion, combat })
    return true
  }

  // 颜色与投影共用时间和顶点变形；只有颜色通道需要法线混合和受击闪白。
  private installCrowdMotion(material: THREE.Material, dualPose: boolean, source?: THREE.MeshToonMaterial): void {
    const sourceCacheKey = source?.customProgramCacheKey() ?? material.type
    material.onBeforeCompile = (shader, renderer) => {
      source?.onBeforeCompile(shader, renderer)
      shader.uniforms.actorTime = this.time
      shader.vertexShader = `uniform float actorTime;
attribute vec4 actorMotion;
attribute vec4 actorCombat;
${dualPose ? 'attribute vec3 actorRunPosition;' : ''}
${dualPose && source ? 'attribute vec3 actorRunNormal;' : ''}
${source ? 'varying float actorFlash;' : ''}
${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float actorRun = actorMotion.x * (1.0 - actorMotion.z);
float actorPhase = actorTime * 10.8 + actorMotion.y;
float actorSide = position.x < 0.0 ? -1.0 : 1.0;
float actorLeg = 1.0 - smoothstep(0.72, 1.04, position.y);
float actorStride = sin(actorPhase + (actorSide < 0.0 ? 0.0 : 3.14159265)) * actorRun;
${dualPose ? 'transformed = mix(transformed, actorRunPosition, actorRun * 0.72);' : ''}
transformed.z += actorStride * actorLeg * 0.22;
transformed.y += max(0.0, -cos(actorPhase + (actorSide < 0.0 ? 0.0 : 3.14159265))) * actorLeg * actorRun * 0.075;
float actorUpper = smoothstep(0.92, 1.45, position.y);
transformed.z += actorUpper * actorRun * 0.065;
transformed.y += sin(actorPhase * 2.0) * actorRun * 0.018;
transformed.x += sin(actorTime * 2.3 + actorMotion.y + position.y * 4.0) * smoothstep(1.18, 1.65, position.y) * 0.008;
transformed.y += sin(actorTime * 2.6 + actorMotion.y) * actorUpper * 0.006;
float riderLeg = clamp((1.0 - position.y) / 0.9, 0.0, 1.0);
transformed.x += actorSide * (sin(riderLeg * 2.4) * 0.31 + riderLeg * 0.08) * actorMotion.z;
transformed.y += riderLeg * 0.18 * actorMotion.z;
transformed.z += sin(riderLeg * 3.14159265) * 0.25 * actorMotion.z;
float actorSwing = sin(actorCombat.x * 3.14159265) * actorCombat.y;
float actorArm = smoothstep(0.20, 0.40, abs(position.x)) * smoothstep(0.87, 1.18, position.y);
transformed.z += actorArm * (actorSwing * 0.40 + actorCombat.z * 0.18);
transformed.y += actorArm * (actorSwing * 0.10 + actorCombat.z * 0.13);
transformed.z += actorUpper * actorSwing * 0.10;
${source ? 'actorFlash = actorMotion.w;' : ''}`,
      )
      if (!source) return
      if (dualPose) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <beginnormal_vertex>',
          '#include <beginnormal_vertex>\nobjectNormal = normalize(mix(objectNormal, actorRunNormal, actorMotion.x * (1.0 - actorMotion.z) * 0.72));',
        )
      }
      shader.fragmentShader = `varying float actorFlash;\n${shader.fragmentShader}`.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.88, 0.69) * actorFlash * 0.62;',
      )
    }
    material.customProgramCacheKey = () => `${sourceCacheKey}-same-source-continuous-crowd-v5-${Number(dualPose)}`
  }

  private updateContactShadows(desiredLods: Int8Array): void {
    let count = 0
    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[index]!
      if (desiredLods[index] === -1 || unit.hp <= 0) continue
      this.shadowTransform.position.set(unit.position.x, unit.position.y + 0.012, unit.position.z)
      this.shadowTransform.rotation.set(0, 0, 0)
      this.shadowTransform.scale.set(unit.mounted ? 1.56 : 0.86, 1, unit.mounted ? 2.05 : 1.2)
      this.shadowTransform.updateMatrix()
      this.contactShadows.setMatrixAt(count++, this.shadowTransform.matrix)
    }
    this.contactShadows.count = count
    this.contactShadows.visible = count > 0
    if (count > 0) this.contactShadows.instanceMatrix.needsUpdate = true
  }

  private createContactTexture(): THREE.DataTexture {
    const size = 32
    const data = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (x + 0.5) / size * 2 - 1
        const dy = (y + 0.5) / size * 2 - 1
        const radius = Math.sqrt(dx * dx + dy * dy)
        const alpha = Math.pow(Math.max(0, 1 - radius), 2.2)
        const offset = (y * size + x) * 4
        data[offset] = 255
        data[offset + 1] = 255
        data[offset + 2] = 255
        data[offset + 3] = Math.round(alpha * 255)
      }
    }
    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
    texture.magFilter = THREE.LinearFilter
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.needsUpdate = true
    return texture
  }

  private matchingTopology(a: THREE.BufferGeometry, b: THREE.BufferGeometry): boolean {
    for (const name of ['position', 'uv'] as const) {
      const left = a.getAttribute(name)
      const right = b.getAttribute(name)
      if (!left || !right || left.count !== right.count || left.itemSize !== right.itemSize) return false
      if (name === 'uv') {
        for (let index = 0; index < left.count; index++) {
          if (Math.abs(left.getX(index) - right.getX(index)) > 0.00001 || Math.abs(left.getY(index) - right.getY(index)) > 0.00001) return false
        }
      }
    }
    if (Boolean(a.index) !== Boolean(b.index) || a.index?.count !== b.index?.count) return false
    if (a.index && b.index) for (let index = 0; index < a.index.count; index++) if (a.index.getX(index) !== b.index.getX(index)) return false
    return true
  }

  private poseNode(root: THREE.Object3D, nodeName: string): THREE.Object3D | undefined {
    let found: THREE.Object3D | undefined
    root.traverse(object => {
      const suffix = object.name.startsWith(nodeName) ? object.name.slice(nodeName.length) : ''
      if (!found && (object.name === nodeName || /^\.\d{3}$/.test(suffix) || /^\d{3}$/.test(suffix))) found = object
    })
    return found
  }

  private extractPose(root: THREE.Object3D, nodeName: string): ActorPose | null {
    const node = this.poseNode(root, nodeName)
    if (!node) return null
    const parts: THREE.BufferGeometry[] = []
    const materials: THREE.MeshToonMaterial[] = []
    const materialIndices = new Map<THREE.Material, number>()
    const groups: Array<{ start: number; count: number; materialIndex: number }> = []
    let vertexOffset = 0
    node.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material]
      if (!sourceMaterials.every((material): material is THREE.MeshToonMaterial => material instanceof THREE.MeshToonMaterial)) return
      const geometry = object.geometry.index ? object.geometry.toNonIndexed() : object.geometry.clone()
      for (const name of Object.keys(geometry.attributes)) if (!['position', 'normal', 'uv'].includes(name)) geometry.deleteAttribute(name)
      geometry.applyMatrix4(object.matrixWorld)
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
      const position = geometry.getAttribute('position')
      if (!geometry.getAttribute('uv')) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(position.count * 2), 2))
      const sourceGroups = geometry.groups.length ? geometry.groups : [{ start: 0, count: position.count, materialIndex: 0 }]
      for (const group of sourceGroups) {
        const material = sourceMaterials[group.materialIndex ?? 0]
        if (!material?.visible || group.count <= 0) continue
        let materialIndex = materialIndices.get(material)
        if (materialIndex === undefined) {
          materialIndex = materials.length
          materialIndices.set(material, materialIndex)
          materials.push(material)
        }
        groups.push({ start: vertexOffset + group.start, count: group.count, materialIndex })
      }
      geometry.clearGroups()
      parts.push(geometry)
      vertexOffset += position.count
    })
    const merged = parts.length === 1 ? parts[0]! : parts.length > 1 ? mergeGeometries(parts, false) : null
    if (parts.length > 1) for (const part of parts) part.dispose()
    if (!merged || !materials.length) { merged?.dispose(); return null }
    merged.clearGroups()
    for (const group of groups) merged.addGroup(group.start, group.count, group.materialIndex)
    return { geometry: merged, materials }
  }
}
