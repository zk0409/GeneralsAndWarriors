import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneSkinnedModel } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { getOutlineMaterial, getToonMaterial } from '../engine/ToonMaterialFactory'

export type ModelAnimationState = 'Idle' | 'Run' | 'Attack' | 'Block' | 'Death'
export const ACTOR_MODEL_IDS = ['hero_ally', 'troop_ally', 'hero_enemy', 'troop_enemy'] as const
export type ActorModelId = typeof ACTOR_MODEL_IDS[number]

export interface AnimatedModelInstance {
  readonly root: THREE.Object3D
  readonly mixer: THREE.AnimationMixer
  readonly battleProfile: Readonly<ExternalBattleProfile> | null
  readonly drawPasses: number
  readonly weaponBoneAnchor: THREE.Object3D | null
  readonly shieldBoneAnchor: THREE.Object3D | null
  hasAnimation(state: ModelAnimationState): boolean
  setState(state: ModelAnimationState, fadeSeconds?: number, restart?: boolean, durationSeconds?: number): void
  setEquipment(weapon: 'dao' | 'spear' | 'bow', mounted: boolean): void
  setHitFlash(intensity: number): void
  setOutlineEnabled(enabled: boolean): void
  update(deltaSeconds: number): void
  dispose(): void
}

// 旧外部资产配置仍可读取；新角色的装备通过手部骨骼实时挂接。
export interface ExternalBattleProfile {
  mounted: boolean
  weapon: 'dao' | 'spear' | 'bow'
  weaponSubType?: string
  hasShield: boolean
  training?: boolean
}

type ModelFallbackFactory = () => THREE.Object3D | Promise<THREE.Object3D>
const MODEL_IDS = new Set<string>([
  'hero', 'infantry', 'archer', 'cavalry', 'horse', 'castle',
  ...ACTOR_MODEL_IDS, ...ACTOR_MODEL_IDS.map(id => `${id}_lod`),
])
const MODEL_HEIGHTS: Record<string, number> = { hero: 1.8, infantry: 1.8, archer: 1.8, cavalry: 1.8, horse: 1.55, castle: 8 }
const AUTHORED_ACTOR_IDS = new Set<string>([...ACTOR_MODEL_IDS, ...ACTOR_MODEL_IDS.map(id => `${id}_lod`)])
export const MAX_ANIMATED_MODEL_PASSES = 6
const FACE_PART = /face|skin|eye|brow|mouth/i

interface ModelSource {
  gltf: GLTF
  geometries: Set<THREE.BufferGeometry>
  materials: Set<THREE.Material>
  textures: Set<THREE.Texture>
  drawPasses: number
}
interface ModelCacheEntry {
  promise: Promise<ModelSource | null>
  source: ModelSource | null
  references: number
  retired: boolean
}
interface ModelLease {
  source: ModelSource
  profile: ExternalBattleProfile | null
  release(): void
}
interface ModelManifest {
  files: Map<string, string>
  battleVisuals: Map<string, ExternalBattleProfile>
}

function boneByName(root: THREE.Object3D, names: RegExp): THREE.Bone | null {
  let found: THREE.Bone | null = null
  root.traverse(object => {
    if (!found && object instanceof THREE.Bone && names.test(object.name)) found = object
  })
  return found
}

export class ModelRegistry {
  private readonly loader = new GLTFLoader()
  private readonly modelCache = new Map<string, ModelCacheEntry>()
  private readonly registered = new Map<string, ExternalBattleProfile | null>()
  private readonly modelReleases = new WeakMap<THREE.Object3D, () => void>()
  private manifestPromise: Promise<ModelManifest> | null = null
  private cacheRevision = 0
  get revision(): number { return this.cacheRevision }

  registerExternalModel(unitId: string, profile?: ExternalBattleProfile): void {
    if (!MODEL_IDS.has(unitId)) return
    this.registered.set(unitId, profile ? { ...profile } : null)
    this.retireEntry(unitId)
    this.cacheRevision++
  }

