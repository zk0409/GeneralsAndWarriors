import * as THREE from 'three'
import { getToonMaterial, getUnitFaceTexture, FACTION_COLORS } from './ToonMaterialFactory'
import { addPart, cachedGeometry, capsuleGeometry, composeGeometry, cylinderGeometry, sphereGeometry, type GeometryPart } from './ProceduralGeometry'
import { getModularGeometry, getModularNode } from './ModularAssetRegistry'
import { createHorse, initializeUnitEquipment } from './UnitEquipment'
import type { Lod0UnitRig, UnitVisualSpec } from './UnitRigTypes'

// 刚体静态部件只按固定形制缓存，中性顶点色与阵营材质色分离。
function mergeStaticParts(key: string, parts: GeometryPart[]): THREE.BufferGeometry {
  return composeGeometry(`knight:${key}`, parts)
}

function modularPartTransform(assetId: string, nodeName: string): {
  position?: THREE.Vector3
  rotation?: THREE.Euler
  scale?: THREE.Vector3
} {
  const node = getModularNode(assetId, nodeName)
  return node
    ? { position: node.position, rotation: node.rotation, scale: node.scale }
    : {}
}

function chooseHairColor(spec: UnitVisualSpec): string {
  if (spec.isHero || spec.tier >= 4) return spec.faction === 'enemy' ? '#4EA8DE' : '#FFD166'
  if (spec.faction === 'bandit') return spec.squadType === 'archer' ? '#E07A5F' : '#4A4E69'
  if (spec.faction === 'enemy') {
    if (spec.squadType === 'cavalry') return '#9B86D6'
    return spec.squadType === 'archer' ? '#3B5B9D' : '#4EA8DE'
  }
  if (spec.squadType === 'cavalry') return '#EBF2FA'
  if (spec.squadType === 'archer') return spec.tier >= 3 ? '#F2B866' : '#52B788'
  return spec.tier >= 3 ? '#E06377' : '#8F5A3C'
}

function chooseArmorAsset(spec: UnitVisualSpec): string {
  if (spec.isHero || spec.squadType === 'cavalry') return 'knight-armor'
  if (spec.squadType === 'archer') return 'ranger-vest'
  if (spec.hasShield) return 'infantry-armor'
  if (spec.tier >= 4) return 'knight-armor'
  return 'knight-armor'
}

function chooseCrownAsset(spec: UnitVisualSpec): string | undefined {
  if (spec.isHero || (spec.squadType === 'cavalry' && spec.tier >= 4)) return 'winged-crown'
  if (spec.hasShield || spec.tier >= 3) return 'knight-circlet'
  return undefined
}

