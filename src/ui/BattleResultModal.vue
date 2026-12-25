<script setup lang="ts">
import { computed } from 'vue'
import type { BattleResultSummary, TroopConfig } from '../types/battle'
import troopsData from '../config/troops.json'

const props = withDefaults(defineProps<{
  modelValue: boolean
  result: BattleResultSummary | null
  primaryActionLabel?: string
  secondaryActionLabel?: string
}>(), {
  primaryActionLabel: '再来一战（50v50）',
  secondaryActionLabel: '关闭结算',
})
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  rematch: []
  close: []
}>()

const troopNames = new Map((troopsData as TroopConfig[]).map((troop) => [troop.id, troop.name]))
const lootNames: Record<string, string> = {
  battleSpoils: '战场缴获',
  fieldSupplies: '军需补给',
}
const victory = computed(() => {
  const result = props.result
  if (!result) return false
  return result.victory ?? (result.enemy.surviving === 0 || result.player.surviving >= result.enemy.surviving)
})
const duration = computed(() => {
  const seconds = Math.max(0, Math.floor(props.result?.durationSec ?? 0))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
})
const playerLosses = computed(() => Object.entries(props.result?.player.casualtiesByTroop ?? {})
  .filter(([, losses]) => losses.wounded > 0 || losses.killed > 0)
  .map(([id, losses]) => ({ id, name: troopNames.get(id) ?? id, ...losses })))
const enemyLosses = computed(() => Object.entries(props.result?.enemy.casualtiesByTroop ?? {})
  .filter(([, losses]) => losses.wounded > 0 || losses.killed > 0)
  .map(([id, losses]) => ({ id, name: troopNames.get(id) ?? id, ...losses })))

function closeModal(): void {
  emit('update:modelValue', false)
  emit('close')
}

function rematch(): void {
  emit('update:modelValue', false)
  emit('rematch')
}
</script>

