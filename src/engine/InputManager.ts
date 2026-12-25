import type { JoystickMode } from '../types/game'
import type { AttackDirection, WeaponSlotIndex } from '../battle/CombatTypes'
export type { AttackDirection } from '../battle/CombatTypes'

// 所有输入源共用动作边沿；各触点的归属始终由 pointerId 决定。
export type InputAction = 'light' | 'heavy' | 'block' | 'dodge' | 'rage' | 'weapon' | 'mount' | 'overview'
export const INPUT_ACTIONS: readonly InputAction[] = ['light', 'heavy', 'block', 'dodge', 'rage', 'weapon', 'mount', 'overview']
type ActionFlags = Record<InputAction, boolean>
export interface InputSnapshot {
  moveX: number
  moveY: number
  lookX: number
  lookY: number
  zoom: number
  held: ActionFlags
  pressed: ActionFlags
  released: ActionFlags
  blockPressedAt: number
  // 可选字段兼容原有输入回放，方向在本次动作持续期间保留。
  attackDir?: AttackDirection
  blockDir?: AttackDirection
  weaponSlot?: WeaponSlotIndex
}
export interface JoystickVisual {
  baseX: number
  baseY: number
  offsetX: number
  offsetY: number
  active: boolean
}

// 创建固定字段，帧循环只修改数值，不分配动作快照。
function actionFlags(): ActionFlags {
  return { light: false, heavy: false, block: false, dodge: false, rage: false, weapon: false, mount: false, overview: false }
}

export class InputManager {
  enabled = true
  cameraSensitivity = 1
  joystickMode: JoystickMode = 'fixed'
  joystickPointerId: number | null = null
  cameraDragPointerId: number | null = null
  readonly state: InputSnapshot = {
    moveX: 0, moveY: 0, lookX: 0, lookY: 0, zoom: 0,
    held: actionFlags(), pressed: actionFlags(), released: actionFlags(), blockPressedAt: -Infinity,
  }
  private readonly visual: JoystickVisual = { baseX: 112, baseY: 0, offsetX: 0, offsetY: 0, active: false }
  private readonly keys = new Set<string>()
  private readonly pointers = new Map<InputAction, Set<number>>()
  private readonly starts = new Map<number, { x: number; y: number }>()
  private readonly cleanups: Array<() => void> = []
  private joystickZone: HTMLElement | null = null
  private lastX = 0
  private lastY = 0
  private stickX = 0
  private stickY = 0
  private readonly radius = 52
  private disposed = false
  private readonly keyActions: Record<string, InputAction> = {
    Space: 'block', ShiftLeft: 'dodge', ShiftRight: 'dodge', KeyQ: 'rage',
    KeyR: 'weapon', KeyE: 'mount', KeyF: 'mount', Tab: 'overview',
  }

  constructor(canvas: HTMLCanvasElement) {
    for (const action of INPUT_ACTIONS) this.pointers.set(action, new Set())
    this.listen(window, 'keydown', this.onKeyDown)
    this.listen(window, 'keyup', this.onKeyUp)
    // HUD 只传 pointerId，捕获阶段先记住按钮按下坐标，支持按住后滑动变招。
    this.listen(window, 'pointerdown', (event) => {
      const e = event as PointerEvent
      if (this.enabled) this.starts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }, { capture: true })
    this.listen(window, 'pointermove', this.onPointerMove)
    this.listen(window, 'pointerup', this.onPointerUp)
    this.listen(window, 'pointercancel', this.onPointerCancel)
    this.listen(window, 'blur', this.resetTransientInputs)
    this.listen(window, 'resize', this.updateFixedBase)
    this.listen(document, 'visibilitychange', this.onVisibility)
    this.listen(window, 'contextmenu', this.onContextMenu)
    this.listen(canvas, 'pointerdown', this.onCanvasDown)
    this.listen(canvas, 'wheel', this.onWheel, { passive: false })
    this.listen(canvas, 'contextmenu', this.onContextMenu)
    this.updateFixedBase()
  }

  // 视觉数据仅供界面读取；摇杆底盘使用视口像素，与触点坐标一致。
  get joystickVisual(): Readonly<JoystickVisual> {
    return this.visual
  }

  bindJoystickZone(element: HTMLElement): () => void {
    this.joystickZone = element
    this.updateFixedBase()
    return this.listen(element, 'pointerdown', this.onJoystickDown)
  }

  bindCameraZone(element: HTMLElement): () => void {
    return this.listen(element, 'pointerdown', this.onCameraDown)
  }

