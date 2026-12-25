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
export function createMiniatureTown(
  style: MiniatureTownStyle = 'town',
  faction: 'player' | 'neutral' | 'enemy' = 'neutral',
): THREE.Group {
  const root = new THREE.Group()
  const meshes: THREE.Mesh[] = []
  const stone = style === 'bandit' || style === 'banditCamp' ? '#4A4E59' : '#B7A184'
  const roof = style === 'fortress' || style === 'pass' ? '#4A4E59' : '#8B493D'
  const factionColor = faction === 'player' ? '#C83E37' : faction === 'enemy' ? '#4A4E59' : '#3A8C7D'
  const count = style === 'city' ? 5 : style === 'village' || style === 'banditCamp' ? 3 : 4
  if (style === 'city' || style === 'fortress' || style === 'pass') {
    // 城墙、角楼和旗帜分别实例化，微缩城郭保留层次且控制绘制批次。
    const walls = new THREE.InstancedMesh(boxGeometry(1.1, 0.58, 0.2), getToonMaterial(stone), 6)
    const towers = new THREE.InstancedMesh(boxGeometry(0.42, 0.96, 0.42), getToonMaterial(stone), 4)
    const roofs = new THREE.InstancedMesh(coneGeometry(0.38, 0.45, 5), getToonMaterial(roof), 4)
    const wallSlots = [
      [-0.62, 0.34, -1.15, 0],
      [0.62, 0.34, -1.15, 0],
      [-0.62, 0.34, 1.15, 0],
      [0.62, 0.34, 1.15, 0],
      [-1.15, 0.34, 0, Math.PI / 2],
      [1.15, 0.34, 0, Math.PI / 2],
    ] as const
    for (let index = 0; index < wallSlots.length; index += 1) {
      const [x, y, z, rotation] = wallSlots[index]!
      townTransform.position.set(x, y, z)
      townTransform.rotation.set(0, rotation, 0)
      townTransform.scale.set(1, 1, 1)
      townTransform.updateMatrix()
      walls.setMatrixAt(index, townTransform.matrix)
    }
    const corners = [[-1.15, -1.15], [1.15, -1.15], [-1.15, 1.15], [1.15, 1.15]] as const
    for (let index = 0; index < corners.length; index += 1) {
      const [x, z] = corners[index]!
      townTransform.position.set(x, 0.55, z)
      townTransform.rotation.set(0, 0, 0)
      townTransform.scale.set(1, 1, 1)
      townTransform.updateMatrix()
      towers.setMatrixAt(index, townTransform.matrix)
      townTransform.position.y = 1.25
      townTransform.updateMatrix()
      roofs.setMatrixAt(index, townTransform.matrix)
    }
    walls.instanceMatrix.needsUpdate = true
    towers.instanceMatrix.needsUpdate = true
    roofs.instanceMatrix.needsUpdate = true
    root.add(walls, towers, roofs)

    const flagPoles = new THREE.InstancedMesh(cylinderGeometry(0.025, 0.035, 0.8, 5), getToonMaterial('#D9A441'), 2)
    const flags = new THREE.InstancedMesh(boxGeometry(0.42, 0.26, 0.04), getToonMaterial(factionColor), 2)
    flags.name = 'town-faction-flags'
    flags.userData.isFactionFlag = true
    for (let index = 0; index < 2; index += 1) {
      const x = index === 0 ? -0.5 : 0.5
      townTransform.position.set(x, 1.7, -0.15)
      townTransform.rotation.set(0, 0, 0)
      townTransform.scale.set(1, 1, 1)
      townTransform.updateMatrix()
      flagPoles.setMatrixAt(index, townTransform.matrix)
      townTransform.position.set(x + 0.19, 1.92, -0.15)
      townTransform.updateMatrix()
      flags.setMatrixAt(index, townTransform.matrix)
    }
    flagPoles.instanceMatrix.needsUpdate = true
    flags.instanceMatrix.needsUpdate = true
    root.add(flagPoles, flags)

    const keepHeight = style === 'city' ? 1.25 : 0.92
    addPart(root, boxGeometry(0.72, keepHeight, 0.7), stone, meshes, false, new THREE.Vector3(0, keepHeight / 2, 0))
    addPart(root, coneGeometry(0.62, 0.48, 5), roof, meshes, false, new THREE.Vector3(0, keepHeight + 0.2, 0))
    const banner = addPart(root, boxGeometry(0.12, 0.28, 0.045), factionColor, meshes, false, new THREE.Vector3(0, 0.4, 0.37))
    banner.mesh.userData.isFactionFlag = true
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
  const flagPole = new THREE.Mesh(cylinderGeometry(0.025, 0.035, 0.62, 5), getToonMaterial('#D9A441'))
  flagPole.position.set(0, 1.12, -0.15)
  const flag = new THREE.Mesh(boxGeometry(0.34, 0.22, 0.04), getToonMaterial(factionColor))
  flag.name = 'town-faction-flags'
  flag.userData.isFactionFlag = true
  flag.position.set(0.15, 1.3, -0.15)
  root.add(flagPole, flag)
  return root
}

const townTransform = new THREE.Object3D()