  async loadModel(unitId: string, forceNetwork = false): Promise<THREE.Object3D | null> {
    const lease = await this.acquireSource(unitId, forceNetwork)
    if (!lease) return null
    try {
      const { root } = this.cloneNormalized(lease.source.gltf.scene, unitId)
      this.modelReleases.set(root, () => {
        this.disposeCloneSkeletons(root)
        root.removeFromParent()
        lease.release()
      })
      return root
    } catch {
      lease.release()
      return null
    }
  }

  releaseModel(root: THREE.Object3D): void {
    const release = this.modelReleases.get(root)
    this.modelReleases.delete(root)
    release?.()
  }

  async loadAnimatedModel(unitId: string, forceNetwork = false): Promise<AnimatedModelInstance | null> {
    const lease = await this.acquireSource(unitId, forceNetwork)
    if (!lease) return null
    const { source } = lease
    if (source.drawPasses < 1 || source.drawPasses > MAX_ANIMATED_MODEL_PASSES) {
      lease.release()
      return null
    }
    const aliases: Record<ModelAnimationState, RegExp> = {
      Idle: /idle|stand|wait/i, Run: /run|walk|move|jog/i,
      Attack: /attack|hit|slash|strike|shoot/i, Block: /block|guard|defend/i, Death: /death|die|dead|fall/i,
    }
    const matchingClip = (state: ModelAnimationState) => source.gltf.animations.find(candidate => candidate.name === state)
      ?? source.gltf.animations.find(candidate => aliases[state].test(candidate.name))
    // 近景真骨骼角色必须完整提供战斗状态；缺项则由同源贴图 LOD 接管。
    if ((Object.keys(aliases) as ModelAnimationState[]).some(state => !matchingClip(state))) {
      lease.release()
      return null
    }
    let normalized: ReturnType<ModelRegistry['cloneNormalized']>
    try { normalized = this.cloneNormalized(source.gltf.scene, unitId) }
    catch { lease.release(); return null }
    const { root, model } = normalized
    const ownedMaterials = new Set<THREE.Material>()
    const flashMaterials: Array<{ material: THREE.MeshToonMaterial; emissive: THREE.Color; intensity: number }> = []
    const outlineMeshes: THREE.Mesh[] = []
    const originals: THREE.Mesh[] = []
    model.traverseVisible(object => { if (object instanceof THREE.Mesh) originals.push(object) })
    // 每个演员只复制材质参数，原贴图与几何仍由缓存共享。
    const clones = new Map<THREE.Material, THREE.Material>()
    for (const mesh of originals) {
      const sourceMaterial = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
      const cloneMaterial = (material: THREE.Material) => {
        let clone = clones.get(material)
        if (!clone) {
          clone = material.clone()
          clone.onBeforeCompile = material.onBeforeCompile
          clone.customProgramCacheKey = material.customProgramCacheKey
          clones.set(material, clone)
          ownedMaterials.add(clone)
          if (clone instanceof THREE.MeshToonMaterial) {
            flashMaterials.push({ material: clone, emissive: clone.emissive.clone(), intensity: clone.emissiveIntensity })
          }
        }
        return clone
      }
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(cloneMaterial) : cloneMaterial(mesh.material)
      // 面部、皮肤与眼睫毛禁用扩壳；只为衣发网格创建柔和轮廓。
      const names = `${mesh.name} ${Array.isArray(mesh.material) ? mesh.material.map(mat => mat.name).join(' ') : mesh.material.name}`
      if (FACE_PART.test(names) || mesh.userData.noOutline === true) continue
      const sharedOutline = getOutlineMaterial('#3A2D45', 0.0032)
      const outlineMaterial = sharedOutline.clone()
      const alphaSource = sourceMaterial as THREE.MeshStandardMaterial
      outlineMaterial.transparent = alphaSource.transparent
      outlineMaterial.opacity = alphaSource.opacity
      outlineMaterial.alphaTest = alphaSource.alphaTest
      outlineMaterial.depthWrite = alphaSource.depthWrite
      outlineMaterial.forceSinglePass = true
      outlineMaterial.map = alphaSource.map ?? null
      outlineMaterial.alphaMap = alphaSource.alphaMap ?? null
      outlineMaterial.onBeforeCompile = (shader, renderer) => {
        sharedOutline.onBeforeCompile(shader, renderer)
        if (alphaSource.map) {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <map_fragment>',
            'vec4 melusineOutlineMap = texture2D(map, vMapUv); diffuseColor.a *= melusineOutlineMap.a;',
          )
        }
      }
      outlineMaterial.customProgramCacheKey = () => `melusine-outline-alpha-${alphaSource.alphaTest}-${Boolean(alphaSource.map)}-${Boolean(alphaSource.alphaMap)}`
      ownedMaterials.add(outlineMaterial)
      const outline = mesh instanceof THREE.SkinnedMesh
        ? new THREE.SkinnedMesh(mesh.geometry, outlineMaterial)
        : new THREE.Mesh(mesh.geometry, outlineMaterial)
      outline.name = `${mesh.name}_soft_outline`
      outline.userData.isOutline = true
      outline.position.copy(mesh.position)
      outline.quaternion.copy(mesh.quaternion)
      outline.scale.copy(mesh.scale)
      outline.frustumCulled = false
      outline.castShadow = false
      outline.morphTargetDictionary = mesh.morphTargetDictionary
      outline.morphTargetInfluences = mesh.morphTargetInfluences
      if (mesh instanceof THREE.SkinnedMesh && outline instanceof THREE.SkinnedMesh) {
        outline.bindMode = mesh.bindMode
        outline.bind(mesh.skeleton, mesh.bindMatrix)
        outline.bindMatrixInverse.copy(mesh.bindMatrixInverse)
      }
      mesh.parent?.add(outline)
      outlineMeshes.push(outline)
    }
    const mixer = new THREE.AnimationMixer(model)
    const actions = new Map<ModelAnimationState, THREE.AnimationAction>()
    for (const state of Object.keys(aliases) as ModelAnimationState[]) {
      const clip = matchingClip(state)
      if (!clip) continue
      const action = mixer.clipAction(clip)
      if (state === 'Death' || state === 'Attack') {
        action.setLoop(THREE.LoopOnce, 1)
        action.clampWhenFinished = true
      }
      actions.set(state, action)
    }
    let currentState: ModelAnimationState | null = actions.has('Idle') ? 'Idle' : null
    if (currentState) actions.get(currentState)!.play()
    mixer.update(0)
    root.updateMatrixWorld(true)
    const rightHand = boneByName(model, /^(?:J_Bip_R_Hand|mixamorig:?RightHand|RightHand|hand[._ ]?R|hand_r)$/i)
    const leftHand = boneByName(model, /^(?:J_Bip_L_Hand|mixamorig:?LeftHand|LeftHand|hand[._ ]?L|hand_l)$/i)
    const weaponAnchor = new THREE.Group()
    const shieldAnchor = new THREE.Group()
    weaponAnchor.name = 'weaponBoneAnchor'
    shieldAnchor.name = 'shieldBoneAnchor'
    const handOrientation = new Map<THREE.Bone, THREE.Quaternion>()
    for (const hand of [rightHand, leftHand]) {
      if (hand) handOrientation.set(hand, hand.getWorldQuaternion(new THREE.Quaternion()).invert())
    }
    const attach = (anchor: THREE.Group, hand: THREE.Bone | null, shield: boolean) => {
      if (!hand) return
      hand.add(anchor)
      anchor.position.set(0, 0, 0)
      anchor.quaternion.copy(handOrientation.get(hand)!)
      if (shield) anchor.position.z += 0.015
    }
    attach(weaponAnchor, rightHand ?? leftHand, false)
    attach(shieldAnchor, leftHand, true)
    const legPoses = [
      { bone: boneByName(model, /^(?:J_Bip_L_UpperLeg|mixamorig:?LeftUpLeg|LeftUpperLeg|thigh[._ ]?L)$/i), x: -0.90, z: 0.65 },
      { bone: boneByName(model, /^(?:J_Bip_R_UpperLeg|mixamorig:?RightUpLeg|RightUpperLeg|thigh[._ ]?R)$/i), x: -0.90, z: -0.65 },
      { bone: boneByName(model, /^(?:J_Bip_L_LowerLeg|mixamorig:?LeftLeg|LeftLowerLeg|shin[._ ]?L)$/i), x: 1.15, z: 0 },
      { bone: boneByName(model, /^(?:J_Bip_R_LowerLeg|mixamorig:?RightLeg|RightLowerLeg|shin[._ ]?R)$/i), x: 1.15, z: 0 },
    ].map(pose => {
      const world = pose.bone?.getWorldQuaternion(new THREE.Quaternion()) ?? new THREE.Quaternion()
      const delta = new THREE.Quaternion().setFromEuler(new THREE.Euler(pose.x, 0, pose.z))
      // 两种 VRM 的骨骼局部轴不同，骑乘腿姿统一在角色世界轴计算后转回骨骼局部。
      const adjustment = world.clone().invert().multiply(delta).multiply(world)
      return { ...pose, rest: pose.bone?.quaternion.clone(), adjustment }
    })
    if (source.drawPasses + outlineMeshes.length > MAX_ANIMATED_MODEL_PASSES) {
      mixer.stopAllAction()
      this.disposeCloneSkeletons(root)
      for (const material of ownedMaterials) material.dispose()
      root.removeFromParent()
      lease.release()
      return null
    }
    let mounted = false
    let released = false
    let weapon = 'dao'
    const flashColor = new THREE.Color('#FFF1D7')
    root.userData.resetActorPose = () => {
      for (const action of actions.values()) action.stop()
      currentState = actions.has('Idle') ? 'Idle' : null
      if (currentState) actions.get(currentState)!.reset().play()
    }
    return {
      root, mixer, battleProfile: lease.profile,
      drawPasses: source.drawPasses + outlineMeshes.length,
      weaponBoneAnchor: rightHand || leftHand ? weaponAnchor : null,
      shieldBoneAnchor: leftHand ? shieldAnchor : null,
      hasAnimation: state => actions.has(state),
      setState(state, fadeSeconds = 0.12, restart = false, durationSeconds) {
        const next = actions.get(state)
        if (!next || (state === currentState && !restart)) return
        const previous = currentState ? actions.get(currentState) : undefined
        const timeScale = state === 'Attack' && durationSeconds !== undefined && Number.isFinite(durationSeconds) && durationSeconds > 0
          ? next.getClip().duration / Math.max(0.04, durationSeconds)
          : 1
        next.stopFading().stopWarping()
        next.reset().setEffectiveWeight(1).setEffectiveTimeScale(timeScale).play()
        if (previous && previous !== next) next.crossFadeFrom(previous, fadeSeconds, false)
        else if (!previous) next.fadeIn(fadeSeconds)
        currentState = state
      },
      setEquipment(nextWeapon, nextMounted) {
        mounted = nextMounted
        if (weapon !== nextWeapon) {
          weapon = nextWeapon
          attach(weaponAnchor, weapon === 'bow' ? leftHand ?? rightHand : rightHand ?? leftHand, false)
          if (weapon === 'bow') weaponAnchor.rotateY(Math.PI / 2)
        }
      },
      setHitFlash(intensity) {
        const strength = THREE.MathUtils.clamp(intensity, 0, 1) * 0.72
        for (const source of flashMaterials) {
          const { material } = source
          material.emissive.setRGB(
            source.emissive.r * source.intensity + flashColor.r * strength,
            source.emissive.g * source.intensity + flashColor.g * strength,
            source.emissive.b * source.intensity + flashColor.b * strength,
          )
          material.emissiveIntensity = 1
        }
      },
      setOutlineEnabled(enabled) { for (const outline of outlineMeshes) outline.visible = enabled },
      update(deltaSeconds) {
        if (released) return
        mixer.update(Math.max(0, deltaSeconds))
        if (mounted && currentState !== 'Death') {
          for (const pose of legPoses) {
            if (pose.bone && pose.rest) pose.bone.quaternion.copy(pose.rest).multiply(pose.adjustment)
          }
        }
        root.updateMatrixWorld(true)
      },
      dispose: () => {
        if (released) return
        released = true
        mixer.stopAllAction()
        mixer.uncacheRoot(model)
        this.disposeCloneSkeletons(root)
        for (const material of ownedMaterials) material.dispose()
        root.removeFromParent()
        lease.release()
      },
    }
  }

  async loadOrFallback(unitId: string, fallbackFactory: ModelFallbackFactory): Promise<THREE.Object3D> {
    try { const model = await this.loadModel(unitId); if (model) return model } catch { /* 缺失时保留调用方回退。 */ }
    try { return await fallbackFactory() } catch { return new THREE.Group() }
  }

  clearCache(): void {
    for (const unitId of this.modelCache.keys()) this.retireEntry(unitId)
    this.manifestPromise = null
    this.cacheRevision++
  }

  private async getManifest(): Promise<ModelManifest> {
    this.manifestPromise ??= fetch(`${import.meta.env.BASE_URL}models/manifest.json`)
      .then(async response => {
        const manifest = response.ok ? await response.json() as Record<string, unknown> : {}
        const files = new Map<string, string>()
        for (const item of Array.isArray(manifest.models) ? manifest.models : []) {
          if (typeof item === 'string' && MODEL_IDS.has(item)) {
            files.set(item, item.includes('_ally') || item.includes('_enemy') ? `actors/${item}.glb` : `${item}.glb`)
          } else if (item && typeof item === 'object') {
            const { id, file } = item as { id?: unknown; file?: unknown }
            if (typeof id === 'string' && MODEL_IDS.has(id) && typeof file === 'string') files.set(id, file)
          }
        }
        const actorEntries = Array.isArray(manifest.actors)
          ? manifest.actors
          : manifest.actors && typeof manifest.actors === 'object'
            ? Object.entries(manifest.actors).map(([id, value]) => typeof value === 'string' ? { id, file: value } : { ...(value as object), id })
            : []
        for (const entry of actorEntries) {
          if (!entry || typeof entry !== 'object') continue
          const { id, file, lodFile } = entry as { id?: unknown; file?: unknown; lodFile?: unknown }
          if (typeof id !== 'string' || !MODEL_IDS.has(id)) continue
          files.set(id, typeof file === 'string' ? file : `actors/${id}.glb`)
          files.set(`${id}_lod`, typeof lodFile === 'string' ? lodFile : `actors/${id}_lod.glb`)
        }
        const battleVisuals = new Map<string, ExternalBattleProfile>()
        if (manifest.battleVisuals && typeof manifest.battleVisuals === 'object') {
          for (const [id, value] of Object.entries(manifest.battleVisuals)) {
            if (files.has(id) && value && typeof value === 'object') battleVisuals.set(id, value as ExternalBattleProfile)
          }
        }
        return { files, battleVisuals }
      })
      .catch(() => ({ files: new Map<string, string>(), battleVisuals: new Map<string, ExternalBattleProfile>() }))
    return this.manifestPromise
  }

  private async acquireSource(unitId: string, forceNetwork: boolean): Promise<ModelLease | null> {
    if (!MODEL_IDS.has(unitId)) return null
    const revision = this.cacheRevision
    const manifest = await this.getManifest()
    if (revision !== this.cacheRevision) return null
    if (!forceNetwork && !this.registered.has(unitId) && !manifest.files.has(unitId)) return null
    const profile = this.registered.get(unitId) ?? manifest.battleVisuals.get(unitId) ?? null
    if (forceNetwork) { this.retireEntry(unitId); this.cacheRevision++ }
    let entry = this.modelCache.get(unitId)
    if (!entry) {
      entry = { promise: Promise.resolve(null), source: null, references: 0, retired: false }
      const current = entry
      const file = manifest.files.get(unitId) ?? `${unitId}.glb`
      // 仅允许清单中的同源相对路径，兼容子目录部署。
      if (file.startsWith('/') || file.includes('..') || /^[a-z]+:/i.test(file)) return null
      current.promise = this.loader.loadAsync(`${import.meta.env.BASE_URL}models/${file}`)
        .then(gltf => {
          current.source = this.prepareSource(gltf)
          this.disposeRetiredSource(current)
          return current.source
        }).catch(() => null)
      this.modelCache.set(unitId, current)
    }
    const acquired = entry
    acquired.references++
    const source = await acquired.promise
    let released = false
    const release = () => {
      if (released) return
      released = true
      acquired.references--
      this.disposeRetiredSource(acquired)
    }
    if (!source) { release(); return null }
    return { source, profile, release }
  }

  private retireEntry(id: string): void {
    const entry = this.modelCache.get(id)
    if (!entry) return
    this.modelCache.delete(id)
    entry.retired = true
    this.disposeRetiredSource(entry)
  }
  private disposeRetiredSource(entry: ModelCacheEntry): void {
    if (!entry.retired || entry.references > 0 || !entry.source) return
    for (const geometry of entry.source.geometries) geometry.dispose()
    for (const material of entry.source.materials) material.dispose()
    for (const texture of entry.source.textures) texture.dispose()
    entry.source = null
  }
  private disposeCloneSkeletons(root: THREE.Object3D): void {
    const skeletons = new Set<THREE.Skeleton>()
    root.traverse(object => { if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton) })
    for (const skeleton of skeletons) skeleton.dispose()
  }
  private cloneNormalized(source: THREE.Object3D, unitId: string): { root: THREE.Group; model: THREE.Object3D } {
    const model = cloneSkinnedModel(source)
    const presentation = new THREE.Group()
    presentation.add(model)
    // 新角色与双姿 LOD 共用 Blender 已校准的米制根坐标，不按姿势重新居中或缩放。
    if (!AUTHORED_ACTOR_IDS.has(unitId)) {
      presentation.updateMatrixWorld(true)
      const bounds = new THREE.Box3().setFromObject(presentation)
      const center = bounds.getCenter(new THREE.Vector3())
      const height = Math.max(0.001, bounds.max.y - bounds.min.y)
      const scale = (MODEL_HEIGHTS[unitId] ?? 1.8) / height
      presentation.scale.setScalar(scale)
      presentation.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale)
    }
    const root = new THREE.Group()
    root.userData.sourceModelId = unitId
    root.add(presentation)
    root.updateMatrixWorld(true)
    return { root, model }
  }
  private prepareSource(gltf: GLTF): ModelSource {
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    const textures = new Set<THREE.Texture>()
    const converted = new Map<THREE.Material, THREE.MeshToonMaterial>()
    let drawPasses = 0
    gltf.scene.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      // Blender 的默认 Cube 不是角色部件；不让未蒙皮辅助方块进入游戏或预算。
      if (/^Cube(?:\.?\d{3})?$/.test(object.name) && !(object instanceof THREE.SkinnedMesh)) {
        object.visible = false
        geometries.add(object.geometry)
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material)
        return
      }
      object.castShadow = false
      object.receiveShadow = false
      object.frustumCulled = false
      geometries.add(object.geometry)
      const convert = (source: THREE.Material) => {
        const cached = converted.get(source)
        if (cached) return cached
        for (const value of Object.values(source)) if (value instanceof THREE.Texture) textures.add(value)
        const input = source as THREE.MeshStandardMaterial
        if (input.map) input.map.colorSpace = THREE.SRGBColorSpace
        const base = getToonMaterial(input.color?.getHex() ?? 0xffffff, {
          emissive: input.emissive?.getHex() ?? 0x000000, emissiveIntensity: input.emissiveIntensity,
          side: input.side, transparent: input.transparent, opacity: input.opacity,
          alphaTest: input.alphaTest, depthWrite: input.depthWrite, vertexColors: input.vertexColors,
          rimColor: '#FFF3C4', rimIntensity: 0.26, rimPower: 2.5,
        })
        const material = base.clone()
        material.name = source.name
        material.onBeforeCompile = base.onBeforeCompile
        material.customProgramCacheKey = base.customProgramCacheKey
        material.map = input.map ?? null
        material.alphaMap = input.alphaMap ?? null
        material.emissiveMap = input.emissiveMap ?? null
        material.visible = input.visible
        material.forceSinglePass = true
        materials.add(material)
        converted.set(source, material)
        return material
      }
      const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material]
      const nextMaterials = sourceMaterials.map(convert)
      object.material = Array.isArray(object.material) ? nextMaterials : nextMaterials[0]!
      drawPasses += Array.isArray(object.material)
        ? (object.geometry as THREE.BufferGeometry).groups.filter(group => group.count > 0 && (object.material as THREE.Material[])[group.materialIndex ?? 0]?.visible).length
        : object.material.visible ? 1 : 0
    })
    for (const material of converted.keys()) material.dispose()
    return { gltf, geometries, materials, textures, drawPasses }
  }
}

export const modelRegistry = new ModelRegistry()