  // 方向盘和数字键共用帧快照，不扩展旧 HUD 穷举的动作集合。
  setAttackDirection(dir: AttackDirection): void { this.state.attackDir = dir }
  setBlockDirection(dir: AttackDirection): void { this.state.blockDir = dir }
  selectWeaponSlot(slotIndex: WeaponSlotIndex): void { if (this.enabled) this.state.weaponSlot = slotIndex }

  setButtonPressed(action: InputAction, pressed: boolean, pointerId: number): void {
    if (!this.enabled && pressed) return
    const pointers = this.pointers.get(action)!
    if (pressed) pointers.add(pointerId)
    else pointers.delete(pointerId)
    this.refreshAction(action)
  }

  // 合并键盘与摇杆后归一化，防止斜向移动加速。
  sample(): Readonly<InputSnapshot> {
    let x = this.stickX + Number(this.keys.has('KeyD')) - Number(this.keys.has('KeyA'))
    let y = this.stickY + Number(this.keys.has('KeyW')) - Number(this.keys.has('KeyS'))
    const length = Math.hypot(x, y)
    if (length > 1) { x /= length; y /= length }
    this.state.moveX = this.enabled ? x : 0
    this.state.moveY = this.enabled ? y : 0
    return this.state
  }

  endFrame(): void {
    if (this.state.released.light || this.state.released.heavy) this.state.attackDir = undefined
    if (this.state.released.block) this.state.blockDir = undefined
    this.state.weaponSlot = undefined
    for (const action of INPUT_ACTIONS) {
      this.state.pressed[action] = false
      this.state.released[action] = false
    }
    this.state.lookX = 0
    this.state.lookY = 0
    this.state.zoom = 0
  }

  // 暂停、失焦和弹窗统一清空，不产生误射箭的松手边沿。
  readonly resetTransientInputs = (): void => {
    this.keys.clear()
    this.starts.clear()
    this.state.weaponSlot = this.state.attackDir = this.state.blockDir = undefined
    for (const action of INPUT_ACTIONS) {
      this.pointers.get(action)!.clear()
      this.state.held[action] = false
      this.state.pressed[action] = false
      this.state.released[action] = false
    }
    this.joystickPointerId = null
    this.cameraDragPointerId = null
    this.stickX = this.stickY = 0
    this.state.moveX = this.state.moveY = this.state.lookX = this.state.lookY = this.state.zoom = 0
    this.state.blockPressedAt = -Infinity
    this.visual.active = false
    this.visual.offsetX = this.visual.offsetY = 0
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.resetTransientInputs()
    for (const cleanup of this.cleanups) cleanup()
    this.cleanups.length = 0
    this.joystickZone = null
  }

  private listen(target: EventTarget, name: string, handler: EventListenerOrEventListenerObject, options?: AddEventListenerOptions): () => void {
    target.addEventListener(name, handler, options)
    const cleanup = () => target.removeEventListener(name, handler, options)
    this.cleanups.push(cleanup)
    return cleanup
  }

  private refreshAction(action: InputAction): void {
    let held = this.pointers.get(action)!.size > 0
    for (const key of this.keys) if (this.keyActions[key] === action) held = true
    if (held === this.state.held[action]) return
    this.state.held[action] = held
    this.state.pressed[action] ||= held
    this.state.released[action] ||= !held
    if (action === 'block' && held) this.state.blockPressedAt = performance.now() / 1000
  }

