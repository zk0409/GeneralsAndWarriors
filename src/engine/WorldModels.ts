import * as THREE from 'three'
import type { MiniatureTownStyle } from './UnitRigTypes'
import { getToonMaterial } from './ToonMaterialFactory'
import { boxGeometry, cachedGeometry, composeGeometry, coneGeometry, cylinderGeometry, type GeometryPart } from './ProceduralGeometry'
import { getModularGeometry, getModularNode } from './ModularAssetRegistry'

const townNight = { value: 0 }

// Windows are authored as warm yellow vertex colors in the building GLB. The
// emission mask keeps them in the same instance batch as the walls and roofs.
function getTownMaterial(vertexColors: boolean): THREE.MeshToonMaterial {
  const material = getToonMaterial(0xffffff, { vertexColors, rimPower: 2.5, rimIntensity: 0.12 })
  if (material.userData.hasTownWindows === true) return material
  material.userData.hasTownWindows = true
  const compileToon = material.onBeforeCompile
  const toonProgramKey = material.customProgramCacheKey()
  material.onBeforeCompile = (shader, renderer) => {
    compileToon.call(material, shader, renderer)
    shader.uniforms.townNight = townNight
    shader.fragmentShader = `uniform float townNight;\n${shader.fragmentShader}`
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          float warmWindow = smoothstep(0.78, 0.96, vColor.g)
            * smoothstep(0.46, 0.72, vColor.b)
            * smoothstep(0.18, 0.42, vColor.r - vColor.b);
          totalEmissiveRadiance += vec3(1.0, 0.60, 0.19) * warmWindow * townNight * 1.8;
        #endif`)
  }
  material.customProgramCacheKey = () => `${toonProgramKey}-town-windows-v41`
  return material
}

export function setMiniatureTownNightIntensity(intensity: number): void {
  townNight.value = Math.max(0, Math.min(1.4, intensity))
}

function createModularMesh(assetId: string, nodeName: string, materialColor: string | number = 0xffffff): THREE.Mesh | undefined {
  const source = getModularNode(assetId, nodeName)
  const geometry = source instanceof THREE.Mesh ? source.geometry : getModularGeometry(assetId, nodeName)
  if (!geometry) return undefined
  const material = materialColor === 0xffffff
    ? getTownMaterial(geometry.hasAttribute('color'))
    : getToonMaterial(materialColor, { vertexColors: geometry.hasAttribute('color') })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = nodeName
  if (source) {
    mesh.position.copy(source.position)
    mesh.quaternion.copy(source.quaternion)
    mesh.scale.copy(source.scale)
  }
  mesh.castShadow = true
  return mesh
}

function createFactionBanner(x: number, y: number, z: number, color: string, phase: number): THREE.Group {
  const root = new THREE.Group()
  root.position.set(x, y - 1.10, z)
  const staffSource = getModularNode('faction-banner', 'Banner_Staff')
  const flagSource = getModularNode('faction-banner', 'Banner_Flag')
  const staffGeometry = staffSource instanceof THREE.Mesh
    ? staffSource.geometry
    : getModularGeometry('faction-banner', 'Banner_Staff')
  const flagGeometry = flagSource instanceof THREE.Mesh
    ? flagSource.geometry
    : getModularGeometry('faction-banner', 'Banner_Flag')
  const staffMaterial = getToonMaterial(0xffffff, { vertexColors: Boolean(staffGeometry?.hasAttribute('color')) })
  const staff = new THREE.Mesh(staffGeometry ?? cylinderGeometry(0.018, 0.025, 1.1, 5), staffMaterial)
  staff.name = 'town-faction-banner-staff'
  staff.userData.isFactionBanner = true
  staff.castShadow = false
  if (staffSource) {
    staff.position.copy(staffSource.position)
    staff.quaternion.copy(staffSource.quaternion)
    staff.scale.copy(staffSource.scale)
  } else staff.position.y = 0.55
  const flagPivot = new THREE.Group()
  flagPivot.name = 'town-faction-flags'
  flagPivot.userData.isFactionFlag = true
  flagPivot.userData.flagPhase = phase
  flagPivot.position.y = 1.10
  const flag = new THREE.Mesh(flagGeometry ?? new THREE.BoxGeometry(0.42, 0.25, 0.03), getToonMaterial(color))
  flag.name = 'town-faction-banner-cloth'
  flag.userData.isFactionBanner = true
  flag.userData.isFactionFlag = true
  flag.castShadow = false
  if (flagSource) {
    // The source translation includes the staff height. The animation group
    // already supplies it, so retain only the cloth's offset from the hinge.
    flag.position.copy(flagSource.position)
    flag.position.y -= 1.10
    flag.quaternion.copy(flagSource.quaternion)
    flag.scale.copy(flagSource.scale)
  } else flag.position.x = 0.21
  flagPivot.add(flag)
  root.add(staff, flagPivot)
  return root
}

