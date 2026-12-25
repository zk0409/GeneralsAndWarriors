export type BgmScene = 'main_menu' | 'overworld' | 'battle' | 'siege' | 'siege_boss'
type Scene = Exclude<BgmScene, 'siege_boss'>

const FADE_DURATION = 800
const MANIFEST_PATH = '/audio/tracks.json'
const SCENES: readonly BgmScene[] = ['main_menu', 'overworld', 'battle', 'siege', 'siege_boss']

// 每条本地音轨持有自己的淡入淡出增益；主增益只负责全局音量。
interface BgmVoice {
  audio: HTMLAudioElement
  source?: MediaElementAudioSourceNode
  gain?: GainNode
  level: number
}

export class BgmManager {
  private current: BgmVoice | null = null
  private fading: BgmVoice | null = null
  private pending: BgmVoice | null = null
  private currentScene: Scene | null = null
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private volume = 0.7
  private muted = false
  private unlocked = false
  private hidden = false
  private disposed = false
  private fadeFrame = 0
  private fadeTick: FrameRequestCallback | null = null
  private lastFadeAt = 0
  private requestId = 0
  private manifestPromise: Promise<Set<BgmScene>> | null = null
  private readonly unlockHandler = () => { void this.unlock() }
  private readonly visibilityHandler = () => this.handleVisibilityChange()

