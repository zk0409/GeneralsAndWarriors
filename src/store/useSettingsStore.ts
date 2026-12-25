import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import type { JoystickMode, QualityLevel, UserSettings } from '../types/game'

const SETTINGS_STORAGE_KEY = 'gw_settings_v1'

// 设置集中存放并自动写入本地，坏数据会回退至安全默认值。
export const useSettingsStore = defineStore('settings', () => {
  const quality = ref<QualityLevel>('high')
  const muted = ref(false)
  const bgmVolume = ref(0.7)
  // 保留旧 volume 入口作为音效别名，背景音乐拥有独立存储值。
  const sfxVolume = ref(0.8)
  const volume = sfxVolume
  const cameraSensitivity = ref(1.0)
  const joystickMode = ref<JoystickMode>('fixed')

  try {
    const stored = localStorage.getItem(SETTINGS_STORAGE_KEY)
    if (stored) {
      const saved = JSON.parse(stored) as Partial<UserSettings>
      if (saved.quality === 'low' || saved.quality === 'medium' || saved.quality === 'high') {
        quality.value = saved.quality
      }
      if (typeof saved.muted === 'boolean') muted.value = saved.muted
      if (typeof saved.volume === 'number' && Number.isFinite(saved.volume)) {
        volume.value = Math.min(1, Math.max(0, saved.volume))
      }
      if (typeof saved.sfxVolume === 'number' && Number.isFinite(saved.sfxVolume)) {
        volume.value = Math.min(1, Math.max(0, saved.sfxVolume))
      }
      if (typeof saved.bgmVolume === 'number' && Number.isFinite(saved.bgmVolume)) {
        bgmVolume.value = Math.min(1, Math.max(0, saved.bgmVolume))
      } else {
        bgmVolume.value = volume.value
      }
      if (typeof saved.cameraSensitivity === 'number' && Number.isFinite(saved.cameraSensitivity)) {
        cameraSensitivity.value = Math.min(2, Math.max(0.25, saved.cameraSensitivity))
      }
      const savedJoystickMode = saved.joystickMode as string | undefined
      if (savedJoystickMode === 'fixed') {
        joystickMode.value = 'fixed'
      } else if (savedJoystickMode === 'floating' || savedJoystickMode === 'follow') {
        joystickMode.value = 'floating'
      }
    }
  } catch {
    // 隐私模式或损坏存档下继续使用默认设置。
  }

  const lod0BudgetCap = computed(() => ({ high: 36, medium: 24, low: 16 })[quality.value])
  const dprMultiplier = computed(() => ({ high: 1.5, medium: 1.25, low: 1.0 })[quality.value])
  const outlineEnabled = computed(() => quality.value !== 'low')
  const particleDensity = computed(() => ({ high: 1.0, medium: 0.7, low: 0.4 })[quality.value])

  watch(
    [quality, muted, volume, bgmVolume, cameraSensitivity, joystickMode],
    () => {
      try {
        localStorage.setItem(
          SETTINGS_STORAGE_KEY,
          JSON.stringify({
            quality: quality.value,
            muted: muted.value,
            volume: volume.value,
            bgmVolume: bgmVolume.value,
            sfxVolume: volume.value,
            cameraSensitivity: cameraSensitivity.value,
            joystickMode: joystickMode.value,
          } satisfies UserSettings),
        )
      } catch {
        // 本地存储不可写时不影响当前会话设置。
      }
    },
    { flush: 'sync' },
  )

  return {
    quality,
    muted,
    volume,
    bgmVolume,
    sfxVolume,
    cameraSensitivity,
    joystickMode,
    lod0BudgetCap,
    dprMultiplier,
    outlineEnabled,
    particleDensity,
  }
})