// 围挡与单位共享基础几何，但不额外创建无用描边。
export function createPalisadeSegment(): THREE.Group {
  const root = new THREE.Group()
  const material = getToonMaterial('#A7794A')
  const postGeometry = boxGeometry(0.16, 1.35, 0.16)
  const railGeometry = boxGeometry(2.1, 0.16, 0.16)
  for (const x of [-0.95, -0.38, 0.19, 0.76, 1.0]) {
    const post = new THREE.Mesh(postGeometry, material)
    post.position.set(x, 0.67, 0)
    root.add(post)
  }
  for (const y of [0.32, 0.82]) {
    const rail = new THREE.Mesh(railGeometry, material)
    rail.position.set(0, y, 0)
    root.add(rail)
  }
  return root
}

// 松树合并为单个可实例化的共享几何。
export function createMiniatureTreeGeometry(kind: 'round' | 'cherry' | 'pine'): THREE.BufferGeometry {
  const assetId = kind === 'round' ? 'tree-round' : kind === 'cherry' ? 'tree-cherry' : 'tree-pine'
  const meshName = `SM_${assetId.replaceAll('-', '_')}`
  const modular = getModularGeometry(assetId, meshName)
  if (modular) return modular
  if (kind !== 'pine') {
    const foliage = new THREE.Color(kind === 'cherry' ? '#ECAFCB' : '#83BD78')
    return composeGeometry(`prop:${kind}-tree`, [
      { geometry: cylinderGeometry(0.10, 0.08, 0.86, 6), position: new THREE.Vector3(0, 0.43, 0), color: new THREE.Color('#865E3B') },
      ...[
        [-0.29, 1.22, 0], [0.30, 1.28, 0.03], [0, 1.62, 0.02], [-0.20, 1.83, -0.03], [0.22, 1.84, 0.02],
      ].map(([x, y, z], index) => ({
        geometry: new THREE.SphereGeometry(kind === 'cherry' ? 0.29 : 0.32, 8, 5),
        position: new THREE.Vector3(x!, y!, z!),
        color: kind === 'cherry' && index % 2 === 0 ? foliage.clone().offsetHSL(0.01, 0.04, 0.05) : foliage,
      })),
    ])
  }
  return composeGeometry('prop:pine-tree', [
    { geometry: cylinderGeometry(0.11, 0.16, 0.75, 5), position: new THREE.Vector3(0, 0.38, 0) },
    { geometry: coneGeometry(0.68, 1.05, 6), position: new THREE.Vector3(0, 1.03, 0) },
    { geometry: coneGeometry(0.5, 0.88, 6), position: new THREE.Vector3(0, 1.55, 0) },
    { geometry: coneGeometry(0.31, 0.68, 6), position: new THREE.Vector3(0, 2.02, 0) },
  ])
}

// 复用同源圆冠树作为矮灌木，保持大地图植被仍来自已加载的 Blender 资产。
// 实例矩阵会压低高度，因此不会在远景里与城镇树冠混成一层。
export function createMiniatureShrubGeometry(): THREE.BufferGeometry {
  return getModularGeometry('tree-round', 'SM_tree_round') ?? createMiniatureTreeGeometry('round')
}

