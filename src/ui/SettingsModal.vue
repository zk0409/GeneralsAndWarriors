<script setup lang="ts">
import { useSettingsStore } from '../store/useSettingsStore'
import type { QualityLevel } from '../types/game'

defineProps<{ modelValue: boolean; notice: string }>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  toggleFullscreen: []
  openSaveTransfer: []
}>()
const settings = useSettingsStore()

const qualityOptions: Array<{ value: QualityLevel; label: string }> = [
  { value: 'high', label: '高' },
  { value: 'medium', label: '中' },
  { value: 'low', label: '低' },
]
</script>

<template>
  <!-- 设置可从主菜单或暂停菜单打开，始终位于其他弹窗上层。 -->
  <div v-if="modelValue" class="veil settings-layer">
    <section class="scroll-panel max-w-2xl" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <header class="shrink-0">
        <h2 id="settings-title">游戏设置</h2>
        <span class="truncate text-xs" role="status">{{ notice }}</span>
        <button aria-label="关闭设置" @click="emit('update:modelValue', false)">×</button>
      </header>
      <div class="scroll-body min-h-0 flex-1 overflow-y-auto">
        <div class="grid gap-4 sm:grid-cols-2">
          <div class="space-y-3">
            <fieldset>
              <legend class="mb-1 font-bold">画面品质</legend>
              <div class="grid grid-cols-3 gap-1">
                <button v-for="option in qualityOptions" :key="option.value" :aria-pressed="settings.quality === option.value" @click="settings.quality = option.value">{{ option.label }}画质</button>
              </div>
            </fieldset>
            <fieldset>
              <legend class="mb-1 font-bold">摇杆模式</legend>
              <div class="grid grid-cols-2 gap-1">
                <button :aria-pressed="settings.joystickMode === 'fixed'" @click="settings.joystickMode = 'fixed'">固定</button>
                <button :aria-pressed="settings.joystickMode === 'floating'" @click="settings.joystickMode = 'floating'">跟随</button>
              </div>
            </fieldset>
            <div class="grid grid-cols-2 gap-1">
              <button :aria-pressed="settings.muted" @click="settings.muted = !settings.muted">{{ settings.muted ? '取消静音' : '静音' }}</button>
              <button @click="emit('toggleFullscreen')">切换全屏</button>
            </div>
            <button class="min-h-11 w-full" @click="emit('openSaveTransfer')">存档导入 / 导出 (v2.5.0)</button>
          </div>
          <div class="space-y-1 font-bold tabular-nums">
            <label class="block">背景音乐 <span class="float-right">{{ Math.round(settings.bgmVolume * 100) }}%</span>
              <input v-model.number="settings.bgmVolume" class="block w-full" type="range" min="0" max="1" step="0.01" />
            </label>
            <label class="block">游戏音效 <span class="float-right">{{ Math.round(settings.sfxVolume * 100) }}%</span>
              <input v-model.number="settings.sfxVolume" class="block w-full" type="range" min="0" max="1" step="0.01" />
            </label>
            <label class="block">镜头灵敏度 <span class="float-right">{{ settings.cameraSensitivity.toFixed(2) }}</span>
              <input v-model.number="settings.cameraSensitivity" class="block w-full" type="range" min="0.25" max="2" step="0.05" />
            </label>
          </div>
        </div>
      </div>
      <footer class="shrink-0"><button class="primary w-full" @click="emit('update:modelValue', false)">返回</button></footer>
    </section>
  </div>
</template>

<style scoped>
.settings-layer { z-index: 48; }
.scroll-panel { max-height: 390px; }
</style>
