import * as THREE from 'three'
import { modelRegistry } from '../assets/ModelRegistry'

type ModelFallbackFactory = () => THREE.Object3D | Promise<THREE.Object3D>

export interface PortraitAsset {
  id: string
  src: string
  aliases?: string[]
  alt?: string
  focalPoint?: string
}

export interface ResolvedPortrait {
  url: string
  metadata?: PortraitAsset
}

interface PortraitManifest {
  portraits?: unknown
  aliases?: Record<string, string>
  defaultPortrait?: string
}

interface PortraitIndex {
  entries: PortraitAsset[]
  byId: Map<string, PortraitAsset>
  defaultPortrait?: PortraitAsset
}
const assetUrl = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`

// 加载期间保持原尺寸，避免先显示一张与真实人物无关的矢量头像。
const PENDING_PORTRAIT = 'data:image/svg+xml;charset=utf-8,%3Csvg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/%3E'
export function createFallbackPortraitUrl(_assetId: string): string {
  return PENDING_PORTRAIT
}

function stableIndex(id: string, length: number): number {
  let hash = 2166136261
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  return length ? (hash >>> 0) % length : 0
}

function localImagePath(value: unknown): value is string {
  return typeof value === 'string'
    && value.startsWith('/art/portraits/')
    && !value.includes('..')
    && /\.(png|webp|jpe?g|avif)$/i.test(value)
}

export class AssetRegistry {
  private readonly portraitCache = new Map<string, Promise<ResolvedPortrait>>()
  private readonly portraitObjectUrls = new Set<string>()
  private portraitManifestPromise: Promise<PortraitIndex> | null = null
  private cacheVersion = 0

  async loadModelOrFallback(
    assetId: string,
    fallbackFactory: ModelFallbackFactory,
  ): Promise<THREE.Object3D> {
    return modelRegistry.loadOrFallback(assetId, fallbackFactory)
  }

  async getPortraitUrl(assetId: string): Promise<string> {
    return (await this.getPortrait(assetId)).url
  }

  async getPortrait(assetId: string): Promise<ResolvedPortrait> {
    let portraitPromise = this.portraitCache.get(assetId)
    if (!portraitPromise) {
      portraitPromise = this.loadPortraitOrFallback(assetId)
      this.portraitCache.set(assetId, portraitPromise)
    }
    return portraitPromise
  }

  async getPortraitMetadata(assetId: string): Promise<PortraitAsset | undefined> {
    return (await this.getPortrait(assetId)).metadata
  }

  clearCache(): void {
    this.cacheVersion += 1
    modelRegistry.clearCache()
    this.portraitCache.clear()
    this.portraitManifestPromise = null
    for (const objectUrl of this.portraitObjectUrls) URL.revokeObjectURL(objectUrl)
    this.portraitObjectUrls.clear()
  }

  private getPortraitIndex(): Promise<PortraitIndex> {
    this.portraitManifestPromise ??= fetch(assetUrl('art/portraits/manifest.json'))
      .then(async (response) => {
        if (!response.ok) throw new Error('Portrait manifest unavailable')
        const manifest = await response.json() as PortraitManifest
        const entries: PortraitAsset[] = []
        const rawEntries = Array.isArray(manifest.portraits)
          ? manifest.portraits
          : manifest.portraits && typeof manifest.portraits === 'object'
            ? Object.entries(manifest.portraits).map(([id, value]) => (
              typeof value === 'string' ? { id, src: value } : { id, ...(value as object) }
            ))
            : []
        for (const raw of rawEntries) {
          if (typeof raw === 'string' && /^[\w-]+$/.test(raw)) {
            entries.push({ id: raw, src: assetUrl(`art/portraits/${encodeURIComponent(raw)}.png`) })
          } else if (raw && typeof raw === 'object') {
            const item = raw as Partial<PortraitAsset>
            if (typeof item.id !== 'string' || !localImagePath(item.src)) continue
            entries.push({
              id: item.id, src: assetUrl(item.src),
              aliases: Array.isArray(item.aliases) ? item.aliases.filter((alias): alias is string => typeof alias === 'string') : [],
              alt: typeof item.alt === 'string' ? item.alt : undefined,
              focalPoint: typeof item.focalPoint === 'string' ? item.focalPoint : undefined,
            })
          }
        }
        const byId = new Map<string, PortraitAsset>()
        for (const entry of entries) {
          byId.set(entry.id, entry)
          for (const alias of entry.aliases ?? []) byId.set(alias, entry)
        }
        for (const [alias, id] of Object.entries(manifest.aliases ?? {})) {
          const entry = byId.get(id)
          if (entry) byId.set(alias, entry)
        }
        const originCultures: Record<string, string> = { commander: 'empire', ranger: 'battania', noble: 'vlandia' }
        for (const [origin, culture] of Object.entries(originCultures)) {
          if (!byId.has(origin) && byId.has(culture)) byId.set(origin, byId.get(culture)!)
        }
        return { entries, byId, defaultPortrait: byId.get(manifest.defaultPortrait ?? '') }
      })
      .catch((): PortraitIndex => ({ entries: [], byId: new Map() }))
    return this.portraitManifestPromise
  }

  private selectPortrait(index: PortraitIndex, assetId: string): PortraitAsset | undefined {
    const exact = index.byId.get(assetId)
    if (exact) return exact
    // 非主角成员固定映射到已渲染人物，切换面板时不会随机换脸。
    return index.entries[stableIndex(assetId, index.entries.length)] ?? index.defaultPortrait
  }

  private async loadPortraitOrFallback(assetId: string): Promise<ResolvedPortrait> {
    if (typeof fetch !== 'function') return { url: PENDING_PORTRAIT }
    const index = await this.getPortraitIndex()
    const portrait = this.selectPortrait(index, assetId)
    if (!portrait) return { url: PENDING_PORTRAIT }
    const cacheVersion = this.cacheVersion
    // 首选指定人物；文件损坏时依次尝试真实渲染集中的其他肖像。
    for (const candidate of [portrait, ...index.entries.filter(entry => entry !== portrait)]) {
      try {
        const response = await fetch(candidate.src)
        if (!response.ok) continue
        const blob = await response.blob()
        if (!blob.type.startsWith('image/')) continue
        if (cacheVersion !== this.cacheVersion) {
          return { url: PENDING_PORTRAIT }
        }
        // Keep the public asset URL attached to the image. Revoking a temporary
        // Blob URL during scene/modal teardown can cancel Chromium's image decode.
        return { url: candidate.src, metadata: candidate }
      } catch {
        // 网络短暂不可用时继续尝试清单中的本地人物。
      }
    }
    return { url: PENDING_PORTRAIT }
  }
}

export const assetRegistry = new AssetRegistry()
