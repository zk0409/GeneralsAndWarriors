import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneSkinnedModel } from 'three/examples/jsm/utils/SkeletonUtils.js'

type ModelFallbackFactory = () => THREE.Object3D | Promise<THREE.Object3D>

interface PortraitPalette {
  cloth: string
  armor: string
  accent: string
  hair: string
  background: string
}

const PORTRAIT_PALETTES: Record<'commander' | 'ranger' | 'noble' | 'enemy', PortraitPalette> = {
  commander: {
    cloth: '#C83E37',
    armor: '#7A302C',
    accent: '#D9A441',
    hair: '#20252B',
    background: '#E8D6B2',
  },
  ranger: {
    cloth: '#3A8C7D',
    armor: '#31574F',
    accent: '#B5A06A',
    hair: '#28372E',
    background: '#D7E1C9',
  },
  noble: {
    cloth: '#2B4C7E',
    armor: '#263B5B',
    accent: '#D9A441',
    hair: '#26212B',
    background: '#D8DDEA',
  },
  enemy: {
    cloth: '#4A4E59',
    armor: '#343840',
    accent: '#9A6A43',
    hair: '#242429',
    background: '#D8D0C6',
  },
}

function getPortraitPalette(assetId: string): PortraitPalette {
  const normalizedId = assetId.toLowerCase()
  if (normalizedId.includes('commander')) return PORTRAIT_PALETTES.commander
  if (normalizedId.includes('ranger')) return PORTRAIT_PALETTES.ranger
  if (normalizedId.includes('noble')) return PORTRAIT_PALETTES.noble
  return PORTRAIT_PALETTES.enemy
}

// 使用矢量绘制国风将领头像，供缺失的外部立绘立即回退。
export function createFallbackPortraitUrl(assetId: string): string {
  const palette = getPortraitPalette(assetId)
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 320">
      <defs>
        <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1">
          <stop stop-color="${palette.background}"/>
          <stop offset="1" stop-color="#B9A989"/>
        </linearGradient>
        <linearGradient id="cloth" x1="0" y1="0" x2="0" y2="1">
          <stop stop-color="${palette.cloth}"/>
          <stop offset="1" stop-color="${palette.armor}"/>
        </linearGradient>
      </defs>
      <rect width="256" height="320" rx="24" fill="url(#paper)"/>
      <path d="M18 278 42 242 69 228 94 204 162 204 187 228 214 242 238 278 238 320 18 320Z" fill="url(#cloth)" stroke="#302923" stroke-width="7"/>
      <path d="M93 205 128 233 163 205 181 320 75 320Z" fill="${palette.accent}" stroke="#302923" stroke-width="6"/>
      <path d="M83 115Q82 57 128 54Q174 57 173 115L169 164Q161 203 128 208Q95 203 87 164Z" fill="${palette.hair}" stroke="#302923" stroke-width="7"/>
      <path d="M97 111Q128 82 159 111L157 162Q150 190 128 194Q106 190 99 162Z" fill="#E8C9A6" stroke="#302923" stroke-width="6"/>
      <path d="M105 140h9m28 0h9" stroke="#302923" stroke-width="7" stroke-linecap="round"/>
      <path d="M119 168q9 7 18 0" fill="none" stroke="#8D453D" stroke-width="5" stroke-linecap="round"/>
      <path d="M72 100Q77 49 128 40Q179 49 184 100L166 91 157 73 128 83 99 73 90 91Z" fill="${palette.armor}" stroke="#302923" stroke-width="7"/>
      <path d="M117 47V16h22v31M95 57 79 33m82 24 16-24" fill="none" stroke="${palette.accent}" stroke-width="8" stroke-linecap="round"/>
      <path d="M56 282h144M46 298h164" stroke="${palette.accent}" stroke-width="5" opacity=".75"/>
      <circle cx="128" cy="128" r="112" fill="none" stroke="${palette.accent}" stroke-width="5" opacity=".8"/>
    </svg>`
  return 'data:' + 'image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}

// 按需缓存 GLB 模型与 PNG 立绘，并在加载失败时静默回退。
export class AssetRegistry {
  private readonly loader = new GLTFLoader()
  private readonly modelCache = new Map<string, Promise<THREE.Object3D | null>>()
  private readonly portraitCache = new Map<string, Promise<string>>()
  private readonly portraitObjectUrls = new Set<string>()
  private cacheVersion = 0

  async loadModelOrFallback(
    assetId: string,
    fallbackFactory: ModelFallbackFactory,
  ): Promise<THREE.Object3D> {
    let modelPromise = this.modelCache.get(assetId)
    if (!modelPromise) {
      modelPromise = this.loader
        .loadAsync(`/assets/models/${assetId}.glb`)
        .then((gltf) => gltf.scene)
        .catch(() => null)
      this.modelCache.set(assetId, modelPromise)
    }

    try {
      const model = await modelPromise
      if (model) return cloneSkinnedModel(model)
    } catch {
      // 网络与模型解析失败时使用程序化模型。
    }

    try {
      return await fallbackFactory()
    } catch {
      // 自定义回退失败时返回空组，避免产生未处理的加载异常。
      return new THREE.Group()
    }
  }

  async getPortraitUrl(assetId: string): Promise<string> {
    let portraitPromise = this.portraitCache.get(assetId)
    if (!portraitPromise) {
      portraitPromise = this.loadPortraitOrFallback(assetId)
      this.portraitCache.set(assetId, portraitPromise)
    }
    return portraitPromise
  }

  // 清空模型与立绘缓存，并释放已创建的临时图片 URL。
  clearCache(): void {
    this.cacheVersion += 1
    for (const modelPromise of this.modelCache.values()) {
      void modelPromise.then((model) => {
        if (model) this.disposeModel(model)
      })
    }
    this.modelCache.clear()
    this.portraitCache.clear()
    for (const objectUrl of this.portraitObjectUrls) URL.revokeObjectURL(objectUrl)
    this.portraitObjectUrls.clear()
  }

  private async loadPortraitOrFallback(assetId: string): Promise<string> {
    const fallbackUrl = createFallbackPortraitUrl(assetId)
    if (typeof fetch !== 'function' || typeof URL.createObjectURL !== 'function') return fallbackUrl

    const cacheVersion = this.cacheVersion
    try {
      const response = await fetch(`/assets/portraits/${assetId}.png`)
      if (!response.ok) return fallbackUrl
      const blob = await response.blob()
      if (!blob.type.startsWith('image/')) return fallbackUrl
      const objectUrl = URL.createObjectURL(blob)
      if (cacheVersion !== this.cacheVersion) {
        URL.revokeObjectURL(objectUrl)
        return fallbackUrl
      }
      this.portraitObjectUrls.add(objectUrl)
      return objectUrl
    } catch {
      // 缺失或不可访问的 PNG 使用内置 SVG 立绘。
      return fallbackUrl
    }
  }

  private disposeModel(root: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    const textures = new Set<THREE.Texture>()

    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      geometries.add(object.geometry)
      const meshMaterials = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of meshMaterials) {
        materials.add(material)
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) textures.add(value)
        }
      }
    })

    for (const geometry of geometries) geometry.dispose()
    for (const texture of textures) texture.dispose()
    for (const material of materials) material.dispose()
  }
}

// 默认注册表可直接供场景与角色界面共享使用。
export const assetRegistry = new AssetRegistry()
