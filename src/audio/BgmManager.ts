export type BgmScene = 'main_menu' | 'overworld' | 'battle' | 'siege_boss'

const TRACK_PATHS: Record<BgmScene, string> = {
  main_menu: '/audio/bgm_main_menu.mp3',
  overworld: '/audio/bgm_overworld.mp3',
  battle: '/audio/bgm_battle.mp3',
  siege_boss: '/audio/bgm_siege_boss.mp3',
}

const FADE_DURATION = 800
const MANIFEST_PATH = '/audio/tracks.json'

export class BgmManager {
  private currentAudio: HTMLAudioElement | null = null
  private fadingAudio: HTMLAudioElement | null = null
  private currentScene: BgmScene | null = null
  private volume = 0.7
  private muted = false
  private unlocked = false
  private hidden = false
  private fadeFrame = 0
  private requestId = 0
  private manifestPromise: Promise<Set<BgmScene>> | null = null
  private readonly unlockHandler = () => { void this.unlock() }
  private readonly visibilityHandler = () => this.handleVisibilityChange()

  constructor() {
    if (typeof window === 'undefined') return
    window.addEventListener('pointerdown', this.unlockHandler, { once: true, capture: true })
    window.addEventListener('keydown', this.unlockHandler, { once: true, capture: true })
    document.addEventListener('visibilitychange', this.visibilityHandler)
  }

  // 场景切换仅播放本地音轨，资源缺失时淡出到静音。
  setScene(scene: BgmScene): void {
    if (this.currentScene === scene) return
    this.currentScene = scene
    const requestId = ++this.requestId
    void this.loadScene(scene, requestId)
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0.7))
    if (this.currentAudio && !this.fadeFrame) {
      this.currentAudio.volume = this.getTargetVolume()
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    if (this.currentAudio && !this.fadeFrame) {
      this.currentAudio.volume = this.getTargetVolume()
    }
  }

  dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.unlockHandler, true)
      window.removeEventListener('keydown', this.unlockHandler, true)
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler)
    }
    if (this.fadeFrame) window.cancelAnimationFrame(this.fadeFrame)
    this.fadingAudio?.pause()
    this.fadingAudio = null
    this.requestId += 1
    this.currentAudio?.pause()
    this.currentAudio = null
  }

  private async loadScene(scene: BgmScene, requestId: number): Promise<void> {
    const availableTracks = await this.getAvailableTracks()
    if (requestId !== this.requestId) return
    if (!availableTracks.has(scene)) {
      this.fadeToSilence()
      return
    }

    const nextAudio = new Audio(TRACK_PATHS[scene])
    nextAudio.loop = true
    nextAudio.preload = 'auto'
    nextAudio.volume = 0
    if (this.unlocked && !this.hidden) {
      try {
        await nextAudio.play()
      } catch {
        // 浏览器拒绝自动播放时，保留音轨并等待用户下一次操作。
      }
    }
    if (requestId !== this.requestId) {
      nextAudio.pause()
      return
    }
    this.fadeTo(nextAudio)
  }

  // 只播放清单登记的音轨，不请求缺失的 MP3 路径。
  private getAvailableTracks(): Promise<Set<BgmScene>> {
    if (this.manifestPromise) return this.manifestPromise
    this.manifestPromise = fetch(MANIFEST_PATH)
      .then(async (response) => {
        if (!response.ok) return new Set<BgmScene>()
        const manifest = await response.json() as { tracks?: unknown }
        if (!Array.isArray(manifest.tracks)) return new Set<BgmScene>()
        return new Set(manifest.tracks.filter((track): track is BgmScene => track in TRACK_PATHS))
      })
      .catch(() => new Set<BgmScene>())
    return this.manifestPromise
  }

  private fadeTo(nextAudio: HTMLAudioElement): void {
    const previousAudio = this.currentAudio
    this.cancelFade()
    this.currentAudio = nextAudio
    this.fadeFrame = 0
    this.animateFade(previousAudio, nextAudio, performance.now())
  }

  private fadeToSilence(): void {
    const previousAudio = this.currentAudio
    if (!previousAudio) return
    this.cancelFade()
    this.currentAudio = null
    this.fadeFrame = 0
    this.animateFade(previousAudio, null, performance.now())
  }

  private animateFade(
    previousAudio: HTMLAudioElement | null,
    nextAudio: HTMLAudioElement | null,
    startedAt: number,
  ): void {
    this.fadingAudio = previousAudio
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / FADE_DURATION)
      const targetVolume = this.getTargetVolume()
      if (previousAudio) previousAudio.volume = targetVolume * (1 - progress)
      if (nextAudio) nextAudio.volume = targetVolume * progress
      if (progress < 1) {
        this.fadeFrame = window.requestAnimationFrame(tick)
        return
      }
      previousAudio?.pause()
      this.fadingAudio = null
      this.fadeFrame = 0
    }
    this.fadeFrame = window.requestAnimationFrame(tick)
  }

  private async unlock(): Promise<void> {
    this.unlocked = true
    if (!this.currentAudio || this.hidden) return
    try {
      await this.currentAudio.play()
    } catch {
      // 静音或缺少音轨时无需额外处理。
    }
  }

  // 切后台时暂停播放，回到前台后恢复当前音轨。
  private handleVisibilityChange(): void {
    this.hidden = document.hidden
    if (this.hidden) {
      this.currentAudio?.pause()
      this.fadingAudio?.pause()
    } else if (this.unlocked && this.currentAudio) {
      void this.currentAudio.play().catch(() => undefined)
    }
  }

  private getTargetVolume(): number {
    return this.muted ? 0 : this.volume
  }

  private cancelFade(): void {
    if (this.fadeFrame) window.cancelAnimationFrame(this.fadeFrame)
    this.fadeFrame = 0
    this.fadingAudio?.pause()
    this.fadingAudio = null
  }
}

export const bgmManager = new BgmManager()
