import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { createOutlinedMesh, getToonMaterial } from './ToonMaterialFactory'

// 共享几何部件的局部变换只在首次合并时应用。
export interface GeometryPart {
  geometry: THREE.BufferGeometry
  position?: THREE.Vector3
  rotation?: THREE.Euler
  scale?: THREE.Vector3
  color?: THREE.Color
}

// 装备记录同时持有包装节点与实体，便于替换和维护闪白索引。
export interface MeshRecord {
  object: THREE.Group
  mesh: THREE.Mesh
}

const geometryCache = new Map<string, THREE.BufferGeometry>()

// 相同尺寸的基础几何只创建一次，所有模型复用只读数据。
export function cachedGeometry(key: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
  const cached = geometryCache.get(key)
  if (cached) return cached
  const geometry = factory()
  geometryCache.set(key, geometry)
  return geometry
}

// 箱体按尺寸缓存，避免百人模型重复分配顶点。
export function boxGeometry(width: number, height: number, depth: number): THREE.BufferGeometry {
  return cachedGeometry(`box:${width}:${height}:${depth}`, () => new THREE.BoxGeometry(width, height, depth))
}

// 圆柱同时用于肢体、杆件与盾牌。
export function cylinderGeometry(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  radialSegments: number,
): THREE.BufferGeometry {
  return cachedGeometry(
    `cylinder:${radiusTop}:${radiusBottom}:${height}:${radialSegments}`,
    () => new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments),
  )
}

// 圆锥按分段数缓存，保持低模轮廓。
export function coneGeometry(radius: number, height: number, radialSegments: number): THREE.BufferGeometry {
  return cachedGeometry(`cone:${radius}:${height}:${radialSegments}`, () => new THREE.ConeGeometry(radius, height, radialSegments))
}

// 八面体用于近景头部与手掌。
export function octahedronGeometry(radius: number): THREE.BufferGeometry {
  return cachedGeometry(`octahedron:${radius}`, () => new THREE.OctahedronGeometry(radius, 0))
}

// 平滑球与胶囊用于圆润盔甲、四肢和马匹轮廓。
export function sphereGeometry(radius: number, widthSegments = 14, heightSegments = 10): THREE.BufferGeometry {
  return cachedGeometry(
    `sphere:${radius}:${widthSegments}:${heightSegments}`,
    () => new THREE.SphereGeometry(radius, widthSegments, heightSegments),
  )
}

export function capsuleGeometry(
  radius: number,
  length: number,
  capSegments = 4,
  radialSegments = 10,
): THREE.BufferGeometry {
  return cachedGeometry(
    `capsule:${radius}:${length}:${capSegments}:${radialSegments}`,
    () => new THREE.CapsuleGeometry(radius, length, capSegments, radialSegments),
  )
}

// 四面体用于远景剪影。
export function tetrahedronGeometry(radius: number): THREE.BufferGeometry {
  return cachedGeometry(`tetrahedron:${radius}`, () => new THREE.TetrahedronGeometry(radius, 0))
}

// 平面用于远景旗帜。
export function planeGeometry(width: number, height: number): THREE.BufferGeometry {
  return cachedGeometry(`plane:${width}:${height}`, () => new THREE.PlaneGeometry(width, height))
}

// 合并时只变换临时克隆，绝不改写其他模型正在共享的几何。
export function composeGeometry(key: string, parts: GeometryPart[]): THREE.BufferGeometry {
  return cachedGeometry(key, () => {
    // 混合着色部件补齐白色顶点，确保合并属性一致且不把阵营颜色写进几何。
    const vertexColors = parts.some((part) => part.color || part.geometry.hasAttribute('color'))
    const transformed = parts.map((part) => {
      const cloned = part.geometry.clone()
      const geometry = cloned.index ? cloned.toNonIndexed() : cloned
      if (geometry !== cloned) cloned.dispose()
      geometry.applyMatrix4(new THREE.Matrix4().compose(
        part.position ?? new THREE.Vector3(),
        new THREE.Quaternion().setFromEuler(part.rotation ?? new THREE.Euler()),
        part.scale ?? new THREE.Vector3(1, 1, 1),
      ))
      if (part.color || (vertexColors && !geometry.hasAttribute('color'))) {
        const color = part.color ?? new THREE.Color(0xffffff)
        const position = geometry.getAttribute('position')
        const colors = new Float32Array(position.count * 3)
        for (let index = 0; index < position.count; index++) {
          colors[index * 3] = color.r
          colors[index * 3 + 1] = color.g
          colors[index * 3 + 2] = color.b
        }
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      }
      return geometry
    })
    try {
      const merged = mergeGeometries(transformed, false)
      if (!merged) throw new Error(`无法合并程序化几何体：${key}`)
      merged.clearGroups()
      merged.computeBoundingSphere()
      return merged
    } finally {
      for (const geometry of transformed) geometry.dispose()
    }
  })
}

// 实体数组仅保留可闪白网格；描边由包装节点统一切换。
export function addPart(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  color: string | number,
  meshes: THREE.Mesh[],
  outlined: boolean,
  position?: THREE.Vector3,
  scale?: THREE.Vector3,
  rotation?: THREE.Euler,
): MeshRecord {
  const wrapper = createOutlinedMesh(geometry, getToonMaterial(color, { vertexColors: geometry.hasAttribute('color') }), 1.035, outlined)
  wrapper.userData.isProceduralPart = true
  const mesh = wrapper.children[0] as THREE.Mesh
  if (position) wrapper.position.copy(position)
  if (scale) wrapper.scale.copy(scale)
  if (rotation) wrapper.rotation.copy(rotation)
  parent.add(wrapper)
  meshes.push(mesh)
  return { object: wrapper, mesh }
}

// 场景全部卸载后再释放共享几何，避免单个单位销毁影响其他单位。
export function disposeProceduralGeometries(): void {
  for (const geometry of geometryCache.values()) geometry.dispose()
  geometryCache.clear()
}
