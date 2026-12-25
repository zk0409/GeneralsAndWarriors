<script setup lang="ts">
import { useSettingsStore } from '../store/useSettingsStore'
import type { QualityLevel } from '../types/game'

defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  toggleFullscreen: []
}>()
const settings = useSettingsStore()

const qualityOptions: Array<{ value: QualityLevel; label: string }> = [
  { value: 'high', label: '高' },
  { value: 'medium', label: '中' },
  { value: 'low', label: '低' },
]
</script>

<template>
  <div
    v-if="modelValue"
    class="fixed inset-0 z-40 grid place-items-center bg-[#171814]/75 px-4 py-6 backdrop-blur-sm"
    :style="{
      paddingTop: 'max(1.5rem, var(--safe-area-top))',
      paddingRight: 'max(1rem, var(--safe-area-right))',
      paddingBottom: 'max(1.5rem, var(--safe-area-bottom))',
      paddingLeft: 'max(1rem, var(--safe-area-left))',
    }"
    role="dialog"
    aria-modal="true"
    aria-labelledby="settings-title"
  >
    <section class="max-h-full w-full max-w-lg overflow-auto rounded-xl border-2 border-[#9C7639] bg-[#F5EFE2] p-5 text-[#1F1E1C] shadow-2xl sm:p-7">
      <div class="mb-5 flex items-center justify-between border-b border-[#9C7639]/50 pb-3">
        <h2 id="settings-title" class="text-2xl font-bold tracking-[0.2em]">军中设置</h2>
        <button
          class="min-h-12 min-w-12 rounded-lg text-2xl hover:bg-[#D9A441]/20"
          aria-label="关闭设置"
          @click="emit('update:modelValue', false)"
        >×</button>
      </div>

      <div class="space-y-5">
        <fieldset>
          <legend class="mb-2 font-semibold">画面品质</legend>
          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="option in qualityOptions"
              :key="option.value"
              class="min-h-12 rounded-lg border border-[#9C7639] px-3 font-semibold"
              :class="settings.quality === option.value ? 'bg-[#3A8C7D] text-white' : 'bg-white/60'"
              :aria-pressed="settings.quality === option.value"
              @click="settings.quality = option.value"
            >{{ option.label }}画质</button>
          </div>
          <p class="mt-2 text-sm opacity-75">低画质也保持 100 人以上同屏底线。</p>
        </fieldset>

        <label class="flex min-h-12 items-center justify-between gap-4 font-semibold">
          <span>静音</span>
          <input v-model="settings.muted" class="h-6 w-6 accent-[#3A8C7D]" type="checkbox" />
        </label>

        <label class="block font-semibold">
          <span class="mb-2 flex justify-between"><span>音乐音量</span><span>{{ Math.round(settings.bgmVolume * 100) }}%</span></span>
          <input v-model.number="settings.bgmVolume" class="min-h-12 w-full accent-[#C83E37]" type="range" min="0" max="1" step="0.01" />
        </label>

        <label class="block font-semibold">
          <span class="mb-2 flex justify-between"><span>音效音量</span><span>{{ Math.round(settings.sfxVolume * 100) }}%</span></span>
          <input v-model.number="settings.sfxVolume" class="min-h-12 w-full accent-[#C83E37]" type="range" min="0" max="1" step="0.01" />
        </label>

        <button class="min-h-12 w-full rounded-lg border border-[#9C7639] bg-white/60 px-4 font-semibold" @click="emit('toggleFullscreen')">
          切换全屏
        </button>

        <fieldset>
          <legend class="mb-2 font-semibold">摇杆模式</legend>
          <div class="grid grid-cols-2 gap-2">
            <button
              class="min-h-12 rounded-lg border border-[#9C7639] font-semibold"
              :class="settings.joystickMode === 'fixed' ? 'bg-[#3A8C7D] text-white' : 'bg-white/60'"
              :aria-pressed="settings.joystickMode === 'fixed'"
              @click="settings.joystickMode = 'fixed'"
            >固定</button>
            <button
              class="min-h-12 rounded-lg border border-[#9C7639] font-semibold"
              :class="settings.joystickMode === 'floating' ? 'bg-[#3A8C7D] text-white' : 'bg-white/60'"
              :aria-pressed="settings.joystickMode === 'floating'"
              @click="settings.joystickMode = 'floating'"
            >跟随</button>
          </div>
        </fieldset>

        <label class="block font-semibold">
          <span class="mb-2 flex justify-between"><span>镜头灵敏度</span><span>{{ settings.cameraSensitivity.toFixed(2) }}</span></span>
          <input v-model.number="settings.cameraSensitivity" class="min-h-12 w-full accent-[#C83E37]" type="range" min="0.25" max="2" step="0.05" />
        </label>
      </div>

      <button class="mt-6 min-h-12 w-full rounded-lg bg-[#C83E37] px-4 font-bold tracking-widest text-white" @click="emit('update:modelValue', false)">
        返回游戏
      </button>
    </section>
  </div>
</template>