export function createPineTreeGeometry(): THREE.BufferGeometry {
  return createMiniatureTreeGeometry('pine')
}

// 山石缓存保留只读，区块需要独立释放时自行克隆。
export function createRockGeometry(): THREE.BufferGeometry {
  return cachedGeometry('prop:rock', () => {
    const geometry = new THREE.IcosahedronGeometry(0.5, 0)
    geometry.scale(1.15, 0.75, 0.9)
    return geometry
  })
}

// 静态建筑按四种形制合并成单批，旗帜独立染色并围绕旗杆摆动。
export function createMiniatureTown(
  style: MiniatureTownStyle | string = 'town',
  faction: string = 'neutral',
  bannerHex?: string,
): THREE.Group {
  const root = new THREE.Group()
  const fortress = style === 'castle' || style === 'fortress' || style === 'pass'
  const camp = style === 'bandit' || style === 'banditCamp'
  const windmill = style === 'windmill' || style === 'windmill-village' || style === 'windmillVillage'
  const village = style === 'village' || windmill
  const modularAsset = camp ? undefined : fortress ? 'ivory-fortress'
    : windmill ? 'windmill-village' : village ? 'storybook-village' : 'storybook-city'
  if (modularAsset) {
    const meshName = modularAsset === 'ivory-fortress' ? 'SM_ivory_fortress'
      : modularAsset === 'windmill-village' ? 'SM_windmill_village'
        : modularAsset === 'storybook-village' ? 'SM_storybook_village' : 'SM_storybook_city'
    const buildings = createModularMesh(modularAsset, meshName)
    if (buildings) {
      buildings.name = `town-${modularAsset}`
      root.add(buildings)
      const flags: [number, number, number][] = fortress ? [[0, 3.03, -0.18]]
        : village ? [[0.85, 1.38, 0.35]]
          : [[-0.37, 2.15, -0.12], [0.36, 2.15, -0.12]]
      const flagColor = bannerHex ?? (faction === 'player' ? '#C83E37' : faction === 'enemy' ? '#2B4C7E' : '#3A8C7D')
      for (const [x, y, z] of flags) {
        const flag = createFactionBanner(x, y, z, flagColor, x * 4.73 + z * 2.17 + y)
        root.add(flag)
      }
      if (modularAsset === 'windmill-village') {
        const bladeSource = getModularNode('windmill-village', 'Windmill_Blades')
        const bladeGeometry = bladeSource instanceof THREE.Mesh
          ? bladeSource.geometry
          : getModularGeometry('windmill-village', 'Windmill_Blades')
        if (bladeGeometry) {
          const pivot = new THREE.Group()
          pivot.name = 'Windmill_Blades'
          pivot.userData.isWindmillRotor = true
          if (bladeSource) {
            pivot.position.copy(bladeSource.position)
            pivot.quaternion.copy(bladeSource.quaternion)
            pivot.scale.copy(bladeSource.scale)
          }
          const blades = new THREE.Mesh(
            bladeGeometry,
            getToonMaterial(0xffffff, { vertexColors: bladeGeometry.hasAttribute('color') }),
          )
          blades.name = 'windmill-blade-mesh'
          pivot.add(blades)
          root.add(pivot)
        }
      }
      return root
    }
  }
  const kind = fortress ? 'fortress' : camp ? 'camp' : windmill ? 'windmill' : village ? 'village' : 'city'
  const stone = new THREE.Color(fortress ? '#E8E6DA' : '#F1E7D2')
  const roof = new THREE.Color(fortress ? '#68C3DA' : '#E9785A')
  const timber = new THREE.Color('#986C45')
  const canvas = new THREE.Color('#F5D8A2')
  const parts: GeometryPart[] = []
  const flags: [number, number, number][] = []
  if (camp) {
    // 尖木环寨在正门处留出开口，帐篷分列两侧。
    for (let index = 1; index < 22; index++) {
      const angle = index / 22 * Math.PI * 2
      const x = Math.sin(angle) * 1.12
      const z = Math.cos(angle) * 1.03
      parts.push(
        { geometry: cylinderGeometry(0.08, 0.09, 0.66, 5), position: new THREE.Vector3(x, 0.33, z), color: timber },
        { geometry: coneGeometry(0.09, 0.18, 5), position: new THREE.Vector3(x, 0.75, z), color: timber },
      )
    }
    for (const [x, z] of [[-0.49, -0.31], [0.47, -0.33], [0, 0.32]]) {
      parts.push({ geometry: coneGeometry(0.46, 0.73, 4), position: new THREE.Vector3(x, 0.37, z), rotation: new THREE.Euler(0, Math.PI / 4, 0), color: canvas })
    }
    flags.push([0, 1.57, -0.76])
  } else if (village) {
    // 农舍、谷仓与矮木栅组成村庄剪影；风车主体只出现在风车村。
    for (const [x, z, height] of [[-0.68, 0.31, 0.40], [0.10, 0.55, 0.44], [0.61, -0.26, 0.57], [-0.51, -0.54, 0.48]]) {
      parts.push(
        { geometry: boxGeometry(0.57, height, 0.47), position: new THREE.Vector3(x, height / 2, z), color: stone },
        { geometry: coneGeometry(0.48, 0.33, 4), position: new THREE.Vector3(x, height + 0.16, z), rotation: new THREE.Euler(0, Math.PI / 4, 0), color: roof },
      )
    }
    if (windmill) {
      parts.push(
        { geometry: cylinderGeometry(0.14, 0.24, 0.95, 6), position: new THREE.Vector3(0.02, 0.48, -0.55), color: stone },
        { geometry: coneGeometry(0.26, 0.32, 6), position: new THREE.Vector3(0.02, 1.11, -0.55), color: roof },
      )
      const rotor = new THREE.Group()
      rotor.name = 'Windmill_Blades'
      rotor.userData.isWindmillRotor = true
      rotor.position.set(0.02, 0.97, -0.28)
      const bladeGeometry = boxGeometry(0.10, 1.02, 0.04)
      const bladeMaterial = getToonMaterial(canvas.getHex())
      for (const rotation of [Math.PI / 4, -Math.PI / 4]) {
        const blade = new THREE.Mesh(bladeGeometry, bladeMaterial)
        blade.rotation.z = rotation
        blade.castShadow = false
        rotor.add(blade)
      }
      root.add(rotor)
    }
    for (let index = 0; index < 8; index++) {
      parts.push({ geometry: boxGeometry(0.06, 0.32, 0.06), position: new THREE.Vector3(-1 + index * 0.28, 0.16, 1.01), color: timber })
    }
    parts.push({ geometry: boxGeometry(2.1, 0.065, 0.055), position: new THREE.Vector3(0, 0.21, 1.01), color: timber })
    flags.push([0.85, 1.38, 0.35])
  } else {
    const height = fortress ? 1.03 : 0.62
    const towerHeight = fortress ? 1.65 : 1.0
    // 外墙首尾相接；正面留出门洞并增加瓮城门楼。
    for (const side of [-1, 1]) {
      parts.push(
        { geometry: boxGeometry(0.20, height, 2.3), position: new THREE.Vector3(side * 1.15, height / 2, 0), color: stone },
        { geometry: boxGeometry(0.91, height, 0.20), position: new THREE.Vector3(side * 0.71, height / 2, 1.15), color: stone },
      )
      for (const z of [-1.15, 1.15]) {
        parts.push(
          { geometry: cylinderGeometry(0.24, 0.28, towerHeight, 8), position: new THREE.Vector3(side * 1.15, towerHeight / 2, z), color: stone },
          { geometry: coneGeometry(0.35, 0.45, 8), position: new THREE.Vector3(side * 1.15, towerHeight + 0.21, z), color: roof },
        )
      }
    }
    parts.push(
      { geometry: boxGeometry(2.3, height, 0.20), position: new THREE.Vector3(0, height / 2, -1.15), color: stone },
      { geometry: boxGeometry(0.69, 0.22, 0.35), position: new THREE.Vector3(0, height + 0.10, 1.15), color: stone },
    )
    const keep = fortress ? 2.02 : 1.35
    const dome = cachedGeometry('town:rounded-dome', () => new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2))
    parts.push(
      { geometry: boxGeometry(0.82, keep, 0.75), position: new THREE.Vector3(0, keep / 2, -0.18), color: stone },
      { geometry: dome, position: new THREE.Vector3(0, keep, -0.18), scale: new THREE.Vector3(0.57, 0.50, 0.57), color: roof },
    )
    if (fortress) {
      // 四面雉堞及门楼双塔强化要塞剪影。
      for (const side of [-1, 1]) {
        for (let index = -3; index <= 3; index++) {
          const offset = index * 0.285
          parts.push(
            { geometry: boxGeometry(0.20, 0.19, 0.15), position: new THREE.Vector3(side * 1.15, height + 0.08, offset), color: stone },
            { geometry: boxGeometry(0.15, 0.19, 0.20), position: new THREE.Vector3(offset, height + 0.08, side * 1.15), color: stone },
          )
        }
        parts.push({ geometry: boxGeometry(0.23, 1.37, 0.42), position: new THREE.Vector3(side * 0.35, 0.685, 1.22), color: stone })
      }
      flags.push([0, 3.03, -0.18])
    } else {
      for (const [x, z, h] of [[-0.72, -0.46, 0.68], [0.72, -0.49, 0.78], [-0.65, 0.45, 0.54], [0.62, 0.43, 0.65]]) {
        parts.push(
          { geometry: boxGeometry(0.43, h, 0.47), position: new THREE.Vector3(x, h / 2, z), color: stone },
          { geometry: coneGeometry(0.38, 0.38, 4), position: new THREE.Vector3(x, h + 0.17, z), rotation: new THREE.Euler(0, Math.PI / 4, 0), color: roof },
        )
      }
      flags.push([-0.37, 2.15, -0.12], [0.36, 2.15, -0.12])
    }
  }
  const flagColor = bannerHex ?? (camp ? '#3B3540' : faction === 'player' ? '#C83E37' : faction === 'enemy' ? '#2B4C7E' : '#3A8C7D')
  for (const [x, y, z] of flags) {
    parts.push({ geometry: cylinderGeometry(0.018, 0.025, y, 5), position: new THREE.Vector3(x, y / 2, z), color: timber })
    // 将局部原点放在旗杆，摆动时旗根不偏移。
    const geometry = cachedGeometry('town:banner', () => new THREE.BoxGeometry(0.45, 0.26, 0.025).translate(0.225, 0, 0))
    const flag = new THREE.Mesh(geometry, getToonMaterial(flagColor))
    flag.name = 'town-faction-flags'
    flag.userData.isFactionFlag = true
    flag.userData.flagPhase = x * 4.73 + z * 2.17 + y
    flag.position.set(x, y - 0.14, z)
    root.add(flag)
  }
  const buildings = new THREE.Mesh(composeGeometry(`town:static:${kind}`, parts), getToonMaterial(0xffffff, { vertexColors: true }))
  buildings.name = `town-${kind}`
  root.add(buildings)
  return root
}

// 可传入单个据点或整个区块，仅更新标记过的旗帜。
export function animateMiniatureFlags(root: THREE.Object3D, elapsedSeconds: number): void {
  root.traverse((object) => {
    if (object.userData.isWindmillRotor === true) {
      object.rotation.z = elapsedSeconds * 1.1
      return
    }
    if (object.userData.isFactionFlag !== true) return
    const phase = elapsedSeconds * 3.8 + (object.userData.flagPhase ?? 0)
    object.rotation.y = Math.sin(phase) * 0.28 + Math.sin(phase * 2.13) * 0.08
    object.rotation.z = Math.cos(phase * 0.71) * 0.055
  })
}
