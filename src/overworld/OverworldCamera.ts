import * as THREE from 'three'
import { ChunkManager, getWorldHeight } from './ChunkManager'

interface MapPointer {
  x: number
  y: number
  startX: number
  startY: number
  downAt: number
  travel: number
  button: number
  canTap: boolean
}

// 点击、平移和双指操作共享触点记录，捏合结束后不会误发移动指令。
export class OverworldCamera {
  readonly camera: THREE.PerspectiveCamera
  onTap: ((clientX: number, clientY: number) => void) | null
  focusX = 0
  focusZ = 0
  yaw = 0
  distance = 46
  private targetDistance = 46
  private targetYaw = 0
  private readonly pitch = THREE.MathUtils.degToRad(54)
  private readonly pointers = new Map<number, MapPointer>()
  private readonly keys = new Set<string>()
  private readonly lookTarget = new THREE.Vector3()
  private readonly pointerNdc = new THREE.Vector2()
  private readonly raycaster = new THREE.Raycaster()
  private readonly rayPoint = new THREE.Vector3()
  private pinchDistance = 0
  private pinchAngle = 0
  private width = 1
  private height = 1
  private inputEnabled = true
  private disposed = false
  private readonly originalTouchAction: string

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly chunkManager: ChunkManager,
    onTap: ((clientX: number, clientY: number) => void) | null = null,
  ) {
    this.onTap = onTap
    this.camera = new THREE.PerspectiveCamera(48, 1, 0.1, 1600)
    this.originalTouchAction = canvas.style.touchAction
    canvas.style.touchAction = 'none'
    const rect = canvas.getBoundingClientRect()
    this.resize(rect.width || canvas.clientWidth || 1, rect.height || canvas.clientHeight || 1)
    const bounds = chunkManager.getWorldBounds()
    this.centerOn((bounds.minX + bounds.maxX) / 2, (bounds.minZ + bounds.maxZ) / 2)
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('lostpointercapture', this.onPointerCancel)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    canvas.addEventListener('contextmenu', this.onContextMenu)
    window.addEventListener('pointermove', this.onPointerMove, { passive: false })
    window.addEventListener('pointerup', this.onPointerUp)
    window.addEventListener('pointercancel', this.onPointerCancel)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.resetInput)
    document.addEventListener('visibilitychange', this.onVisibilityChange)
  }

  get enabled(): boolean { return this.inputEnabled }
  set enabled(value: boolean) {
    this.inputEnabled = value
    if (!value) this.resetInput()
  }

  // 焦点始终读取当前地图边界，读档换图后同样有效。
  centerOn(x: number, z: number): void {
    const bounds = this.chunkManager.getWorldBounds()
    this.focusX = THREE.MathUtils.clamp(Number.isFinite(x) ? x : bounds.minX, bounds.minX, bounds.maxX)
    this.focusZ = THREE.MathUtils.clamp(Number.isFinite(z) ? z : bounds.minZ, bounds.minZ, bounds.maxZ)
    this.update(0)
  }

  rotateBy(deltaYaw: number): void {
    if (Number.isFinite(deltaYaw)) this.targetYaw += deltaYaw
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    this.camera.aspect = this.width / this.height
    this.camera.updateProjectionMatrix()
  }

  // 沿高度场步进并二分首个交点，避免用水平面射线导致山坡落点偏移。
  raycastGround(clientX: number, clientY: number, target: THREE.Vector3): boolean {
    const rect = this.canvas.getBoundingClientRect()
    this.pointerNdc.set(
      ((clientX - rect.left) / Math.max(1, rect.width || this.width)) * 2 - 1,
      1 - ((clientY - rect.top) / Math.max(1, rect.height || this.height)) * 2,
    )
    this.raycaster.setFromCamera(this.pointerNdc, this.camera)
    const ray = this.raycaster.ray
    if (ray.direction.y >= -0.00001) return false
    const maxDistance = Math.min(this.camera.far, (ray.origin.y + 1) / -ray.direction.y)
    let previous = 0
    for (let distance = 0; distance <= maxDistance + 1; distance += 1) {
      ray.at(Math.min(distance, maxDistance), this.rayPoint)
      if (this.rayPoint.y > getWorldHeight(this.rayPoint.x, this.rayPoint.z)) {
        previous = distance
        continue
      }
      let low = previous
      let high = Math.min(distance, maxDistance)
      for (let iteration = 0; iteration < 12; iteration += 1) {
        const middle = (low + high) / 2
        ray.at(middle, this.rayPoint)
        if (this.rayPoint.y > getWorldHeight(this.rayPoint.x, this.rayPoint.z)) low = middle
        else high = middle
      }
      ray.at(high, target)
      const bounds = this.chunkManager.getWorldBounds()
      if (target.x < bounds.minX || target.x > bounds.maxX || target.z < bounds.minZ || target.z > bounds.maxZ) return false
      target.y = getWorldHeight(target.x, target.z)
      return true
    }
    return false
  }

  // 所有向量均为成员缓存；暂停世界时仍允许平滑观察地图。
  update(dt: number): void {
    const elapsed = Number.isFinite(dt) ? Math.max(0, dt) : 0
    const smooth = 1 - Math.exp(-elapsed * 14)
    this.distance += (this.targetDistance - this.distance) * smooth
    this.yaw += (this.targetYaw - this.yaw) * smooth
    if (this.inputEnabled) {
      let right = Number(this.keys.has('KeyD') || this.keys.has('ArrowRight')) - Number(this.keys.has('KeyA') || this.keys.has('ArrowLeft'))
      let forward = Number(this.keys.has('KeyW') || this.keys.has('ArrowUp')) - Number(this.keys.has('KeyS') || this.keys.has('ArrowDown'))
      const length = Math.hypot(right, forward)
      if (length > 1) { right /= length; forward /= length }
      const speed = elapsed * this.distance * 0.6
      this.focusX += (Math.cos(this.yaw) * right - Math.sin(this.yaw) * forward) * speed
      this.focusZ += (-Math.sin(this.yaw) * right - Math.cos(this.yaw) * forward) * speed
    }
    const bounds = this.chunkManager.getWorldBounds()
    this.focusX = THREE.MathUtils.clamp(this.focusX, bounds.minX, bounds.maxX)
    this.focusZ = THREE.MathUtils.clamp(this.focusZ, bounds.minZ, bounds.maxZ)
    this.lookTarget.set(this.focusX, getWorldHeight(this.focusX, this.focusZ), this.focusZ)
    const horizontal = Math.cos(this.pitch) * this.distance
    this.camera.position.set(
      this.focusX + Math.sin(this.yaw) * horizontal,
      this.lookTarget.y + Math.sin(this.pitch) * this.distance,
      this.focusZ + Math.cos(this.yaw) * horizontal,
    )
    this.camera.lookAt(this.lookTarget)
    this.camera.updateMatrixWorld()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.resetInput()
    this.canvas.style.touchAction = this.originalTouchAction
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('lostpointercapture', this.onPointerCancel)
    this.canvas.removeEventListener('wheel', this.onWheel)
    this.canvas.removeEventListener('contextmenu', this.onContextMenu)
    window.removeEventListener('pointermove', this.onPointerMove)
    window.removeEventListener('pointerup', this.onPointerUp)
    window.removeEventListener('pointercancel', this.onPointerCancel)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.resetInput)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
    this.onTap = null
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.inputEnabled || (event.button !== 0 && event.button !== 2)) return
    event.preventDefault()
    this.pointers.set(event.pointerId, {
      x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY,
      downAt: event.timeStamp, travel: 0, button: event.button, canTap: event.button === 0,
    })
    if (this.pointers.size > 1) {
      for (const pointer of this.pointers.values()) pointer.canTap = false
      this.updatePinchBaseline()
    }
    try { this.canvas.setPointerCapture(event.pointerId) } catch { /* 合成事件或已取消的触点无需捕获。 */ }
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    const pointer = this.pointers.get(event.pointerId)
    if (!pointer || !this.inputEnabled) return
    event.preventDefault()
    const dx = event.clientX - pointer.x
    const dy = event.clientY - pointer.y
    pointer.travel += Math.hypot(dx, dy)
    pointer.x = event.clientX
    pointer.y = event.clientY
    if (this.pointers.size >= 2) {
      const iterator = this.pointers.values()
      const first = iterator.next().value!
      const second = iterator.next().value!
      const gap = Math.hypot(second.x - first.x, second.y - first.y)
      const angle = Math.atan2(second.y - first.y, second.x - first.x)
      if (this.pinchDistance > 1 && gap > 1) {
        this.targetDistance = THREE.MathUtils.clamp(this.targetDistance * this.pinchDistance / gap, 18, 90)
        const delta = angle - this.pinchAngle
        this.rotateBy(-Math.atan2(Math.sin(delta), Math.cos(delta)))
      }
      this.pinchDistance = gap
      this.pinchAngle = angle
      return
    }
    if (pointer.button === 2) { this.rotateBy(-dx * 0.006); pointer.canTap = false; return }
    if (pointer.travel < 10 && pointer.canTap) return
    // 首次越过阈值才进入拖动状态，并吞掉原有点击资格。
    pointer.canTap = false
    const scale = 2 * this.distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / this.height
    const depth = dy / Math.sin(this.pitch)
    this.focusX -= (Math.cos(this.yaw) * dx + Math.sin(this.yaw) * depth) * scale
    this.focusZ -= (-Math.sin(this.yaw) * dx + Math.cos(this.yaw) * depth) * scale
    this.update(0)
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    const pointer = this.pointers.get(event.pointerId)
    if (!pointer) return
    pointer.travel += Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y)
    const tap = this.inputEnabled && pointer.canTap && this.pointers.size === 1
      && pointer.travel < 10 && event.timeStamp - pointer.downAt >= 0 && event.timeStamp - pointer.downAt < 250
    this.pointers.delete(event.pointerId)
    if (this.canvas.hasPointerCapture?.(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId)
    this.updatePinchBaseline()
    if (tap) this.onTap?.(event.clientX, event.clientY)
  }

  private readonly onPointerCancel = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId)
    this.updatePinchBaseline()
  }

  private updatePinchBaseline(): void {
    this.pinchDistance = 0
    if (this.pointers.size < 2) return
    const iterator = this.pointers.values()
    const first = iterator.next().value!
    const second = iterator.next().value!
    this.pinchDistance = Math.hypot(second.x - first.x, second.y - first.y)
    this.pinchAngle = Math.atan2(second.y - first.y, second.x - first.x)
  }

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.inputEnabled) return
    event.preventDefault()
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1)
    this.targetDistance = THREE.MathUtils.clamp(this.targetDistance * Math.exp(pixels * 0.0015), 18, 90)
  }

  private readonly onContextMenu = (event: Event): void => { event.preventDefault() }
  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.inputEnabled || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input, textarea, select, button'))) return
    if (!/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(event.code)) return
    event.preventDefault()
    this.keys.add(event.code)
  }
  private readonly onKeyUp = (event: KeyboardEvent): void => { this.keys.delete(event.code) }
  private readonly onVisibilityChange = (): void => { if (document.hidden) this.resetInput() }
  private readonly resetInput = (): void => {
    for (const id of this.pointers.keys()) {
      if (this.canvas.hasPointerCapture?.(id)) this.canvas.releasePointerCapture(id)
    }
    this.pointers.clear()
    this.keys.clear()
    this.pinchDistance = 0
  }
}
