import * as THREE from 'three'
import type { LodManagedUnit } from '../types/battle'

const factionColorValues = {
  player: 0xc83e37,
  enemy: 0x2b4c7e,
  bandit: 0x4a4e59,
  neutral: 0x3a8c7d,
} as const

// 血条数量最多一单位一组，槽位按单位总数预分配。
export class LodHealthBars {
  private readonly background: THREE.InstancedMesh
  private readonly fill: THREE.InstancedMesh
  private readonly geometry = new THREE.BoxGeometry(0.8, 0.07, 0.035)
  private readonly backgroundMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false })
  private readonly fillMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false })
  private readonly transform = new THREE.Object3D()
  private readonly cameraRight = new THREE.Vector3()
  private readonly factionColors = {
    player: new THREE.Color(factionColorValues.player),
    enemy: new THREE.Color(factionColorValues.enemy),
    bandit: new THREE.Color(factionColorValues.bandit),
    neutral: new THREE.Color(factionColorValues.neutral),
  }
  private readonly factionColor = new THREE.Color()

  constructor(private readonly scene: THREE.Scene, private readonly units: readonly LodManagedUnit[]) {
    this.background = this.createMesh(this.backgroundMaterial, 'LOD health bar background')
    this.fill = this.createMesh(this.fillMaterial, 'LOD health bar fill')
    this.background.renderOrder = 3
    this.fill.renderOrder = 4
  }

  // 只显示受伤者与敌方将领，朝向相机并按生命比例缩短填充条。
  update(camera: THREE.Camera): void {
    let count = 0
    camera.updateMatrixWorld()
    this.cameraRight.setFromMatrixColumn(camera.matrixWorld, 0)
    for (const unit of this.units) {
      if (
        !unit.inFrustum
        || unit.hp <= 0
        || (unit.hp >= unit.maxHp && (
          unit.faction !== 'enemy'
          || (!unit.isHero && !(unit as LodManagedUnit & { isGeneral?: boolean }).isGeneral)
        ))
      ) continue
      const ratio = THREE.MathUtils.clamp(unit.hp / Math.max(1, unit.maxHp), 0, 1)
      this.transform.position.set(unit.position.x, unit.position.y + (unit.mounted ? 2.9 : 1.9), unit.position.z)
      this.transform.quaternion.copy(camera.quaternion)
      this.transform.scale.set(1, 1, 1)
      this.transform.updateMatrix()
      this.background.setMatrixAt(count, this.transform.matrix)
      this.setFactionColor(this.background, count, unit.faction, 0.38)
      this.transform.position.addScaledVector(this.cameraRight, (ratio - 1) * 0.4)
      this.transform.scale.x = ratio
      this.transform.updateMatrix()
      this.fill.setMatrixAt(count, this.transform.matrix)
      this.setFactionColor(this.fill, count, unit.faction, 1)
      count++
    }
    this.background.count = count
    this.fill.count = count
    this.background.instanceMatrix.needsUpdate = true
    this.fill.instanceMatrix.needsUpdate = true
    if (this.background.instanceColor) this.background.instanceColor.needsUpdate = true
    if (this.fill.instanceColor) this.fill.instanceColor.needsUpdate = true
  }

  // 释放实例缓冲、专属几何与材质，场景切换无残留。
  dispose(): void {
    this.scene.remove(this.background, this.fill)
    this.background.dispose()
    this.fill.dispose()
    this.geometry.dispose()
    this.backgroundMaterial.dispose()
    this.fillMaterial.dispose()
  }

  // 初始化所有颜色属性，后续每帧只更新有效实例范围。
  private createMesh(material: THREE.Material, name: string): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, material, Math.max(1, this.units.length))
    mesh.name = name
    mesh.count = 0
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    for (let index = 0; index < mesh.instanceMatrix.count; index++) mesh.setColorAt(index, this.factionColor.setHex(0xffffff))
    if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
    this.scene.add(mesh)
    return mesh
  }

  // 通过预分配颜色表调暗血条背景而不创建材质。
  private setFactionColor(mesh: THREE.InstancedMesh, index: number, faction: LodManagedUnit['faction'], brightness: number): void {
    this.factionColor.copy(this.factionColors[faction]).multiplyScalar(brightness)
    mesh.setColorAt(index, this.factionColor)
  }
}
