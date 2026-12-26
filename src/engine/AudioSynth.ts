import { useSettingsStore } from '../store/useSettingsStore'

export interface AudioSynthOptions {
  volume?: number
  muted?: boolean
}

export interface RendererGestureSource {
  onFirstUserGesture: (() => void) | null
}

type OscillatorKind = OscillatorType

function clamp(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0.7))
}

export class AudioSynth {
  private context: AudioContext | null = null
  private masterGain: GainNode | null = null
  private externalVolume: number | undefined
  private externalMuted: boolean | undefined
  private readonly effectBuffers = new Map<string, AudioBuffer>()
  private readonly effectRequests = new Set<string>()
  private lastButtonAt = Number.NEGATIVE_INFINITY
  private readonly effectPaths: Record<string, string> = {
    sword: '/audio/sfx_sword.wav',
    hoofbeat: '/audio/sfx_hoofbeat.wav',
    arrow: '/audio/sfx_arrow.wav',
    warcry: '/audio/sfx_warcry.wav',
    crystal: '/audio/sfx_crystal.wav',
    click: '/audio/sfx_click.wav',
  }
  private readonly gestureHandler = (event: Event) => {
    void this.unlock()
    const target = event.target
    if (!(target instanceof Element) || !target.closest('button,[role="button"],a[href]')) return
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (now - this.lastButtonAt < 75) return
    this.lastButtonAt = now
    if (target.closest('.menu-skirmish,[data-crystal-audio]')) this.playCrystal()
    else this.playButton()
  }

  constructor(options: AudioSynthOptions = {}) {
    this.externalVolume = options.volume === undefined ? undefined : clamp(options.volume)
    this.externalMuted = options.muted
    if (typeof window !== 'undefined') {
      // 先监听全局首次交互，兼容移动端对 AudioContext 的自动播放限制。
      window.addEventListener('pointerdown', this.gestureHandler, true)
      window.addEventListener('keydown', this.gestureHandler, true)
    }
  }

  setVolume(volume: number): void {
    this.externalVolume = clamp(volume)
    // 音效独立于 BGM，短平滑避免拖动音量时产生突变。
    if (this.masterGain) this.masterGain.gain.setTargetAtTime(this.getVolume(), this.getContextTime(), 0.012)
  }

  setMuted(muted: boolean): void {
    this.externalMuted = muted
    if (this.masterGain) this.masterGain.gain.setTargetAtTime(this.getVolume(), this.getContextTime(), 0.012)
  }

  clearExternalSettings(): void {
    this.externalVolume = undefined
    this.externalMuted = undefined
    if (this.masterGain) this.masterGain.gain.setTargetAtTime(this.getVolume(), this.getContextTime(), 0.012)
  }

  attachRendererManager(source: RendererGestureSource): void {
    // 保留渲染器原有的手势回调，同时接入音频解锁。
    const previous = source.onFirstUserGesture
    source.onFirstUserGesture = () => {
      previous?.()
      void this.unlock()
    }
  }

  async unlock(): Promise<void> {
    try {
      const context = this.getContext()
      if (context?.state === 'suspended') await context.resume()
    } catch {
      // 浏览器拒绝自动播放时，等待下一次用户交互继续尝试。
    }
  }

  playSlash(heavy = false): void {
    const duration = heavy ? 0.2 : 0.12
    if (!this.playRecordedEffect('sword')) {
      this.noise(duration, heavy ? 0.18 : 0.12, 1200)
      this.tone(heavy ? 230 : 360, duration, 'sawtooth', heavy ? 0.16 : 0.11, heavy ? 90 : 140)
    }
  }

  playHit(heavy = false): void {
    const duration = heavy ? 0.24 : 0.14
    this.noise(duration, heavy ? 0.2 : 0.14, 180)
    this.tone(heavy ? 92 : 138, duration, 'triangle', heavy ? 0.24 : 0.16, heavy ? 58 : 82)
  }

