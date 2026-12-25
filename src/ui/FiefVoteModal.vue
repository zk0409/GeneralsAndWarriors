<script setup lang="ts">
import { computed, ref, watch } from 'vue'

type InfluenceSpend = 0 | 20 | 50 | 100
type Candidate = { clanId: string; clanName: string; leaderName: string; isPlayer: boolean; fiefCount: number; supportPct: number; supporters: string[] }

const props = withDefaults(defineProps<{
  modelValue: boolean
  townName: string
  settlementTypeLabel?: string
  playerInfluence: number
  candidates: Candidate[]
  resolvedWinnerName?: string | null
}>(), {
  settlementTypeLabel: '新征城池',
  resolvedWinnerName: null,
})
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  vote: [clanId: string, influenceSpend: InfluenceSpend]
  close: []
}>()

const selectedClanId = ref('')
const influenceSpend = ref<InfluenceSpend>(0)
const spendOptions: Array<{ value: InfluenceSpend; label: string }> = [
  { value: 0, label: '弃权' }, { value: 20, label: '支持' }, { value: 50, label: '力挺' }, { value: 100, label: '拉票' },
]
const isResolved = computed(() => props.resolvedWinnerName !== null && props.resolvedWinnerName !== undefined)
const selectedCandidate = computed(() => props.candidates.find(candidate => candidate.clanId === selectedClanId.value))

// 城池或候选名单变化后，撤销旧投票草稿。
watch(() => [props.modelValue, props.townName, props.candidates] as const, ([open]) => {
  if (open) {
    selectedClanId.value = ''
    influenceSpend.value = 0
  }
})

function closeModal(): void {
  emit('update:modelValue', false)
  emit('close')
}

function castVote(): void {
  if (isResolved.value || !selectedCandidate.value || influenceSpend.value > props.playerInfluence) return
  emit('vote', selectedCandidate.value.clanId, influenceSpend.value)
}
</script>

