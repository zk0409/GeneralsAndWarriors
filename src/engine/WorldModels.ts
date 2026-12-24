import * as THREE from 'three'
import type { MiniatureTownStyle } from './UnitRigTypes'
import { getToonMaterial } from './ToonMaterialFactory'
import { addPart, boxGeometry, cachedGeometry, composeGeometry, coneGeometry, cylinderGeometry } from './ProceduralGeometry'

// 围挡与单位共享基础几何，但不额外创建无用描边。
export function createPalisadeSegment(): THREE.Group {
  const root = new THREE.Group()
  const material = getToonMaterial('#79563B')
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

// 城池、关隘与山寨仅按配置选择形制和配色。
export function createMiniatureTown(style: MiniatureTownStyle = 'town'): THREE.Group {
  const root = new THREE.Group()
  const meshes: THREE.Mesh[] = []
  const stone = style === 'bandit' || style === 'banditCamp' ? '#4A4E59' : '#B7A184'
  const roof = style === 'fortress' || style === 'pass' ? '#4A4E59' : '#8B493D'
  const count = style === 'city' ? 5 : style === 'village' || style === 'banditCamp' ? 3 : 4
  if (style === 'fortress' || style === 'pass') {
    addPart(root, boxGeometry(2.2, 0.42, 1.8), stone, meshes, false, new THREE.Vector3(0, 0.21, 0))
    for (const x of [-0.9, 0.9]) {
      for (const z of [-0.72, 0.72]) {
        addPart(root, boxGeometry(0.42, 0.85, 0.42), stone, meshes, false, new THREE.Vector3(x, 0.62, z))
        addPart(root, coneGeometry(0.34, 0.42, 5), roof, meshes, false, new THREE.Vector3(x, 1.25, z))
      }
    }
    return root
  }
  for (let index = 0; index < count; index++) {
    const angle = (index / count) * Math.PI * 2
    const x = Math.cos(angle) * 0.85
    const z = Math.sin(angle) * 0.65
    const height = index === 0 ? 1.05 : 0.68
    addPart(root, boxGeometry(0.58, height, 0.52), stone, meshes, false, new THREE.Vector3(x, height / 2, z))
    addPart(root, coneGeometry(0.48, 0.45, 5), roof, meshes, false, new THREE.Vector3(x, height + 0.2, z))
  }
  return root
}
