import * as THREE from 'three'
import type { Lod0UnitRig } from '../engine/ProceduralModels'
import { getHitFlashMaterial } from '../engine/ToonMaterialFactory'

// 视觉运行体只依赖最小字段，避免特效反向驱动战斗逻辑。
export interface VFXUnit {
  position: THREE.Vector3
  rig: Lod0UnitRig
  hp: number
  isHero: boolean
  team: 'ally' | 'enemy'
  mounted: boolean
  flashTime: number
  buffTime: number
}
export type HitDirection = 'left' | 'right' | 'top' | 'bottom'
export type DamageLabel = '' | '暴击' | '破防' | '弹反'
export interface DamageFloat {
  id: number
  active: boolean
  x: number
  y: number
  worldX: number
  worldY: number
  worldZ: number
  amount: number
  critical: boolean
  label: DamageLabel
  life: number
  opacity: number
}
export interface PooledArrow {
  mesh: THREE.Mesh
  active: boolean
  life: number
  owner: number
  damage: number
  vx: number
  vy: number
  vz: number
  previousX: number
  previousY: number
  previousZ: number
}
interface ArcEffect {
  mesh: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>
  life: number
  duration: number
  scale: number
  wave: boolean
}

const transform = new THREE.Object3D()
const projected = new THREE.Vector3()
const arrowDirection = new THREE.Vector3()
const arrowAxis = new THREE.Vector3(0, 0, 1)
const ringColors = [new THREE.Color('#D9A441'), new THREE.Color('#C83E37'), new THREE.Color('#2B4C7E')]

export class BattleVFX {
  readonly root = new THREE.Group()
  readonly damageFloats: DamageFloat[] = []
  readonly arrows: PooledArrow[] = []
  readonly hitEdges: Record<HitDirection, number> = { left: 0, right: 0, top: 0, bottom: 0 }
  private readonly arcs: ArcEffect[] = []
  private readonly rings: THREE.InstancedMesh
  private readonly arcGeometry = new THREE.TorusGeometry(1, 0.045, 3, 24, Math.PI * 1.15)
  private readonly waveGeometry = new THREE.TorusGeometry(1, 0.025, 3, 48)
  private readonly ringGeometry = new THREE.RingGeometry(0.52, 0.57, 32)
  private readonly arrowGeometry = new THREE.CylinderGeometry(0.018, 0.026, 0.9, 4).rotateX(Math.PI / 2)
  private readonly arrowHeadGeometry = new THREE.ConeGeometry(0.075, 0.2, 4).rotateX(Math.PI / 2)
  private readonly arrowMaterial = new THREE.MeshBasicMaterial({ color: '#F5EFE2', toneMapped: false })
  private readonly ringMaterial = new THREE.MeshBasicMaterial({ color: '#FFFFFF', side: THREE.DoubleSide, transparent: true, opacity: 0.8, depthWrite: false })
  private density = 1
  private floatIndex = 0
  private serial = 0
  private disposed = false

  constructor(maxUnits: number, particleDensity: number) {
    this.density = particleDensity
    this.rings = new THREE.InstancedMesh(this.ringGeometry, this.ringMaterial, maxUnits)
    this.rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.rings.frustumCulled = false
    this.root.add(this.rings)
    for (let index = 0; index < 24; index++) {
      const material = new THREE.MeshBasicMaterial({ color: '#D9A441', side: THREE.DoubleSide, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending })
      const mesh = new THREE.Mesh(index >= 20 ? this.waveGeometry : this.arcGeometry, material)
      mesh.visible = false
      this.root.add(mesh)
      this.arcs.push({ mesh, life: 0, duration: 1, scale: 1, wave: index >= 20 })
    }
    for (let index = 0; index < 40; index++) {
      const mesh = new THREE.Mesh(this.arrowGeometry, this.arrowMaterial)
      const head = new THREE.Mesh(this.arrowHeadGeometry, this.arrowMaterial)
      head.position.z = -0.5
      mesh.add(head)
      mesh.visible = false
      this.root.add(mesh)
      this.arrows.push({ mesh, active: false, life: 0, owner: -1, damage: 0, vx: 0, vy: 0, vz: 0, previousX: 0, previousY: 0, previousZ: 0 })
    }
    for (let index = 0; index < 48; index++) {
      this.damageFloats.push({ id: index, active: false, x: 0, y: 0, worldX: 0, worldY: 0, worldZ: 0, amount: 0, critical: false, label: '', life: 0, opacity: 0 })
    }
  }

  setParticleDensity(value: number): void { this.density = THREE.MathUtils.clamp(value, 0, 1) }

  slash(position: THREE.Vector3, facing: number, kind: 'light' | 'heavy' | 'rage' | 'parry'): void {
    const count = Math.max(1, Math.round((kind === 'rage' ? 5 : 2) * this.density))
    for (let index = 0, emitted = 0; index < 20 && emitted < count; index++) {
      const arc = this.arcs[index]!
      if (arc.life > 0) continue
      arc.life = arc.duration = kind === 'rage' ? 0.5 : 0.25
      arc.scale = kind === 'rage' ? 3.8 : kind === 'heavy' ? 2 : 1.5
      arc.mesh.position.copy(position)
      arc.mesh.position.y += 0.9 + emitted * 0.17
      arc.mesh.rotation.set(-Math.PI / 2 + emitted * 0.14, 0.12, -facing - 0.4)
      arc.mesh.material.color.set(kind === 'light' ? '#C83E37' : kind === 'heavy' ? '#D9A441' : '#FFFFFF')
      arc.mesh.visible = true
      emitted++
    }
  }

