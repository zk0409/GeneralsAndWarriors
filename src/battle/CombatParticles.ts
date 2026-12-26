import * as THREE from 'three'

type ParticleKind = 0 | 1 | 2 | 3 | 4
interface CombatParticle {
  life: number
  duration: number
  kind: ParticleKind
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  size: number
  aspect: number
  angle: number
  spin: number
  opacity: number
  red: number
  green: number
  blue: number
}

// 星芒、扬尘、火焰和冲击环共用一张程序化面片与一个实例批次。
// 不读取图片、不为每次命中创建对象，也不随战场单位数增加 draw call。
export class CombatParticles {
  readonly mesh: THREE.InstancedMesh
  private readonly particles: CombatParticle[] = []
  private readonly geometry = new THREE.PlaneGeometry(1, 1)
  private readonly tint: THREE.InstancedBufferAttribute
  private readonly kind: THREE.InstancedBufferAttribute
  private readonly transform = new THREE.Object3D()
  private readonly billboard = new THREE.Quaternion()
  private readonly spinRotation = new THREE.Quaternion()
  private readonly spinAxis = new THREE.Vector3(0, 0, 1)
  private readonly projectedA = new THREE.Vector3()
  private readonly projectedB = new THREE.Vector3()
  private readonly color = new THREE.Color()
  private readonly material = new THREE.ShaderMaterial({
    name: 'MAT_CombatParticle_Atlas',
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    premultipliedAlpha: true,
    vertexShader: `
      attribute vec4 particleTint;
      attribute float particleKind;
      varying vec2 vParticleUv;
      varying vec4 vParticleTint;
      varying float vParticleKind;
      void main() {
        vParticleUv = uv;
        vParticleTint = particleTint;
        vParticleKind = particleKind;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vParticleUv;
      varying vec4 vParticleTint;
      varying float vParticleKind;
      void main() {
        vec2 p = (vParticleUv - 0.5) * 2.0;
        float radius = length(p);
        float alpha = 0.0;
        vec3 color = vParticleTint.rgb;
        if (vParticleKind < 0.5) {
          float a = pow(max(0.0, 1.0 - abs(p.x) * 12.0), 2.0) * pow(max(0.0, 1.0 - abs(p.y)), 2.2);
          float b = pow(max(0.0, 1.0 - abs(p.y) * 12.0), 2.0) * pow(max(0.0, 1.0 - abs(p.x)), 2.2);
          float core = exp(-radius * radius * 45.0);
          alpha = min(1.0, a + b + core + exp(-radius * radius * 9.0) * 0.2);
          color = mix(color, vec3(1.8, 1.65, 1.3), core);
        } else if (vParticleKind < 1.5) {
          float cloud = radius / (1.0 + sin(atan(p.y, p.x) * 5.0 + 0.6) * 0.09);
          alpha = pow(1.0 - smoothstep(0.04, 0.98, cloud), 1.6) * 0.7;
        } else if (vParticleKind < 2.5) {
          float flame = abs(p.x + sin(p.y * 4.0) * 0.07) * (1.1 + (p.y + 1.0) * 0.32) + pow(abs(p.y), 1.7);
          alpha = 1.0 - smoothstep(0.13, 1.0, flame);
          color = mix(color, vec3(1.8, 1.4, 0.65), exp(-radius * radius * 9.0));
        } else if (vParticleKind < 3.5) {
          float ring = 1.0 - smoothstep(0.025, 0.085, abs(radius - 0.77));
          float runes = step(0.55, sin(atan(p.y, p.x) * 16.0)) * (1.0 - smoothstep(0.015, 0.05, abs(radius - 0.57)));
          alpha = max(ring, runes * 0.65);
        } else {
          float tail = (1.0 - smoothstep(0.04, 0.96, abs(p.x))) * (1.0 - smoothstep(0.35, 1.0, p.y));
          float taper = smoothstep(-1.0, -0.22, p.y) * (1.0 - smoothstep(0.46, 1.0, p.y));
          float core = exp(-radius * radius * 28.0);
          alpha = tail * taper * 0.76 + core * 0.5;
          color = mix(color, vec3(1.5, 1.38, 1.18), core);
        }
        alpha *= vParticleTint.a;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(color * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
  })
  private cursor = 0
  private density = 1
  private trailBudget = 0
  private randomState = 21743

  constructor(readonly capacity = 256) {
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage)
    this.kind = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage)
    this.geometry.setAttribute('particleTint', this.tint)
    this.geometry.setAttribute('particleKind', this.kind)
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity)
    this.mesh.name = 'VFX_CombatParticles_SingleBatch'
    this.mesh.count = 0
    this.mesh.visible = false
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 5
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    for (let index = 0; index < capacity; index++) {
      this.particles.push({
        life: 0, duration: 1, kind: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        size: 1, aspect: 1, angle: 0, spin: 0, opacity: 1, red: 1, green: 1, blue: 1,
      })
    }
  }

  setDensity(value: number): void { this.density = THREE.MathUtils.clamp(value, 0, 1) }

  private random(): number {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0
    return this.randomState / 4294967296
  }

  private spawn(kind: ParticleKind, x: number, y: number, z: number, color: number, life: number, size: number, opacity = 1): CombatParticle {
    const particle = this.particles[this.cursor]!
    this.cursor = (this.cursor + 1) % this.capacity
    this.color.setHex(color)
    particle.life = particle.duration = life
    particle.kind = kind
    particle.x = x
    particle.y = y
    particle.z = z
    particle.vx = particle.vy = particle.vz = 0
    particle.size = size
    particle.aspect = 1
    particle.angle = this.random() * Math.PI * 2
    particle.spin = (this.random() - 0.5) * 2
    particle.opacity = opacity
    particle.red = this.color.r
    particle.green = this.color.g
    particle.blue = this.color.b
    return particle
  }

  hit(x: number, y: number, z: number, critical = false, parry = false): void {
    const count = Math.round((parry ? 9 : critical ? 8 : 5) * this.density)
    for (let index = 0; index < count; index++) {
      const angle = this.random() * Math.PI * 2
      const speed = 1.1 + this.random() * (critical || parry ? 5 : 2.8)
      const particle = this.spawn(0, x, y + 1.1, z, index % 3 === 0 ? 0xffffff : 0xffd17e, 0.18 + this.random() * 0.2, 0.22 + this.random() * 0.22)
      particle.vx = Math.cos(angle) * speed
      particle.vz = Math.sin(angle) * speed
      particle.vy = 0.6 + this.random() * 2
      particle.aspect = 0.65 + this.random() * 0.8
    }
  }

  hoof(x: number, y: number, z: number, vx: number, vz: number, hero: boolean): void {
    if (this.density <= 0 || this.random() > this.density) return
    const count = hero ? 3 : 2
    for (let index = 0; index < count; index++) {
      const particle = this.spawn(1, x + (this.random() - 0.5) * 0.6, y + 0.12, z + (this.random() - 0.5) * 0.6, 0xd8cbb0, 0.45 + this.random() * 0.3, 0.35 + this.random() * 0.36, 0.42)
      particle.vx = -vx * 0.08 + (this.random() - 0.5) * 0.6
      particle.vz = -vz * 0.08 + (this.random() - 0.5) * 0.6
      particle.vy = 0.25 + this.random() * 0.35
      particle.aspect = 1.3
    }
    if (hero) {
      const ring = this.spawn(3, x, y + 0.045, z, 0xf3cb72, 0.34, 1.34, 0.72)
      ring.spin = 0.35
      const line = this.spawn(4, x - vx * 0.035, y + 0.42, z - vz * 0.035, 0xf2dba7, 0.16, 0.95, 0.42)
      line.aspect = 0.14
      line.vx = vx * 0.025
      line.vz = vz * 0.025
      line.spin = 0
    }
  }

  arrowTrail(x: number, y: number, z: number, vx: number, vy: number, vz: number, camera: THREE.Camera): void {
    if (this.density <= 0.05) return
    const particle = this.spawn(4, x - vx * 0.025, y - vy * 0.025, z - vz * 0.025, 0xd6eafa, 0.15, 1.1, 0.5 * this.density)
    particle.vx = vx * 0.025
    particle.vy = vy * 0.025
    particle.vz = vz * 0.025
    particle.aspect = 0.12
    particle.spin = 0
    this.projectedA.set(x - vx, y - vy, z - vz).project(camera)
    this.projectedB.set(x + vx, y + vy, z + vz).project(camera)
    particle.angle = Math.atan2(this.projectedB.y - this.projectedA.y, this.projectedB.x - this.projectedA.x) - Math.PI / 2
  }

  siegeTrail(position: THREE.Vector3, fire: boolean, dt: number): void {
    if (!fire || this.density <= 0) return
    this.trailBudget += Math.min(0.1, dt) * 65 * this.density
    const count = Math.min(8, Math.floor(this.trailBudget))
    this.trailBudget -= count
    for (let index = 0; index < count; index++) {
      const smoke = index % 3 === 2
      const particle = this.spawn(smoke ? 1 : 2, position.x + (this.random() - 0.5) * 0.2, position.y, position.z + (this.random() - 0.5) * 0.2,
        smoke ? 0x958774 : index % 2 ? 0xffa83e : 0xf2672c, smoke ? 0.6 : 0.32 + this.random() * 0.23, smoke ? 0.6 : 0.45, smoke ? 0.28 : 0.84)
      particle.vy = smoke ? 0.7 : 1
      particle.vx = (this.random() - 0.5) * 0.6
      particle.vz = (this.random() - 0.5) * 0.6
      particle.angle = (this.random() - 0.5) * 0.4
      particle.aspect = smoke ? 1.2 : 0.75
    }
  }

  explosion(position: THREE.Vector3, radius: number, fire: boolean): void {
    const count = Math.round((fire ? 30 : 14) * this.density)
    for (let index = 0; index < count; index++) {
      const angle = this.random() * Math.PI * 2
      const speed = (0.6 + this.random()) * Math.min(6, radius * 1.3)
      const dust = index % 3 === 0
      const flame = fire && index % 3 === 1
      const particle = this.spawn(dust ? 1 : flame ? 2 : 0, position.x, Math.max(0.15, position.y), position.z,
        dust ? 0xc4b695 : flame ? 0xf77c32 : 0xffe3a1, dust ? 0.9 : 0.3 + this.random() * 0.4, dust ? 1 : flame ? 0.65 : 0.32, dust ? 0.45 : 0.94)
      particle.vx = Math.cos(angle) * speed
      particle.vz = Math.sin(angle) * speed
      particle.vy = dust ? 0.6 : 1.2 + this.random() * 3.5
    }
    if (this.density > 0) {
      const ring = this.spawn(3, position.x, Math.max(0.09, position.y), position.z, fire ? 0xffbd6a : 0xe6d0a2, 0.6, Math.max(2, radius) * 2, 0.8)
      ring.spin = 0.2
    }
  }

  update(dt: number, camera: THREE.Camera): void {
    camera.getWorldQuaternion(this.billboard)
    let count = 0
    for (const particle of this.particles) {
      if (particle.life <= 0) continue
      particle.life = Math.max(0, particle.life - dt)
      if (particle.life <= 0) continue
      const progress = 1 - particle.life / particle.duration
      particle.x += particle.vx * dt
      particle.y += particle.vy * dt
      particle.z += particle.vz * dt
      if (particle.kind === 0) particle.vy -= dt * 4.5
      particle.angle += dt * particle.spin
      if (particle.kind === 4) {
        this.projectedA.set(particle.x, particle.y, particle.z).project(camera)
        this.projectedB.set(particle.x + particle.vx, particle.y + particle.vy, particle.z + particle.vz).project(camera)
        particle.angle = Math.atan2(this.projectedB.y - this.projectedA.y, this.projectedB.x - this.projectedA.x) - Math.PI / 2
      }
      this.transform.position.set(particle.x, particle.y, particle.z)
      if (particle.kind === 3) this.transform.rotation.set(-Math.PI / 2, 0, particle.angle)
      else {
        this.spinRotation.setFromAxisAngle(this.spinAxis, particle.angle)
        this.transform.quaternion.copy(this.billboard).multiply(this.spinRotation)
      }
      const growth = particle.kind === 3 ? 0.2 + progress : particle.kind === 1 ? 0.7 + progress * 1.8 : 1 - progress * 0.4
      this.transform.scale.set(particle.size * growth * particle.aspect, particle.size * growth, 1)
      this.transform.updateMatrix()
      this.mesh.setMatrixAt(count, this.transform.matrix)
      const fade = Math.min(1, (1 - progress) * (particle.kind === 1 ? 1.4 : 2.5)) * particle.opacity
      this.tint.setXYZW(count, particle.red, particle.green, particle.blue, fade)
      this.kind.setX(count, particle.kind)
      count++
    }
    this.mesh.count = count
    this.mesh.visible = count > 0
    if (count > 0) {
      this.mesh.instanceMatrix.needsUpdate = true
      this.tint.needsUpdate = true
      this.kind.needsUpdate = true
    }
  }

  dispose(): void {
    this.mesh.removeFromParent()
    this.mesh.dispose()
    this.geometry.dispose()
    this.material.dispose()
  }
}
