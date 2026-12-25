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
  private readonly gestureHandler = () => { void this.unlock() }

  constructor(options: AudioSynthOptions = {}) {
    this.externalVolume = options.volume === undefined ? undefined : clamp(options.volume)
    this.externalMuted = options.muted
    if (typeof window !== 'undefined') {
      // 先监听全局首次交互，兼容移动端对 AudioContext 的自动播放限制。
      window.addEventListener('pointerdown', this.gestureHandler, { once: true, capture: true })
      window.addEventListener('keydown', this.gestureHandler, { once: true, capture: true })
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
    this.noise(duration, heavy ? 0.18 : 0.12, 1200)
    this.tone(heavy ? 230 : 360, duration, 'sawtooth', heavy ? 0.16 : 0.11, heavy ? 90 : 140)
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
    this.tone(260, 0.13, 'triangle', 0.08, 90)
    this.noise(0.18, 0.08, 2600, 0.08)
  }

  playRageBurst(): void {
    this.tone(66, 0.28, 'sine', 0.28, 48)
    this.tone(196, 0.2, 'square', 0.1, 110, 0.04)
    this.noise(0.16, 0.22, 900, 0.12)
  }

  playCoin(): void {
    this.tone(1046, 0.08, 'sine', 0.12, 1318)
    this.tone(1568, 0.12, 'sine', 0.09, 1760, 0.055)
  }

  playButton(): void {
    this.tone(520, 0.08, 'triangle', 0.08, 680)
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
