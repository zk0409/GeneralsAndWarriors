import * as THREE from 'three'
import type { Lod1Archetype } from './UnitRigTypes'
import { boxGeometry, cachedGeometry, composeGeometry, coneGeometry, cylinderGeometry, octahedronGeometry, planeGeometry, tetrahedronGeometry, type GeometryPart } from './ProceduralGeometry'

const skin = new THREE.Color('#FFE3CE')
const hair = new THREE.Color('#F5F1EA')
const silver = new THREE.Color('#DCE8F1')
const silverShadow = new THREE.Color('#AFC6D4')
const leather = new THREE.Color('#8B5E45')
const gold = new THREE.Color('#E9B94F')
const wood = new THREE.Color('#A86D4B')
const horse = new THREE.Color('#E8EEF4')

// 中景按兵种合并实体，骑兵的纵轴与近景骑手统一为 +Z。
function archetypeParts(archetype: Lod1Archetype): GeometryPart[] {
  const parts: GeometryPart[] = [
    { geometry: cylinderGeometry(0.24, 0.17, 0.6, 6), position: new THREE.Vector3(0, 0.13, 0), scale: new THREE.Vector3(1, 1, 0.65), color: silver },
    { geometry: octahedronGeometry(0.16), position: new THREE.Vector3(0, 0.63, 0), color: skin },
    { geometry: boxGeometry(0.14, 0.52, 0.16), position: new THREE.Vector3(-0.285, 0.1, 0), color: silverShadow },
    { geometry: boxGeometry(0.14, 0.52, 0.16), position: new THREE.Vector3(0.285, 0.1, 0), color: silverShadow },
    { geometry: boxGeometry(0.16, 0.79, 0.19), position: new THREE.Vector3(-0.11, -0.585, 0), color: leather },
    { geometry: boxGeometry(0.16, 0.79, 0.19), position: new THREE.Vector3(0.11, -0.585, 0), color: leather },
  ]
  if (archetype === 'shield') {
    parts.push({
      geometry: cylinderGeometry(0.26, 0.26, 0.1, 8),
      position: new THREE.Vector3(-0.43, -0.06, 0.03),
      rotation: new THREE.Euler(Math.PI / 2, 0, 0),
      color: silver,
    })
    parts.push({ geometry: boxGeometry(0.07, 0.36, 0.04), position: new THREE.Vector3(-0.43, -0.06, 0.1), color: gold })
  } else if (archetype === 'archer') {
    parts.push({
      geometry: cachedGeometry('lod1:bow-arc', () => new THREE.TorusGeometry(0.34, 0.035, 3, 8, Math.PI)),
      position: new THREE.Vector3(0.48, 0.12, 0),
      rotation: new THREE.Euler(0, 0, Math.PI / 2),
      color: wood,
    })
    parts.push({ geometry: cylinderGeometry(0.12, 0.12, 0.38, 5), position: new THREE.Vector3(0, 0.1, -0.22), color: hair })
  } else if (archetype === 'cavalry') {
    parts.push({ geometry: boxGeometry(0.56, 0.65, 1.48), position: new THREE.Vector3(0, -0.58, 0), color: horse })
    parts.push({
      geometry: boxGeometry(0.30, 0.62, 0.46),
      position: new THREE.Vector3(0, -0.15, 0.70),
      rotation: new THREE.Euler(0.35, 0, 0),
      color: silver,
    })
    parts.push({ geometry: boxGeometry(0.1, 0.62, 0.1), position: new THREE.Vector3(0, -0.66, -0.80), color: hair })
    for (const z of [-0.4, 0.42]) {
      for (const x of [-0.15, 0.15]) {
        parts.push({ geometry: cylinderGeometry(0.065, 0.045, 0.82, 4), position: new THREE.Vector3(x, -1.23, z), color: leather })
      }
    }
  } else {
    parts.push({
      geometry: cylinderGeometry(0.035, 0.035, 1.2, 5),
      position: new THREE.Vector3(0.45, 0.38, 0),
      rotation: new THREE.Euler(0, 0, 0.12),
      color: wood,
    })
    parts.push({ geometry: coneGeometry(0.09, 0.24, 5), position: new THREE.Vector3(0.52, 1.08, 0), color: gold })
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

// 远景与近景共用髋部原点及头身比例，减少切换时的上下跳变。
export function getLod2Geometry(mounted: boolean): THREE.BufferGeometry {
  const parts: GeometryPart[] = [
    { geometry: octahedronGeometry(0.32), position: new THREE.Vector3(0, 0.12, 0), scale: new THREE.Vector3(0.82, 1.12, 0.55) },
    { geometry: octahedronGeometry(0.155), position: new THREE.Vector3(0, 0.63, 0) },
    { geometry: tetrahedronGeometry(0.32), position: new THREE.Vector3(0, -0.54, 0), scale: new THREE.Vector3(1, 2.3, 0.57) },
    ...flagParts(),
  ]
  if (mounted) {
    parts.push(
      { geometry: octahedronGeometry(0.56), position: new THREE.Vector3(0, -0.58, 0), scale: new THREE.Vector3(0.65, 0.8, 1.5) },
      { geometry: octahedronGeometry(0.23), position: new THREE.Vector3(0, -0.06, 0.78), scale: new THREE.Vector3(0.7, 1.4, 1.2) },
      { geometry: tetrahedronGeometry(0.32), position: new THREE.Vector3(0, -1.21, 0), scale: new THREE.Vector3(1.05, 2.25, 2.1) },
    )
  }
  return composeGeometry(`lod2:${mounted ? 'mounted' : 'foot'}`, parts)
}