  playParry(): void {
    this.tone(880, 0.12, 'sine', 0.12, 1320)
    this.tone(1320, 0.18, 'sine', 0.08, 1760, 0.025)
  }

  playBowRelease(): void {
    const recorded = this.playRecordedEffect('arrow')
    this.tone(260, 0.13, 'triangle', 0.08, 90)
    if (!recorded) this.noise(0.18, 0.08, 2600, 0.08)
  }

  playRageBurst(): void {
    this.playWarCry()
    this.tone(66, 0.28, 'sine', 0.28, 48)
    this.tone(196, 0.2, 'square', 0.1, 110, 0.04)
    this.noise(0.16, 0.22, 900, 0.12)
  }

  playCoin(): void {
    this.tone(1046, 0.08, 'sine', 0.12, 1318)
    this.tone(1568, 0.12, 'sine', 0.09, 1760, 0.055)
  }

  playButton(): void {
    if (this.playRecordedEffect('click')) return
    this.tone(520, 0.08, 'triangle', 0.08, 680)
  }

  playCrystal(): void {
    if (this.playRecordedEffect('crystal')) return
    this.tone(1318, 0.19, 'sine', 0.09, 1760)
    this.tone(1977, 0.27, 'sine', 0.055, 2637, 0.035)
    this.tone(2637, 0.32, 'sine', 0.03, 3136, 0.075)
  }

  playHoofbeat(): void {
    if (this.playRecordedEffect('hoofbeat')) return
    this.noise(0.105, 0.105, 110, 90 / 1000)
    this.tone(86, 0.11, 'triangle', 0.14, 55, 0.09)
    this.noise(0.105, 0.09, 130, 0.32)
    this.tone(70, 0.11, 'triangle', 0.11, 48, 0.32)
  }

  playWarCry(): void {
    if (this.playRecordedEffect('warcry')) return
    this.noise(0.28, 0.075, 360, 0.015)
    this.noise(0.22, 0.034, 1180, 0.05)
    this.tone(128, 0.26, 'sawtooth', 0.075, 176)
    this.tone(184, 0.2, 'triangle', 0.045, 210, 0.045)
  }

  playHorn(): void {
    this.tone(110, 0.28, 'sawtooth', 0.16, 92)
    this.tone(165, 0.24, 'triangle', 0.08, 138, 0.03)
  }

  playVictory(): void {
    this.playPhrase([523.25, 659.25, 783.99, 1046.5], 0.06, 0.015, 0.12)
  }

  playDefeat(): void {
    this.playPhrase([392, 349.23, 293.66, 261.63], 0.06, 0.015, 0.11)
  }

  dispose(): void {
    if (typeof window !== 'undefined') window.removeEventListener('pointerdown', this.gestureHandler, true)
    if (typeof window !== 'undefined') window.removeEventListener('keydown', this.gestureHandler, true)
    const context = this.context
    this.context = null
    this.masterGain = null
    this.effectBuffers.clear()
    this.effectRequests.clear()
    if (context) void context.close().catch(() => undefined)
  }

  private getContext(): AudioContext | null {
    if (this.context) return this.context
    if (typeof window === 'undefined') return null
    const audioWindow = window as Window & { webkitAudioContext?: typeof AudioContext }
    const Context = window.AudioContext ?? audioWindow.webkitAudioContext
    if (!Context) return null
    try {
      this.context = new Context()
      this.masterGain = this.context.createGain()
      this.masterGain.gain.value = this.getVolume()
      this.masterGain.connect(this.context.destination)
      for (const [name, path] of Object.entries(this.effectPaths)) void this.loadRecordedEffect(name, path)
      return this.context
    } catch {
      this.context = null
      this.masterGain = null
      return null
    }
  }

  private getContextTime(): number {
    return this.context?.currentTime ?? 0
  }

  private getVolume(): number {
    let settingsMuted = false
    let settingsVolume = 0.7
    try {
      const settings = useSettingsStore()
      settingsMuted = settings.muted
      settingsVolume = settings.sfxVolume
    } catch {
      // 没有 Pinia 容器时使用构造参数或默认音量。
    }
    const muted = this.externalMuted ?? settingsMuted
    const volume = this.externalVolume ?? settingsVolume
    return muted ? 0 : clamp(volume)
  }

