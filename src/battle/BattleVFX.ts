import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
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
  inFrustum: boolean
  lod: 0 | 1 | 2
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
  mesh: THREE.Object3D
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
  life: number
  duration: number
  scale: number
  wave: boolean
  x: number
  y: number
  z: number
  rotationX: number
  rotationY: number
  rotationZ: number
  color: number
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
  private readonly arcMesh: THREE.InstancedMesh
  private readonly waveMesh: THREE.InstancedMesh
  private readonly rings: THREE.InstancedMesh
  private readonly arcGeometry = this.createGradientArcGeometry()
  private readonly waveGeometry = this.createGradientWaveGeometry()
  private readonly ringGeometry = new THREE.RingGeometry(0.52, 0.57, 32)
  private readonly arrowGeometry = this.createArrowGeometry()
  private readonly arrowMaterial = new THREE.MeshBasicMaterial({ color: '#F5EFE2', toneMapped: false })
  private readonly arrowsMesh: THREE.InstancedMesh
  private readonly arcMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true,
  })
  private readonly arcColor = new THREE.Color()
  private readonly ringMaterial = new THREE.MeshBasicMaterial({ color: '#FFFFFF', side: THREE.DoubleSide, transparent: true, opacity: 0.8, depthWrite: false })
  private density = 1
  private floatIndex = 0
  private serial = 0
  private disposed = false

  constructor(particleDensity: number) {
    this.density = particleDensity
    this.rings = new THREE.InstancedMesh(this.ringGeometry, this.ringMaterial, 128)
    this.rings.frustumCulled = false
    this.rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.root.add(this.rings)
    for (let index = 0; index < 16; index++) {
      this.arcs.push({
        life: 0,
        duration: 1,
        scale: 1,
        wave: index >= 12,
        x: 0,
        y: 0,
        z: 0,
        rotationX: 0,
        rotationY: 0,
        rotationZ: 0,
        color: 0xd9a441,
      })
    }
    this.arcMesh = this.createArcMesh(this.arcGeometry, 12)
    this.waveMesh = this.createArcMesh(this.waveGeometry, 4)
    this.root.add(this.arcMesh, this.waveMesh)
    this.arrowsMesh = new THREE.InstancedMesh(this.arrowGeometry, this.arrowMaterial, 96)
    this.arrowsMesh.count = 0
    this.arrowsMesh.frustumCulled = false
    this.arrowsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.root.add(this.arrowsMesh)
    for (let index = 0; index < 96; index++) {
      const mesh = new THREE.Object3D()
      this.arrows.push({ mesh, active: false, life: 0, owner: -1, damage: 0, vx: 0, vy: 0, vz: 0, previousX: 0, previousY: 0, previousZ: 0 })
    }
    for (let index = 0; index < 48; index++) {
      this.damageFloats.push({ id: index, active: false, x: 0, y: 0, worldX: 0, worldY: 0, worldZ: 0, amount: 0, critical: false, label: '', life: 0, opacity: 0 })
    }
  }

  // 每类刀光共享一个实例批次，使最多十六个弧光固定只占两次提交。
  private createArcMesh(geometry: THREE.BufferGeometry, capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, this.arcMaterial, capacity)
    mesh.count = 0
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    for (let index = 0; index < capacity; index++) mesh.setColorAt(index, this.arcColor.setHex(0xffffff))
    if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
    return mesh
  }

  // 刀光沿弧尾由金白过渡至朱红，保留实例色调控制。
  private createGradientArcGeometry(): THREE.BufferGeometry {
    const tubularSegments = 24
    const radialSegments = 3
    const geometry = new THREE.TorusGeometry(1, 0.045, radialSegments, tubularSegments, Math.PI * 1.15)
    const start = new THREE.Color('#FFF1C9')
    const end = new THREE.Color('#C83E37')
    const colors = new Float32Array((tubularSegments + 1) * (radialSegments + 1) * 3)
    for (let row = 0; row <= radialSegments; row++) {
      for (let column = 0; column <= tubularSegments; column++) {
        const color = start.clone().lerp(end, column / tubularSegments)
        const offset = (row * (tubularSegments + 1) + column) * 3
        colors[offset] = color.r
        colors[offset + 1] = color.g
        colors[offset + 2] = color.b
      }
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    return geometry
  }

  // 冲击波几何使用白色顶点色，由实例色独立控制光效颜色。
  private createGradientWaveGeometry(): THREE.BufferGeometry {
    const geometry = new THREE.TorusGeometry(1, 0.025, 3, 48)
    const colors = new Float32Array(geometry.getAttribute('position').count * 3)
    colors.fill(1)
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    return geometry
  }

  setParticleDensity(value: number): void { this.density = THREE.MathUtils.clamp(value, 0, 1) }

  slash(position: THREE.Vector3, facing: number, kind: 'light' | 'heavy' | 'rage' | 'parry'): void {
    const count = Math.max(1, Math.round((kind === 'rage' ? 5 : 2) * this.density))
    for (let index = 0, emitted = 0; index < 12 && emitted < count; index++) {
      const arc = this.arcs[index]!
      if (arc.life > 0) continue
      arc.life = arc.duration = kind === 'rage' ? 0.5 : 0.25
      arc.scale = kind === 'rage' ? 3.8 : kind === 'heavy' ? 2 : 1.5
      arc.x = position.x
      arc.y = position.y + 0.9 + emitted * 0.17
      arc.z = position.z
      arc.rotationX = -Math.PI / 2 + emitted * 0.14
      arc.rotationY = 0.12
      arc.rotationZ = -facing - 0.4
      arc.color = kind === 'light' ? 0xc83e37 : kind === 'heavy' ? 0xd9a441 : 0xffffff
      emitted++
    }
  }

  // 合并箭杆与箭头为单一共享几何，整场飞箭只提交一个实例批次。
  private createArrowGeometry(): THREE.BufferGeometry {
    const body = new THREE.CylinderGeometry(0.018, 0.026, 0.9, 4).rotateX(Math.PI / 2)
    const head = new THREE.ConeGeometry(0.075, 0.2, 4).rotateX(Math.PI / 2)
    head.translate(0, 0, -0.5)
    const merged = mergeGeometries([body, head], false)!
    body.dispose()
    head.dispose()
    return merged
  }

  wave(position: THREE.Vector3): void {
    for (let index = 12; index < this.arcs.length; index++) {
      const arc = this.arcs[index]!
      if (arc.life > 0) continue
      arc.life = arc.duration = 0.65
      arc.scale = 4.5
      arc.x = position.x
      arc.y = 0.08
      arc.z = position.z
      arc.rotationX = -Math.PI / 2
      arc.rotationY = 0
      arc.rotationZ = 0
      arc.color = 0xd9a441
      return
    }
  }

  // 投石爆炸复用已有环形冲击波实例，不添加独立特效网格。
  siegeExplosion(position: THREE.Vector3, radius: number, fire: boolean): void {
    for (let index = 12; index < this.arcs.length; index++) {
      const arc = this.arcs[index]!
      if (arc.life > 0) continue
      arc.life = arc.duration = fire ? 0.85 : 0.55
      arc.scale = Math.max(2, radius)
      arc.x = position.x
      arc.y = Math.max(0.08, position.y)
      arc.z = position.z
      arc.rotationX = -Math.PI / 2
      arc.rotationY = 0
      arc.rotationZ = 0
      arc.color = fire ? 0xff7429 : 0xd3c8ae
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
    let slashCount = 0
    let waveCount = 0
    for (let arcIndex = 0; arcIndex < this.arcs.length; arcIndex++) {
      const arc = this.arcs[arcIndex]!
      if (arc.life <= 0) continue
      arc.life = Math.max(0, arc.life - dt)
      if (arc.life <= 0) continue
      const progress = 1 - arc.life / arc.duration
      transform.position.set(arc.x, arc.y, arc.z)
      if (!arc.wave) arc.rotationZ += dt * 4
      transform.rotation.set(arc.rotationX, arc.rotationY, arc.rotationZ)
      transform.scale.setScalar(arc.scale * (arc.wave ? 0.08 + 0.92 * progress : 0.75 + progress * 0.4))
      transform.updateMatrix()
      this.arcColor.setHex(arc.color).multiplyScalar((1 - progress) * 0.85)
      const mesh = arc.wave ? this.waveMesh : this.arcMesh
      const index = arc.wave ? waveCount++ : slashCount++
      mesh.setMatrixAt(index, transform.matrix)
      mesh.setColorAt(index, this.arcColor)
    }
    this.arcMesh.count = slashCount
    this.waveMesh.count = waveCount
    this.arcMesh.instanceMatrix.needsUpdate = true
    this.waveMesh.instanceMatrix.needsUpdate = true
    if (this.arcMesh.instanceColor) this.arcMesh.instanceColor.needsUpdate = true
    if (this.waveMesh.instanceColor) this.waveMesh.instanceColor.needsUpdate = true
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
    let ringCount = 0
    for (let index = 0; index < units.length; index++) {
      const unit = units[index]!
      if (unit.flashTime > 0) {
        unit.flashTime -= dt
        if (unit.flashTime <= 0) this.restoreFlash(unit)
      }
      if (!unit.inFrustum || unit.hp <= 0) continue
      transform.position.copy(unit.position)
      transform.position.y = 0.025
      transform.rotation.set(-Math.PI / 2, 0, 0)
      transform.scale.setScalar(unit.isHero ? 1.4 : unit.mounted ? 1.6 : 1)
      transform.updateMatrix()
      this.rings.setMatrixAt(ringCount, transform.matrix)
      this.rings.setColorAt(ringCount, ringColors[unit.isHero || unit.buffTime > 0 ? 0 : unit.team === 'ally' ? 1 : 2]!)
      ringCount++
    }
    this.rings.count = ringCount
    this.rings.instanceMatrix.needsUpdate = true
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true
    let arrowCount = 0
    for (const arrow of this.arrows) {
      if (!arrow.active) continue
      arrow.mesh.updateMatrix()
      this.arrowsMesh.setMatrixAt(arrowCount++, arrow.mesh.matrix)
    }
    this.arrowsMesh.count = arrowCount
    this.arrowsMesh.instanceMatrix.needsUpdate = true
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.arcMaterial.dispose()
    this.arcGeometry.dispose()
    this.waveGeometry.dispose()
    this.ringGeometry.dispose()
    this.arrowGeometry.dispose()
    this.arrowMaterial.dispose()
    this.ringMaterial.dispose()
    this.rings.dispose()
    this.arcMesh.dispose()
    this.waveMesh.dispose()
    // 箭矢实例属性独立于共享几何，也需要显式释放。
    this.arrowsMesh.dispose()
    this.root.removeFromParent()
    this.root.clear()
  }
}
