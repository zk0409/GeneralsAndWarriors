import * as THREE from 'three'
import { FACTION_COLORS } from './ToonMaterialFactory'
import { addPart, boxGeometry, coneGeometry, cylinderGeometry, octahedronGeometry } from './ProceduralGeometry'
import { createHorse, initializeUnitEquipment } from './UnitEquipment'
import type { Lod0UnitRig, UnitVisualSpec } from './UnitRigTypes'

// 近景拆分关节和装备节点，动画只改节点变换，不分配新网格。
export function createLod0Unit(spec: UnitVisualSpec, outlineEnabled: boolean): Lod0UnitRig {
  const root = new THREE.Group()
  root.userData.outlinesVisible = outlineEnabled
  const bodyPivot = new THREE.Group()
  bodyPivot.position.y = spec.mounted ? 1.38 : 0.94
  root.add(bodyPivot)
  const meshes: THREE.Mesh[] = []
  const primary = FACTION_COLORS[spec.faction].primary
  const accent = spec.accentColor ?? FACTION_COLORS[spec.faction].accent
  const cloth = spec.tier === 1 ? primary : accent
  const helmetColor = spec.tier === 3 ? '#D9A441' : '#455565'
  const torso = addPart(bodyPivot, boxGeometry(0.54, 0.68, 0.3), cloth, meshes, outlineEnabled, new THREE.Vector3(0, 0.13, 0)).mesh
  addPart(bodyPivot, boxGeometry(0.58, 0.18, 0.34), helmetColor, meshes, outlineEnabled, new THREE.Vector3(0, 0.48, 0))
  const head = new THREE.Group()
  head.position.set(0, 0.59, 0)
  bodyPivot.add(head)
  addPart(head, octahedronGeometry(0.22), '#E8C9A6', meshes, outlineEnabled)
  addPart(head, boxGeometry(0.36, 0.14, 0.36), helmetColor, meshes, outlineEnabled, new THREE.Vector3(0, 0.17, 0))
  addPart(head, boxGeometry(0.1, 0.28, 0.1), accent, meshes, outlineEnabled, new THREE.Vector3(0, 0.37, 0))

  // 手臂独立保留掌部节点，武器和盾牌可热切换。
  const createArm = (x: number) => {
    const arm = new THREE.Group()
    arm.position.set(x, 0.31, 0)
    bodyPivot.add(arm)
    addPart(arm, boxGeometry(0.19, 0.47, 0.21), cloth, meshes, outlineEnabled, new THREE.Vector3(Math.sign(x) * 0.04, -0.19, 0), undefined, new THREE.Euler(0, 0, Math.sign(x) * 0.12))
    addPart(arm, octahedronGeometry(0.105), '#E8C9A6', meshes, outlineEnabled, new THREE.Vector3(Math.sign(x) * 0.05, -0.43, 0))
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

  if (spec.squadType === 'archer') {
    addPart(bodyPivot, cylinderGeometry(0.12, 0.14, 0.4, 7), '#75533B', meshes, outlineEnabled, new THREE.Vector3(0, 0.15, -0.22), undefined, new THREE.Euler(0.12, 0, 0))
    for (let index = 0; index < 3; index++) {
      addPart(bodyPivot, cylinderGeometry(0.012, 0.012, 0.47, 4), '#D9C99E', meshes, outlineEnabled, new THREE.Vector3(-0.07 + index * 0.07, 0.23, -0.29), undefined, new THREE.Euler(0.08, 0, 0))
    }
  }

  // 腿部以膝节点为轴，脚掌与腿共享同一动画变换。
  const createLeg = (x: number) => {
    const leg = new THREE.Group()
    leg.position.set(x, -0.23, 0)
    bodyPivot.add(leg)
    addPart(leg, boxGeometry(0.22, 0.5, 0.24), '#3C4650', meshes, outlineEnabled, new THREE.Vector3(0, -0.22, 0))
    addPart(leg, boxGeometry(0.25, 0.12, 0.34), '#594337', meshes, outlineEnabled, new THREE.Vector3(0, -0.49, 0.04))
    return leg
  }
  const leftLeg = createLeg(-0.16)
  const rightLeg = createLeg(0.16)

  let cape: THREE.Object3D | undefined
  if (spec.isHero) {
    cape = new THREE.Group()
    cape.position.set(0, 0.3, -0.2)
    bodyPivot.add(cape)
    addPart(cape, boxGeometry(0.58, 0.8, 0.08), accent, meshes, outlineEnabled, new THREE.Vector3(0, -0.31, -0.02), undefined, new THREE.Euler(-0.12, 0, 0))
    addPart(head, coneGeometry(0.1, 0.48, 5), '#D9A441', meshes, outlineEnabled, new THREE.Vector3(0, 0.55, 0))
  }
  const horse = spec.mounted || spec.squadType === 'cavalry' ? createHorse(root, meshes, outlineEnabled) : undefined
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
  initializeUnitEquipment(rig, spec.weapon, accent, spec.hasShield)
  rig.originalMaterials = meshes.map((mesh) => mesh.material as THREE.Material)
  return rig
}