  private getOutput(): { context: AudioContext; output: GainNode } | null {
    const context = this.getContext()
    const output = this.masterGain
    if (!context || !output || this.getVolume() <= 0) return null
    output.gain.setValueAtTime(this.getVolume(), context.currentTime)
    if (context.state === 'suspended') void context.resume().catch(() => undefined)
    return { context, output }
  }

  private async loadRecordedEffect(name: string, path: string): Promise<void> {
    if (this.effectRequests.has(name)) return
    const context = this.getContext()
    if (!context || typeof fetch !== 'function') return
    this.effectRequests.add(name)
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`)
      if (!response.ok) return
      const decoded = await context.decodeAudioData(await response.arrayBuffer())
      if (this.context === context) this.effectBuffers.set(name, decoded)
    } catch {
      // WebAudio decoding failure keeps the fully local oscillator fallback ready.
    }
  }

  private playRecordedEffect(name: string): boolean {
    const audio = this.getOutput()
    const buffer = this.effectBuffers.get(name)
    if (!audio || !buffer) {
      const path = this.effectPaths[name]
      if (path) void this.loadRecordedEffect(name, path)
      return false
    }
    const { context, output } = audio
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = buffer
    gain.gain.value = name === 'click' ? 0.6 : name === 'warcry' ? 0.46 : 0.54
    source.connect(gain)
    gain.connect(output)
    source.addEventListener('ended', () => {
      source.disconnect()
      gain.disconnect()
    }, { once: true })
    source.start()
    return true
  }

  private tone(
    frequency: number,
    duration: number,
    kind: OscillatorKind,
    peak: number,
    endFrequency = frequency,
    delay = 0,
  ): void {
    const audio = this.getOutput()
    if (!audio) return
    const { context, output } = audio
    const oscillator = context.createOscillator()
    const envelope = context.createGain()
    const start = context.currentTime + delay
    const end = start + Math.max(0.06, duration)
    oscillator.type = kind
    oscillator.frequency.setValueAtTime(Math.max(1, frequency), start)
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), end)
    envelope.gain.setValueAtTime(0.0001, start)
    envelope.gain.linearRampToValueAtTime(Math.max(0.001, peak), start + 0.008)
    envelope.gain.exponentialRampToValueAtTime(0.0001, end)
    oscillator.connect(envelope)
    envelope.connect(output)
    oscillator.start(start)
    oscillator.stop(end + 0.02)
  }

  private noise(
    duration: number,
    peak: number,
    filterFrequency: number,
    delay = 0,
  ): void {
    const audio = this.getOutput()
    if (!audio) return
    const { context, output } = audio
    const length = Math.max(1, Math.floor(context.sampleRate * duration))
    const buffer = context.createBuffer(1, length, context.sampleRate)
    const samples = buffer.getChannelData(0)
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = Math.random() * 2 - 1
    }
    const source = context.createBufferSource()
    const filter = context.createBiquadFilter()
    const envelope = context.createGain()
    const start = context.currentTime + delay
    const end = start + Math.max(0.06, duration)
    source.buffer = buffer
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(Math.max(40, filterFrequency), start)
    filter.Q.value = 0.8
    envelope.gain.setValueAtTime(0.0001, start)
    envelope.gain.linearRampToValueAtTime(Math.max(0.001, peak), start + 0.006)
    envelope.gain.exponentialRampToValueAtTime(0.0001, end)
    source.connect(filter)
    filter.connect(envelope)
    envelope.connect(output)
    source.start(start)
    source.stop(end + 0.02)
  }

  private playPhrase(frequencies: number[], duration: number, gap: number, peak: number): void {
    frequencies.forEach((frequency, index) => {
      this.tone(frequency, duration, 'sine', peak, frequency, index * (duration + gap))
    })
  }
}

export const audioSynth = new AudioSynth()

export default audioSynth
