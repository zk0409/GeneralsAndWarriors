import * as THREE from 'three'
import { FACTION_COLORS } from './ToonMaterialFactory'
import { addPart, boxGeometry, composeGeometry, cylinderGeometry, octahedronGeometry, type GeometryPart } from './ProceduralGeometry'
import { createHorse, initializeUnitEquipment } from './UnitEquipment'
import type { Lod0UnitRig, UnitVisualSpec } from './UnitRigTypes'

// 刚体静态部件只按固定形制缓存，中性顶点色与阵营材质色分离。
function mergeStaticParts(key: string, parts: GeometryPart[]): THREE.BufferGeometry {
  return composeGeometry(`knight:${key}`, parts)
}

// 人物裸盔高约 1.80 米、头高 0.31 米；全部文化最多共享十八种实体几何。
export function createLod0Unit(spec: UnitVisualSpec, outlineEnabled: boolean): Lod0UnitRig {
  const root = new THREE.Group()
  root.userData.outlinesVisible = outlineEnabled
  const bodyPivot = new THREE.Group()
  bodyPivot.position.y = spec.mounted ? 1.64 : 0.98
  root.add(bodyPivot)
  const meshes: THREE.Mesh[] = []
  const accent = spec.accentColor ?? FACTION_COLORS[spec.faction].primary
  const armorClass = spec.tier >= 5 ? 2 : spec.tier >= 3 ? 1 : 0
  const steel = new THREE.Color(armorClass === 2 ? '#A5AFB7' : armorClass === 1 ? '#71818A' : '#79624C')
  const leather = new THREE.Color('#493A2E')
  const skin = new THREE.Color('#D8B494')
  const torsoParts: GeometryPart[] = [
    // 颈甲与裙甲覆盖关节间隙，动作时头部和双腿保持衔接。
    { geometry: cylinderGeometry(0.075, 0.115, 0.19, 7), position: new THREE.Vector3(0, 0.46, 0), color: steel },
    { geometry: cylinderGeometry(0.18, 0.205, 0.13, 8), position: new THREE.Vector3(0, -0.18, 0), scale: new THREE.Vector3(1, 1, 0.70), color: leather },
    { geometry: cylinderGeometry(0.245, 0.175, 0.56, 8), position: new THREE.Vector3(0, 0.13, 0), scale: new THREE.Vector3(1, 1, 0.63), color: steel },
    { geometry: boxGeometry(0.37, 0.07, 0.25), position: new THREE.Vector3(0, -0.11, 0), color: leather },
    { geometry: boxGeometry(0.06, 0.065, 0.028), position: new THREE.Vector3(0, -0.11, 0.14), color: new THREE.Color('#B89B60') },
  ]
  if (armorClass >= 1) {
    // 锁甲与板甲肩部并入胸甲，进阶形制固定为三档。
    for (const x of [-0.255, 0.255]) {
      torsoParts.push({ geometry: octahedronGeometry(armorClass === 2 ? 0.155 : 0.125), position: new THREE.Vector3(x, 0.34, 0), scale: new THREE.Vector3(1, 0.62, 1), color: steel })
    }
  }
  if (armorClass === 2) {
    torsoParts.push({ geometry: boxGeometry(0.33, 0.30, 0.075), position: new THREE.Vector3(0, 0.18, 0.14), color: new THREE.Color('#CBD1D2') })
  }
  const torso = addPart(bodyPivot, mergeStaticParts(`torso:${armorClass}`, torsoParts), 0xffffff, meshes, outlineEnabled).mesh

  // 白底战袍由材质和 instanceColor 染色，所有阶位使用同一几何。
  const tabard = addPart(bodyPivot, boxGeometry(0.24, 0.61, 0.025), accent, meshes, false, new THREE.Vector3(0, 0.02, 0.18))
  tabard.mesh.userData.noOutline = true
  const head = new THREE.Group()
  head.position.set(0, 0.63, 0)
  bodyPivot.add(head)
  const headParts: GeometryPart[] = [
    { geometry: octahedronGeometry(0.158), scale: new THREE.Vector3(0.83, 1, 0.86), color: skin },
    { geometry: cylinderGeometry(0.129, 0.14, 0.12, 8), position: new THREE.Vector3(0, 0.105, 0), color: new THREE.Color('#87939B') },
    { geometry: boxGeometry(0.028, 0.17, 0.035), position: new THREE.Vector3(0, 0.005, 0.132), color: new THREE.Color('#B2B9BC') },
  ]
  if (armorClass >= 1) {
    for (const x of [-0.115, 0.115]) {
      headParts.push({ geometry: boxGeometry(0.035, 0.16, 0.16), position: new THREE.Vector3(x, -0.02, 0.015), color: new THREE.Color('#7B8990') })
    }
  }
  addPart(head, mergeStaticParts(`head:${armorClass === 0 ? 'light' : 'closed'}`, headParts), 0xffffff, meshes, outlineEnabled)

  // 双臂共用中性皮革护臂与手掌几何，仅保留肩关节用于动作。
  const armGeometry = mergeStaticParts('arm', [
    { geometry: cylinderGeometry(0.083, 0.062, 0.45, 6), position: new THREE.Vector3(0, -0.23, 0), color: leather },
    { geometry: boxGeometry(0.125, 0.17, 0.15), position: new THREE.Vector3(0, -0.33, 0), color: new THREE.Color('#77818A') },
    { geometry: octahedronGeometry(0.078), position: new THREE.Vector3(0, -0.51, 0), scale: new THREE.Vector3(0.85, 1.1, 0.85), color: skin },
  ])
  const leftArm = new THREE.Group()
  const rightArm = new THREE.Group()
  for (const [arm, side] of [[leftArm, -1], [rightArm, 1]] as const) {
    arm.position.set(side * 0.285, 0.36, 0)
    bodyPivot.add(arm)
    const record = addPart(arm, armGeometry, 0xffffff, meshes, false)
    record.mesh.userData.noOutline = true
  }
  const weaponAnchor = new THREE.Group()
  weaponAnchor.position.set(0, -0.51, 0.04)
  rightArm.add(weaponAnchor)
  const shieldAnchor = new THREE.Group()
  shieldAnchor.position.set(-0.08, -0.42, 0.12)
  leftArm.add(shieldAnchor)

  // 髋部至鞋底约 0.80 米，双腿共享同一份长腿及皮靴几何。
  const legGeometry = mergeStaticParts('leg', [
    { geometry: cylinderGeometry(0.087, 0.068, 0.62, 6), position: new THREE.Vector3(0, -0.31, 0), color: new THREE.Color('#4E5355') },
    { geometry: boxGeometry(0.15, 0.23, 0.17), position: new THREE.Vector3(0, -0.61, 0), color: leather },
    { geometry: boxGeometry(0.17, 0.09, 0.29), position: new THREE.Vector3(0, -0.745, 0.045), color: leather },
  ])
  const leftLeg = new THREE.Group()
  const rightLeg = new THREE.Group()
  for (const [leg, side] of [[leftLeg, -1], [rightLeg, 1]] as const) {
    leg.position.set(side * (spec.mounted ? 0.20 : 0.11), -0.19, 0)
    bodyPivot.add(leg)
    const record = addPart(leg, legGeometry, 0xffffff, meshes, false)
    record.mesh.userData.noOutline = true
    if (spec.mounted) leg.rotation.z = side * 0.20
  }

  let cape: THREE.Object3D | undefined
  if (spec.isHero || spec.tier >= 5) {
    cape = new THREE.Group()
    cape.position.set(0, 0.34, -0.16)
    bodyPivot.add(cape)
    const clothGeometry = tabard.mesh.geometry
    addPart(cape, clothGeometry, accent, meshes, outlineEnabled, new THREE.Vector3(0, -0.34, -0.04), new THREE.Vector3(2.17, 1.30, 1.4), new THREE.Euler(0.10, 0, 0))
    // 羽饰复用披风几何缩放，不为主角额外创建形制或批次。
    const plume = addPart(head, clothGeometry, accent, meshes, false, new THREE.Vector3(0, 0.235, -0.015), new THREE.Vector3(0.22, 0.30, 2.8), new THREE.Euler(-0.38, 0, 0))
    plume.mesh.userData.noOutline = true
  }
  const horse = spec.mounted || spec.squadType === 'cavalry' ? createHorse(root, meshes, outlineEnabled, spec.isHero || spec.tier >= 5, accent) : undefined
  if (horse) horse.horseRoot.visible = spec.mounted
  const rig: Lod0UnitRig = {
    root, bodyPivot, head, torso, leftArm, rightArm, leftLeg, rightLeg, weaponAnchor, shieldAnchor,
    ...(cape ? { cape } : {}),
    ...(horse ? { horse } : {}),
    meshes,
    originalMaterials: [],
  }
  // 英雄单手装备使用鸢盾，弓和双手长杆收起盾牌。
  root.userData.isHero = spec.isHero
  root.userData.training = spec.training ?? false
  shieldAnchor.visible = spec.hasShield && spec.weapon !== 'bow'
  initializeUnitEquipment(rig, spec.weapon, accent, spec.hasShield)
  rig.originalMaterials = meshes.map((mesh) => mesh.material as THREE.Material)
  return rig
}
