import * as THREE from 'three'
import type { BattleDebugStats } from '../types/battle'

type FrameHook = (dt: number) => void
type RenderHook = () => void
type OrientationHook = (isPortrait: boolean) => void
type ResizeHook = (width: number, height: number) => void

// 统一拥有 WebGLRenderer、帧循环、暂停状态和浏览器资源。
export class RendererManager {
  readonly renderer: THREE.WebGLRenderer
  readonly stats: BattleDebugStats = {
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    lod0: 0,
    lod1: 0,
    lod2: 0,
    culled: 0,
    activeChunks: 0,
  }

  onUpdate: FrameHook | null = null
  onRender: RenderHook | null = null
  onAutoPause: (() => void) | null = null
  onFirstUserGesture: (() => void) | null = null
  onOrientationChange: OrientationHook | null = null
  onResize: ResizeHook | null = null

  private frameId: number | null = null
  private lastFrameAt = 0
  private fpsFrameCount = 0
  private fpsWindowAt = 0
  private dprMultiplier: number
  private active = false
  private manuallyPaused = false
  private autoPaused = false
  private portrait = false
  private firstGestureHandled = false
  private wakeLockSentinel: WakeLockSentinel | null = null
  private disposed = false

  private readonly resizeListener = () => this.resize()
  private readonly orientationListener = () => this.checkOrientation()
  private readonly visibilityListener = () => {
    if (document.hidden) this.pauseForBackground()
  }
  private readonly blurListener = () => this.pauseForBackground()
  private readonly gestureListener = () => {
    if (this.firstGestureHandled) return
    this.firstGestureHandled = true
    this.onFirstUserGesture?.()
    void this.requestWakeLock()
  }

  constructor(canvas: HTMLCanvasElement, dprMultiplier: number) {
    this.dprMultiplier = dprMultiplier
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    })
    // Include the shadow pass in the same per-frame statistics snapshot.
    this.renderer.info.autoReset = false
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.12
    this.renderer.setClearColor('#CBE8FA', 1)

    window.addEventListener('resize', this.resizeListener, { passive: true })
    window.addEventListener('orientationchange', this.orientationListener, { passive: true })
    window.addEventListener('blur', this.blurListener)
    window.addEventListener('pointerdown', this.gestureListener, { once: true, capture: true })
    document.addEventListener('visibilitychange', this.visibilityListener)
    this.resize()
    this.checkOrientation()
  }

  get isPortrait(): boolean {
    return this.portrait
  }

  get isPaused(): boolean {
    return this.manuallyPaused || this.autoPaused
  }

  // 设置画质档位对应的像素比上限并同步画布尺寸。
  setDprMultiplier(value: number): void {
    this.dprMultiplier = value
    this.resize()
  }

  // 低画质完全关闭阴影，其余档位统一使用柔和边缘采样。
  setShadowQuality(quality: 'low' | 'medium' | 'high'): void {
    this.renderer.shadowMap.enabled = quality !== 'low'
    this.renderer.shadowMap.type = THREE.PCFShadowMap
  }

  start(): void {
    if (this.disposed) return
    this.active = true
    this.manuallyPaused = false
    this.checkOrientation()
    this.resumeFrameLoop()
  }

  pause(): void {
    this.manuallyPaused = true
    this.stopFrameLoop()
  }

  resume(): void {
    if (this.disposed) return
    this.active = true
    this.manuallyPaused = false
    this.autoPaused = false
    this.checkOrientation()
    this.resumeFrameLoop()
  }

  // 全屏请求由用户点击触发，平台不支持时保持静默。
  async toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else {
        await document.documentElement.requestFullscreen()
      }
    } catch {
      // 浏览器可能拒绝全屏请求，游戏仍可继续运行。
    }
  }

  // Wake Lock 仅在支持且权限允许时启用。
  async requestWakeLock(): Promise<void> {
    try {
      if (!navigator.wakeLock || document.hidden) return
      this.wakeLockSentinel = await navigator.wakeLock.request('screen')
    } catch {
      // 不支持或请求失败时由系统正常管理屏幕休眠。
    }
  }

  getStats(): BattleDebugStats {
    return { ...this.stats }
  }

  // 解绑监听器并释放 WebGL 与 Wake Lock 资源。
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.active = false
    this.stopFrameLoop()
    window.removeEventListener('resize', this.resizeListener)
    window.removeEventListener('orientationchange', this.orientationListener)
    window.removeEventListener('blur', this.blurListener)
    window.removeEventListener('pointerdown', this.gestureListener, true)
    document.removeEventListener('visibilitychange', this.visibilityListener)
    void this.wakeLockSentinel?.release().catch(() => undefined)
    this.wakeLockSentinel = null
    this.renderer.dispose()
  }

  private resize(): void {
    const pixelRatio = Math.min(window.devicePixelRatio || 1, this.dprMultiplier)
    this.renderer.setPixelRatio(pixelRatio)
    this.renderer.setSize(window.innerWidth, window.innerHeight, false)
    this.onResize?.(window.innerWidth, window.innerHeight)
    // 部分浏览器只发送 resize，不发送 orientationchange。
    this.checkOrientation()
  }

  private checkOrientation(): void {
    const nextPortrait = window.innerHeight > window.innerWidth
    if (nextPortrait !== this.portrait) {
      this.portrait = nextPortrait
      this.onOrientationChange?.(nextPortrait)
    }
    if (this.portrait) {
      this.stopFrameLoop()
    } else {
      this.resumeFrameLoop()
    }
  }

  private pauseForBackground(): void {
    if (!this.active || this.manuallyPaused || this.autoPaused) return
    this.autoPaused = true
    this.stopFrameLoop()
    this.onAutoPause?.()
  }

  private resumeFrameLoop(): void {
    if (
      this.disposed
      || !this.active
      || this.portrait
      || this.manuallyPaused
      || this.autoPaused
      || this.frameId !== null
    ) {
      return
    }
    this.lastFrameAt = performance.now()
    this.fpsWindowAt = this.lastFrameAt
    this.frameId = requestAnimationFrame(this.frame)
  }

  private stopFrameLoop(): void {
    if (this.frameId !== null) cancelAnimationFrame(this.frameId)
    this.frameId = null
  }

  private readonly frame = (now: number): void => {
    this.frameId = null
    if (!this.active || this.portrait || this.manuallyPaused || this.autoPaused || this.disposed) return

    // 用 50 毫秒上限避免切后台恢复后出现过大的模拟步长。
    const dt = Math.min(Math.max((now - this.lastFrameAt) / 1000, 0), 0.05)
    this.lastFrameAt = now
    this.onUpdate?.(dt)
    this.renderer.info.reset()
    this.onRender?.()
    this.stats.drawCalls = this.renderer.info.render.calls
    this.stats.triangles = this.renderer.info.render.triangles

    this.fpsFrameCount += 1
    if (now - this.fpsWindowAt >= 1000) {
      this.stats.fps = Math.round((this.fpsFrameCount * 1000) / (now - this.fpsWindowAt))
      this.fpsFrameCount = 0
      this.fpsWindowAt = now
    }
    this.frameId = requestAnimationFrame(this.frame)
  }
}