  constructor() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    this.hidden = document.hidden
    window.addEventListener('pointerdown', this.unlockHandler, true)
    window.addEventListener('keydown', this.unlockHandler, true)
    document.addEventListener('visibilitychange', this.visibilityHandler)
  }

  // 攻城旧场景名与新场景共用播放状态，不重复启动同一音轨。
  setScene(scene: BgmScene): void {
    const canonical = scene === 'siege_boss' ? 'siege' : scene
    if (this.disposed || this.currentScene === canonical) return
    this.release(this.pending)
    this.pending = null
    this.currentScene = canonical
    void this.loadScene(canonical, ++this.requestId)
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0.7))
    this.applyVolume()
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    this.applyVolume()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.requestId++
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.unlockHandler, true)
      window.removeEventListener('keydown', this.unlockHandler, true)
      if (this.fadeFrame) window.cancelAnimationFrame(this.fadeFrame)
    }
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.visibilityHandler)
    this.release(this.current)
    this.release(this.fading)
    this.release(this.pending)
    this.current = this.fading = this.pending = null
    this.fadeTick = null
    this.fadeFrame = 0
    this.master?.disconnect()
    if (this.context) void this.context.close().catch(() => undefined)
    this.context = this.master = null
  }

  // 仅请求清单内声明的本地 MP3；兼容历史 siege_boss 文件名。
  private async loadScene(scene: Scene, requestId: number): Promise<void> {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return
    this.manifestPromise ??= fetch(MANIFEST_PATH)
      .then(async (response) => {
        if (!response.ok) return new Set<BgmScene>()
        const manifest = await response.json() as { tracks?: unknown }
        return new Set(Array.isArray(manifest.tracks)
          ? manifest.tracks.filter((track): track is BgmScene => SCENES.includes(track))
          : [])
      })
      .catch(() => new Set<BgmScene>())
    const tracks = await this.manifestPromise
    if (requestId !== this.requestId) return
    const track = tracks.has(scene) ? scene : scene === 'siege' && tracks.has('siege_boss') ? 'siege_boss' : null
    if (!track) {
      // 缺少目标场景时保留已在播放的本地音轨，不探测不存在的文件。
      return
    }
    const audio = new Audio(`/audio/bgm_${track}.mp3`)
    audio.loop = true
    audio.preload = 'auto'
    audio.volume = 0
    const voice: BgmVoice = { audio, level: 0 }
    this.pending = voice
    if (this.unlocked && !this.hidden) {
      this.connect(voice)
      try {
        await audio.play()
      } catch {
        // 自动播放受限时保留重试入口，下一次有效手势继续解锁。
        if (requestId === this.requestId && !this.hidden) this.unlocked = false
      }
    }
    if (requestId !== this.requestId) return
    this.pending = null
    if (this.hidden) audio.pause()
    this.fadeTo(voice)
  }

  // 已存在的 HTML 媒体接入独立 Web Audio 增益；不可用时保留元素音量控制。
  private connect(voice: BgmVoice): void {
    if (!this.context || !this.master || voice.source) return
    try {
      const source = this.context.createMediaElementSource(voice.audio)
      const gain = this.context.createGain()
      gain.gain.value = voice.level
      source.connect(gain)
      gain.connect(this.master)
      voice.source = source
      voice.gain = gain
      voice.audio.volume = 1
    } catch {
      voice.audio.volume = voice.level * (this.muted ? 0 : this.volume)
    }
  }

  // 快速切换时从上一次淡化的实际电平继续，后台暂停计时。
  private fadeTo(next: BgmVoice): void {
    if (this.fadeFrame) window.cancelAnimationFrame(this.fadeFrame)
    this.fadeFrame = 0
    this.release(this.fading)
    const previous = this.fading = this.current
    const previousLevel = previous?.level ?? 0
    this.current = next
    let elapsed = 0
    const tick = (now: number) => {
      this.fadeFrame = 0
      if (this.hidden || !this.unlocked || this.disposed) return
      elapsed += Math.max(0, now - this.lastFadeAt)
      this.lastFadeAt = now
      const progress = Math.min(1, elapsed / FADE_DURATION)
      next.level = progress
      if (previous) previous.level = previousLevel * (1 - progress)
      for (const voice of [next, previous]) {
        if (!voice) continue
        if (voice.gain && this.context) {
          voice.gain.gain.setTargetAtTime(voice.level, this.context.currentTime, 0.012)
        } else {
          voice.audio.volume = voice.level * (this.muted ? 0 : this.volume)
        }
      }
      if (progress < 1) {
        this.fadeFrame = window.requestAnimationFrame(tick)
      } else {
        this.release(previous)
        this.fading = null
        this.fadeTick = null
      }
    }
    this.fadeTick = tick
    // 未交互或后台时不启动空转的帧回调，解锁后再开始完整的 800 毫秒过渡。
    if (this.unlocked && !this.hidden) {
      this.lastFadeAt = performance.now()
      this.fadeFrame = window.requestAnimationFrame(tick)
    }
  }

  private applyVolume(): void {
    const target = this.muted ? 0 : this.volume
    if (this.master && this.context) this.master.gain.setTargetAtTime(target, this.context.currentTime, 0.012)
    for (const voice of [this.current, this.fading]) {
      if (voice && !voice.gain) voice.audio.volume = voice.level * target
    }
  }

  private async unlock(): Promise<void> {
    if (this.disposed || this.hidden || this.unlocked) return
    this.unlocked = true
    if (!this.context) {
      const Context = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Context) {
        try {
          this.context = new Context()
          this.master = this.context.createGain()
          this.master.gain.value = this.muted ? 0 : this.volume
          this.master.connect(this.context.destination)
        } catch {
          this.context = this.master = null
        }
      }
    }
    try {
      if (this.context?.state === 'suspended') await this.context.resume()
      for (const voice of [this.current, this.fading]) {
        if (!voice || this.hidden || this.disposed) continue
        this.connect(voice)
        await voice.audio.play()
      }
      if (this.fadeTick && !this.fadeFrame && !this.disposed && !this.hidden) {
        this.lastFadeAt = performance.now()
        this.fadeFrame = window.requestAnimationFrame(this.fadeTick)
      }
    } catch {
      if (!this.hidden) this.unlocked = false
    }
  }

  // 切后台同时暂停淡出轨与当前轨；回到前台在原播放位置继续。
  private handleVisibilityChange(): void {
    this.hidden = document.hidden
    if (this.hidden) {
      if (this.fadeFrame) window.cancelAnimationFrame(this.fadeFrame)
      this.fadeFrame = 0
      this.current?.audio.pause()
      this.fading?.audio.pause()
      this.pending?.audio.pause()
      if (this.context) void this.context.suspend().catch(() => undefined)
    } else if (this.unlocked) {
      this.unlocked = false
      void this.unlock()
    }
  }

  private release(voice: BgmVoice | null): void {
    if (!voice) return
    voice.audio.pause()
    voice.source?.disconnect()
    voice.gain?.disconnect()
    voice.audio.removeAttribute('src')
    voice.audio.load()
  }
}

export const bgmManager = new BgmManager()
