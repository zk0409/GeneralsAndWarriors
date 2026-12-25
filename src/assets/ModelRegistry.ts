import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneSkinnedModel } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { getToonMaterial } from '../engine/ToonMaterialFactory'

export type ModelAnimationState = 'Idle' | 'Run' | 'Attack' | 'Block' | 'Death'

export interface AnimatedModelInstance {
  readonly root: THREE.Object3D
  readonly mixer: THREE.AnimationMixer
  readonly battleProfile: Readonly<ExternalBattleProfile> | null
  readonly drawPasses: number
  hasAnimation(state: ModelAnimationState): boolean
  setState(state: ModelAnimationState, fadeSeconds?: number): void
  update(deltaSeconds: number): void
  dispose(): void
}

// manifest.battleVisuals[id] describes fixed GLB equipment. Missing data causes a procedural fallback.
// Example: { mounted:false, weapon:'dao', weaponSubType:'one_handed', hasShield:true }.
export interface ExternalBattleProfile {
  mounted: boolean
  weapon: 'dao' | 'spear' | 'bow'
  weaponSubType?: string
  hasShield: boolean
  training?: boolean
}

type ModelFallbackFactory = () => THREE.Object3D | Promise<THREE.Object3D>

const MODEL_IDS = new Set(['hero', 'infantry', 'archer', 'cavalry', 'horse', 'castle'])
const MODEL_HEIGHTS: Record<string, number> = {
  hero: 1.9,
  infantry: 1.8,
  archer: 1.8,
  cavalry: 1.85,
  horse: 1.55,
  castle: 8,
}

// Two heroes are allowed, with at most four render passes per actor.
export const MAX_ANIMATED_MODEL_PASSES = 4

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

// GLB 只在 manifest 确认存在后请求；空清单会直接使用程序模型。
export class ModelRegistry {
  private readonly loader = new GLTFLoader()
  private readonly modelCache = new Map<string, ModelCacheEntry>()
  private readonly registered = new Map<string, ExternalBattleProfile | null>()
  private readonly modelReleases = new WeakMap<THREE.Object3D, () => void>()
  private manifestPromise: Promise<{
    ids: Set<string>
    battleVisuals: Map<string, ExternalBattleProfile>
  }> | null = null
  private cacheRevision = 0

  get revision(): number { return this.cacheRevision }

  // 手动注册允许部署后热插拔并清除之前的失败缓存。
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

  // 非动画模型不再使用时调用，避免 source cache 持有过期 GLB。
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

    let normalized: ReturnType<ModelRegistry['cloneNormalized']>
    try {
      normalized = this.cloneNormalized(source.gltf.scene, unitId)
    } catch {
      lease.release()
      return null
    }
    const { root, model } = normalized
    // 动画只绑定资产内部，避免根运动覆盖单位定位与落地修正。
    const mixer = new THREE.AnimationMixer(model)
    const actions = new Map<ModelAnimationState, THREE.AnimationAction>()
    const clips = source.gltf.animations
    const aliases: Record<ModelAnimationState, RegExp> = {
      Idle: /idle|stand|wait/i,
      Run: /run|walk|move|jog/i,
      Attack: /attack|hit|slash|strike|shoot/i,
      Block: /block|guard|defend/i,
      Death: /death|die|dead|fall/i,
    }
    for (const state of Object.keys(aliases) as ModelAnimationState[]) {
      const clip = clips.find((candidate) => aliases[state].test(candidate.name))
      if (!clip) continue
      const action = mixer.clipAction(clip)
      if (state === 'Death') {
        action.setLoop(THREE.LoopOnce, 1)
        action.clampWhenFinished = true
      }
      actions.set(state, action)
    }
    let currentState: ModelAnimationState | null = actions.has('Idle') ? 'Idle' : null
    if (currentState) actions.get(currentState)!.play()
    let released = false

