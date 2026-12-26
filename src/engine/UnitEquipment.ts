import * as THREE from 'three'
import type { WeaponType } from '../types/game'
import type { Lod0UnitRig, WeaponSubType } from './UnitRigTypes'
import { addPart, boxGeometry, cachedGeometry, capsuleGeometry, composeGeometry, coneGeometry, cylinderGeometry, octahedronGeometry, sphereGeometry, type GeometryPart, type MeshRecord } from './ProceduralGeometry'
import { getModularGeometry, getModularNode } from './ModularAssetRegistry'

// 换装状态只保存当前网格；visualVersion 使实例批次及时重建。
interface UnitEquipmentState {
  weapon: WeaponType
  weaponSubType?: WeaponSubType
  color: string
  hasShield: boolean
  mounted: boolean
  weaponRecords: MeshRecord[]
  shieldRecords: MeshRecord[]
}

const equipmentStates = new WeakMap<Lod0UnitRig, UnitEquipmentState>()

function normalizeWeaponStyle(style?: WeaponSubType): WeaponSubType | undefined {
  return style === 'two_handed' || style === 'crossbow' || style === 'throwing' ? style : undefined
}

function weaponAssetId(rig: Lod0UnitRig, weapon: WeaponType, style?: WeaponSubType): string {
  if (style === 'two_handed') return 'greatsword'
  if (style === 'crossbow') return 'crossbow'
  if (style === 'throwing') return 'javelin'
  if (weapon === 'dao') return 'sword'
  if (weapon === 'spear') return rig.horse?.horseRoot.visible ? 'lance' : 'spear'
  return 'composite-bow'
}

// 演武器械和未就绪的资源沿用原有持握点、长度与缓存几何。
function proceduralWeaponGeometry(weapon: WeaponType, style: WeaponSubType | undefined, training: boolean): THREE.BufferGeometry {
  const wood = new THREE.Color('#70503A')
  const metal = new THREE.Color('#C8D1D7')
  const gold = new THREE.Color('#B99A59')
  let parts: GeometryPart[]
  // 大剑延长握柄，弩臂与扳机、投枪与缠绳全部烘入各自的顶点色几何。
  if (style === 'two_handed') {
    parts = [
      { geometry: cylinderGeometry(0.036, 0.032, 0.46, 7), position: new THREE.Vector3(0, -0.08, 0), color: wood },
      { geometry: octahedronGeometry(0.076), position: new THREE.Vector3(0, -0.32, 0), color: gold },
      { geometry: boxGeometry(0.43, 0.065, 0.085), position: new THREE.Vector3(0, 0.15, 0), color: gold },
      { geometry: boxGeometry(0.115, 1.13, 0.05), position: new THREE.Vector3(0, 0.74, 0), color: metal },
      { geometry: coneGeometry(0.081, 0.2, 4), position: new THREE.Vector3(0, 1.4, 0), scale: new THREE.Vector3(1, 1, 0.4), color: metal },
    ]
  } else if (style === 'crossbow') {
    parts = [
      { geometry: boxGeometry(0.085, 0.1, 0.93), position: new THREE.Vector3(0, 0, 0.12), color: wood },
      { geometry: boxGeometry(0.075, 0.14, 0.085), position: new THREE.Vector3(0, -0.07, 0), color: gold },
      { geometry: boxGeometry(0.02, 0.02, 0.68), position: new THREE.Vector3(0, 0.065, 0.28), color: metal },
    ]
    for (const side of [-1, 1]) parts.push(
      { geometry: boxGeometry(0.49, 0.05, 0.04), position: new THREE.Vector3(0.23 * side, 0.04, 0.41), rotation: new THREE.Euler(0, side * 0.38, 0), color: metal },
      { geometry: boxGeometry(0.57, 0.012, 0.012), position: new THREE.Vector3(0.23 * side, 0.04, 0.15), rotation: new THREE.Euler(0, -side * 0.65, 0), color: gold },
    )
  } else if (style === 'throwing') {
    parts = [
      { geometry: cylinderGeometry(0.021, 0.017, 1.28, 5), position: new THREE.Vector3(0, 0.07, 0), color: wood },
      { geometry: cylinderGeometry(0.03, 0.03, 0.17, 5), color: gold },
      { geometry: coneGeometry(0.065, 0.26, 4), position: new THREE.Vector3(0, 0.83, 0), color: metal },
    ]
  } else if (weapon === 'dao') {
    parts = [
      { geometry: cylinderGeometry(0.027, 0.027, 0.20, 6), position: new THREE.Vector3(0, -0.08, 0), color: wood },
      { geometry: boxGeometry(0.25, 0.045, 0.06), position: new THREE.Vector3(0, 0.04, 0), color: gold },
      { geometry: boxGeometry(0.065, 0.73, 0.035), position: new THREE.Vector3(0, 0.42, 0), color: training ? gold : metal },
      { geometry: training ? cylinderGeometry(0.048, 0.048, 0.12, 6) : coneGeometry(0.044, 0.12, 4), position: new THREE.Vector3(0, 0.84, 0), scale: new THREE.Vector3(1, 1, 0.45), color: metal },
    ]
  } else if (weapon === 'spear') {
    parts = [
      { geometry: cylinderGeometry(0.025, 0.033, 2.0, 6), position: new THREE.Vector3(0, 0.38, 0), color: wood },
      { geometry: training ? cylinderGeometry(0.09, 0.065, 0.28, 8) : coneGeometry(0.085, 0.32, 5), position: new THREE.Vector3(0, 1.52, 0), color: training ? wood : metal },
      { geometry: boxGeometry(0.10, 0.065, 0.09), position: new THREE.Vector3(0, 1.34, 0), color: gold },
    ]
  } else {
    parts = [
      { geometry: cachedGeometry('bow:composite', () => new THREE.TorusGeometry(0.42, 0.027, 4, 16, Math.PI)), position: new THREE.Vector3(0, 0.05, 0), rotation: new THREE.Euler(0, 0, Math.PI / 2), color: wood },
      { geometry: cylinderGeometry(0.006, 0.006, 0.84, 4), position: new THREE.Vector3(0, 0.05, 0), color: new THREE.Color('#D7CBA8') },
      { geometry: cylinderGeometry(0.009, 0.009, 0.80, 4), position: new THREE.Vector3(0, 0.05, 0.06), rotation: new THREE.Euler(Math.PI / 2, 0, 0), color: metal },
    ]
  }
  const key = style === 'two_handed' || style === 'crossbow' || style === 'throwing' ? style : weapon
  return composeGeometry(`equipment:weapon:${key}${training ? ':training' : ''}`, parts)
}