  wave(position: THREE.Vector3): void {
    for (let index = 20; index < this.arcs.length; index++) {
      const arc = this.arcs[index]!
      if (arc.life > 0) continue
      arc.life = arc.duration = 0.65
      arc.scale = 4.5
      arc.mesh.position.copy(position)
      arc.mesh.position.y = 0.08
      arc.mesh.rotation.set(-Math.PI / 2, 0, 0)
      arc.mesh.material.color.set('#D9A441')
      arc.mesh.visible = true
      return
    }
  }

  // 箭矢具有实体碰撞意义，低画质只减少装饰特效，不丢弃有效射击。
  spawnArrow(owner: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, damage: number): boolean {
    for (const arrow of this.arrows) {
      if (arrow.active) continue
      arrow.active = true
      arrow.life = 3
      arrow.owner = owner
      arrow.damage = damage
      arrow.vx = vx
      arrow.vy = vy
      arrow.vz = vz
      arrow.previousX = x
      arrow.previousY = y
      arrow.previousZ = z
      arrow.mesh.position.set(x, y, z)
      arrowDirection.set(vx, vy, vz).normalize().negate()
      arrow.mesh.quaternion.setFromUnitVectors(arrowAxis, arrowDirection)
      arrow.mesh.visible = true
      return true
    }
    return false
  }

  recycleArrow(arrow: PooledArrow): void {
    arrow.active = false
    arrow.life = 0
    arrow.mesh.visible = false
  }

  showDamage(position: THREE.Vector3, amount: number, critical = false, label: DamageLabel = ''): void {
    const item = this.damageFloats[this.floatIndex]!
    this.floatIndex = (this.floatIndex + 1) % this.damageFloats.length
    item.id = ++this.serial
    item.active = true
    item.life = 1
    item.opacity = 1
    item.worldX = position.x + (this.serial % 3 - 1) * 0.22
    item.worldY = position.y + 2.3
    item.worldZ = position.z
    item.amount = Math.round(amount)
    item.critical = critical
    item.label = label
  }

  flash(unit: VFXUnit): void {
    unit.flashTime = 0.09
    const material = getHitFlashMaterial()
    for (const mesh of unit.rig.meshes) mesh.material = material
  }

  restoreFlash(unit: VFXUnit): void {
    unit.flashTime = 0
    for (let index = 0; index < unit.rig.meshes.length; index++) {
      unit.rig.meshes[index]!.material = unit.rig.originalMaterials[index]!
    }
  }

  hitDirection(direction: HitDirection, strength: number): void {
    this.hitEdges[direction] = Math.min(1, this.hitEdges[direction] + strength)
  }

  // 特效按真实帧时推进，顿帧期间仍会淡出，浮字投影复用唯一临时向量。
  update(dt: number, camera: THREE.Camera, width: number, height: number, units: readonly VFXUnit[]): void {
    for (const arc of this.arcs) {
      if (arc.life <= 0) continue
      arc.life = Math.max(0, arc.life - dt)
      const progress = 1 - arc.life / arc.duration
      arc.mesh.visible = arc.life > 0
      arc.mesh.material.opacity = (1 - progress) * 0.85
      arc.mesh.scale.setScalar(arc.scale * (arc.wave ? 0.08 + 0.92 * progress : 0.75 + progress * 0.4))
      if (!arc.wave) arc.mesh.rotation.z += dt * 4
    }
    for (const item of this.damageFloats) {
      if (!item.active) continue
      item.life = Math.max(0, item.life - dt)
      item.active = item.life > 0
      item.worldY += dt * 1.1
      projected.set(item.worldX, item.worldY, item.worldZ).project(camera)
      item.x = (projected.x * 0.5 + 0.5) * width
      item.y = (-projected.y * 0.5 + 0.5) * height
      item.opacity = projected.z < -1 || projected.z > 1 ? 0 : Math.min(1, item.life * 3)
    }
    this.hitEdges.left = Math.max(0, this.hitEdges.left - dt * 2.3)
    this.hitEdges.right = Math.max(0, this.hitEdges.right - dt * 2.3)
    this.hitEdges.top = Math.max(0, this.hitEdges.top - dt * 2.3)
    this.hitEdges.bottom = Math.max(0, this.hitEdges.bottom - dt * 2.3)
    this.rings.count = units.length
    for (let index = 0; index < units.length; index++) {
      const unit = units[index]!
      if (unit.flashTime > 0) {
        unit.flashTime -= dt
        if (unit.flashTime <= 0) this.restoreFlash(unit)
      }
      transform.position.copy(unit.position)
      transform.position.y = 0.025
      transform.rotation.set(-Math.PI / 2, 0, 0)
      transform.scale.setScalar(unit.hp <= 0 ? 0 : unit.isHero ? 1.4 : unit.mounted ? 1.6 : 1)
      transform.updateMatrix()
      this.rings.setMatrixAt(index, transform.matrix)
      this.rings.setColorAt(index, ringColors[unit.isHero || unit.buffTime > 0 ? 0 : unit.team === 'ally' ? 1 : 2]!)
    }
    this.rings.instanceMatrix.needsUpdate = true
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const arc of this.arcs) arc.mesh.material.dispose()
    this.arcGeometry.dispose()
    this.waveGeometry.dispose()
    this.ringGeometry.dispose()
    this.arrowGeometry.dispose()
    this.arrowHeadGeometry.dispose()
    this.arrowMaterial.dispose()
    this.ringMaterial.dispose()
    this.rings.dispose()
    this.root.removeFromParent()
    this.root.clear()
  }
}
