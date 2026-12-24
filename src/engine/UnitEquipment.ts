import * as THREE from 'three'
import type { WeaponType } from '../types/game'
import type { Lod0UnitRig } from './UnitRigTypes'
import { addPart, boxGeometry, cachedGeometry, coneGeometry, cylinderGeometry, octahedronGeometry, type MeshRecord } from './ProceduralGeometry'

// 装备状态不持有启动画质，替换时读取模型当前的描边开关。
interface UnitEquipmentState {
  weapon: WeaponType
  color: string
  hasShield: boolean
  weaponRecords: MeshRecord[]
  shieldRecords: MeshRecord[]
}

const equipmentStates = new WeakMap<Lod0UnitRig, UnitEquipmentState>()

// 武器的实体与描边成对创建，替换时可整体移除包装节点。
function createWeapon(rig: Lod0UnitRig, weapon: WeaponType, color: string, outlined: boolean): MeshRecord[] {
  const records: MeshRecord[] = []
  const add = (
    geometry: THREE.BufferGeometry,
    tint: string,
    position: THREE.Vector3,
    scale?: THREE.Vector3,
    rotation?: THREE.Euler,
  ) => {
    records.push(addPart(rig.weaponAnchor, geometry, tint, rig.meshes, outlined, position, scale, rotation))
  }
  const wood = '#75533B'
  const metal = '#D9DDE1'
  if (weapon === 'dao') {
    add(cylinderGeometry(0.035, 0.035, 0.3, 6), wood, new THREE.Vector3(0, -0.1, 0))
    add(boxGeometry(0.3, 0.055, 0.07), '#D9A441', new THREE.Vector3(0, 0.08, 0))
    add(boxGeometry(0.085, 0.52, 0.075), metal, new THREE.Vector3(0.02, 0.4, 0), undefined, new THREE.Euler(0, 0, 0.08))
  } else if (weapon === 'spear') {
    add(cylinderGeometry(0.035, 0.035, 1.55, 6), wood, new THREE.Vector3(0, 0.28, 0))
    add(coneGeometry(0.11, 0.3, 6), metal, new THREE.Vector3(0, 1.16, 0))
    add(boxGeometry(0.15, 0.08, 0.11), '#D9A441', new THREE.Vector3(0, 0.97, 0))
  } else {
    add(
      cachedGeometry('bow:arc', () => new THREE.TorusGeometry(0.38, 0.035, 4, 12, Math.PI)),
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

// 盾牌外形随武器更新，避免换刀枪后保留旧装备的描边与实体。
function createShield(rig: Lod0UnitRig, state: UnitEquipmentState, outlined: boolean): MeshRecord[] {
  if (!state.hasShield) return []
  const records: MeshRecord[] = []
  if (state.weapon === 'dao') {
    records.push(addPart(rig.shieldAnchor, cylinderGeometry(0.27, 0.27, 0.1, 10), state.color, rig.meshes, outlined, undefined, undefined, new THREE.Euler(Math.PI / 2, 0, 0)))
    records.push(addPart(rig.shieldAnchor, octahedronGeometry(0.075), '#D9A441', rig.meshes, outlined))
  } else {
    records.push(addPart(rig.shieldAnchor, boxGeometry(0.43, 0.55, 0.1), state.color, rig.meshes, outlined))
    records.push(addPart(rig.shieldAnchor, boxGeometry(0.07, 0.4, 0.025), '#D9A441', rig.meshes, outlined, new THREE.Vector3(0, 0, 0.06)))
  }
  return records
}

// 记录初始装备，闪白材质索引由调用方完成首次快照。
export function initializeUnitEquipment(rig: Lod0UnitRig, weapon: WeaponType, color: string, hasShield: boolean): void {
  const state: UnitEquipmentState = { weapon, color, hasShield, weaponRecords: [], shieldRecords: [] }
  const outlined = rig.root.userData.outlinesVisible !== false
  state.weaponRecords = createWeapon(rig, weapon, color, outlined)
  state.shieldRecords = createShield(rig, state, outlined)
  equipmentStates.set(rig, state)
}

// 替换装备时同步实体、描边、闪白索引和实例批次版本。
export function setUnitWeapon(rig: Lod0UnitRig, weapon: WeaponType): void {
  const state = equipmentStates.get(rig)
  if (!state || state.weapon === weapon) return
  for (const record of [...state.weaponRecords, ...state.shieldRecords]) {
    record.object.removeFromParent()
    const index = rig.meshes.indexOf(record.mesh)
    if (index < 0) continue
    rig.meshes.splice(index, 1)
    rig.originalMaterials.splice(index, 1)
  }
  state.weapon = weapon
  const outlined = rig.root.userData.outlinesVisible !== false
  state.weaponRecords = createWeapon(rig, weapon, state.color, outlined)
  state.shieldRecords = createShield(rig, state, outlined)
  rig.originalMaterials.push(...[...state.weaponRecords, ...state.shieldRecords].map((record) => record.mesh.material as THREE.Material))
  rig.root.userData.visualVersion = (rig.root.userData.visualVersion ?? 0) + 1
}

// 马匹以 +Z 为前方，腿与头部可直接使用骑手一致的 X 轴摆动。
export function createHorse(root: THREE.Group, meshes: THREE.Mesh[], outlined: boolean): NonNullable<Lod0UnitRig['horse']> {
  const horseRoot = new THREE.Group()
  root.add(horseRoot)
  const horseColor = '#72513E'
  const maneColor = '#3A2925'
  addPart(horseRoot, boxGeometry(0.44, 0.68, 1.35), horseColor, meshes, outlined, new THREE.Vector3(0, 0.8, 0), undefined, new THREE.Euler(0.08, 0, 0))
  const horseHead = new THREE.Group()
  horseHead.position.set(0, 1.08, 0.68)
  horseRoot.add(horseHead)
  addPart(horseHead, boxGeometry(0.34, 0.56, 0.52), horseColor, meshes, outlined, new THREE.Vector3(0, 0, 0.08), undefined, new THREE.Euler(0.38, 0, 0))
  addPart(horseHead, coneGeometry(0.12, 0.25, 5), maneColor, meshes, outlined, new THREE.Vector3(0, 0.34, 0.2), undefined, new THREE.Euler(0.6, 0, 0))
  addPart(horseRoot, boxGeometry(0.3, 0.52, 0.3), maneColor, meshes, outlined, new THREE.Vector3(0, 1.12, 0.47), undefined, new THREE.Euler(0.36, 0, 0))
  // 尾巴与马头分列纵轴两端，远近景朝向保持一致。
  addPart(horseRoot, boxGeometry(0.12, 0.55, 0.12), maneColor, meshes, outlined, new THREE.Vector3(0, 0.7, -0.72), undefined, new THREE.Euler(-0.3, 0, 0))
  const horseLegs: THREE.Object3D[] = []
  for (const z of [-0.45, 0.42]) {
    for (const x of [-0.16, 0.16]) {
      const leg = new THREE.Group()
      leg.position.set(x, 0.49, z)
      horseRoot.add(leg)
      addPart(leg, cylinderGeometry(0.065, 0.045, 0.67, 5), horseColor, meshes, outlined, new THREE.Vector3(0, -0.31, 0))
      addPart(leg, boxGeometry(0.16, 0.1, 0.13), '#3A2925', meshes, outlined, new THREE.Vector3(0, -0.64, 0.02))
      horseLegs.push(leg)
    }
  }
  return { horseRoot, horseHead, horseLegs }
}

// 骑乘切换不销毁马匹，后续上马继续使用现有部件与描边。
export function setUnitMounted(rig: Lod0UnitRig, mounted: boolean): void {
  if (!rig.horse) return
  rig.horse.horseRoot.visible = mounted
  rig.bodyPivot.position.y = mounted ? 1.38 : 0.94
}
