import * as THREE from 'three'

export class BattleCamera {
  readonly camera: THREE.PerspectiveCamera
  yaw = 0
  // A shallower default pitch preserves the horizon and authored cloud layer
  // while keeping the front ranks readable in the 844×390 landscape viewport.
  private pitch = 0.36
  private distance = 9
  private overviewHeight = 72
  private overviewPanX = 0
  private overviewPanZ = 0
  private aim = false
  private overview = false
  private overviewBlend = 0
  private shakeRemaining = 0
  private shakeDuration = 1
  private shakeIntensity = 0
  private shakeClock = 0
  private readonly shakeOffset = new THREE.Vector3()
  private initialized = false
  private readonly followTarget = new THREE.Vector3()
  private readonly desiredPosition = new THREE.Vector3()
  private readonly lookTarget = new THREE.Vector3()

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(54, aspect, 0.1, 420)
  }

  get isOverview(): boolean { return this.overview }

  rotate(x: number, y: number): void {
    if (this.overview) return
    this.yaw -= x * 0.005
    this.pitch = THREE.MathUtils.clamp(this.pitch + y * 0.004, 0.22, 1.15)
  }

  zoom(delta: number): void {
    if (this.overview) this.overviewHeight = THREE.MathUtils.clamp(this.overviewHeight + delta, 42, 115)
    else this.distance = THREE.MathUtils.clamp(this.distance + delta, 4.5, 18)
  }

  setAimZoom(active: boolean): void { this.aim = active }

  setOverview(enabled: boolean): void {
    this.overview = enabled
    if (!enabled) this.resetOverviewPan()
  }

  toggleOverview(): void { this.setOverview(!this.overview) }

  resetOverviewPan(): void {
    this.overviewPanX = 0
    this.overviewPanZ = 0
  }

  panOverview(dx: number, dz: number): void {
    if (!this.overview) return
    this.overviewPanX = THREE.MathUtils.clamp(this.overviewPanX + dx, -65, 65)
    this.overviewPanZ = THREE.MathUtils.clamp(this.overviewPanZ + dz, -65, 65)
  }

  getLookTarget(): THREE.Vector3 { return this.lookTarget }

  triggerShake(intensity: number, duration: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity)
    this.shakeRemaining = Math.max(this.shakeRemaining, duration)
    this.shakeDuration = this.shakeRemaining
    this.shakeClock = 0
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height)
    this.camera.updateProjectionMatrix()
  }

  // 平滑插值始终保持正高度；俯视仍使用同一相机，便于后续战术指令投射。
  update(dt: number, heroPosition: THREE.Vector3, mounted: boolean): void {
    // Restore the unshaken camera position before damping; repeated hits cannot walk the camera away.
    this.camera.position.sub(this.shakeOffset)
    this.shakeOffset.set(0, 0, 0)
    const smooth = 1 - Math.exp(-dt * 9)
    this.overviewBlend = THREE.MathUtils.lerp(this.overviewBlend, Number(this.overview), smooth)
    const blend = this.overviewBlend
    this.followTarget.copy(heroPosition)
    this.followTarget.y += mounted ? 1.65 : 1.05
    if (!this.initialized) { this.lookTarget.copy(this.followTarget); this.initialized = true }
    this.followTarget.x += this.overviewPanX
    this.followTarget.z += this.overviewPanZ
    this.lookTarget.lerp(this.followTarget, smooth)
    const overviewPitch = 1.52
    const overviewDistance = this.overviewHeight / Math.sin(overviewPitch)
    const distance = THREE.MathUtils.lerp(this.distance * (this.aim ? 0.82 : 1), overviewDistance, blend)
    const pitch = THREE.MathUtils.lerp(this.pitch, overviewPitch, blend)
    this.desiredPosition.set(
      this.lookTarget.x + Math.sin(this.yaw) * Math.cos(pitch) * distance,
      Math.max(2.2, this.lookTarget.y + Math.sin(pitch) * distance),
      this.lookTarget.z + Math.cos(this.yaw) * Math.cos(pitch) * distance,
    )
    this.camera.position.lerp(this.desiredPosition, smooth)
    this.camera.position.y = Math.max(2.2, this.camera.position.y)
    this.camera.lookAt(this.lookTarget)
    if (this.shakeRemaining > 0) {
      this.shakeRemaining = Math.max(0, this.shakeRemaining - dt)
      const amplitude = this.shakeIntensity * this.shakeRemaining / this.shakeDuration
      this.shakeClock += dt
      this.shakeOffset.set(
        (Math.sin(this.shakeClock * 58) * 0.72 + Math.sin(this.shakeClock * 91) * 0.28) * amplitude,
        (Math.sin(this.shakeClock * 73 + 0.8) * 0.72 + Math.sin(this.shakeClock * 109) * 0.28) * amplitude * 0.72,
        Math.sin(this.shakeClock * 47 + 1.7) * amplitude * 0.14,
      )
      this.camera.position.add(this.shakeOffset)
    } else this.shakeIntensity = 0
    const fov = THREE.MathUtils.lerp(this.aim ? 45 : 54, 48, blend)
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, fov, smooth)
      this.camera.updateProjectionMatrix()
    }
    this.camera.updateMatrixWorld()
  }
}