// 剑、骑枪与复合弓各用共享几何，换装记录仍包含随身箭囊。
function createWeapon(rig: Lod0UnitRig, weapon: WeaponType, style?: WeaponSubType): MeshRecord[] {
  const training = Boolean(rig.root.userData.training)
  const assetId = weaponAssetId(rig, weapon, style)
  const geometry = (training ? undefined : getModularGeometry(assetId, `SM_${assetId.replaceAll('-', '_')}`))
    ?? proceduralWeaponGeometry(weapon, style, training && weapon !== 'bow')
  const record = addPart(rig.weaponAnchor, geometry, 0xffffff, rig.meshes, false)
  record.mesh.userData.noOutline = true
  if (weapon === 'bow' && style !== 'throwing') {
    // 箭囊跟随躯干，弓与箭囊分属不同关节，换装时一起回收。
    let quiverGeometry = getModularGeometry('feather-quiver', 'SM_feather_quiver')
    if (!quiverGeometry) {
      const quiverParts: GeometryPart[] = [
        { geometry: cylinderGeometry(0.085, 0.071, 0.42, 7), color: new THREE.Color('#70503A') },
      ]
      for (const x of [-0.042, 0, 0.042]) {
        quiverParts.push({ geometry: cylinderGeometry(0.009, 0.009, 0.38, 4), position: new THREE.Vector3(x, 0.20, 0), color: new THREE.Color('#B99A59') })
      }
      quiverGeometry = composeGeometry('equipment:quiver', quiverParts)
    }
    const quiver = addPart(rig.bodyPivot, quiverGeometry, 0xffffff, rig.meshes, false, new THREE.Vector3(0.13, 0.16, -0.23), undefined, new THREE.Euler(0, 0, -0.29))
    quiver.mesh.userData.noOutline = true
    return [record, quiver]
  }
  return [record]
}

