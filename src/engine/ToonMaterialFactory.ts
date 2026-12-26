import * as THREE from 'three'

// 古代东方阵营主色与辅色。
export const FACTION_COLORS = {
  player: { primary: '#C85E78', accent: '#D9A441' },
  neutral: { primary: '#4B9D8B', accent: '#D9A441' },
  bandit: { primary: '#4A4E59', accent: '#9A6A43' },
  enemy: { primary: '#5879B5', accent: '#C9B28B' },
} as const

// 默认青绿山水配色，并为不同地貌调整草地、土地与河流色值。
export const BIOME_PALETTES = {
  plains: {
    grass: '#8FCB7C',
    land: '#D6BE8F',
    mountain: '#839EBA',
    snowPeak: '#E8EEF2',
    river: '#73C5DF',
    road: '#E7D4AD',
  },
  watertown: {
    grass: '#83C995',
    land: '#D9C59A',
    mountain: '#8BA6BA',
    snowPeak: '#E8EEF2',
    river: '#6FC9E3',
    road: '#E8D7B5',
  },
  highland: {
    grass: '#91C883',
    land: '#D4B88C',
    mountain: '#8B9EB0',
    snowPeak: '#E8EEF2',
    river: '#78BED2',
    road: '#E4D0A8',
  },
  desert: {
    grass: '#C5BD75',
    land: '#E6C47D',
    mountain: '#AD9678',
    snowPeak: '#E8EEF2',
    river: '#75C2D9',
    road: '#F0D9A2',
  },
  forest: {
    grass: '#72B879', land: '#BBA77F', mountain: '#79949A', snowPeak: '#E5F0EC', river: '#64B9C5', road: '#E0CCA0',
  },
  steppe: {
    grass: '#C1C778', land: '#DCC28E', mountain: '#8F9A85', snowPeak: '#EEF0E8', river: '#75AFBC', road: '#E7D3AA',
  },
  snow: {
    grass: '#D9E9E5', land: '#C9D9E0', mountain: '#8199B5', snowPeak: '#F6FBFE', river: '#83CBE1', road: '#DDD9CE',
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
  transparent?: boolean
  opacity?: number
  alphaTest?: number
  depthWrite?: boolean
  rimColor?: string | number
  rimPower?: number
  rimIntensity?: number
  surface?: 'generic' | 'skin' | 'hair'
}

const toonMaterials = new Map<string, THREE.MeshToonMaterial>()
const outlineMaterials = new Map<string, THREE.MeshBasicMaterial>()
const trackedTextures = new Set<THREE.Texture>()
const proceduralTextures = new Map<string, THREE.Texture>()
let textureAnisotropy = 8
let gradientTexture: THREE.DataTexture | null = null
let hitFlashMaterial: THREE.MeshBasicMaterial | null = null
let faceTexture: THREE.Texture | null = null

const PAINTED_TEXTURE_PATHS = {
  ground: 'textures/handpainted/T_Ground_BaseColor.png',
  stone: 'textures/handpainted/T_StoneWall_BaseColor.png',
  water: 'textures/handpainted/T_Water_BaseColor.png',
  wood: 'textures/handpainted/T_Wood_BaseColor.png',
} as const
const assetUrl = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`

// Renderer 创建后传入硬件上限，已有贴图和稍后载入的贴图采用相同过滤。
export function setTextureAnisotropy(value: number): void {
  textureAnisotropy = Math.max(1, Math.floor(value))
  for (const texture of trackedTextures) {
    texture.anisotropy = textureAnisotropy
    if (texture.image) texture.needsUpdate = true
  }
}

// 1024px 原创笔触贴图落盘于 public/textures/handpainted。
// 兼容原有函数名，不再在运行时生成低分辨率随机颗粒。
function proceduralTexture(key: keyof typeof PAINTED_TEXTURE_PATHS): THREE.Texture {
  const cached = proceduralTextures.get(key)
  if (cached) return cached
  let texture: THREE.Texture
  if (typeof document === 'undefined') {
    texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat)
  } else {
    texture = new THREE.TextureLoader().load(assetUrl(PAINTED_TEXTURE_PATHS[key]))
  }
  texture.name = `T_${key}_HandPainted_1024`
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(1, 1)
  texture.anisotropy = textureAnisotropy
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  if (texture.image) texture.needsUpdate = true
  trackedTextures.add(texture)
  proceduralTextures.set(key, texture)
  return texture
}

// 共享资源按需载入并在场景卸载时统一回收。
export function getProceduralGroundTexture(): THREE.Texture { return proceduralTexture('ground') }
export function getProceduralStoneWallTexture(): THREE.Texture { return proceduralTexture('stone') }
export function getProceduralWaterTexture(): THREE.Texture { return proceduralTexture('water') }
export function getPaintedWoodTexture(): THREE.Texture { return proceduralTexture('wood') }

// 单张共享面部贴图让百人阵列保留清晰五官，而不为每个角色创建纹理。
export function getUnitFaceTexture(): THREE.Texture {
  if (faceTexture) return faceTexture
  const canvas = typeof document === 'undefined' ? undefined : document.createElement('canvas')
  if (!canvas) {
    faceTexture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 0]), 1, 1, THREE.RGBAFormat)
  } else {
    canvas.width = 256
    canvas.height = 192
    const context = canvas.getContext('2d')
    if (!context) {
      faceTexture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 0]), 1, 1, THREE.RGBAFormat)
    } else {
      context.clearRect(0, 0, canvas.width, canvas.height)
      for (const x of [78, 178]) {
        context.fillStyle = 'rgba(231, 126, 145, 0.28)'
        context.beginPath()
        context.ellipse(x, 139, 18, 8, 0, 0, Math.PI * 2)
        context.fill()
        context.strokeStyle = '#573b4c'
        context.lineWidth = 5
        context.lineCap = 'round'
        context.beginPath()
        context.moveTo(x - 21, 78)
        context.quadraticCurveTo(x, 62, x + 20, 78)
        context.stroke()
        context.fillStyle = '#fffdf7'
        context.beginPath()
        context.ellipse(x, 103, 16, 22, 0, 0, Math.PI * 2)
        context.fill()
        const iris = context.createRadialGradient(x - 3, 99, 2, x, 106, 13)
        iris.addColorStop(0, '#79d9ee')
        iris.addColorStop(0.55, '#4c8dd7')
        iris.addColorStop(1, '#44528f')
        context.fillStyle = iris
        context.beginPath()
        context.ellipse(x, 107, 11, 16, 0, 0, Math.PI * 2)
        context.fill()
        context.fillStyle = '#252c4b'
        context.beginPath()
        context.ellipse(x, 109, 5.6, 9.5, 0, 0, Math.PI * 2)
        context.fill()
        context.fillStyle = '#ffffff'
        context.beginPath()
        context.arc(x - 4, 100, 4.4, 0, Math.PI * 2)
        context.arc(x + 4, 114, 2.4, 0, Math.PI * 2)
        context.fill()
      }
      context.strokeStyle = '#9e5260'
      context.lineWidth = 4
      context.lineCap = 'round'
      context.beginPath()
      context.moveTo(113, 149)
      context.quadraticCurveTo(128, 160, 143, 149)
      context.stroke()
      faceTexture = new THREE.CanvasTexture(canvas)
    }
  }
  faceTexture.colorSpace = THREE.SRGBColorSpace
  faceTexture.magFilter = THREE.LinearFilter
  faceTexture.minFilter = THREE.LinearMipmapLinearFilter
  faceTexture.anisotropy = textureAnisotropy
  faceTexture.generateMipmaps = true
  faceTexture.needsUpdate = true
  trackedTextures.add(faceTexture)
  return faceTexture
}

// 三段明暗保留 cel 层次，仅在交界处柔化，避免连续灰阶洗掉形体。
function getGradientTexture(): THREE.DataTexture {
  if (gradientTexture) return gradientTexture

  const size = 16
  const data = new Uint8Array(size * 4)
  for (let index = 0; index < size; index++) {
    const t = index / (size - 1)
    const value = Math.round(138 + THREE.MathUtils.smoothstep(t, 0.38, 0.46) * 50
      + THREE.MathUtils.smoothstep(t, 0.69, 0.77) * 67)
    data[index * 4] = value
    data[index * 4 + 1] = value
    data[index * 4 + 2] = value
    data[index * 4 + 3] = 255
  }
  gradientTexture = new THREE.DataTexture(data, size, 1, THREE.RGBAFormat)
  gradientTexture.magFilter = THREE.LinearFilter
  gradientTexture.minFilter = THREE.LinearFilter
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
  const transparent = options.transparent ?? false
  const opacity = options.opacity ?? 1
  const alphaTest = options.alphaTest ?? 0
  const depthWrite = options.depthWrite ?? true
  const rimColor = new THREE.Color(options.rimColor ?? '#FFF3C4')
  const rimPower = options.rimPower ?? 2.5
  const rimIntensity = options.rimIntensity ?? 0.35
  const surface = options.surface ?? 'generic'
  const key = [
    color.getHexString(), emissive.getHexString(), emissiveIntensity, side, vertexColors, map?.uuid ?? '',
    transparent, opacity, alphaTest, depthWrite, rimColor.getHexString(), rimPower, rimIntensity, surface,
  ].join(':')
  const cached = toonMaterials.get(key)
  if (cached) return cached

  const material = new THREE.MeshToonMaterial({
    color,
    emissive,
    emissiveIntensity,
    side,
    vertexColors,
    transparent,
    opacity,
    alphaTest,
    depthWrite,
    ...(map ? { map } : {}),
    gradientMap: getGradientTexture(),
  })
  material.name = `MAT_Toon_${surface}_${color.getHexString()}`
  material.userData.surface = surface
  const rimHex = `vec3(${rimColor.r.toFixed(5)}, ${rimColor.g.toFixed(5)}, ${rimColor.b.toFixed(5)})`
  material.onBeforeCompile = (shader) => {
    const toonLighting = THREE.ShaderChunk.lights_toon_pars_fragment
      .replace(
        'vec3 irradiance = getGradientIrradiance( geometryNormal, directLight.direction ) * directLight.color;',
        `float melusineLight = dot(geometryNormal, directLight.direction) * 0.5 + 0.5;
        float melusineBoundary = smoothstep(0.31, 0.43, melusineLight) * (1.0 - smoothstep(0.53, 0.65, melusineLight));
        vec3 melusineShadowTint = ${surface === 'skin' ? 'vec3(0.94, 0.86, 0.90)' : 'vec3(0.83, 0.85, 0.98)'};
        vec3 melusinePeachGlow = vec3(1.0, 0.48, 0.25) * melusineBoundary * 0.095;
        vec3 melusineTemperature = mix(melusineShadowTint, vec3(1.045, 1.01, 0.94), smoothstep(0.40, 0.76, melusineLight)) + melusinePeachGlow;
        vec3 irradiance = getGradientIrradiance(geometryNormal, directLight.direction) * directLight.color * melusineTemperature;`,
      )
      .replace(
        'reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
        'reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert(material.diffuseColor) * vec3(0.92, 0.96, 1.06);',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_toon_pars_fragment>', toonLighting)
      .replace(
        '#include <opaque_fragment>',
        `vec3 melusineNormal = normalize(normal);
        vec3 melusineView = normalize(vViewPosition);
        vec3 melusineKey = normalize(mat3(viewMatrix) * vec3(-0.52, 0.83, 0.36));
        float melusineFacing = max(dot(melusineNormal, melusineView), 0.0);
        float melusineRim = pow(1.0 - melusineFacing, ${rimPower.toFixed(4)})
          * smoothstep(-0.18, 0.72, dot(melusineNormal, melusineKey));
        outgoingLight += ${rimHex} * melusineRim * ${(rimIntensity * (surface === 'skin' ? 0.32 : 0.56)).toFixed(4)};
        ${surface === 'skin' ? `
        // Face shadow floor is albedo-relative: backlighting keeps eyes and blush clean.
        outgoingLight = max(outgoingLight, diffuseColor.rgb * vec3(0.48, 0.425, 0.435));
        ` : ''}
        ${surface === 'hair' ? `
        // Cylindrical normal band follows the crown, with a narrow warm angel-ring highlight.
        vec3 melusineUp = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));
        float melusineHairBand = exp(-pow((dot(melusineNormal, melusineUp) - 0.53) * 10.5, 2.0));
        melusineHairBand *= smoothstep(0.05, 0.70, melusineFacing)
          * smoothstep(-0.25, 0.55, dot(melusineNormal, melusineKey));
        outgoingLight += (diffuseColor.rgb * 0.38 + vec3(0.24, 0.20, 0.14)) * melusineHairBand;
        ` : ''}
        #include <opaque_fragment>`,
      )
  }
  material.customProgramCacheKey = () => `melusine-toon-v3-${surface}-${rimColor.getHexString()}-${rimPower}-${rimIntensity}`
  if (transparent && side === THREE.DoubleSide) material.forceSinglePass = true
  toonMaterials.set(key, material)
  if (map) {
    if (map.anisotropy !== textureAnisotropy) {
      map.anisotropy = textureAnisotropy
      map.needsUpdate = true
    }
    trackedTextures.add(map)
  }
  return material
}

// 反面扩壳材质用于轮廓描边。
export function getOutlineMaterial(colorHex = '#3A2D45', thickness = 0.0105): THREE.MeshBasicMaterial {
  const color = new THREE.Color(colorHex)
  const key = `${color.getHexString()}:${thickness}`
  const cached = outlineMaterials.get(key)
  if (cached) return cached

  const material = new THREE.MeshBasicMaterial({
    color,
    side: THREE.BackSide,
    toneMapped: false,
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      transformed += normalize(normal) * ${thickness.toFixed(5)};`,
    )
  }
  material.customProgramCacheKey = () => `melusine-normal-outline-${thickness}`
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

  const outline = new THREE.Mesh(geometry, getOutlineMaterial('#3A2D45', (outlineScale - 1) * 0.3))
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
  faceTexture = null
}