// 人物裸盔高约 1.80 米、头高 0.31 米；身体挂点兼容模块资产与程序几何。
export function createLod0Unit(spec: UnitVisualSpec, outlineEnabled: boolean): Lod0UnitRig {
  const root = new THREE.Group()
  root.userData.outlinesVisible = outlineEnabled
  const bodyPivot = new THREE.Group()
  bodyPivot.position.y = spec.mounted ? 1.64 : 0.98
  root.add(bodyPivot)
  const meshes: THREE.Mesh[] = []
  const accent = spec.accentColor ?? FACTION_COLORS[spec.faction].primary
  const armorClass = spec.tier >= 5 ? 2 : spec.tier >= 3 ? 1 : 0
  const steel = new THREE.Color(armorClass === 2 ? '#D9E5ED' : armorClass === 1 ? '#B7CBD7' : '#A7B8C1')
  const leather = new THREE.Color('#785A53')
  const skin = new THREE.Color('#F0C8A9')
  const fallbackTorsoParts: GeometryPart[] = [
    // 胸甲与腰封用椭球和圆柱拼成柔和轮廓，避免方肩与硬直腰线。
    { geometry: cylinderGeometry(0.075, 0.105, 0.17, 12), position: new THREE.Vector3(0, 0.45, 0), color: steel },
    { geometry: sphereGeometry(0.205, 16, 12), position: new THREE.Vector3(0, 0.12, 0), scale: new THREE.Vector3(1.08, 1.26, 0.74), color: steel },
    { geometry: sphereGeometry(0.19, 16, 12), position: new THREE.Vector3(0, 0.12, 0.105), scale: new THREE.Vector3(0.84, 1.09, 0.62), color: new THREE.Color('#E6EDF1') },
    { geometry: capsuleGeometry(0.13, 0.04, 3, 12), position: new THREE.Vector3(0, -0.20, 0), scale: new THREE.Vector3(1.4, 1, 0.78), color: leather },
    { geometry: sphereGeometry(0.15, 12, 9), position: new THREE.Vector3(-0.25, 0.30, 0), scale: new THREE.Vector3(1.1, 0.68, 0.86), color: steel },
    { geometry: sphereGeometry(0.15, 12, 9), position: new THREE.Vector3(0.25, 0.30, 0), scale: new THREE.Vector3(1.1, 0.68, 0.86), color: steel },
    { geometry: sphereGeometry(0.04, 10, 8), position: new THREE.Vector3(0, -0.20, 0.16), scale: new THREE.Vector3(1, 0.92, 0.48), color: new THREE.Color('#FFE4A0') },
  ]
  if (armorClass === 2) fallbackTorsoParts.push({
    geometry: sphereGeometry(0.13, 12, 9),
    position: new THREE.Vector3(0, 0.16, 0.214),
    scale: new THREE.Vector3(0.92, 1.12, 0.25),
    color: new THREE.Color('#FFF0C3'),
  })
  const armorAsset = chooseArmorAsset(spec)
  const torsoGeometry = getModularGeometry(armorAsset, `SM_${armorAsset.replaceAll('-', '_')}`)
    ?? mergeStaticParts(`torso:${armorClass}`, fallbackTorsoParts)
  const torso = addPart(bodyPivot, torsoGeometry, 0xffffff, meshes, outlineEnabled).mesh

  // 圆头战袍由材质和 instanceColor 染色，保留旧有阵营识别。
  const tabardGeometry = getModularGeometry('pleated-tabard', 'SM_pleated_tabard')
  const tabard = tabardGeometry
    ? addPart(bodyPivot, tabardGeometry, accent, meshes, false)
    : addPart(bodyPivot, capsuleGeometry(0.105, 0.38, 4, 12), accent, meshes, false,
      new THREE.Vector3(0, -0.015, 0.158), new THREE.Vector3(1.28, 1, 0.24))
  tabard.mesh.userData.noOutline = true
  const head = new THREE.Group()
  head.position.set(0, 0.63, 0)
  bodyPivot.add(head)
  const hairAsset = spec.squadType === 'cavalry' || spec.isHero
    ? 'hair-ponytail'
    : spec.faction === 'bandit'
      ? 'hair-bob'
      : spec.squadType === 'archer'
        ? 'hair-braid'
        : 'hair-bob'
  const hairColor = new THREE.Color(chooseHairColor(spec))
  const headGeometry = getModularGeometry('head', 'SM_head')
  const hairGeometry = getModularGeometry(hairAsset, `SM_${hairAsset.replaceAll('-', '_')}`)
  const modularHead = headGeometry && hairGeometry
  const headParts: GeometryPart[] = [
    { geometry: sphereGeometry(0.158, 18, 14), scale: new THREE.Vector3(0.91, 1.04, 0.88), color: skin },
  ]
  if (armorClass >= 1) {
    headParts.push(
      { geometry: sphereGeometry(0.155, 16, 11), position: new THREE.Vector3(0, 0.105, -0.005), scale: new THREE.Vector3(1.02, 0.64, 0.95), color: steel },
      { geometry: capsuleGeometry(0.12, 0.035, 3, 12), position: new THREE.Vector3(0, 0.055, 0.05), scale: new THREE.Vector3(1.15, 1, 0.72), color: new THREE.Color('#FFE2A1') },
      { geometry: sphereGeometry(0.055, 10, 8), position: new THREE.Vector3(-0.137, -0.015, 0), scale: new THREE.Vector3(0.8, 1.2, 0.82), color: steel },
      { geometry: sphereGeometry(0.055, 10, 8), position: new THREE.Vector3(0.137, -0.015, 0), scale: new THREE.Vector3(0.8, 1.2, 0.82), color: steel },
    )
  } else {
    // 低阶轻盔露出发束，球面刘海给近景角色增加清楚的发型层次。
    const hair = chooseHairColor(spec)
    headParts.push(
      { geometry: sphereGeometry(0.15, 16, 11), position: new THREE.Vector3(0, 0.102, -0.018), scale: new THREE.Vector3(1.04, 0.62, 1.0), color: new THREE.Color(hair) },
      { geometry: sphereGeometry(0.066, 12, 9), position: new THREE.Vector3(-0.085, 0.052, 0.103), scale: new THREE.Vector3(0.74, 0.72, 0.80), color: new THREE.Color(hair) },
      { geometry: sphereGeometry(0.066, 12, 9), position: new THREE.Vector3(0.026, 0.065, 0.117), scale: new THREE.Vector3(0.74, 0.72, 0.80), color: new THREE.Color(hair) },
    )
  }
  if (modularHead && headGeometry && hairGeometry) {
    const headPart = addPart(head, headGeometry, 0xffffff, meshes, outlineEnabled,
      modularPartTransform('head', 'SM_head').position,
      modularPartTransform('head', 'SM_head').scale,
      modularPartTransform('head', 'SM_head').rotation)
    headPart.mesh.userData.isHead = true
    const hairPart = addPart(head, hairGeometry, hairColor.getHex(), meshes, outlineEnabled,
      modularPartTransform(hairAsset, `SM_${hairAsset.replaceAll('-', '_')}`).position,
      modularPartTransform(hairAsset, `SM_${hairAsset.replaceAll('-', '_')}`).scale,
      modularPartTransform(hairAsset, `SM_${hairAsset.replaceAll('-', '_')}`).rotation)
    hairPart.mesh.userData.isHair = true
    hairPart.object.userData.isHair = true
  } else {
    const fallbackHead = addPart(
      head,
      mergeStaticParts(`head:${armorClass === 0 ? 'light' : 'closed'}`, headParts),
      0xffffff,
      meshes,
      outlineEnabled,
    )
    fallbackHead.mesh.userData.isHead = true
  }
  const crownAsset = chooseCrownAsset(spec)
  const crownGeometry = crownAsset ? getModularGeometry(crownAsset, `SM_${crownAsset.replaceAll('-', '_')}`) : undefined
  if (crownGeometry) {
    const crownTransform = modularPartTransform(crownAsset!, `SM_${crownAsset!.replaceAll('-', '_')}`)
    const crown = addPart(head, crownGeometry, 0xffffff, meshes, false,
      crownTransform.position, crownTransform.scale, crownTransform.rotation)
    crown.mesh.userData.noOutline = true
  }
  // 导入的头部已有眼睛、眉毛与嘴部，只有程序头部需要旧面贴。
  if (!modularHead) {
    const faceMaterial = getToonMaterial(0xffffff, {
      map: getUnitFaceTexture(),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const faceGeometry = cachedGeometry('character:anime-face', () => new THREE.PlaneGeometry(0.205, 0.154))
    const face = new THREE.Mesh(faceGeometry, faceMaterial)
    face.name = 'anime-face'
    face.position.set(0, -0.036, 0.145)
    face.userData.noOutline = true
    head.add(face)
    meshes.push(face)
  }

  // 双臂共用中性皮革护臂与手掌几何，仅保留肩关节用于动作。
  const armGeometry = getModularGeometry('knight-arm', 'SM_knight_arm') ?? mergeStaticParts('arm', [
    { geometry: capsuleGeometry(0.074, 0.25, 4, 10), position: new THREE.Vector3(0, -0.22, 0), color: leather },
    { geometry: sphereGeometry(0.085, 12, 9), position: new THREE.Vector3(0, -0.35, 0), scale: new THREE.Vector3(1.1, 0.72, 1.1), color: steel },
    { geometry: sphereGeometry(0.066, 12, 9), position: new THREE.Vector3(0, -0.48, 0), color: skin },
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
  const legGeometry = getModularGeometry('cuffed-boot', 'SM_cuffed_boot') ?? mergeStaticParts('leg', [
    { geometry: capsuleGeometry(0.073, 0.43, 4, 10), position: new THREE.Vector3(0, -0.30, 0), color: new THREE.Color('#6B7886') },
    { geometry: sphereGeometry(0.09, 12, 9), position: new THREE.Vector3(0, -0.59, 0), scale: new THREE.Vector3(1.1, 0.82, 1.12), color: leather },
    { geometry: capsuleGeometry(0.085, 0.08, 3, 10), position: new THREE.Vector3(0, -0.70, 0.045), scale: new THREE.Vector3(1.15, 1, 1.55), color: leather },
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
  if (spec.isHero || (spec.squadType === 'cavalry' && spec.tier >= 4)) {
    cape = new THREE.Group()
    cape.position.set(0, 0.34, -0.16)
    bodyPivot.add(cape)
    const capeAsset = spec.isHero || (spec.squadType === 'cavalry' && spec.tier >= 4)
      ? 'swallowtail-cape'
      : 'short-cloak'
    const capeGeometry = getModularGeometry(capeAsset, `SM_${capeAsset.replaceAll('-', '_')}`)
    if (capeGeometry) {
      addPart(cape, capeGeometry, accent, meshes, outlineEnabled)
    } else {
      addPart(cape, capsuleGeometry(0.105, 0.38, 4, 12), accent, meshes, outlineEnabled,
        new THREE.Vector3(0, -0.34, -0.04), new THREE.Vector3(2.17, 1.30, 1.4), new THREE.Euler(0.10, 0, 0))
    }
    // 饰冠已经带有羽饰，缺失时才沿用旧有胶囊轮廓。
    if (!crownGeometry) {
      const plume = addPart(head, capsuleGeometry(0.105, 0.38, 4, 12), accent, meshes, false,
        new THREE.Vector3(0, 0.235, -0.015), new THREE.Vector3(0.22, 0.30, 2.8), new THREE.Euler(-0.38, 0, 0))
      plume.mesh.userData.noOutline = true
    }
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
  initializeUnitEquipment(rig, spec.weapon, accent, spec.hasShield, spec.weaponSubType)
  rig.originalMaterials = meshes.map((mesh) => mesh.material as THREE.Material)
  return rig
}
