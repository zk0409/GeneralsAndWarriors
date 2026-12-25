import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { getToonMaterial } from './ToonMaterialFactory'

interface ModularAssetDefinition {
  id: string
  pack: string
  root: string
  nodes?: string[]
}

interface ModularAssetManifest {
  packs?: Array<{ id: string; file: string }>
  assets?: ModularAssetDefinition[]
}

interface LoadedPack {
  promise: Promise<boolean>
  gltf: GLTF | null
}

const loader = new GLTFLoader()
const packCache = new Map<string, LoadedPack>()
const rootsByAsset = new Map<string, THREE.Object3D>()
const manifestByAsset = new Map<string, ModularAssetDefinition>()
const vertexToon = getToonMaterial('#ffffff', {
  vertexColors: true,
  rimColor: '#FFF0C6',
  rimIntensity: 0.16,
  rimPower: 2.15,
})
const flatToon = getToonMaterial('#ffffff', {
  rimColor: '#FFF0C6',
  rimIntensity: 0.16,
  rimPower: 2.15,
})

let manifestPromise: Promise<ModularAssetManifest | null> | null = null
let preloadPromise: Promise<boolean> | null = null

function baseUrl(path: string): string {
  const base = import.meta.env.BASE_URL
  return `${base.endsWith('/') ? base : `${base}/`}${path}`
}

async function fetchAsset(path: string): Promise<ArrayBuffer> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(baseUrl(path), { signal: controller.signal })
    if (!response.ok) throw new Error(`Asset response ${response.status}`)
    // Consume the body before releasing the deadline, including slow downloads.
    return await response.arrayBuffer()
  } finally {
    clearTimeout(timeout)
  }
}

async function loadManifest(): Promise<ModularAssetManifest | null> {
  manifestPromise ??= fetchAsset('models/manifest.json')
    .then((buffer) => JSON.parse(new TextDecoder().decode(buffer)) as ModularAssetManifest)
    .catch(() => null)
  return manifestPromise
}

function bindToonMaterial(root: THREE.Object3D): void {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    object.castShadow = false
    object.receiveShadow = false
    object.material = object.geometry.hasAttribute('color') ? vertexToon : flatToon
  })
}

function indexAssets(gltf: GLTF, definitions: ModularAssetDefinition[]): void {
  for (const definition of definitions) {
    const root = gltf.scene.getObjectByName(definition.root)
    if (!root) continue
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return
      node.geometry.name = node.name
      node.geometry.userData.modularAssetId = definition.id
    })
    rootsByAsset.set(definition.id, root)
    const canonicalHorseLeg = definition.id === 'fantasy-horse'
      ? root.getObjectByName('Horse_Leg_0_0')
      : undefined
    if (canonicalHorseLeg instanceof THREE.Mesh) {
      for (const nodeName of definition.nodes ?? []) {
        if (!nodeName.startsWith('Horse_Leg_')) continue
        const leg = root.getObjectByName(nodeName)
        if (leg instanceof THREE.Mesh) leg.geometry = canonicalHorseLeg.geometry
      }
    }
  }
}

async function loadPack(
  packId: string,
  file: string,
  definitions: ModularAssetDefinition[],
): Promise<boolean> {
  let entry = packCache.get(packId)
  if (!entry) {
    entry = { promise: Promise.resolve(false), gltf: null }
    const current = entry
    current.promise = fetchAsset(`models/${file}`)
      .then((buffer) => loader.parseAsync(buffer, baseUrl('models/')))
      .then((gltf) => {
        current.gltf = gltf
        bindToonMaterial(gltf.scene)
        indexAssets(gltf, definitions)
        return true
      })
      .catch(() => false)
    packCache.set(packId, entry)
  }
  return entry.promise
}

// Load all four compact bundles once before scene construction. A failed bundle
// remains a per-category procedural fallback and does not block other bundles.
export async function preloadModularAssets(): Promise<boolean> {
  if (!preloadPromise) {
    preloadPromise = (async () => {
      const manifest = await loadManifest()
      if (!manifest?.packs?.length || !manifest.assets?.length) return false
      manifestByAsset.clear()
      for (const asset of manifest.assets) manifestByAsset.set(asset.id, asset)
      const results = await Promise.all(manifest.packs.map((pack) => loadPack(
        pack.id,
        pack.file,
        manifest.assets!.filter((asset) => asset.pack === pack.id),
      )))
      return results.some(Boolean)
    })().catch(() => false)
  }
  return preloadPromise
}

// The graph nodes are read-only shared source records. Callers should create
// their own Object3D/InstancedMesh and copy these local transforms.
export function getModularNode(assetId: string, nodeName: string): THREE.Object3D | undefined {
  return rootsByAsset.get(assetId)?.getObjectByName(nodeName)
}

export function getModularRoot(assetId: string): THREE.Object3D | undefined {
  return rootsByAsset.get(assetId)
}

export function getModularGeometry(assetId: string, nodeName?: string): THREE.BufferGeometry | undefined {
  const root = rootsByAsset.get(assetId)
  if (!root) return undefined
  if (nodeName) {
    const node = root.getObjectByName(nodeName)
    return node instanceof THREE.Mesh ? node.geometry : undefined
  }
  let geometry: THREE.BufferGeometry | undefined
  root.traverse((node) => {
    if (!geometry && node instanceof THREE.Mesh) geometry = node.geometry
  })
  return geometry
}

export function getModularAssetIds(): readonly string[] {
  return [...manifestByAsset.keys()]
}
