import type * as THREE from 'three'
import type { SquadType, WeaponType } from '../types/game'

// 细分造型共用原有刀、枪、弓三类动作骨架。
export type WeaponSubType = 'one_handed' | 'two_handed' | 'polearm' | 'bow' | 'crossbow' | 'throwing'

// 单位视觉规格由战斗配置一次生成，LOD 层只读模型结构。
export interface UnitVisualSpec {
  faction: 'player' | 'enemy' | 'bandit' | 'neutral'
  squadType: SquadType
  weapon: WeaponType
  weaponSubType?: WeaponSubType
  hasShield: boolean
  mounted: boolean
  isHero: boolean
  // 演武武器使用木制钝刃和包头枪尖，独立于战役武器的共享几何。
  training?: boolean
  tier: number
  accentColor?: string
}

// 骨架节点供战斗动画驱动，网格与材质索引用于批次和受击闪白。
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
    // 马尾保留独立关节，奔跑时随速度飘摆。
    horseTail?: THREE.Object3D
  }
  meshes: THREE.Mesh[]
  originalMaterials: THREE.Material[]
}

// 低模兵种名对应 LODManager 固定实例池键。
export type Lod1Archetype = 'infantry' | 'shield' | 'archer' | 'cavalry'

// 大地图微缩据点支持的预设形制。
export type MiniatureTownStyle =
  | 'town'
  | 'city'
  | 'castle'
  | 'fortress'
  | 'pass'
  | 'banditCamp'
  | 'bandit'
  | 'village'
