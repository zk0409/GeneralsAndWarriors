import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { SquadType, WeaponType } from '../types/game'
import {
  FACTION_COLORS,
  createOutlinedMesh,
  getToonMaterial,
} from './ToonMaterialFactory'

export interface UnitVisualSpec {
  faction: 'player' | 'enemy' | 'bandit' | 'neutral'
  squadType: SquadType
  weapon: WeaponType
  hasShield: boolean
  mounted: boolean
  isHero: boolean
  tier: 1 | 2 | 3
  accentColor?: string
}

export interface Lod0UnitRig {
  root: THREE.Group
  bodyPivot: THREE.Group
  head: THREE.Object3D
  torso: THREE.Object3D
  leftArm: THREE.Object3D
  rightArm: THREE.Object3D
  leftLeg: THREE.Object3D
  rightLeg: THREE.Object3D
  weaponAnchor: THREE.Group
  shieldAnchor: THREE.Group
  cape?: THREE.Object3D
  horse?: {
    horseRoot: THREE.Group
    horseHead: THREE.Object3D
    horseLegs: THREE.Object3D[]
  }
  meshes: THREE.Mesh[]
  originalMaterials: THREE.Material[]
}

export type Lod1Archetype = 'infantry' | 'shield' | 'archer' | 'cavalry'
export type MiniatureTownStyle =
  | 'town'
  | 'city'
  | 'fortress'
  | 'pass'
  | 'banditCamp'
  | 'bandit'
  | 'village'

interface MeshRecord {
  object: THREE.Group
  mesh: THREE.Mesh
}

interface UnitRigState {
  weapon: WeaponType
  weaponColor: string
  outlineEnabled: boolean
  weaponRecords: MeshRecord[]
}

interface GeometryPart {
  geometry: THREE.BufferGeometry
  position?: THREE.Vector3
  rotation?: THREE.Euler
  scale?: THREE.Vector3
}

const geometryCache = new Map<string, THREE.BufferGeometry>()
const lod0States = new WeakMap<Lod0UnitRig, UnitRigState>()

// 同尺寸基础几何只创建一次，单位与场景道具共享其只读数据。
function cachedGeometry(
  key: string,
  factory: () => THREE.BufferGeometry,
): THREE.BufferGeometry {
  const cached = geometryCache.get(key)
  if (cached) return cached
  const geometry = factory()
  geometryCache.set(key, geometry)
  return geometry
}

function boxGeometry(width: number, height: number, depth: number): THREE.BufferGeometry {
  return cachedGeometry(
    `box:${width}:${height}:${depth}`,
    () => new THREE.BoxGeometry(width, height, depth),
  )
}