  private readonly onKeyDown = (event: Event): void => {
    const e = event as KeyboardEvent
    if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLElement && e.target.matches('input, textarea, select, [contenteditable="true"]'))) return
    if (/^Digit[1-4]$/.test(e.code)) {
      e.preventDefault()
      if (!e.repeat) this.selectWeaponSlot((Number(e.code.slice(-1)) - 1) as WeaponSlotIndex)
      return
    }
    if (!this.keyActions[e.code] && !['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) return
    e.preventDefault()
    if (e.repeat) return
    this.keys.add(e.code)
    const action = this.keyActions[e.code]
    if (action) this.refreshAction(action)
  }

  private readonly onKeyUp = (event: Event): void => {
    const e = event as KeyboardEvent
    this.keys.delete(e.code)
    const action = this.keyActions[e.code]
    if (action) { e.preventDefault(); this.refreshAction(action) }
  }

  private readonly updateFixedBase = (): void => {
    if (this.visual.active) return
    const bounds = this.joystickZone?.getBoundingClientRect()
    this.visual.baseX = (bounds?.left ?? 0) + Math.min(112, (bounds?.width ?? window.innerWidth / 2) * 0.35)
    this.visual.baseY = (bounds?.bottom ?? window.innerHeight) - Math.min(100, window.innerHeight * 0.24)
  }

  private readonly onJoystickDown = (event: Event): void => {
    const e = event as PointerEvent
    if (!this.enabled) return
    if (e.pointerType === 'mouse') { this.onCanvasDown(event); return }
    if (this.joystickPointerId !== null) return
    e.preventDefault()
    this.updateFixedBase()
    this.joystickPointerId = e.pointerId
    if (this.joystickMode === 'floating') { this.visual.baseX = e.clientX; this.visual.baseY = e.clientY }
    this.visual.active = true
    this.updateStick(e.clientX, e.clientY)
    try {
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    } catch {
      // 触点可能已被浏览器取消，继续依赖 window 上的释放事件。
    }
  }

  private readonly onCameraDown = (event: Event): void => {
    const e = event as PointerEvent
    if (!this.enabled || this.cameraDragPointerId !== null || e.pointerId === this.joystickPointerId) return
    if (e.pointerType === 'mouse') { this.onCanvasDown(event); return }
    e.preventDefault()
    this.cameraDragPointerId = e.pointerId
    this.lastX = e.clientX
    this.lastY = e.clientY
    try {
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    } catch {
      // 捕获失败不影响全局触点跟踪与抬手清理。
    }
  }

  private readonly onCanvasDown = (event: Event): void => {
    const e = event as PointerEvent
    if (!this.enabled || e.pointerType !== 'mouse') return
    e.preventDefault()
    if (e.button === 0) this.setButtonPressed('light', true, e.pointerId)
    if (e.button === 2) this.setButtonPressed('heavy', true, e.pointerId)
    if (this.cameraDragPointerId === null) {
      this.cameraDragPointerId = e.pointerId
      this.lastX = e.clientX
      this.lastY = e.clientY
    }
  }

  private updateStick(x: number, y: number): void {
    const dx = x - this.visual.baseX
    const dy = y - this.visual.baseY
    const scale = Math.min(1, this.radius / Math.max(1, Math.hypot(dx, dy)))
    this.visual.offsetX = dx * scale
    this.visual.offsetY = dy * scale
    this.stickX = this.visual.offsetX / this.radius
    this.stickY = -this.visual.offsetY / this.radius
  }

  private readonly onPointerMove = (event: Event): void => {
    const e = event as PointerEvent
    if (!this.enabled) return
    const start = this.starts.get(e.pointerId)
    if (start) {
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y
      // 小幅抖动不算转向，多指同时移动时只改变所属按钮的方向。
      if (Math.max(Math.abs(dx), Math.abs(dy)) >= 9) {
        const dir = Math.abs(dx) > Math.abs(dy) ? dx > 0 ? 'right' : 'left' : dy > 0 ? 'down' : 'up'
        if (this.pointers.get('block')!.has(e.pointerId)) this.setBlockDirection(dir)
        if (this.pointers.get('light')!.has(e.pointerId) || this.pointers.get('heavy')!.has(e.pointerId)) this.setAttackDirection(dir)
      }
    }
    if (e.pointerId === this.joystickPointerId) this.updateStick(e.clientX, e.clientY)
    if (e.pointerId === this.cameraDragPointerId) {
      this.state.lookX += (e.clientX - this.lastX) * this.cameraSensitivity
      this.state.lookY += (e.clientY - this.lastY) * this.cameraSensitivity
      this.lastX = e.clientX
      this.lastY = e.clientY
    }
  }

  private releasePointer(e: PointerEvent, cancelled: boolean): void {
    if (cancelled || e.buttons === 0) this.starts.delete(e.pointerId)
    if (e.pointerId === this.joystickPointerId) {
      this.joystickPointerId = null
      this.visual.active = false
      this.stickX = this.stickY = this.visual.offsetX = this.visual.offsetY = 0
    }
    if (e.pointerId === this.cameraDragPointerId && (e.buttons === 0 || cancelled)) this.cameraDragPointerId = null
    for (const action of INPUT_ACTIONS) {
      if (!cancelled && e.pointerType === 'mouse' && e.buttons !== 0 && ((action === 'light' && e.button !== 0) || (action === 'heavy' && e.button !== 2))) continue
      this.setButtonPressed(action, false, e.pointerId)
    }
  }

  private readonly onPointerUp = (event: Event): void => this.releasePointer(event as PointerEvent, false)
  private readonly onPointerCancel = (event: Event): void => this.releasePointer(event as PointerEvent, true)
  private readonly onVisibility = (): void => { if (document.hidden) this.resetTransientInputs() }
  private readonly onContextMenu = (event: Event): void => event.preventDefault()
  private readonly onWheel = (event: Event): void => {
    if (!this.enabled) return
    event.preventDefault()
    this.state.zoom += (event as WheelEvent).deltaY * 0.012
  }
}
