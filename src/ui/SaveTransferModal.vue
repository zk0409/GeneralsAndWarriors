<script setup lang="ts">
import { ref } from 'vue'

const props = defineProps<{
  modelValue: boolean
  currentVersion: string
  exportedJson: string
  summary: {
    heroName: string
    day: number
    clanTier: number
    kingdomName: string | null
    controlledFiefs: number
    enactedPolicies: number
  }
  importStatus?: { ok: boolean; message: string } | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  refreshExport: []
  importJson: [rawJson: string]
}>()

const draftJson = ref('')
const copyFeedback = ref('')

async function copyExport(): Promise<void> {
  if (!props.exportedJson) {
    copyFeedback.value = '暂无可复制的存档 JSON'
    return
  }

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(props.exportedJson)
      copyFeedback.value = 'JSON 已复制'
      return
    }
  } catch {
    // 剪贴板权限不可用时继续尝试传统复制方式。
  }

  const fallback = document.createElement('textarea')
  fallback.value = props.exportedJson
  fallback.setAttribute('readonly', '')
  fallback.style.position = 'fixed'
  fallback.style.opacity = '0'
  document.body.append(fallback)
  fallback.select()
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  } finally {
    fallback.remove()
  }
  copyFeedback.value = copied ? 'JSON 已复制' : '复制失败，请选中左侧 JSON 手动复制'
}

function downloadExport(): void {
  // 文件名只保留安全字符，避免版本号进入路径或触发特殊文件名。
  const version = props.currentVersion.replace(/[^a-zA-Z0-9._-]/g, '_')
  const url = URL.createObjectURL(new Blob([props.exportedJson], { type: 'application/json;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `save-${version || 'export'}.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
</script>

<template>
  <div v-if="modelValue" class="veil">
    <section
      class="scroll-panel max-w-5xl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-transfer-title"
    >
      <header class="shrink-0">
        <h2 id="save-transfer-title">存档 JSON 转移</h2>
        <span class="shrink-0 rounded-full border border-[#e3c27a] bg-[#fff9e9] px-2 py-1 text-xs text-[#946319]">版本 {{ currentVersion }}</span>
        <button aria-label="关闭存档转移" @click="emit('update:modelValue', false)">×</button>
      </header>

      <div class="scroll-body min-h-0 flex-1 overflow-y-auto">
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <section class="ledger flex min-w-0 flex-col gap-2">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-bold text-[#573c20]">当前存档摘要</h3>
              <span class="rounded border border-[#a77b3e] bg-[#efe0bd] px-2 py-0.5 text-xs font-bold">{{ currentVersion }}</span>
            </div>

            <dl class="grid grid-cols-2 gap-x-2 gap-y-1 text-xs">
              <div><dt class="text-[#76613c]">主角</dt><dd class="truncate font-semibold">{{ summary.heroName }}</dd></div>
              <div><dt class="text-[#76613c]">天数</dt><dd class="font-semibold tabular-nums">第 {{ summary.day }} 天</dd></div>
              <div><dt class="text-[#76613c]">家族等级</dt><dd class="font-semibold tabular-nums">T{{ summary.clanTier }}</dd></div>
              <div><dt class="text-[#76613c]">王国</dt><dd class="truncate font-semibold">{{ summary.kingdomName ?? '未建立' }}</dd></div>
              <div><dt class="text-[#76613c]">控制据点</dt><dd class="font-semibold tabular-nums">{{ summary.controlledFiefs }}</dd></div>
              <div><dt class="text-[#76613c]">已颁政策</dt><dd class="font-semibold tabular-nums">{{ summary.enactedPolicies }}</dd></div>
            </dl>

            <label class="flex min-h-0 flex-1 flex-col gap-1 text-xs font-semibold">
              导出 JSON 预览
              <textarea
                readonly
                :value="exportedJson"
                aria-label="导出 JSON 预览"
                class="min-h-20 w-full flex-1 resize-y border border-[#9c7639]/60 bg-[#fffaf0] p-2 font-mono text-[10px] leading-4 text-[#29211c] select-text"
                spellcheck="false"
              />
            </label>

            <div class="flex flex-wrap items-center gap-1.5">
              <button class="min-h-11 px-2" @click="emit('refreshExport')">刷新导出</button>
              <button class="min-h-11 px-2" @click="copyExport">复制 JSON</button>
              <button class="min-h-11 px-2" @click="downloadExport">下载 .json 文件</button>
              <span v-if="copyFeedback" class="text-xs text-[#305748]" role="status">{{ copyFeedback }}</span>
            </div>
          </section>

          <section class="ledger flex min-w-0 flex-col gap-2">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-bold text-[#573c20]">导入并迁移存档</h3>
              <button class="min-h-11 px-3 text-xs" @click="draftJson = ''">清空</button>
            </div>
            <p class="text-xs text-[#76613c]">粘贴完整大陆存档 JSON，验证通过后再载入。</p>
            <label class="flex min-h-0 flex-1 flex-col gap-1 text-xs font-semibold">
              待导入 JSON
              <textarea
                v-model="draftJson"
                aria-label="待导入 JSON"
                placeholder="在此粘贴存档 JSON"
                class="min-h-32 w-full flex-1 resize-y border border-[#9c7639]/60 bg-[#fffaf0] p-2 font-mono text-[10px] leading-4 text-[#29211c] select-text"
                spellcheck="false"
              />
            </label>
            <div
              v-if="importStatus"
              class="rounded border px-2 py-1.5 text-xs"
              :class="importStatus.ok ? 'border-[#305748]/40 bg-[#305748]/10 text-[#305748]' : 'border-[#8d3026]/40 bg-[#8d3026]/10 text-[#8d3026]'"
              role="status"
              aria-live="polite"
            >{{ importStatus.message }}</div>
            <button class="primary min-h-11 px-3" :disabled="!draftJson.trim()" @click="emit('importJson', draftJson)">
              导入并迁移存档
            </button>
          </section>
        </div>
      </div>

      <footer class="shrink-0">
        <span class="min-w-0 flex-1 truncate text-xs text-[#76613c]">大陆存档 JSON · {{ currentVersion }}</span>
        <button class="min-h-11" @click="emit('update:modelValue', false)">关闭</button>
      </footer>
    </section>
  </div>
</template>
