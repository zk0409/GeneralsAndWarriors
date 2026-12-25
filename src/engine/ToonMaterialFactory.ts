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
  forest: {
    grass: '#547B52', land: '#8A8061', mountain: '#385352', snowPeak: '#DCE5E4', river: '#417D87', road: '#A9956E',
  },
  steppe: {
    grass: '#A5A86E', land: '#BBA071', mountain: '#6A7669', snowPeak: '#E6E9DF', river: '#618E98', road: '#CDB38A',
  },
  snow: {
    grass: '#DCE4E3', land: '#B9C4C9', mountain: '#596C80', snowPeak: '#F4F8FA', river: '#78A8BF', road: '#AAA99D',
  },
} as const

// 外部地图允许传入新增地貌；未知键与原型属性安全回退平原。
export function getBiomePalette(biome: string) {
  return Object.hasOwn(BIOME_PALETTES, biome) ? BIOME_PALETTES[biome as keyof typeof BIOME_PALETTES] : BIOME_PALETTES.plains
}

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
const proceduralTextures = new Map<string, THREE.Texture>()
let gradientTexture: THREE.DataTexture | null = null
let hitFlashMaterial: THREE.MeshBasicMaterial | null = null

// 统一创建可平铺的程序纹理；无 DOM 时使用白色占位，保持材质底色。
function proceduralTexture(key: 'ground' | 'stone' | 'water'): THREE.Texture {
  const cached = proceduralTextures.get(key)
  if (cached) return cached
  const canvas = typeof document === 'undefined' ? undefined : document.createElement('canvas')
  if (canvas) canvas.width = canvas.height = 256
  const ctx = canvas?.getContext('2d')
  let texture: THREE.Texture
  if (!canvas || !ctx) {
    texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat)
  } else {
    // 固定种子让纹理重新加载后仍然一致。
    let seed = 347
    const random = () => {
      seed = (seed * 9301 + 49297) % 233280
      return seed / 233280
    }
    ctx.fillStyle = key === 'stone' ? '#77766F' : key === 'water' ? '#B5CCD4' : '#DED8C7'
    ctx.fillRect(0, 0, 256, 256)
    if (key === 'stone') {
      // 错缝条石、亮边及砂砾斑点都烘入同一贴图。
      for (let row = 0; row < 8; row++) {
        for (let column = -1; column < 4; column++) {
          const x = column * 64 + (row % 2) * 32
          ctx.fillStyle = ['#DED9CF', '#CBC7BD', '#C3C1B9', '#D6D1C3'][Math.floor(random() * 4)]!
          ctx.fillRect(x + 1, row * 32 + 1, 62, 30)
          ctx.fillStyle = '#EAE7DF'
          ctx.fillRect(x + 2, row * 32 + 2, 60, 2)
        }
      }
    } else if (key === 'water') {
      // 多层错位短波纹，避免平铺时出现贯穿整个河面的长线。
      for (let index = 0; index < 150; index++) {
        const x = random() * 256
        const y = random() * 256
        ctx.strokeStyle = index % 3 ? '#D5E5E9' : '#90AFBE'
        ctx.lineWidth = 0.7 + random() * 1.1
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.quadraticCurveTo(x + 7, y - 2.4, x + 14 + random() * 18, y)
        ctx.stroke()
      }
    }
    if (key !== 'water') {
      // 草土颗粒与泥石斑驳采用不同密度，不增加场景几何。
      for (let index = 0; index < (key === 'ground' ? 5600 : 1700); index++) {
        const x = random() * 256
        const y = random() * 256
        const size = 0.35 + random() * (index % 13 === 0 ? 3.6 : 1.1)
        ctx.fillStyle = index % 3 === 0 ? 'rgba(85,76,50,0.18)' : 'rgba(255,255,235,0.25)'
        ctx.fillRect(x, y, size * 1.5, size)
      }
    }
    texture = new THREE.CanvasTexture(canvas)
  }
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.needsUpdate = true
  trackedTextures.add(texture)
  proceduralTextures.set(key, texture)
  return texture
}

// 各地貌贴图按需生成并在场景卸载时统一回收。
export function getProceduralGroundTexture(): THREE.Texture { return proceduralTexture('ground') }
export function getProceduralStoneWallTexture(): THREE.Texture { return proceduralTexture('stone') }
export function getProceduralWaterTexture(): THREE.Texture { return proceduralTexture('water') }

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
    ...(map ? { map } : {}),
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
  proceduralTextures.clear()
  hitFlashMaterial?.dispose()
  hitFlashMaterial = null
  gradientTexture?.dispose()
  gradientTexture = null
}