// 圆盾与鸢盾各占一批；白色盾面接收实例色，盾脐与饰边并入顶点色。
function createShield(rig: Lod0UnitRig, state: UnitEquipmentState, outlined: boolean): MeshRecord[] {
  if (!state.hasShield || state.weapon === 'bow') return []
  const round = state.weapon === 'dao' && !rig.root.userData.isHero
  const shieldAsset = round ? 'round-shield' : 'kite-shield'
  const modularGeometry = getModularGeometry(shieldAsset)
  // 鸢盾的珐琅、鎏金纹章与铆钉已在 Blender 中烘成顶点色，避免整盾再乘阵营色。
  if (modularGeometry) return [addPart(rig.shieldAnchor, modularGeometry, round ? state.color : 0xffffff, rig.meshes, outlined)]
  const surface = round
    ? cylinderGeometry(0.285, 0.285, 0.065, 12)
    : cachedGeometry('shield:kite', () => {
        const shape = new THREE.Shape()
        shape.moveTo(-0.235, 0.30)
        shape.lineTo(0, 0.38)
        shape.lineTo(0.235, 0.30)
        shape.lineTo(0.19, -0.05)
        shape.lineTo(0, -0.49)
        shape.lineTo(-0.19, -0.05)
        shape.closePath()
        return new THREE.ExtrudeGeometry(shape, { depth: 0.055, bevelEnabled: false })
      })
  const geometry = composeGeometry(`equipment:shield:${round ? 'round' : 'kite'}`, [
    { geometry: surface, ...(round ? { rotation: new THREE.Euler(Math.PI / 2, 0, 0) } : {}), color: new THREE.Color(0xffffff) },
    { geometry: octahedronGeometry(round ? 0.085 : 0.060), position: new THREE.Vector3(0, 0.02, 0.065), scale: new THREE.Vector3(1, 1, 0.6), color: new THREE.Color('#AEB6B6') },
    ...(!round ? [{ geometry: boxGeometry(0.035, 0.57, 0.018), position: new THREE.Vector3(0, 0.01, 0.069), color: new THREE.Color('#D7C58F') }] : []),
  ])
  return [addPart(rig.shieldAnchor, geometry, state.color, rig.meshes, outlined)]
}

// 首次装备完成后由骨架工厂统一保存原材质。
export function initializeUnitEquipment(rig: Lod0UnitRig, weapon: WeaponType, color: string, hasShield: boolean, style?: WeaponSubType): void {
  style = normalizeWeaponStyle(style)
  if (style === 'two_handed') hasShield = false
  const state: UnitEquipmentState = {
    weapon, weaponSubType: style, color, hasShield,
    mounted: rig.horse?.horseRoot.visible ?? false,
    weaponRecords: [], shieldRecords: [],
  }
  rig.shieldAnchor.visible = hasShield && weapon !== 'bow'
  state.weaponRecords = createWeapon(rig, weapon, style)
  state.shieldRecords = createShield(rig, state, rig.root.userData.outlinesVisible !== false)
  equipmentStates.set(rig, state)
}

// 破盾和收盾必须移除实例源；只修改节点可见性不会让近景合批跳过盾牌。
export function setUnitShieldVisible(rig: Lod0UnitRig, visible: boolean): void {
  const state = equipmentStates.get(rig)
  if (!state || state.hasShield === visible) return
  setUnitWeapon(rig, state.weapon, visible, state.weaponSubType)
}

// 热换装同步移除旧索引，避免命中闪白恢复到已经卸载的材质。
export function setUnitWeapon(rig: Lod0UnitRig, weapon: WeaponType, hasShield?: boolean, style?: WeaponSubType): void {
  const state = equipmentStates.get(rig)
  if (!state) return
  // 同大类切换细分武器也需刷新实例来源，普通刀枪弓沿用原几何键。
  style = normalizeWeaponStyle(style)
  if (style === 'two_handed' || weapon === 'bow') hasShield = false
  const mounted = rig.horse?.horseRoot.visible ?? false
  const changeWeapon = state.weapon !== weapon || state.weaponSubType !== style
    || (weapon === 'spear' && !style && state.mounted !== mounted)
  if (!changeWeapon && (hasShield === undefined || state.hasShield === hasShield)) return
  for (const record of changeWeapon ? [...state.weaponRecords, ...state.shieldRecords] : state.shieldRecords) {
    record.object.removeFromParent()
    const index = rig.meshes.indexOf(record.mesh)
    if (index < 0) continue
    rig.meshes.splice(index, 1)
    rig.originalMaterials.splice(index, 1)
  }
  state.weapon = weapon
  state.weaponSubType = style
  state.hasShield = hasShield ?? state.hasShield
  state.mounted = mounted
  rig.shieldAnchor.visible = state.hasShield && weapon !== 'bow'
  if (changeWeapon) {
    state.weaponRecords = createWeapon(rig, weapon, style)
    for (const record of state.weaponRecords) rig.originalMaterials.push(record.mesh.material as THREE.Material)
  }
  state.shieldRecords = createShield(rig, state, rig.root.userData.outlinesVisible !== false)
  for (const record of state.shieldRecords) rig.originalMaterials.push(record.mesh.material as THREE.Material)
  rig.root.userData.visualVersion = (rig.root.userData.visualVersion ?? 0) + 1
}

