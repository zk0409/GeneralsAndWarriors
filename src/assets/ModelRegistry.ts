import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneSkinnedModel } from 'three/examples/jsm/utils/SkeletonUtils.js'

type ModelFallbackFactory = () => THREE.Object3D | Promise<THREE.Object3D>

// GLB 源模型只加载一次，实例克隆可独立挂载到场景中。
export class ModelRegistry {
  private readonly loader = new GLTFLoader()
  private readonly modelCache = new Map<string, Promise<THREE.Object3D | null>>()

  async loadModel(unitId: string): Promise<THREE.Object3D | null> {
    const safeId = encodeURIComponent(unitId)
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
  }
}

export const modelRegistry = new ModelRegistry()