    return {
      root,
      mixer,
      battleProfile: lease.profile,
      drawPasses: source.drawPasses,
      hasAnimation: state => actions.has(state),
      setState(state, fadeSeconds = 0.16) {
        const next = actions.get(state)
        if (!next || state === currentState) return
        const previous = currentState ? actions.get(currentState) : undefined
        if (previous) previous.fadeOut(fadeSeconds)
        next.reset().fadeIn(fadeSeconds).play()
        currentState = state
      },
      update(deltaSeconds) {
        if (!released) mixer.update(Math.max(0, deltaSeconds))
      },
      dispose: () => {
        if (released) return
        released = true
        mixer.stopAllAction()
        mixer.uncacheRoot(model)
        this.disposeCloneSkeletons(root)
        root.removeFromParent()
        lease.release()
      },
    }
  }

  async loadOrFallback(unitId: string, fallbackFactory: ModelFallbackFactory): Promise<THREE.Object3D> {
    try {
      const model = await this.loadModel(unitId)
      if (model) return model
    } catch { /* 外部 GLB 缺失时继续走程序模型。 */ }
    try {
      return await fallbackFactory()
    } catch {
      return new THREE.Group()
    }
  }

  // 活动实例通过 lease 保留源资源；最后一个实例释放后清理退役缓存。
  clearCache(): void {
    for (const unitId of this.modelCache.keys()) this.retireEntry(unitId)
    this.manifestPromise = null
    this.cacheRevision++
  }

  private async getManifest(): Promise<{
    ids: Set<string>
    battleVisuals: Map<string, ExternalBattleProfile>
  }> {
    this.manifestPromise ??= fetch(`${import.meta.env.BASE_URL}models/manifest.json`)
      .then(async (response) => {
        const manifest = response.ok
          ? await response.json() as { models?: unknown; battleVisuals?: unknown }
          : {}
        const ids = new Set(Array.isArray(manifest.models)
          ? manifest.models.filter((id): id is string => typeof id === 'string' && MODEL_IDS.has(id))
          : [])
        const battleVisuals = new Map<string, ExternalBattleProfile>()
        if (manifest.battleVisuals && typeof manifest.battleVisuals === 'object') {
          for (const [id, value] of Object.entries(manifest.battleVisuals)) {
            if (!ids.has(id) || !value || typeof value !== 'object') continue
            const profile = value as Partial<ExternalBattleProfile>
            if (typeof profile.mounted !== 'boolean' || typeof profile.hasShield !== 'boolean'
              || !['dao', 'spear', 'bow'].includes(profile.weapon ?? '')) continue
            battleVisuals.set(id, {
              mounted: profile.mounted,
              weapon: profile.weapon!,
              hasShield: profile.hasShield,
              ...(typeof profile.weaponSubType === 'string' ? { weaponSubType: profile.weaponSubType } : {}),
              ...(typeof profile.training === 'boolean' ? { training: profile.training } : {}),
            })
          }
        }
        return { ids, battleVisuals }
      })
      .catch(() => ({ ids: new Set<string>(), battleVisuals: new Map<string, ExternalBattleProfile>() }))
    return this.manifestPromise
  }

  private async acquireSource(unitId: string, forceNetwork: boolean): Promise<ModelLease | null> {
    if (!MODEL_IDS.has(unitId)) return null
    const requestRevision = this.cacheRevision
    const manifest = await this.getManifest()
    // Do not let a stale manifest request repopulate a cache retired during the fetch.
    if (requestRevision !== this.cacheRevision) return null
    if (!forceNetwork && !this.registered.has(unitId) && !manifest.ids.has(unitId)) return null
    const profile = this.registered.has(unitId)
      ? this.registered.get(unitId) ?? null
      : manifest.battleVisuals.get(unitId) ?? null
    if (forceNetwork) {
      this.retireEntry(unitId)
      this.cacheRevision++
    }
    let entry = this.modelCache.get(unitId)
    if (!entry) {
      entry = { promise: Promise.resolve(null), source: null, references: 0, retired: false }
      const loadingEntry = entry
      loadingEntry.promise = this.loader.loadAsync(`${import.meta.env.BASE_URL}models/${unitId}.glb`)
        .then((gltf) => {
          const source = this.prepareSource(gltf)
          loadingEntry.source = source
          this.disposeRetiredSource(loadingEntry)
          return source
        })
        .catch(() => null)
      this.modelCache.set(unitId, loadingEntry)
    }

    // Hold a reference before awaiting so clearCache cannot dispose a source mid-load.
    const acquiredEntry = entry
    acquiredEntry.references++
    const source = await acquiredEntry.promise
    let released = false
    const release = () => {
      if (released) return
      released = true
      acquiredEntry.references--
      this.disposeRetiredSource(acquiredEntry)
    }
    if (!source) {
      release()
      return null
    }
    return { source, profile, release }
  }

  private retireEntry(unitId: string): void {
    const entry = this.modelCache.get(unitId)
    if (!entry) return
    this.modelCache.delete(unitId)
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
    root.traverse((object) => {
      if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton)
    })
    for (const skeleton of skeletons) skeleton.dispose()
  }

  // 克隆保留独立骨架，并把资产统一放到底面 y=0、符合程序单位的比例。
  private cloneNormalized(
    source: THREE.Object3D,
    unitId: string,
  ): { root: THREE.Group; model: THREE.Object3D } {
    const model = cloneSkinnedModel(source)
    const presentation = new THREE.Group()
    presentation.add(model)
    const bounds = new THREE.Box3().setFromObject(presentation)
    const size = bounds.getSize(new THREE.Vector3())
    const center = bounds.getCenter(new THREE.Vector3())
    const height = Math.max(0.001, size.y)
    const scale = MODEL_HEIGHTS[unitId]! / height
    presentation.scale.setScalar(scale)
    presentation.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale)
    const root = new THREE.Group()
    root.add(presentation)
    root.updateMatrixWorld(true)
    return { root, model }
  }

  // GLB gets owned toon-material clones, so scene-level disposeAll cannot orphan its cache.
  private prepareSource(gltf: GLTF): ModelSource {
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    const textures = new Set<THREE.Texture>()
    const converted = new Map<THREE.Material, THREE.MeshToonMaterial>()
    let drawPasses = 0
    gltf.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      object.castShadow = false
      object.receiveShadow = false
      geometries.add(object.geometry)
      const convert = (source: THREE.Material): THREE.MeshToonMaterial => {
        const cached = converted.get(source)
        if (cached) return cached
        for (const value of Object.values(source)) {
          if (value instanceof THREE.Texture) textures.add(value)
        }
        const input = source as THREE.MeshStandardMaterial
        const base = getToonMaterial(input.color?.getHex() ?? 0xffffff, {
          side: input.side,
          transparent: input.transparent,
          opacity: input.opacity,
          alphaTest: input.alphaTest,
          depthWrite: input.depthWrite,
          vertexColors: input.vertexColors,
          rimColor: '#FFF0C6',
          rimIntensity: 0.16,
          rimPower: 2.15,
        })
        const material = base.clone()
        material.onBeforeCompile = base.onBeforeCompile
        material.customProgramCacheKey = base.customProgramCacheKey
        material.map = input.map ?? null
        materials.add(material)
        converted.set(source, material)
        return material
      }
      const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material]
      const nextMaterials = sourceMaterials.map(convert)
      object.material = Array.isArray(object.material) ? nextMaterials : nextMaterials[0]!
      const renderPasses = (material: THREE.Material) =>
        material.transparent && material.side === THREE.DoubleSide && !material.forceSinglePass ? 2 : 1
      const groups = object.geometry.groups as Array<{ materialIndex?: number }>
      drawPasses += Array.isArray(object.material)
        ? groups.reduce((total: number, group: { materialIndex?: number }) => {
            const material = nextMaterials[group.materialIndex ?? 0]
            return total + (material ? renderPasses(material) : 0)
          }, 0)
        : (groups.length || 1) * renderPasses(nextMaterials[0]!)
    })
    for (const source of converted.keys()) source.dispose()
    return { gltf, geometries, materials, textures, drawPasses }
  }
}

export const modelRegistry = new ModelRegistry()