function cylinderGeometry(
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

function coneGeometry(radius: number, height: number, radialSegments: number): THREE.BufferGeometry {
  return cachedGeometry(
    `cone:${radius}:${height}:${radialSegments}`,
    () => new THREE.ConeGeometry(radius, height, radialSegments),
  )
}

function octahedronGeometry(radius: number): THREE.BufferGeometry {
  return cachedGeometry(`octahedron:${radius}`, () => new THREE.OctahedronGeometry(radius, 0))
}

function tetrahedronGeometry(radius: number): THREE.BufferGeometry {
  return cachedGeometry(`tetrahedron:${radius}`, () => new THREE.TetrahedronGeometry(radius, 0))
}

function planeGeometry(width: number, height: number): THREE.BufferGeometry {
  return cachedGeometry(`plane:${width}:${height}`, () => new THREE.PlaneGeometry(width, height))
}

function composeGeometry(key: string, parts: GeometryPart[]): THREE.BufferGeometry {
  return cachedGeometry(key, () => {
    const transformed = parts.map((part) => {
      const cloned = part.geometry.clone()
      const geometry = cloned.index ? cloned.toNonIndexed() : cloned
      if (geometry !== cloned) cloned.dispose()
      const position = part.position ?? new THREE.Vector3()
      const rotation = part.rotation ?? new THREE.Euler()
      const scale = part.scale ?? new THREE.Vector3(1, 1, 1)
      geometry.applyMatrix4(new THREE.Matrix4().compose(
        position,
        new THREE.Quaternion().setFromEuler(rotation),
        scale,
      ))
      return geometry
    })

    try {
      const merged = mergeGeometries(transformed, false)
      if (!merged) throw new Error(`无法合并程序化几何体：${key}`)
      merged.computeBoundingSphere()
      return merged
    } finally {
      for (const geometry of transformed) geometry.dispose()
    }
  })
}

function addPart(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  color: string | number,
  meshes: THREE.Mesh[],
  outlined: boolean,
  position?: THREE.Vector3,
  scale?: THREE.Vector3,
  rotation?: THREE.Euler,
): MeshRecord {
  const material = getToonMaterial(color)
  const wrapper = createOutlinedMesh(geometry, material, 1.045, outlined)
  const mesh = wrapper.children[0] as THREE.Mesh
  if (position) wrapper.position.copy(position)
  if (scale) wrapper.scale.copy(scale)
  if (rotation) wrapper.rotation.copy(rotation)
  parent.add(wrapper)
  meshes.push(mesh)
  return { object: wrapper, mesh }
}

function createWeapon(
  anchor: THREE.Group,
  weapon: WeaponType,
  color: string,
  meshes: THREE.Mesh[],
  outlined: boolean,
): MeshRecord[] {
  const records: MeshRecord[] = []
  const add = (
    geometry: THREE.BufferGeometry,
    tint: string,
    position: THREE.Vector3,
    scale?: THREE.Vector3,
    rotation?: THREE.Euler,
  ) => {
    records.push(addPart(anchor, geometry, tint, meshes, outlined, position, scale, rotation))
  }
  const wood = '#75533B'
  const metal = '#D9DDE1'

  if (weapon === 'dao') {
    add(cylinderGeometry(0.035, 0.035, 0.3, 6), wood, new THREE.Vector3(0, -0.1, 0))
    add(boxGeometry(0.3, 0.055, 0.07), '#D9A441', new THREE.Vector3(0, 0.08, 0))
    add(
      boxGeometry(0.085, 0.52, 0.075),
      metal,
      new THREE.Vector3(0.02, 0.4, 0),
      undefined,
      new THREE.Euler(0, 0, 0.08),
    )
  } else if (weapon === 'spear') {
    add(cylinderGeometry(0.035, 0.035, 1.55, 6), wood, new THREE.Vector3(0, 0.28, 0))
    add(coneGeometry(0.11, 0.3, 6), metal, new THREE.Vector3(0, 1.16, 0))
    add(boxGeometry(0.15, 0.08, 0.11), '#D9A441', new THREE.Vector3(0, 0.97, 0))
  } else {
    add(
      cachedGeometry(
        'bow:arc',
        () => new THREE.TorusGeometry(0.38, 0.035, 4, 12, Math.PI),
      ),
      color,
      new THREE.Vector3(0, 0.05, 0),
      undefined,
      new THREE.Euler(0, 0, Math.PI / 2),
    )
    add(cylinderGeometry(0.008, 0.008, 0.76, 4), '#E5D4B1', new THREE.Vector3(0, 0.05, 0))
    add(cylinderGeometry(0.012, 0.012, 0.72, 4), metal, new THREE.Vector3(0.07, 0.05, 0))
  }

  return records
}

function removeWeapon(rig: Lod0UnitRig, state: UnitRigState): void {
  for (const record of state.weaponRecords) {
    record.object.removeFromParent()
    const meshIndex = rig.meshes.indexOf(record.mesh)
    if (meshIndex >= 0) {
      rig.meshes.splice(meshIndex, 1)
      rig.originalMaterials.splice(meshIndex, 1)
    }
  }
  state.weaponRecords = []
}

function createHorse(
  root: THREE.Group,
  meshes: THREE.Mesh[],
  outlined: boolean,
): NonNullable<Lod0UnitRig['horse']> {
  const horseRoot = new THREE.Group()
  root.add(horseRoot)
  const horseColor = '#72513E'
  const maneColor = '#3A2925'
  addPart(
    horseRoot,
    boxGeometry(1.35, 0.68, 0.44),
    horseColor,
    meshes,
    outlined,
    new THREE.Vector3(0, 0.8, 0),
    new THREE.Vector3(1, 1, 1),
    new THREE.Euler(0, 0, -0.08),
  )

  const horseHead = new THREE.Group()
  horseHead.position.set(0.68, 1.08, 0)
  horseRoot.add(horseHead)
  addPart(
    horseHead,
    boxGeometry(0.52, 0.56, 0.34),
    horseColor,
    meshes,
    outlined,
    new THREE.Vector3(0.08, 0, 0),
    undefined,
    new THREE.Euler(0, 0, -0.38),
  )
  addPart(
    horseHead,
    coneGeometry(0.12, 0.25, 5),
    maneColor,
    meshes,
    outlined,
    new THREE.Vector3(0.2, 0.34, 0),
    undefined,
    new THREE.Euler(0, 0, -0.6),
  )
  addPart(
    horseRoot,
    boxGeometry(0.3, 0.52, 0.3),
    maneColor,
    meshes,
    outlined,
    new THREE.Vector3(0.47, 1.12, 0),
    undefined,
    new THREE.Euler(0, 0, -0.36),
  )

  const horseLegs: THREE.Object3D[] = []
  for (const x of [-0.45, 0.42]) {
    for (const z of [-0.16, 0.16]) {
      const leg = new THREE.Group()
      leg.position.set(x, 0.49, z)
      horseRoot.add(leg)
      addPart(
        leg,
        cylinderGeometry(0.065, 0.045, 0.67, 5),
        horseColor,
        meshes,
        outlined,
        new THREE.Vector3(0, -0.31, 0),
      )
      addPart(
        leg,
        boxGeometry(0.13, 0.1, 0.16),
        '#3A2925',
        meshes,
        outlined,
        new THREE.Vector3(0.02, -0.64, 0),
      )
      horseLegs.push(leg)
    }
  }

  return { horseRoot, horseHead, horseLegs }
}

// 近景单位拆分关节、装备和坐骑，供战斗动画直接驱动。
export function createLod0Unit(spec: UnitVisualSpec, outlineEnabled: boolean): Lod0UnitRig {
  const root = new THREE.Group()
  const bodyPivot = new THREE.Group()
  bodyPivot.position.y = spec.mounted ? 1.38 : 0.94
  root.add(bodyPivot)

  const meshes: THREE.Mesh[] = []
  const primary = FACTION_COLORS[spec.faction].primary
  const accent = spec.accentColor ?? FACTION_COLORS[spec.faction].accent
  const cloth = spec.tier === 1 ? primary : accent
  const helmetColor = spec.tier === 3 ? '#D9A441' : '#455565'

  const torso = addPart(
    bodyPivot,
    boxGeometry(0.54, 0.68, 0.3),
    cloth,
    meshes,
    outlineEnabled,
    new THREE.Vector3(0, 0.13, 0),
  ).mesh
  addPart(
    bodyPivot,
    boxGeometry(0.58, 0.18, 0.34),
    helmetColor,
    meshes,
    outlineEnabled,
    new THREE.Vector3(0, 0.48, 0),
  )

  const head = new THREE.Group()
  head.position.set(0, 0.59, 0)
  bodyPivot.add(head)
  addPart(head, octahedronGeometry(0.22), '#E8C9A6', meshes, outlineEnabled)
  addPart(
    head,
    boxGeometry(0.36, 0.14, 0.36),
    helmetColor,
    meshes,
    outlineEnabled,
    new THREE.Vector3(0, 0.17, 0),
  )
  addPart(
    head,
    boxGeometry(0.1, 0.28, 0.1),
    accent,
    meshes,
    outlineEnabled,
    new THREE.Vector3(0, 0.37, 0),
  )

  const createArm = (x: number) => {
    const arm = new THREE.Group()
    arm.position.set(x, 0.31, 0)
    bodyPivot.add(arm)
    addPart(
      arm,
      boxGeometry(0.19, 0.47, 0.21),
      cloth,
      meshes,
      outlineEnabled,
      new THREE.Vector3(Math.sign(x) * 0.04, -0.19, 0),
      undefined,
      new THREE.Euler(0, 0, Math.sign(x) * 0.12),
    )
    addPart(
      arm,
      octahedronGeometry(0.105),
      '#E8C9A6',
      meshes,
      outlineEnabled,
      new THREE.Vector3(Math.sign(x) * 0.05, -0.43, 0),
    )
    return arm
  }

  const leftArm = createArm(-0.34)
  const rightArm = createArm(0.34)
  const weaponAnchor = new THREE.Group()
  weaponAnchor.position.set(0.04, -0.42, 0.02)
  rightArm.add(weaponAnchor)
  const shieldAnchor = new THREE.Group()
  shieldAnchor.position.set(-0.1, -0.43, 0.04)
  leftArm.add(shieldAnchor)

  if (spec.hasShield) {
    if (spec.weapon === 'dao') {
      addPart(
        shieldAnchor,
        cylinderGeometry(0.27, 0.27, 0.1, 10),
        accent,
        meshes,
        outlineEnabled,
        undefined,
        undefined,
        new THREE.Euler(Math.PI / 2, 0, 0),
      )
      addPart(shieldAnchor, octahedronGeometry(0.075), '#D9A441', meshes, outlineEnabled)
    } else {
      addPart(
        shieldAnchor,
        boxGeometry(0.43, 0.55, 0.1),
        accent,
        meshes,
        outlineEnabled,
      )
      addPart(
        shieldAnchor,
        boxGeometry(0.07, 0.4, 0.025),
        '#D9A441',
        meshes,
        outlineEnabled,
        new THREE.Vector3(0, 0, 0.06),
      )
    }
  }

  if (spec.squadType === 'archer') {
    addPart(
      bodyPivot,
      cylinderGeometry(0.12, 0.14, 0.4, 7),
      '#75533B',
      meshes,
      outlineEnabled,
      new THREE.Vector3(0, 0.15, -0.22),
      undefined,
      new THREE.Euler(0.12, 0, 0),
    )
    for (let index = 0; index < 3; index += 1) {
      addPart(
        bodyPivot,
        cylinderGeometry(0.012, 0.012, 0.47, 4),
        '#D9C99E',
        meshes,
        outlineEnabled,
        new THREE.Vector3(-0.07 + index * 0.07, 0.23, -0.29),
        undefined,
        new THREE.Euler(0.08, 0, 0),
      )
    }
  }

  const createLeg = (x: number) => {
    const leg = new THREE.Group()
    leg.position.set(x, -0.23, 0)
    bodyPivot.add(leg)
    addPart(
      leg,
      boxGeometry(0.22, 0.5, 0.24),
      '#3C4650',
      meshes,
      outlineEnabled,
      new THREE.Vector3(0, -0.22, 0),
    )
    addPart(
      leg,
      boxGeometry(0.25, 0.12, 0.34),
      '#594337',
      meshes,
      outlineEnabled,
      new THREE.Vector3(0, -0.49, 0.04),
    )
    return leg
  }

  const leftLeg = createLeg(-0.16)
  const rightLeg = createLeg(0.16)

  let cape: THREE.Object3D | undefined
  if (spec.isHero) {
    cape = new THREE.Group()
    cape.position.set(0, 0.3, -0.2)
    bodyPivot.add(cape)
    addPart(
      cape,
      boxGeometry(0.58, 0.8, 0.08),
      accent,
      meshes,
      outlineEnabled,
      new THREE.Vector3(0, -0.31, -0.02),
      undefined,
      new THREE.Euler(-0.12, 0, 0),
    )
    addPart(
      head,
      coneGeometry(0.1, 0.48, 5),
      '#D9A441',
      meshes,
      outlineEnabled,
      new THREE.Vector3(0, 0.55, 0),
    )
  }

  const horse = spec.mounted || spec.squadType === 'cavalry'
    ? createHorse(root, meshes, outlineEnabled)
    : undefined
  if (horse) horse.horseRoot.visible = spec.mounted
  const rig: Lod0UnitRig = {
    root,
    bodyPivot,
    head,
    torso,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    weaponAnchor,
    shieldAnchor,
    ...(cape ? { cape } : {}),
    ...(horse ? { horse } : {}),
    meshes,
    originalMaterials: [],
  }

  const state: UnitRigState = {
    weapon: spec.weapon,
    weaponColor: accent,
    outlineEnabled,
    weaponRecords: [],
  }
  state.weaponRecords = createWeapon(weaponAnchor, spec.weapon, accent, meshes, outlineEnabled)
  rig.originalMaterials = meshes.map((mesh) => mesh.material as THREE.Material)
  lod0States.set(rig, state)
  return rig
}

// 更新已创建单位的手持武器，并同步受击闪白材质索引。
export function setUnitWeapon(rig: Lod0UnitRig, weapon: WeaponType): void {
  const state = lod0States.get(rig)
  if (!state || state.weapon === weapon) return
  removeWeapon(rig, state)
  state.weaponRecords = createWeapon(
    rig.weaponAnchor,
    weapon,
    state.weaponColor,
    rig.meshes,
    state.outlineEnabled,
  )
  state.weapon = weapon
  rig.originalMaterials.push(...state.weaponRecords.map((record) => record.mesh.material as THREE.Material))
}

// 骑乘切换时同时调整骑手高度与战马显隐。
export function setUnitMounted(rig: Lod0UnitRig, mounted: boolean): void {
  if (!rig.horse) return
  rig.horse.horseRoot.visible = mounted
  rig.bodyPivot.position.y = mounted ? 1.38 : 0.94
}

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
    parts.push({
      geometry: boxGeometry(1.2, 0.52, 0.42),
      position: new THREE.Vector3(0, -1, 0),
    })
    parts.push({
      geometry: boxGeometry(0.42, 0.48, 0.33),
      position: new THREE.Vector3(0.64, -0.75, 0),
      rotation: new THREE.Euler(0, 0, -0.35),
    })
    for (const x of [-0.4, 0.42]) {
      for (const z of [-0.15, 0.15]) {
        parts.push({
          geometry: cylinderGeometry(0.05, 0.04, 0.55, 4),
          position: new THREE.Vector3(x, -1.48, z),
        })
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

// 返回单一合并几何体，供中景 InstancedMesh 批量绘制。
export function getLod1Geometry(archetype: Lod1Archetype): THREE.BufferGeometry {
  return composeGeometry(`lod1:${archetype}`, archetypeParts(archetype))
}

function flagParts(): GeometryPart[] {
  return [
    { geometry: planeGeometry(0.045, 0.44), position: new THREE.Vector3(0.28, 0.55, 0) },
    { geometry: planeGeometry(0.32, 0.2), position: new THREE.Vector3(0.12, 0.7, 0) },
  ]
}

// 远景剪影控制在 24 个三角形以内，适合低成本实例化。
export function getLod2Geometry(mounted: boolean): THREE.BufferGeometry {
  const parts: GeometryPart[] = mounted
    ? [
        { geometry: boxGeometry(1.05, 0.42, 0.34), position: new THREE.Vector3(0, -0.3, 0) },
        { geometry: tetrahedronGeometry(0.2), position: new THREE.Vector3(0, 0.18, 0) },
        { geometry: tetrahedronGeometry(0.17), position: new THREE.Vector3(0.12, 0.43, 0) },
        ...flagParts(),
      ]
    : [
        { geometry: tetrahedronGeometry(0.24), position: new THREE.Vector3(0, 0, 0) },
        { geometry: tetrahedronGeometry(0.16), position: new THREE.Vector3(0, 0.34, 0) },
        ...flagParts(),
      ]
  return composeGeometry(`lod2:${mounted ? 'mounted' : 'foot'}`, parts)
}

// 生成由立柱和横木组成的战场围挡段。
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

// 松树几何由树干和三层枝叶合并，适合 InstancedMesh 复用。
export function createPineTreeGeometry(): THREE.BufferGeometry {
  return composeGeometry('prop:pine-tree', [
    { geometry: cylinderGeometry(0.11, 0.16, 0.75, 5), position: new THREE.Vector3(0, 0.38, 0) },
    { geometry: coneGeometry(0.68, 1.05, 6), position: new THREE.Vector3(0, 1.03, 0) },
    { geometry: coneGeometry(0.5, 0.88, 6), position: new THREE.Vector3(0, 1.55, 0) },
    { geometry: coneGeometry(0.31, 0.68, 6), position: new THREE.Vector3(0, 2.02, 0) },
  ])
}

// 低面数山石作为可复用的单体几何。
export function createRockGeometry(): THREE.BufferGeometry {
  return cachedGeometry('prop:rock', () => {
    const geometry = new THREE.IcosahedronGeometry(0.5, 0)
    geometry.scale(1.15, 0.75, 0.9)
    return geometry
  })
}

// 生成城镇、关隘或山寨的微缩占位模型。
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
        addPart(
          root,
          boxGeometry(0.42, 0.85, 0.42),
          stone,
          meshes,
          false,
          new THREE.Vector3(x, 0.62, z),
        )
        addPart(
          root,
          coneGeometry(0.34, 0.42, 5),
          roof,
          meshes,
          false,
          new THREE.Vector3(x, 1.25, z),
        )
      }
    }
    return root
  }

  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2
    const x = Math.cos(angle) * 0.85
    const z = Math.sin(angle) * 0.65
    const height = index === 0 ? 1.05 : 0.68
    addPart(
      root,
      boxGeometry(0.58, height, 0.52),
      stone,
      meshes,
      false,
      new THREE.Vector3(x, height / 2, z),
    )
    addPart(
      root,
      coneGeometry(0.48, 0.45, 5),
      roof,
      meshes,
      false,
      new THREE.Vector3(x, height + 0.2, z),
    )
  }
  return root
}

// 释放所有由本模块创建并缓存的共享几何体。
export function disposeProceduralGeometries(): void {
  for (const geometry of geometryCache.values()) geometry.dispose()
  geometryCache.clear()
}
