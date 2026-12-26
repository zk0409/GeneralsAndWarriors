export type BgmScene = 'main_menu' | 'overworld' | 'battle' | 'siege' | 'siege_boss'
type Scene = Exclude<BgmScene, 'siege_boss'>

const FADE_DURATION = 800
const assetUrl = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`
const SCENES: readonly BgmScene[] = ['main_menu', 'overworld', 'battle', 'siege', 'siege_boss']

interface BgmVoice {
  data: ArrayBuffer
  buffer: AudioBuffer | null
  decoding: Promise<void> | null
  source: AudioBufferSourceNode | null
  gain: GainNode | null
  level: number
  offset: number
  startedAt: number
}

interface AudioManifest {
  tracks?: unknown
  files?: Record<string, unknown>
}

function isLocalTrack(value: unknown): value is string {
  return typeof value === 'string' && /^\/audio\/[\w-]+\.(?:wav|mp3)$/i.test(value)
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
  private manifestPromise: Promise<Map<BgmScene, string>> | null = null
  private readonly trackDownloads = new Map<string, Promise<ArrayBuffer | null>>()
  private readonly voices = new Map<string, BgmVoice>()
  private readonly unlockHandler = () => { void this.unlock() }
  private readonly visibilityHandler = () => this.handleVisibilityChange()

  constructor() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    this.hidden = document.hidden
    window.addEventListener('pointerdown', this.unlockHandler, true)
    window.addEventListener('keydown', this.unlockHandler, true)
    document.addEventListener('visibilitychange', this.visibilityHandler)
  }

  setScene(scene: BgmScene): void {
    const canonical = scene === 'siege_boss' ? 'siege' : scene
    if (this.disposed || this.currentScene === canonical) return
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
    window.removeEventListener('pointerdown', this.unlockHandler, true)
    window.removeEventListener('keydown', this.unlockHandler, true)
    document.removeEventListener('visibilitychange', this.visibilityHandler)
    if (this.fadeFrame) window.cancelAnimationFrame(this.fadeFrame)
    for (const voice of this.voices.values()) {
      this.release(voice)
      voice.gain?.disconnect()
    }
    this.voices.clear()
    this.trackDownloads.clear()
    this.current = this.fading = this.pending = null
    this.fadeTick = null
    this.fadeFrame = 0
    this.master?.disconnect()
    if (this.context) void this.context.close().catch(() => undefined)
    this.context = this.master = null
  }

  private async loadScene(scene: Scene, requestId: number): Promise<void> {
    if (typeof window === 'undefined') return
    this.manifestPromise ??= fetch(assetUrl('/audio/tracks.json'))
      .then(async response => {
        if (!response.ok) return new Map<BgmScene, string>()
        const manifest = await response.json() as AudioManifest
        if (!Array.isArray(manifest.tracks)) return new Map<BgmScene, string>()
        return new Map(manifest.tracks
          .filter((track): track is BgmScene => SCENES.includes(track))
          .flatMap(track => isLocalTrack(manifest.files?.[track])
            ? [[track, manifest.files[track] as string] as const]
            : []))
      })
      .catch(() => new Map<BgmScene, string>())
    const tracks = await this.manifestPromise
    if (requestId !== this.requestId || this.disposed) return
    const track = tracks.get(scene)
      ?? (scene === 'siege' ? tracks.get('siege_boss') ?? tracks.get('battle') : undefined)
    if (!track) return
    const resource = assetUrl(track)
    const data = await this.loadTrack(resource)
    if (!data || requestId !== this.requestId || this.disposed) return
    let voice = this.voices.get(resource)
    if (!voice) {
      voice = { data, buffer: null, decoding: null, source: null, gain: null, level: 0, offset: 0, startedAt: 0 }
      this.voices.set(resource, voice)
    }
    if (voice === this.current) return
    this.pending = voice
    if (this.unlocked) await this.prepare(voice)
    if (requestId !== this.requestId || this.disposed) {
      if (voice !== this.current && voice !== this.fading && voice !== this.pending) this.release(voice)
      return
    }
    this.pending = null
    this.startVoice(voice)
    this.fadeTo(voice)
  }

  // 完整读取后在内存中解码；切场景只切换音频节点，不会取消媒体流或 Blob 请求。
  private loadTrack(source: string): Promise<ArrayBuffer | null> {
    const cached = this.trackDownloads.get(source)
    if (cached) return cached
    const download = fetch(source)
      .then(async response => {
        if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) return null
        const data = await response.arrayBuffer()
        return data.byteLength && !this.disposed ? data : null
      })
      .catch(() => null)
    this.trackDownloads.set(source, download)
    return download
  }

  private async prepare(voice: BgmVoice): Promise<void> {
    const context = this.context
    if (!context || !this.master || this.disposed) return
    voice.decoding ??= context.decodeAudioData(voice.data.slice(0))
      .then(buffer => {
        if (this.disposed) return
        voice.buffer = buffer
        voice.gain = context.createGain()
        voice.gain.gain.value = voice.level
        voice.gain.connect(this.master!)
      })
      .catch(() => undefined)
    await voice.decoding
  }

  private startVoice(voice: BgmVoice): void {
    if (!this.context || !voice.buffer || !voice.gain || voice.source
      || this.hidden || !this.unlocked || this.disposed) return
    const source = this.context.createBufferSource()
    source.buffer = voice.buffer
    source.loop = true
    source.connect(voice.gain)
    voice.startedAt = this.context.currentTime
    source.start(0, voice.offset % voice.buffer.duration)
    voice.source = source
  }

  // 淡出轨保留播放位置；每次恢复创建新的 BufferSource，解码后的音频仍复用。
  private release(voice: BgmVoice | null): void {
    if (!voice) return
    if (voice.source) {
      if (this.context && voice.buffer) {
        voice.offset = (voice.offset + this.context.currentTime - voice.startedAt) % voice.buffer.duration
      }
      voice.source.stop()
      voice.source.disconnect()
      voice.source = null
    }
    voice.level = 0
    if (voice.gain && this.context) voice.gain.gain.setValueAtTime(0, this.context.currentTime)
  }

  private fadeTo(next: BgmVoice): void {
    if (this.fadeFrame) window.cancelAnimationFrame(this.fadeFrame)
    this.fadeFrame = 0
    if (this.fading !== next) this.release(this.fading)
    const previous = this.fading = this.current
    const previousLevel = previous?.level ?? 0
    const nextLevel = next.level
    this.current = next
    let elapsed = 0
    const tick = (now: number) => {
      this.fadeFrame = 0
      if (this.hidden || !this.unlocked || this.disposed) return
      elapsed += Math.max(0, now - this.lastFadeAt)
      this.lastFadeAt = now
      const progress = Math.min(1, elapsed / FADE_DURATION)
      next.level = nextLevel + (1 - nextLevel) * progress
      if (previous) previous.level = previousLevel * (1 - progress)
      for (const voice of [next, previous]) {
        if (voice?.gain && this.context) {
          voice.gain.gain.setTargetAtTime(voice.level, this.context.currentTime, 0.012)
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
    if (this.unlocked && !this.hidden) {
      this.lastFadeAt = performance.now()
      this.fadeFrame = window.requestAnimationFrame(tick)
    }
  }

  private applyVolume(): void {
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.context.currentTime, 0.012)
    }
  }

  private async unlock(): Promise<void> {
    if (this.disposed || this.hidden || this.unlocked) return
    this.unlocked = true
    try {
      if (!this.context) {
        const Context = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Context) { this.unlocked = false; return }
        this.context = new Context()
        this.master = this.context.createGain()
        this.master.gain.value = this.muted ? 0 : this.volume
        this.master.connect(this.context.destination)
      }
      if (this.context.state === 'suspended') await this.context.resume()
      const voices = new Set([this.current, this.fading, this.pending])
      for (const voice of voices) {
        if (!voice) continue
        await this.prepare(voice)
        if (voice === this.current || voice === this.fading || voice === this.pending) this.startVoice(voice)
      }
      if (this.fadeTick && !this.fadeFrame && !this.disposed && !this.hidden) {
        this.lastFadeAt = performance.now()
        this.fadeFrame = window.requestAnimationFrame(this.fadeTick)
      }
    } catch {
      if (!this.hidden) this.unlocked = false
    }
  }

  private handleVisibilityChange(): void {
    this.hidden = document.hidden
    if (this.hidden) {
      if (this.fadeFrame) window.cancelAnimationFrame(this.fadeFrame)
      this.fadeFrame = 0
      if (this.context) void this.context.suspend().catch(() => undefined)
    } else if (this.unlocked) {
      this.unlocked = false
      void this.unlock()
    }
  }
}

export const bgmManager = new BgmManager()
