import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { Lod0UnitRig } from '../engine/ProceduralModels'
import { getHitFlashMaterial } from '../engine/ToonMaterialFactory'
import { CombatParticles } from './CombatParticles'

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
  spin: number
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
  private readonly particles = new CombatParticles(256)
  private readonly hoofTracking = new WeakMap<VFXUnit, { x: number; z: number; elapsed: number }>()
  private readonly arrowTrailTimers = new WeakMap<PooledArrow, number>()
  private readonly arcMaterial = new THREE.ShaderMaterial({
    name: 'MAT_Crescent_WhiteCore',
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec3 edgeProfile;
      attribute vec4 effectColor;
      varying vec3 vEdge;
      varying vec4 vEffect;
      void main() {
        vEdge = edgeProfile;
        vEffect = effectColor;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vEdge;
      varying vec4 vEffect;
      void main() {
        float alpha = vEdge.y * vEffect.a;
        if (alpha < 0.008) discard;
        vec3 core = vec3(1.5, 1.42, 1.22);
        vec3 color = mix(vEffect.rgb, core, vEdge.x);
        gl_FragColor = vec4(color, alpha);
        #include <colorspace_fragment>
      }
    `,
  })
  private readonly arcColor = new THREE.Color()
  private readonly ringMaterial = new THREE.MeshBasicMaterial({ color: '#FFFFFF', side: THREE.DoubleSide, transparent: true, opacity: 0.8, depthWrite: false })
  private density = 1
  private floatIndex = 0
  private serial = 0
  private disposed = false

  constructor(particleDensity: number) {
    this.density = particleDensity
    this.particles.setDensity(particleDensity)
    this.rings = new THREE.InstancedMesh(this.ringGeometry, this.ringMaterial, 128)
    this.rings.count = 0
    this.rings.frustumCulled = false
    this.rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.root.add(this.rings, this.particles.mesh)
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
        spin: 0,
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
    geometry.setAttribute('effectColor', new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage))
    const mesh = new THREE.InstancedMesh(geometry, this.arcMaterial, capacity)
    mesh.count = 0
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.renderOrder = 4
    return mesh
  }

  // 六条径向色带构成有厚度的宽新月，白芯与彩色尾光在同一批次中完成。
  private createGradientArcGeometry(): THREE.BufferGeometry {
    const segments = 36
    const widths = [0, 0.22, 0.44, 0.59, 0.8, 1]
    const cores = [0, 0.12, 0.9, 1, 0.18, 0]
    const opacity = [0, 0.46, 0.96, 1, 0.4, 0]
    const positions: number[] = []
    const profiles: number[] = []
    const indices: number[] = []
    for (let column = 0; column <= segments; column++) {
      const t = column / segments
      const angle = -Math.PI * 0.33 + t * Math.PI * 0.66
      const taper = Math.pow(Math.sin(Math.PI * t), 0.65)
      const width = 0.008 + taper * 0.43
      for (let row = 0; row < widths.length; row++) {
        const radius = 1 - width + widths[row]! * width
        positions.push(Math.cos(angle) * radius, Math.sin(angle) * radius, 0)
        profiles.push(cores[row]!, opacity[row]! * Math.min(1, taper * 2), t)
        if (column < segments && row < widths.length - 1) {
          const a = column * widths.length + row
          const b = a + widths.length
          indices.push(a, b, a + 1, b, b + 1, a + 1)
        }
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('edgeProfile', new THREE.Float32BufferAttribute(profiles, 3))
    geometry.setIndex(indices)
    geometry.computeBoundingSphere()
    return geometry
  }

  // 外环和十六道符纹合成单个网格，仍只占原有的一次地波提交。
  private createGradientWaveGeometry(): THREE.BufferGeometry {
    const ring = new THREE.RingGeometry(0.88, 1, 64, 4)
    ring.deleteAttribute('normal')
    ring.deleteAttribute('uv')
    const position = ring.getAttribute('position')
    const profile = new Float32Array(position.count * 3)
    for (let index = 0; index < position.count; index++) {
      const radius = Math.hypot(position.getX(index), position.getY(index))
      const intensity = Math.max(0, Math.sin((radius - 0.88) / 0.12 * Math.PI))
      profile[index * 3] = intensity * 0.3
      profile[index * 3 + 1] = intensity
    }
    ring.setAttribute('edgeProfile', new THREE.BufferAttribute(profile, 3))
    const parts: THREE.BufferGeometry[] = [ring]
    for (let index = 0; index < 16; index++) {
      const tick = new THREE.PlaneGeometry(index % 2 ? 0.012 : 0.022, index % 2 ? 0.075 : 0.14)
      tick.deleteAttribute('normal')
      tick.deleteAttribute('uv')
      tick.translate(0, 0.74, 0)
      tick.rotateZ(index * Math.PI / 8)
      tick.setAttribute('edgeProfile', new THREE.Float32BufferAttribute([0.15, 0.5, 0, 0.15, 0.5, 0, 0.4, 0.8, 0, 0.4, 0.8, 0], 3))
      parts.push(tick)
    }
    const geometry = mergeGeometries(parts, false)!
    for (const part of parts) part.dispose()
    return geometry
  }

  setParticleDensity(value: number): void {
    this.density = THREE.MathUtils.clamp(value, 0, 1)
    this.particles.setDensity(this.density)
  }

  slash(position: THREE.Vector3, facing: number, kind: 'light' | 'heavy' | 'rage' | 'parry'): void {
    const crossed = kind === 'heavy' || kind === 'rage'
    const count = Math.max(1, Math.round((crossed ? 2 : 1) * this.density))
    for (let index = 0, emitted = 0; index < 12 && emitted < count; index++) {
      const arc = this.arcs[index]!
      if (arc.life > 0) continue
      arc.life = arc.duration = kind === 'rage' ? 0.52 : kind === 'heavy' ? 0.36 : 0.25
      arc.scale = kind === 'rage' ? 3.8 : kind === 'heavy' ? 2.25 : kind === 'parry' ? 1.25 : 1.65
      arc.x = position.x + Math.sin(facing) * 0.55
      arc.y = position.y + 1.05 + emitted * 0.12
      arc.z = position.z + Math.cos(facing) * 0.55
      arc.rotationX = -Math.PI / 2 + (crossed ? emitted ? 0.52 : -0.52 : -0.08)
      arc.rotationY = crossed ? emitted ? -0.38 : 0.38 : 0.1
      arc.rotationZ = -facing - Math.PI / 2 + (emitted ? 0.18 : -0.16)
      arc.spin = emitted ? -2.1 : 2.1
      arc.color = kind === 'parry' ? 0x72d9ff : kind === 'heavy' ? 0xf06e59 : kind === 'rage' && emitted ? 0xff9475 : 0xffcf75
      emitted++
    }
    if (kind === 'heavy' || kind === 'rage') this.wave(position)
    if (kind === 'parry') this.particles.hit(position.x, position.y, position.z, true, true)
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
      arc.y = position.y + 0.065
      arc.z = position.z
      arc.rotationX = -Math.PI / 2
      arc.rotationY = 0
      arc.rotationZ = 0
      arc.spin = 0
      arc.color = 0xffd78d
      return
    }
  }

  // 投石爆炸复用已有环形冲击波实例，不添加独立特效网格。
  siegeExplosion(position: THREE.Vector3, radius: number, fire: boolean): void {
    this.particles.explosion(position, radius, fire)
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
      arc.spin = 0
      arc.color = fire ? 0xff7429 : 0xd3c8ae
      return
    }
  }

  // 攻城系统在石弹飞行时调用，所有火焰与烟尘仍进入同一粒子批次。
  siegeTrail(position: THREE.Vector3, fire = true, dt = 1 / 60): void {
    this.particles.siegeTrail(position, fire, dt)
  }

  // 箭矢具有实体碰撞意义，低画质只减少装饰特效，不丢弃有效射击。
  spawnArrow(owner: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, damage: number): boolean {
    for (const arrow of this.arrows) {
      if (arrow.active) continue
      arrow.active = true
      arrow.life = 3
      this.arrowTrailTimers.set(arrow, 0)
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
    this.particles.hit(position.x, position.y, position.z, critical, label === '弹反')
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
      if (!arc.wave) arc.rotationZ += dt * arc.spin
      transform.rotation.set(arc.rotationX, arc.rotationY, arc.rotationZ)
      transform.scale.setScalar(arc.scale * (arc.wave ? 0.08 + 0.92 * progress : 0.75 + progress * 0.4))
      transform.updateMatrix()
      this.arcColor.setHex(arc.color)
      const mesh = arc.wave ? this.waveMesh : this.arcMesh
      const index = arc.wave ? waveCount++ : slashCount++
      mesh.setMatrixAt(index, transform.matrix)
      const fade = Math.min(1, progress * 14) * Math.pow(1 - progress, 0.8)
      ;(mesh.geometry.getAttribute('effectColor') as THREE.InstancedBufferAttribute).setXYZW(index, this.arcColor.r, this.arcColor.g, this.arcColor.b, fade)
    }
    this.arcMesh.count = slashCount
    this.waveMesh.count = waveCount
    this.arcMesh.visible = slashCount > 0
    this.waveMesh.visible = waveCount > 0
    this.arcMesh.instanceMatrix.needsUpdate = true
    this.waveMesh.instanceMatrix.needsUpdate = true
    this.arcMesh.geometry.getAttribute('effectColor').needsUpdate = true
    this.waveMesh.geometry.getAttribute('effectColor').needsUpdate = true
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
    let hoofCount = 0
    for (let index = 0; index < units.length; index++) {
      const unit = units[index]!
      if (unit.flashTime > 0) {
        unit.flashTime -= dt
        if (unit.flashTime <= 0) this.restoreFlash(unit)
      }
      if (!unit.inFrustum || unit.hp <= 0) continue
      if (unit.mounted && unit.lod === 0) {
        let previous = this.hoofTracking.get(unit)
        if (!previous) {
          previous = { x: unit.position.x, z: unit.position.z, elapsed: 0 }
          this.hoofTracking.set(unit, previous)
        }
        const dx = unit.position.x - previous.x
        const dz = unit.position.z - previous.z
        const distance = Math.hypot(dx, dz)
        previous.elapsed += dt
        if (distance > dt * 2.4 && distance < 2 && previous.elapsed >= (unit.isHero ? 0.09 : 0.15) && hoofCount < 12) {
          const speedScale = 1 / Math.max(0.001, dt)
          this.particles.hoof(unit.position.x - dx * 2, unit.position.y, unit.position.z - dz * 2, dx * speedScale, dz * speedScale, unit.isHero)
          previous.elapsed = 0
          hoofCount++
        }
        previous.x = unit.position.x
        previous.z = unit.position.z
      }
      if (ringCount >= 128) continue
      transform.position.copy(unit.position)
      transform.position.y += 0.025
      transform.rotation.set(-Math.PI / 2, 0, 0)
      transform.scale.setScalar(unit.isHero ? 1.4 : unit.mounted ? 1.6 : 1)
      transform.updateMatrix()
      this.rings.setMatrixAt(ringCount, transform.matrix)
      this.rings.setColorAt(ringCount, ringColors[unit.isHero || unit.buffTime > 0 ? 0 : unit.team === 'ally' ? 1 : 2]!)
      ringCount++
    }
    this.rings.count = ringCount
    this.rings.visible = ringCount > 0
    this.rings.instanceMatrix.needsUpdate = true
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true
    let arrowCount = 0
    for (const arrow of this.arrows) {
      if (!arrow.active) continue
      const trailTimer = (this.arrowTrailTimers.get(arrow) ?? 0) - dt
      if (trailTimer <= 0) {
        this.particles.arrowTrail(arrow.mesh.position.x, arrow.mesh.position.y, arrow.mesh.position.z, arrow.vx, arrow.vy, arrow.vz, camera)
        this.arrowTrailTimers.set(arrow, 0.09)
      } else this.arrowTrailTimers.set(arrow, trailTimer)
      arrow.mesh.updateMatrix()
      this.arrowsMesh.setMatrixAt(arrowCount++, arrow.mesh.matrix)
    }
    this.arrowsMesh.count = arrowCount
    this.arrowsMesh.visible = arrowCount > 0
    this.arrowsMesh.instanceMatrix.needsUpdate = true
    this.particles.update(dt, camera)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.particles.dispose()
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