function modularHorseNodes() {
  const body = getModularNode('fantasy-horse', 'Horse_Body_V51')
  const head = getModularNode('fantasy-horse', 'Horse_Head_V51')
  const tail = getModularNode('fantasy-horse', 'Horse_Tail_V51')
  const legs = ['Horse_Leg_0_0_V51', 'Horse_Leg_0_1_V51', 'Horse_Leg_1_0_V51', 'Horse_Leg_1_1_V51']
    .map((name) => getModularNode('fantasy-horse', name))
  if (!(body instanceof THREE.Mesh) || !(head instanceof THREE.Mesh) || !(tail instanceof THREE.Mesh)
    || !legs.every((leg): leg is THREE.Mesh => leg instanceof THREE.Mesh)) return undefined
  return { body, head, legs, tail }
}

function copyLocalTransform(target: THREE.Object3D, source: THREE.Object3D): void {
  target.position.copy(source.position)
  target.quaternion.copy(source.quaternion)
  target.scale.copy(source.scale)
}

// 七块 Blender 几何跨骑兵共享；四腿保留各自的轮廓、关节枢轴与步态。
export function createHorse(
  root: THREE.Group,
  meshes: THREE.Mesh[],
  outlined: boolean,
  barded = false,
  bannerColor = '#A34F40',
): NonNullable<Lod0UnitRig['horse']> {
  const horseRoot = new THREE.Group()
  root.add(horseRoot)
  const coat = new THREE.Color('#B97A5A')
  const mane = new THREE.Color('#6B5066')
  const leather = new THREE.Color('#9B6941')
  // 任一关键节点缺失时整匹马回退，避免混用不同尺寸的身体与关节。
  const modularHorse = modularHorseNodes()
  // Blender +Y 前方导出为 glTF -Z；整匹马只在装配根统一转向，保留腿部局部枢轴。
  if (modularHorse) {
    horseRoot.rotation.y = Math.PI
    horseRoot.name = 'Mounted fantasy horse V51'
    horseRoot.userData.modularAssetId = 'fantasy-horse'
  }
  const bodyGeometry = modularHorse?.body.geometry ?? composeGeometry('horse:body', [
    { geometry: sphereGeometry(0.55, 18, 12), position: new THREE.Vector3(0, 1.05, -0.02), scale: new THREE.Vector3(0.64, 0.82, 1.65), color: coat },
    { geometry: sphereGeometry(0.31, 16, 12), position: new THREE.Vector3(0, 1.35, 0.54), scale: new THREE.Vector3(0.72, 1.03, 0.72), color: coat },
    { geometry: capsuleGeometry(0.075, 0.31, 4, 9), position: new THREE.Vector3(0, 1.45, 0.40), rotation: new THREE.Euler(0.43, 0, 0), color: mane },
    { geometry: sphereGeometry(0.24, 14, 10), position: new THREE.Vector3(0, 1.47, -0.12), scale: new THREE.Vector3(1.12, 0.55, 1.38), color: leather },
    { geometry: sphereGeometry(0.23, 14, 10), position: new THREE.Vector3(0, 1.53, -0.34), scale: new THREE.Vector3(1.12, 0.62, 0.55), color: leather },
    { geometry: capsuleGeometry(0.045, 0.34, 3, 9), position: new THREE.Vector3(0, 1.43, 0.13), scale: new THREE.Vector3(1, 0.8, 1), color: new THREE.Color('#F0D591') },
  ])
  addPart(horseRoot, bodyGeometry, 0xffffff, meshes, outlined,
    modularHorse?.body.position, modularHorse?.body.scale, modularHorse?.body.rotation)
  if (barded) {
    // 马衣复用战袍几何；高阶马铠由实例色与固定鞍具形成层次。
    for (const side of [-1, 1]) {
      const cloth = addPart(horseRoot, capsuleGeometry(0.09, 0.37, 4, 10), bannerColor, meshes, false,
        new THREE.Vector3(side * 0.345, 1.05, -0.18), new THREE.Vector3(1, 1.25, 0.40), new THREE.Euler(0, 0, Math.PI / 2))
      cloth.mesh.userData.noOutline = true
    }
  }
  const horseHead = new THREE.Group()
  if (modularHorse) copyLocalTransform(horseHead, modularHorse.head)
  else horseHead.position.set(0, 1.69, 0.75)
  horseRoot.add(horseHead)
  addPart(horseHead, modularHorse?.head.geometry ?? composeGeometry('horse:head', [
    { geometry: sphereGeometry(0.19, 16, 12), position: new THREE.Vector3(0, -0.01, 0.12), scale: new THREE.Vector3(0.86, 1.04, 1.28), color: coat },
    { geometry: sphereGeometry(0.115, 14, 10), position: new THREE.Vector3(0, -0.15, 0.32), scale: new THREE.Vector3(1.0, 0.8, 1.08), color: new THREE.Color('#D59473') },
    { geometry: sphereGeometry(0.05, 10, 8), position: new THREE.Vector3(-0.065, 0.19, 0.05), scale: new THREE.Vector3(0.72, 1.85, 0.78), color: coat },
    { geometry: sphereGeometry(0.05, 10, 8), position: new THREE.Vector3(0.065, 0.19, 0.05), scale: new THREE.Vector3(0.72, 1.85, 0.78), color: coat },
    { geometry: sphereGeometry(0.027, 9, 7), position: new THREE.Vector3(-0.135, 0.005, 0.22), color: new THREE.Color('#4E3944') },
    { geometry: sphereGeometry(0.027, 9, 7), position: new THREE.Vector3(0.135, 0.005, 0.22), color: new THREE.Color('#4E3944') },
    { geometry: sphereGeometry(0.011, 8, 6), position: new THREE.Vector3(-0.149, 0.016, 0.234), color: new THREE.Color('#FFF7D9') },
    { geometry: sphereGeometry(0.011, 8, 6), position: new THREE.Vector3(0.149, 0.016, 0.234), color: new THREE.Color('#FFF7D9') },
    { geometry: capsuleGeometry(0.055, 0.20, 3, 9), position: new THREE.Vector3(0, 0.10, 0.21), rotation: new THREE.Euler(0.15, 0, 0), color: mane },
    { geometry: capsuleGeometry(0.12, 0.035, 3, 10), position: new THREE.Vector3(0, -0.16, 0.32), scale: new THREE.Vector3(1.2, 0.8, 0.6), color: leather },
  ]), 0xffffff, meshes, outlined)
  const fallbackLegGeometry = () => composeGeometry('horse:leg', [
    { geometry: capsuleGeometry(0.064, 0.36, 4, 9), position: new THREE.Vector3(0, -0.36, 0), color: coat },
    { geometry: sphereGeometry(0.075, 10, 8), position: new THREE.Vector3(0, -0.65, 0.035), scale: new THREE.Vector3(1, 0.7, 1.25), color: mane },
  ])
  const horseLegs: THREE.Object3D[] = []
  for (const [front, z] of [-0.53, 0.48].entries()) {
    for (const [side, x] of [-0.225, 0.225].entries()) {
      const leg = new THREE.Group()
      const source = modularHorse?.legs[front * 2 + side]
      if (source) copyLocalTransform(leg, source)
      else leg.position.set(x, 0.84, z)
      horseRoot.add(leg)
      const record = addPart(leg, source?.geometry ?? fallbackLegGeometry(), 0xffffff, meshes, false)
      record.mesh.userData.noOutline = true
      horseLegs.push(leg)
    }
  }
  const horseTail = new THREE.Group()
  if (modularHorse) copyLocalTransform(horseTail, modularHorse.tail)
  else horseTail.position.set(0, 1.28, -0.75)
  horseRoot.add(horseTail)
  const tail = addPart(horseTail, modularHorse?.tail.geometry ?? composeGeometry('horse:tail', [
    { geometry: coneGeometry(0.085, 0.64, 5), position: new THREE.Vector3(0, -0.28, -0.12), rotation: new THREE.Euler(-0.35, 0, Math.PI), color: mane },
  ]), 0xffffff, meshes, false)
  tail.mesh.userData.noOutline = true
  return { horseRoot, horseHead, horseLegs, horseTail }
}

// 步骑切换保留所有节点，实例源根据 mounted 字段跳过隐藏马匹。
export function setUnitMounted(rig: Lod0UnitRig, mounted: boolean): void {
  if (!rig.horse) return
  rig.horse.horseRoot.visible = mounted
  rig.bodyPivot.position.y = mounted ? 1.64 : 0.98
  rig.leftLeg.position.x = mounted ? -0.20 : -0.11
  rig.rightLeg.position.x = mounted ? 0.20 : 0.11
  rig.leftLeg.rotation.z = mounted ? -0.20 : 0
  rig.rightLeg.rotation.z = mounted ? 0.20 : 0
  const state = equipmentStates.get(rig)
  if (state?.weapon === 'spear') setUnitWeapon(rig, state.weapon, state.hasShield, state.weaponSubType)
}
