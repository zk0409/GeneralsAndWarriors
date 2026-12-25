// 维持既有公开入口，内部按职责拆分以便单独检查资源生命周期。
export type { Lod0UnitRig, Lod1Archetype, MiniatureTownStyle, UnitVisualSpec } from './UnitRigTypes'
export { createLod0Unit } from './UnitRigFactory'
export { setUnitMounted, setUnitWeapon, setUnitShieldVisible } from './UnitEquipment'
export { getLod1Geometry, getLod2Geometry } from './SimplifiedUnitGeometry'
export { animateMiniatureFlags, createMiniatureTown, createPalisadeSegment, createPineTreeGeometry, createRockGeometry } from './WorldModels'
export { disposeProceduralGeometries } from './ProceduralGeometry'
