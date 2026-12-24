import * as THREE from 'three'

// 临时向量固定分配，避免跟随与震动每帧产生垃圾。
const followTarget = new THREE.Vector3()
const desiredPosition = new THREE.Vector3()
const lookTarget = new THREE.Vector3()

export class BattleCamera {
  readonly camera: THREE.PerspectiveCamera
  yaw = 0
  private pitch = 0.48
  private distance = 9
  private aim = false
  private overview = false
  private overviewBlend = 0
  private shakeRemaining = 0
  private shakeDuration = 1
  private shakeIntensity = 0
  private initialized = false

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(54, aspect, 0.1, 420)
  }

  get isOverview(): boolean { return this.overview }

  rotate(x: number, y: number): void {
    this.yaw -= x * 0.005
    this.pitch = THREE.MathUtils.clamp(this.pitch + y * 0.004, 0.22, 1.15)
  }

  zoom(delta: number): void { this.distance = THREE.MathUtils.clamp(this.distance + delta, 4.5, 18) }
  setAimZoom(active: boolean): void { this.aim = active }
  toggleOverview(): void { this.overview = !this.overview }

  triggerShake(intensity: number, duration: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity)
    this.shakeRemaining = Math.max(this.shakeRemaining, duration)
    this.shakeDuration = this.shakeRemaining
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height)
    this.camera.updateProjectionMatrix()
  }

  // 平滑插值始终保持正高度；俯视仍使用同一相机，便于后续战术指令投射。
  update(dt: number, heroPosition: THREE.Vector3, mounted: boolean): void {
    const smooth = 1 - Math.exp(-dt * 9)
    this.overviewBlend = THREE.MathUtils.lerp(this.overviewBlend, Number(this.overview), smooth)
    const blend = this.overviewBlend
    followTarget.copy(heroPosition)
    followTarget.y += mounted ? 1.65 : 1.05
    if (!this.initialized) { lookTarget.copy(followTarget); this.initialized = true }
    lookTarget.lerp(followTarget, smooth)
    const distance = THREE.MathUtils.lerp(this.distance * (this.aim ? 0.82 : 1), 52, blend)
    const pitch = THREE.MathUtils.lerp(this.pitch, 1.49, blend)
    desiredPosition.set(
      lookTarget.x + Math.sin(this.yaw) * Math.cos(pitch) * distance,
      Math.max(2.2, lookTarget.y + Math.sin(pitch) * distance),
      lookTarget.z + Math.cos(this.yaw) * Math.cos(pitch) * distance,
    )
    this.camera.position.lerp(desiredPosition, this.initialized ? smooth : 1)
    this.camera.position.y = Math.max(2.2, this.camera.position.y)
    this.camera.lookAt(lookTarget)
    if (this.shakeRemaining > 0) {
      this.shakeRemaining = Math.max(0, this.shakeRemaining - dt)
      const amplitude = this.shakeIntensity * this.shakeRemaining / this.shakeDuration
      this.camera.position.x += (Math.random() - 0.5) * amplitude
      this.camera.position.y += (Math.random() - 0.5) * amplitude
    } else this.shakeIntensity = 0
    const fov = THREE.MathUtils.lerp(this.aim ? 45 : 54, 48, blend)
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, fov, smooth)
      this.camera.updateProjectionMatrix()
    }
    this.camera.updateMatrixWorld()
  }
}
