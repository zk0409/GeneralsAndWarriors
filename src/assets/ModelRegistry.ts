import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneSkinnedModel } from 'three/examples/jsm/utils/SkeletonUtils.js'

type ModelFallbackFactory = () => THREE.Object3D | Promise<THREE.Object3D>

// GLB 源模型只加载一次，实例克隆可独立挂载到场景中。
export class ModelRegistry {
  private readonly loader = new GLTFLoader()
  private readonly modelCache = new Map<string, Promise<THREE.Object3D | null>>()
  private readonly registered = new Set<string>()
  private manifestPromise: Promise<Set<string>> | null = null

  // 手动注册允许部署后热插拔并清除之前的失败缓存。
  registerExternalModel(unitId: string): void {
    if (!unitId) return
    this.registered.add(unitId)
    this.modelCache.delete(encodeURIComponent(unitId))
  }

  async loadModel(unitId: string, forceNetwork = false): Promise<THREE.Object3D | null> {
    if (!unitId) return null
    // 空清单直接返回程序模型，避免每个兵种都请求一次不存在的 GLB。
    if (!forceNetwork && !this.registered.has(unitId)) {
      this.manifestPromise ??= fetch('/models/manifest.json')
        .then(async (response) => {
          if (!response.ok) return new Set<string>()
          const manifest = await response.json() as { models?: unknown }
          return new Set(Array.isArray(manifest.models) ? manifest.models.filter((id): id is string => typeof id === 'string') : [])
        })
        .catch(() => new Set<string>())
      if (!(await this.manifestPromise).has(unitId) && !this.registered.has(unitId)) return null
    }
    const safeId = encodeURIComponent(unitId)
    if (forceNetwork) this.modelCache.delete(safeId)
    let modelPromise = this.modelCache.get(safeId)
    if (!modelPromise) {
      modelPromise = this.loader
        .loadAsync(`/models/${safeId}.glb`)
        .then((gltf) => gltf.scene)
        .catch(() => null)
      this.modelCache.set(safeId, modelPromise)
    }

    const model = await modelPromise
    return model ? cloneSkinnedModel(model) : null
  }

  async loadOrFallback(unitId: string, fallbackFactory: ModelFallbackFactory): Promise<THREE.Object3D> {
    try {
      const model = await this.loadModel(unitId)
      if (model) return model
      return await fallbackFactory()
    } catch {
      return new THREE.Group()
    }
  }

  // 清除索引但不释放克隆仍在使用的共享 GLB 资源。
  clearCache(): void {
    this.modelCache.clear()
    this.manifestPromise = null
  }
}

export const modelRegistry = new ModelRegistry()
