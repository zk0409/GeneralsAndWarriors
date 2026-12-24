import * as THREE from 'three'
import type { Lod1Archetype } from './UnitRigTypes'
import { boxGeometry, cachedGeometry, composeGeometry, coneGeometry, cylinderGeometry, octahedronGeometry, planeGeometry, tetrahedronGeometry, type GeometryPart } from './ProceduralGeometry'

// 中景按兵种合并实体，骑兵的纵轴与近景骑手统一为 +Z。
function archetypeParts(archetype: Lod1Archetype): GeometryPart[] {
  const parts: GeometryPart[] = [
    { geometry: boxGeometry(0.48, 0.62, 0.28), position: new THREE.Vector3(0, 0.12, 0) },
    { geometry: octahedronGeometry(0.2), position: new THREE.Vector3(0, 0.57, 0) },
    { geometry: boxGeometry(0.18, 0.42, 0.2), position: new THREE.Vector3(-0.3, 0.1, 0) },
    { geometry: boxGeometry(0.18, 0.42, 0.2), position: new THREE.Vector3(0.3, 0.1, 0) },
    { geometry: boxGeometry(0.2, 0.48, 0.22), position: new THREE.Vector3(-0.14, -0.4, 0) },
    { geometry: boxGeometry(0.2, 0.48, 0.22), position: new THREE.Vector3(0.14, -0.4, 0) },
  ]
  if (archetype === 'shield') {
    parts.push({
      geometry: cylinderGeometry(0.26, 0.26, 0.1, 8),
      position: new THREE.Vector3(-0.43, -0.06, 0.03),
      rotation: new THREE.Euler(Math.PI / 2, 0, 0),
    })
    parts.push({ geometry: boxGeometry(0.07, 0.36, 0.04), position: new THREE.Vector3(-0.43, -0.06, 0.1) })
  } else if (archetype === 'archer') {
    parts.push({
      geometry: cachedGeometry('lod1:bow-arc', () => new THREE.TorusGeometry(0.34, 0.035, 3, 8, Math.PI)),
      position: new THREE.Vector3(0.48, 0.12, 0),
      rotation: new THREE.Euler(0, 0, Math.PI / 2),
    })
    parts.push({ geometry: cylinderGeometry(0.12, 0.12, 0.38, 5), position: new THREE.Vector3(0, 0.1, -0.22) })
  } else if (archetype === 'cavalry') {
    parts.push({ geometry: boxGeometry(0.42, 0.52, 1.2), position: new THREE.Vector3(0, -1, 0) })
    parts.push({
      geometry: boxGeometry(0.33, 0.48, 0.42),
      position: new THREE.Vector3(0, -0.75, 0.64),
      rotation: new THREE.Euler(0.35, 0, 0),
    })
    parts.push({ geometry: boxGeometry(0.1, 0.46, 0.1), position: new THREE.Vector3(0, -1.1, -0.66) })
    for (const z of [-0.4, 0.42]) {
      for (const x of [-0.15, 0.15]) {
        parts.push({ geometry: cylinderGeometry(0.05, 0.04, 0.55, 4), position: new THREE.Vector3(x, -1.48, z) })
      }
    }
  } else {
    parts.push({
      geometry: cylinderGeometry(0.035, 0.035, 1.2, 5),
      position: new THREE.Vector3(0.45, 0.38, 0),
      rotation: new THREE.Euler(0, 0, 0.12),
    })
    parts.push({ geometry: coneGeometry(0.09, 0.24, 5), position: new THREE.Vector3(0.52, 1.08, 0) })
  }
  return parts
}

// 中景只返回共享合并几何，实例缓冲由各场景单独持有。
export function getLod1Geometry(archetype: Lod1Archetype): THREE.BufferGeometry {
  return composeGeometry(`lod1:${archetype}`, archetypeParts(archetype))
}

// 平面旗杆与旗面保持远景阵营辨识度。
function flagParts(): GeometryPart[] {
  return [
    { geometry: planeGeometry(0.045, 0.44), position: new THREE.Vector3(0.28, 0.55, 0) },
    { geometry: planeGeometry(0.32, 0.2), position: new THREE.Vector3(0.12, 0.7, 0) },
  ]
}

// 骑兵使用纵向马身与前伸马头，保持低于二十四个三角形。
export function getLod2Geometry(mounted: boolean): THREE.BufferGeometry {
  const parts: GeometryPart[] = mounted
    ? [
        { geometry: boxGeometry(0.34, 0.42, 1.05), position: new THREE.Vector3(0, -0.3, 0) },
        { geometry: tetrahedronGeometry(0.2), position: new THREE.Vector3(0, 0.18, 0) },
        { geometry: tetrahedronGeometry(0.17), position: new THREE.Vector3(0, -0.03, 0.62) },
        ...flagParts(),
      ]
    : [
        { geometry: tetrahedronGeometry(0.24), position: new THREE.Vector3(0, 0, 0) },
        { geometry: tetrahedronGeometry(0.16), position: new THREE.Vector3(0, 0.34, 0) },
        ...flagParts(),
      ]
  return composeGeometry(`lod2:${mounted ? 'mounted' : 'foot'}`, parts)
}
