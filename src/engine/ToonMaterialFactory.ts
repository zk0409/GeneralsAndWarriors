import * as THREE from 'three'

// 古代东方阵营主色与辅色。
export const FACTION_COLORS = {
  player: { primary: '#C83E37', accent: '#D9A441' },
  neutral: { primary: '#3A8C7D', accent: '#D9A441' },
  bandit: { primary: '#4A4E59', accent: '#9A6A43' },
  enemy: { primary: '#2B4C7E', accent: '#C9B28B' },
} as const

// 默认青绿山水配色，并为不同地貌调整草地、土地与河流色值。
export const BIOME_PALETTES = {
  plains: {
    grass: '#7FA67C',
    land: '#B89A72',
    mountain: '#3D5B6B',
    snowPeak: '#E8EEF2',
    river: '#4A90A4',
    road: '#C9B28B',
  },
  watertown: {
    grass: '#7FA67C',
    land: '#A99B7B',
    mountain: '#3D5B6B',
    snowPeak: '#E8EEF2',
    river: '#4A90A4',
    road: '#C9B28B',
  },
  highland: {
    grass: '#7D9674',
    land: '#A58C70',
    mountain: '#3D5B6B',
    snowPeak: '#E8EEF2',
    river: '#4A90A4',
    road: '#C9B28B',
  },
  desert: {
    grass: '#A9A16E',
    land: '#C9AA79',
    mountain: '#766C5E',
    snowPeak: '#E8EEF2',
    river: '#4A90A4',
    road: '#C9B28B',
  },
} as const

export interface ToonMaterialOptions {
  emissive?: string | number
  emissiveIntensity?: number
  side?: THREE.Side
  vertexColors?: boolean
  map?: THREE.Texture
}

const toonMaterials = new Map<string, THREE.MeshToonMaterial>()
const outlineMaterials = new Map<number, THREE.MeshBasicMaterial>()
const trackedTextures = new Set<THREE.Texture>()
let gradientTexture: THREE.DataTexture | null = null
let hitFlashMaterial: THREE.MeshBasicMaterial | null = null

// 三个灰度像素为卡通材质提供硬边三阶明暗渐变。
function getGradientTexture(): THREE.DataTexture {
  if (gradientTexture) return gradientTexture

  const data = new Uint8Array([
    90, 90, 90, 255,
    175, 175, 175, 255,
    255, 255, 255, 255,
  ])
  gradientTexture = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat)
  gradientTexture.magFilter = THREE.NearestFilter
  gradientTexture.minFilter = THREE.NearestFilter
  gradientTexture.generateMipmaps = false
  gradientTexture.needsUpdate = true
  return gradientTexture
}

// 按颜色与渲染选项复用材质，避免单位更新时重复分配。
export function getToonMaterial(
  colorHex: string | number,
  options: ToonMaterialOptions = {},
): THREE.MeshToonMaterial {
  const color = new THREE.Color(colorHex)
  const emissive = new THREE.Color(options.emissive ?? 0x000000)
  const emissiveIntensity = options.emissiveIntensity ?? 0
  const side = options.side ?? THREE.FrontSide
  const vertexColors = options.vertexColors ?? false
  const map = options.map
  const key = `${color.getHexString()}:${emissive.getHexString()}:${emissiveIntensity}:${side}:${vertexColors}:${map?.uuid ?? ''}`
  const cached = toonMaterials.get(key)
  if (cached) return cached

  const material = new THREE.MeshToonMaterial({
    color,
    emissive,
    emissiveIntensity,
    side,
    vertexColors,
    map,
    gradientMap: getGradientTexture(),
  })
  toonMaterials.set(key, material)
  if (map) trackedTextures.add(map)
  return material
}

// 反面扩壳材质用于轮廓描边。
export function getOutlineMaterial(colorHex = 0x1f1e1c): THREE.MeshBasicMaterial {
  const key = new THREE.Color(colorHex).getHex()
  const cached = outlineMaterials.get(key)
  if (cached) return cached

  const material = new THREE.MeshBasicMaterial({
    color: key,
    side: THREE.BackSide,
    toneMapped: false,
  })
  outlineMaterials.set(key, material)
  return material
}

// 返回共享的纯白材质，受击闪白时无需创建新材质。
export function getHitFlashMaterial(): THREE.MeshBasicMaterial {
  if (!hitFlashMaterial) {
    hitFlashMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
  }
  return hitFlashMaterial
}

// 始终预建反面描边，低画质只隐藏，便于运行中重新开启。
export function createOutlinedMesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  outlineScale = 1.045,
  enableOutline = true,
): THREE.Group {
  const group = new THREE.Group()
  const mesh = new THREE.Mesh(geometry, material)
  group.add(mesh)

  const outline = new THREE.Mesh(geometry, getOutlineMaterial())
  outline.scale.setScalar(outlineScale)
  outline.userData.isOutline = true
  outline.visible = enableOutline
  group.add(outline)

  return group
}

// 统一切换场景中的所有扩壳描边。
export function setOutlinesVisible(root: THREE.Object3D, visible: boolean): void {
  // 动态替换的装备读取当前开关，不再沿用模型创建时的画质。
  root.userData.outlinesVisible = visible
  root.traverse((object) => {
    if (object.userData.isOutline === true) object.visible = visible
  })
}

// 释放缓存材质与渐变贴图，并清空单例引用。
export function disposeAll(): void {
  for (const material of toonMaterials.values()) material.dispose()
  for (const material of outlineMaterials.values()) material.dispose()
  for (const texture of trackedTextures) texture.dispose()
  toonMaterials.clear()
  outlineMaterials.clear()
  trackedTextures.clear()
  hitFlashMaterial?.dispose()
  hitFlashMaterial = null
  gradientTexture?.dispose()
  gradientTexture = null
}