<template>
  <Transition name="result-modal">
    <div v-if="modelValue" class="fixed inset-0 z-40 flex items-start justify-center overflow-hidden bg-[#171A17]/78 px-[max(0.75rem,var(--safe-area-left))] pt-[max(0.75rem,var(--safe-area-top))] pb-[max(0.75rem,var(--safe-area-bottom))] backdrop-blur-sm" role="presentation" @click.self="closeModal">
      <section
        v-if="result"
        class="relative my-auto flex max-h-[calc(100dvh-max(1.5rem,var(--safe-area-top))-max(1.5rem,var(--safe-area-bottom)))] w-full max-w-3xl flex-col overflow-hidden border border-[#9C7639] bg-[#F5EFE2] text-[#1F1E1C] shadow-[0_24px_80px_#10151099]"
        :style="{ maxHeight: 'calc(100dvh - max(1.5rem, var(--safe-area-top)) - max(1.5rem, var(--safe-area-bottom)))' }"
        role="dialog"
        aria-modal="true"
        aria-labelledby="battle-result-title"
      >
        <div class="pointer-events-none absolute inset-[5px] border border-[#9C7639]/35" />
        <div class="relative flex min-h-0 flex-1 flex-col p-4 sm:p-6">
          <header class="shrink-0 border-b border-[#9C7639]/45 pb-3 text-center">
            <div class="mb-2 text-[10px] tracking-[0.42em] text-[#76613C]">山河纪 · 战后录</div>
            <h2 id="battle-result-title" class="text-3xl font-bold tracking-[0.2em] sm:text-4xl" :class="victory ? 'text-[#9C7639]' : 'text-[#C83E37]'">
              {{ victory ? '此战告捷' : '整军再战' }}
            </h2>
            <div class="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-[#625B50]">
              <span>战时 {{ duration }}</span>
              <span>主角最高连斩 {{ result.killStreak }}</span>
            </div>
          </header>

          <div class="min-h-0 flex-1 overflow-y-auto pr-1">
          <div class="mt-3 grid grid-cols-3 gap-2 border border-[#9C7639]/40 bg-[#EFE7D7] p-3 text-center">
            <div><div class="text-[10px] tracking-[0.16em] text-[#76613C]">我军存活</div><strong class="mt-1 block text-xl tabular-nums">{{ result.player.surviving }}</strong></div>
            <div><div class="text-[10px] tracking-[0.16em] text-[#76613C]">伤兵合计</div><strong class="mt-1 block text-xl tabular-nums">{{ result.player.wounded + result.enemy.wounded }}</strong></div>
            <div><div class="text-[10px] tracking-[0.16em] text-[#76613C]">阵亡合计</div><strong class="mt-1 block text-xl tabular-nums">{{ result.player.killed + result.enemy.killed }}</strong></div>
          </div>

          <div class="mt-3 grid gap-3 sm:grid-cols-2">
            <article class="border border-[#9C7639]/35 bg-white/35 p-3">
              <div class="flex items-center justify-between border-b border-[#9C7639]/25 pb-2">
                <h3 class="font-bold tracking-[0.12em] text-[#9C7639]">我军战损</h3>
                <span class="text-[10px] text-[#76613C]">存活 {{ result.player.surviving }}</span>
              </div>
              <div class="mt-2 flex gap-4 text-[11px] tabular-nums"><span>伤兵 <b>{{ result.player.wounded }}</b></span><span>阵亡 <b>{{ result.player.killed }}</b></span></div>
              <ul v-if="playerLosses.length" class="mt-2 space-y-1 text-[10px] text-[#514C43]">
                <li v-for="loss in playerLosses" :key="loss.id" class="flex justify-between gap-2"><span>{{ loss.name }}</span><span>伤 {{ loss.wounded }} · 亡 {{ loss.killed }}</span></li>
              </ul>
              <p v-else class="mt-2 text-[10px] text-[#76613C]">暂无伤亡记录</p>
            </article>

            <article class="border border-[#9C7639]/35 bg-white/35 p-3">
              <div class="flex items-center justify-between border-b border-[#9C7639]/25 pb-2">
                <h3 class="font-bold tracking-[0.12em] text-[#2B4C7E]">敌军战损</h3>
                <span class="text-[10px] text-[#76613C]">存活 {{ result.enemy.surviving }}</span>
              </div>
              <div class="mt-2 flex gap-4 text-[11px] tabular-nums"><span>伤兵 <b>{{ result.enemy.wounded }}</b></span><span>阵亡 <b>{{ result.enemy.killed }}</b></span></div>
              <ul v-if="enemyLosses.length" class="mt-2 space-y-1 text-[10px] text-[#514C43]">
                <li v-for="loss in enemyLosses" :key="loss.id" class="flex justify-between gap-2"><span>{{ loss.name }}</span><span>伤 {{ loss.wounded }} · 亡 {{ loss.killed }}</span></li>
              </ul>
              <p v-else class="mt-2 text-[10px] text-[#76613C]">暂无伤亡记录</p>
            </article>
          </div>

          <article class="mt-3 border border-[#9C7639]/45 bg-[#EFE7D7] p-3">
            <h3 class="text-xs font-bold tracking-[0.2em] text-[#76613C]">战果收获</h3>
            <div class="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
              <span>经验 <b class="text-[#9C7639]">+{{ result.experienceGained }}</b></span>
              <span>铜钱 <b class="text-[#9C7639]">+{{ result.copperGained }}</b></span>
            </div>
            <div class="mt-2 flex flex-wrap gap-2">
              <span v-for="item in result.loot" :key="item.itemId" class="border border-[#9C7639]/45 bg-[#F5EFE2] px-2 py-1 text-[10px]">
                {{ lootNames[item.itemId] ?? item.itemId }} ×{{ item.quantity }}
              </span>
              <span v-if="result.loot.length === 0" class="text-[10px] text-[#76613C]">暂无战利品</span>
            </div>
          </article>

          </div>
          <footer class="mt-3 grid shrink-0 gap-2 border-t border-[#9C7639]/35 pt-3 sm:grid-cols-[1fr_auto]">
            <button class="min-h-12 border border-[#9C7639] bg-[#C83E37] px-5 font-bold tracking-[0.1em] text-[#FFF7E8] shadow-sm transition-colors hover:bg-[#AD332E]" @click="rematch">{{ primaryActionLabel }}</button>
            <button class="min-h-12 border border-[#9C7639]/60 bg-transparent px-5 text-sm text-[#514C43] transition-colors hover:bg-[#E9DDC6]" @click="closeModal">{{ secondaryActionLabel }}</button>
          </footer>
        </div>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.result-modal-enter-active,.result-modal-leave-active{transition:opacity .18s ease}
.result-modal-enter-active section,.result-modal-leave-active section{transition:transform .18s ease}
.result-modal-enter-from,.result-modal-leave-to{opacity:0}
.result-modal-enter-from section,.result-modal-leave-to section{transform:translateY(10px)}
</style>