<template>
  <div v-if="modelValue" class="fief-veil" @click.self="closeModal">
    <section class="fief-scroll" role="dialog" aria-modal="true" aria-labelledby="fief-title">
      <!-- 题首交代城池背景并展示玩家可投入的政治影响力。 -->
      <header class="fief-header">
        <span class="fief-seal" aria-hidden="true">印</span>
        <div class="fief-heading"><span class="fief-kicker">王国议事厅 · 封地归属表决</span><h2 id="fief-title">{{ townName }}</h2><span class="fief-type">{{ settlementTypeLabel }} · 家族推举</span></div>
        <div class="fief-influence"><span>可用影响力</span><b>{{ playerInfluence }}</b><small>政治资本</small></div>
        <button class="fief-close" aria-label="关闭封地表决" @click="closeModal">×</button>
      </header>

      <!-- 三大家族横向并列，支持名单在窄视口中可继续滚阅。 -->
      <div class="fief-body min-h-0 flex-1 overflow-y-auto">
        <div v-if="candidates.length" class="fief-candidates">
          <button
            v-for="(candidate, index) in candidates"
            :key="candidate.clanId"
            class="fief-candidate"
            :class="{ 'fief-candidate--selected': selectedClanId === candidate.clanId, 'fief-candidate--winner': isResolved && resolvedWinnerName === candidate.clanName }"
            :aria-pressed="selectedClanId === candidate.clanId"
            :disabled="isResolved"
            @click="selectedClanId = candidate.clanId"
          >
            <span class="fief-candidate-top"><span class="fief-rank">候选 · 0{{ index + 1 }}</span><span v-if="candidate.isPlayer" class="fief-player">王室家族</span><span v-if="isResolved && resolvedWinnerName === candidate.clanName" class="fief-winner-mark">✦ 已获分封</span></span>
            <strong class="fief-clan">{{ candidate.clanName }}</strong>
            <span class="fief-leader">推举领主 · {{ candidate.leaderName }}</span>
            <span class="fief-support-label"><span>当前支持率</span><b>{{ Math.max(0, Math.min(100, candidate.supportPct)) }}%</b></span>
            <span class="fief-track"><span class="fief-track-fill" :style="{ width: `${Math.max(0, Math.min(100, candidate.supportPct))}%` }" /></span>
            <span class="fief-domain"><span>现有领地</span><b>{{ candidate.fiefCount }} 处</b></span>
            <span class="fief-supporters-title">支持此家族的领主</span>
            <span class="fief-supporters">{{ candidate.supporters.length ? candidate.supporters.join(' · ') : '尚无领主表态' }}</span>
          </button>
        </div>
        <div v-else class="fief-empty">暂无可参与表决的候选家族</div>
      </div>

      <!-- 未揭晓时选择影响力档位并提交；表决完成后显示封地结果。 -->
      <footer class="fief-footer">
        <div class="fief-spending" aria-label="投入影响力档位">
          <span class="fief-spending-label">{{ isResolved ? '最终分封' : '投入影响力' }}</span>
          <template v-if="!isResolved">
            <button
              v-for="option in spendOptions"
              :key="option.value"
              class="fief-spend"
              :class="{ 'fief-spend--active': influenceSpend === option.value }"
              :aria-pressed="influenceSpend === option.value"
              :disabled="option.value > playerInfluence"
              @click="influenceSpend = option.value"
            >{{ option.label }} <b>{{ option.value }}</b></button>
          </template>
          <span v-else class="fief-final-winner">{{ resolvedWinnerName || '表决未决' }}</span>
        </div>
        <button v-if="!isResolved" class="fief-primary" :disabled="!selectedCandidate || influenceSpend > playerInfluence" @click="castVote">投出选票</button>
        <button v-else class="fief-primary" @click="closeModal">确认分封 · 返回议事厅</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.fief-veil {
  position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; overflow: hidden;
  padding: max(8px, var(--safe-area-top)) max(10px, var(--safe-area-right)) max(8px, var(--safe-area-bottom)) max(10px, var(--safe-area-left));
  background: radial-gradient(ellipse at 50% 35%, #b7e4f545, #334d6d73); color: #34445b; backdrop-filter: blur(3px);
  font-family: "Noto Serif SC", "Songti SC", serif;
}
.fief-scroll {
  display: flex; width: min(844px, 100%); height: min(390px, 100%); min-height: 0; flex-direction: column; overflow: hidden;
  border: 1px solid #e3c27a; border-radius: 20px; background: linear-gradient(135deg, #fffefaf5, #fcf8f0eb 60%, #edf6faf0); backdrop-filter: blur(10px);
  box-shadow: inset 0 0 0 3px #ffffff9c, 0 18px 48px #29364840;
}
.fief-header { display: flex; min-width: 0; flex: 0 0 78px; align-items: center; gap: 12px; padding: 7px 16px; border-bottom: 1px solid #e3c27a; background: linear-gradient(105deg, #f1f9ff, #fff8e8); color: #344b65; }
.fief-seal { display: grid; width: 47px; height: 47px; flex: 0 0 47px; place-items: center; border: 1px solid #e3c27a; border-radius: 14px; background: #fff8e8; color: #a87422; font-size: 20px; box-shadow: inset 0 0 0 3px #fffdf7; }
.fief-heading { min-width: 0; flex: 1; }
.fief-kicker { display: block; color: #9a681f; font-size: 10px; letter-spacing: .14em; }
.fief-heading h2 { overflow: hidden; margin: 1px 0; font-size: 21px; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }
.fief-type { color: #66758a; font-size: 10px; }
.fief-influence { display: grid; min-width: 83px; grid-template-columns: auto auto; align-items: baseline; gap: 0 5px; padding: 5px 9px; border: 1px solid #e4cc91; border-radius: 12px; background: #fffdf4d9; }
.fief-influence span { color: #7e6a44; font-size: 9px; }.fief-influence b { color: #9a681f; font-size: 18px; font-variant-numeric: tabular-nums; }
.fief-influence small { grid-column: 1 / -1; color: #788599; font-size: 8px; }
.fief-close { width: 44px; height: 44px; flex: 0 0 44px; border: 1px solid #b8d5df; background: linear-gradient(#fff, #e8f5fa); color: #3f718c; font-size: 25px; }
.fief-body { box-sizing: border-box; min-width: 0; overflow-x: auto; padding: 10px 14px; overscroll-behavior: contain; scrollbar-color: #96703e #ad8a512c; scrollbar-width: thin; }
.fief-candidates { display: grid; min-width: 590px; height: 100%; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.fief-candidate { display: flex; min-width: 0; min-height: 0; flex-direction: column; align-items: stretch; gap: 5px; padding: 8px 10px; border: 1px solid #e0d9c7; border-top: 2px solid #e3c27a; border-radius: 14px; background: linear-gradient(154deg, #fffefa, #f2f6f5); color: #3d4e64; text-align: left; transition: border-color .12s, box-shadow .12s, transform .12s; }
.fief-candidate:hover:not(:disabled), .fief-candidate--selected { transform: translateY(-1px); border-color: #d7a34d; background: linear-gradient(#fffefa, #fff0cf); color: #3d4e64; box-shadow: inset 0 0 0 1px #eacb86, 0 3px 9px #765a2620; text-shadow: none; }
.fief-candidate:disabled { cursor: default; }.fief-candidate--winner { border-color: #688655; box-shadow: inset 0 0 0 1px #6886556e; }
.fief-candidate-top { display: flex; min-height: 17px; align-items: center; justify-content: space-between; gap: 4px; }
.fief-rank { color: #8b744e; font-size: 9px; letter-spacing: .1em; }.fief-player, .fief-winner-mark { color: #53724c; font-size: 9px; font-weight: 700; }
.fief-clan { overflow: hidden; font-size: 16px; text-overflow: ellipsis; white-space: nowrap; }.fief-leader { color: #75664f; font-size: 10px; }
.fief-support-label, .fief-domain { display: flex; align-items: center; justify-content: space-between; color: #78684f; font-size: 10px; }
.fief-support-label b { color: #795b32; font-variant-numeric: tabular-nums; }.fief-track { height: 7px; overflow: hidden; border: 1px solid #9d835460; background: #79644624; }
.fief-track { border-color: #d4dfdf; border-radius: 999px; background: #e4edef; }
.fief-track-fill { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #72c798, #efc56b); box-shadow: inset 0 1px #ffffff88; transition: width .2s; }
.fief-domain { padding-top: 2px; border-top: 1px solid #a3875c39; }.fief-domain b { color: #493927; }
.fief-supporters-title { margin-top: auto; color: #826c49; font-size: 9px; }.fief-supporters { display: -webkit-box; min-height: 29px; overflow: hidden; color: #544735; font-size: 10px; line-height: 1.45; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.fief-empty { display: grid; height: 100%; place-items: center; color: #806b4a; font-size: 13px; }
.fief-footer { display: flex; min-height: 65px; flex: 0 0 65px; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 14px; border-top: 1px solid #e3c27a; background: #f3f7f4d9; }
.fief-spending { display: flex; min-width: 0; align-items: center; gap: 6px; }.fief-spending-label { flex: 0 0 auto; margin-right: 2px; color: #756147; font-size: 10px; }
.fief-spend { display: flex; min-width: 56px; min-height: 44px; flex-direction: column; align-items: center; justify-content: center; padding: 2px 7px; border: 1px solid #c2d8df; background: linear-gradient(#fff, #eaf4f7); color: #48647a; font-size: 9px; line-height: 1.15; }
.fief-spend b { color: #90621b; font-size: 12px; font-variant-numeric: tabular-nums; }.fief-spend--active { border-color: #dca13e; background: linear-gradient(#ffe8ac, #f3bb57); color: #684817; box-shadow: inset 0 1px #fff9df, 0 3px 8px #ba8c352b; text-shadow: none; }
.fief-spend:disabled { border-color: #d3dee4; background: #eaf0f3; color: #80909d; opacity: .76; cursor: not-allowed; }.fief-spend:disabled b { color: inherit; }.fief-final-winner { overflow: hidden; color: #426241; font-size: 14px; font-weight: 800; text-overflow: ellipsis; white-space: nowrap; }
.fief-primary { min-width: 137px; min-height: 46px; padding: 0 14px; border: 1px solid #df9e3c; border-radius: 999px; background: linear-gradient(#ffcf70, #e88b28); color: #684417; font-size: 12px; font-weight: 800; }
.fief-primary:disabled { border-color: #d3dee4; background: #eaf0f3; color: #80909d; opacity: .76; cursor: not-allowed; }
@media (max-width: 620px) {
  .fief-header { flex-basis: 70px; gap: 7px; padding-inline: 8px; }.fief-seal { width: 38px; height: 38px; flex-basis: 38px; }
  .fief-influence { min-width: 68px; padding-inline: 5px; }.fief-body { padding-inline: 8px; }.fief-candidates { min-width: 550px; gap: 7px; }
  .fief-candidate { padding-inline: 7px; }.fief-footer { padding-inline: 7px; gap: 5px; }.fief-spending { gap: 3px; }
  .fief-spending-label { display: none; }.fief-spend { min-width: 48px; padding-inline: 4px; }.fief-primary { min-width: 112px; padding-inline: 8px; font-size: 10px; }
}
@media (prefers-reduced-motion: reduce) { .fief-candidate, .fief-track-fill { transition: none; } }
</style>
