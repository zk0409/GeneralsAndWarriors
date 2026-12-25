import * as THREE from 'three'
import type { MiniatureTownStyle } from './UnitRigTypes'
import { getToonMaterial } from './ToonMaterialFactory'
import { boxGeometry, cachedGeometry, composeGeometry, coneGeometry, cylinderGeometry, type GeometryPart } from './ProceduralGeometry'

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
export function createPineTreeGeometry(): THREE.BufferGeometry {
  return composeGeometry('prop:pine-tree', [
    { geometry: cylinderGeometry(0.11, 0.16, 0.75, 5), position: new THREE.Vector3(0, 0.38, 0) },
    { geometry: coneGeometry(0.68, 1.05, 6), position: new THREE.Vector3(0, 1.03, 0) },
    { geometry: coneGeometry(0.5, 0.88, 6), position: new THREE.Vector3(0, 1.55, 0) },
    { geometry: coneGeometry(0.31, 0.68, 6), position: new THREE.Vector3(0, 2.02, 0) },
  ])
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
  const village = style === 'village'
  const kind = fortress ? 'fortress' : camp ? 'camp' : village ? 'village' : 'city'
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
    // 农舍、谷仓、风车与矮木栅采用独立轮廓。
    for (const [x, z, height] of [[-0.68, 0.31, 0.40], [0.10, 0.55, 0.44], [0.61, -0.26, 0.57], [-0.51, -0.54, 0.48]]) {
      parts.push(
        { geometry: boxGeometry(0.57, height, 0.47), position: new THREE.Vector3(x, height / 2, z), color: stone },
        { geometry: coneGeometry(0.48, 0.33, 4), position: new THREE.Vector3(x, height + 0.16, z), rotation: new THREE.Euler(0, Math.PI / 4, 0), color: roof },
      )
    }
    parts.push(
      { geometry: cylinderGeometry(0.14, 0.24, 0.95, 6), position: new THREE.Vector3(0.02, 0.48, -0.55), color: stone },
      { geometry: coneGeometry(0.26, 0.32, 6), position: new THREE.Vector3(0.02, 1.11, -0.55), color: roof },
    )
    for (const rotation of [Math.PI / 4, -Math.PI / 4]) {
      parts.push({ geometry: boxGeometry(0.10, 1.02, 0.04), position: new THREE.Vector3(0.02, 0.97, -0.28), rotation: new THREE.Euler(0, 0, rotation), color: canvas })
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
    if (object.userData.isFactionFlag !== true) return
    const phase = elapsedSeconds * 3.8 + (object.userData.flagPhase ?? 0)
    object.rotation.y = Math.sin(phase) * 0.28 + Math.sin(phase * 2.13) * 0.08
    object.rotation.z = Math.cos(phase * 0.71) * 0.055
  })
}
