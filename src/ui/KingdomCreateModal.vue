<script setup lang="ts">
import { ref, watch } from 'vue'

export interface CreateKingdomCultureOption {
  id: string
  name: string
  bonusSummary: string
}

export interface CreateKingdomPolicyOption {
  id: string
  name: string
  summary: string
}

const props = defineProps<{
  modelValue: boolean
  defaultName?: string
  defaultCultureId?: string
  cultures: CreateKingdomCultureOption[]
  policies: CreateKingdomPolicyOption[]
  ownedFiefNames: string[]
  clanTier: number
  canConfirm: boolean
  blockReason?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  confirm: [payload: { name: string; flagColor: 'vermilion' | 'jade' | 'ink' | 'gold'; cultureId: string; initialPolicies: string[] }]
}>()

const kingdomName = ref(props.defaultName ?? '')
const flagColor = ref<'vermilion' | 'jade' | 'ink' | 'gold'>('vermilion')
const cultureId = ref(props.defaultCultureId ?? props.cultures[0]?.id ?? '')
const selectedPolicyIds = ref<string[]>([])
const flagOptions = [
  { id: 'vermilion', label: '朱红', color: '#B8322A' },
  { id: 'jade', label: '玉青', color: '#2B6D62' },
  { id: 'ink', label: '玄墨', color: '#29211c' },
  { id: 'gold', label: '鎏金', color: '#BE913E' },
] as const

watch(() => props.modelValue, (open) => {
  if (open) {
    kingdomName.value = props.defaultName ?? ''
    cultureId.value = props.defaultCultureId ?? props.cultures[0]?.id ?? ''
    flagColor.value = 'vermilion'
    selectedPolicyIds.value = []
  }
})

function togglePolicy(policyId: string): void {
  // 初始法案最多四项，重复点击可随时取消选择。
  if (selectedPolicyIds.value.includes(policyId)) {
    selectedPolicyIds.value = selectedPolicyIds.value.filter(id => id !== policyId)
  } else if (selectedPolicyIds.value.length < 4) {
    selectedPolicyIds.value = [...selectedPolicyIds.value, policyId]
  }
}

function confirmFounding(): void {
  // 提交前再次校验国号，避免绕过按钮禁用状态。
  const name = kingdomName.value.trim()
  if (!props.canConfirm || !/^[\u4e00-\u9fff]{1,6}$/.test(name) || !cultureId.value) return
  emit('confirm', {
    name,
    flagColor: flagColor.value,
    cultureId: cultureId.value,
    initialPolicies: [...selectedPolicyIds.value],
  })
}
</script>

<template>
  <div v-if="modelValue" class="veil" @click.self="emit('update:modelValue', false)">
    <section class="scroll-panel max-w-4xl" role="dialog" aria-modal="true" aria-labelledby="create-kingdom-title">
      <header class="shrink-0">
        <h2 id="create-kingdom-title" class="min-w-0 flex-1 truncate">建立王国 · 登基筹备</h2>
        <span class="shrink-0 text-xs">家族 T{{ clanTier }}/6</span>
        <button aria-label="关闭建国窗口" @click="emit('update:modelValue', false)">×</button>
      </header>

      <div class="scroll-body min-h-0 flex-1 overflow-y-auto">
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div class="min-w-0 space-y-2">
            <label class="block text-xs font-semibold">
              王国名称（1–6 个汉字）
              <input v-model="kingdomName" class="mt-1 w-full" maxlength="6" placeholder="请输入国号" aria-label="王国名称" />
            </label>
            <fieldset>
              <legend class="mb-1 text-xs font-semibold">王旗颜色</legend>
              <div class="grid grid-cols-4 gap-1.5">
                <button
                  v-for="option in flagOptions"
                  :key="option.id"
                  class="flex min-h-11 items-center justify-center gap-1 px-1 text-xs"
                  :aria-pressed="flagColor === option.id"
                  :title="option.label"
                  @click="flagColor = option.id"
                >
                  <span class="h-4 w-4 shrink-0 border border-white/60" :style="{ backgroundColor: option.color }" />
                  {{ option.label }}
                </button>
              </div>
            </fieldset>
            <fieldset>
              <legend class="mb-1 text-xs font-semibold">法理文化</legend>
              <div class="grid grid-cols-1 gap-1 sm:grid-cols-2">
                <button
                  v-for="culture in cultures"
                  :key="culture.id"
                  class="min-h-11 min-w-0 px-2 py-1 text-left text-xs"
                  :aria-pressed="cultureId === culture.id"
                  @click="cultureId = culture.id"
                >
                  <span class="block font-semibold">{{ culture.name }}</span>
                  <span class="block text-[11px] text-[#526b7d]">{{ culture.bonusSummary }}</span>
                </button>
              </div>
            </fieldset>
          </div>

          <fieldset class="min-w-0">
            <legend class="mb-1 flex w-full items-center justify-between text-xs font-semibold">
              <span>初始法案</span>
              <span class="tabular-nums text-[#76613C]">已选 {{ selectedPolicyIds.length }}/4</span>
            </legend>
            <div class="space-y-1">
              <button
                v-for="policy in policies"
                :key="policy.id"
                class="flex min-h-11 w-full items-center gap-2 px-2 py-1 text-left text-xs"
                :aria-pressed="selectedPolicyIds.includes(policy.id)"
                :disabled="!selectedPolicyIds.includes(policy.id) && selectedPolicyIds.length >= 4"
                @click="togglePolicy(policy.id)"
              >
                <span class="grid h-5 w-5 shrink-0 place-items-center rounded-md border border-[#c8af72] bg-[#fffdf4] text-[#8d621d]">{{ selectedPolicyIds.includes(policy.id) ? '✓' : '' }}</span>
                <span class="min-w-0">
                  <span class="block font-semibold">{{ policy.name }}</span>
                  <span class="block text-[11px] text-[#526b7d]">{{ policy.summary }}</span>
                </span>
              </button>
              <p v-if="!policies.length" class="ledger text-xs text-[#76613C]">暂无可选法案</p>
            </div>
          </fieldset>
        </div>
      </div>

      <footer class="shrink-0 flex-wrap">
        <div class="min-w-0 flex-1 text-xs">
          <p class="truncate">领地：{{ ownedFiefNames.length ? ownedFiefNames.join('、') : '暂无' }}</p>
          <p v-if="blockReason" class="truncate text-[#B8322A]" role="status">{{ blockReason }}</p>
        </div>
        <button class="min-h-11" @click="emit('update:modelValue', false)">取消</button>
        <button
          class="primary min-h-11"
          :disabled="!canConfirm || !/^[\u4e00-\u9fff]{1,6}$/.test(kingdomName.trim()) || !cultureId"
          @click="confirmFounding"
        >正式建国登基</button>
      </footer>
    </section>
  </div>
</template>
