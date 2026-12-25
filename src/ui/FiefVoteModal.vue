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
  background: radial-gradient(ellipse at 50% 40%, #30313bdc, #111216f2 78%); color: #30281f;
  font-family: "Noto Serif SC", "Songti SC", serif;
}
.fief-scroll {
  display: flex; width: min(844px, 100%); height: min(390px, 100%); min-height: 0; flex-direction: column; overflow: hidden;
  border: 2px solid #a8834d; background: repeating-linear-gradient(122deg, #714d1a08 0 1px, transparent 1px 5px), radial-gradient(ellipse at 50% 35%, #fff6e0, #eadbbd 75%, #d1b88b);
  box-shadow: inset 0 0 28px #8a611a35, 0 18px 62px #000b;
}
.fief-header { display: flex; min-width: 0; flex: 0 0 78px; align-items: center; gap: 12px; padding: 7px 16px; border-bottom: 2px solid #ad8851; background: linear-gradient(135deg, #30333a, #191a1e 67%, #272329); color: #f3dfb6; }
.fief-seal { display: grid; width: 47px; height: 47px; flex: 0 0 47px; place-items: center; border: 1px solid #c7a267; color: #ebd393; font-size: 20px; box-shadow: inset 0 0 0 3px #c7a26724; }
.fief-heading { min-width: 0; flex: 1; }
.fief-kicker { display: block; color: #d0bb91; font-size: 10px; letter-spacing: .14em; }
.fief-heading h2 { overflow: hidden; margin: 1px 0; font-size: 21px; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }
.fief-type { color: #cbbd9f; font-size: 10px; }
.fief-influence { display: grid; min-width: 83px; grid-template-columns: auto auto; align-items: baseline; gap: 0 5px; padding: 5px 9px; border: 1px solid #b99c675c; background: #fff7dc0b; }
.fief-influence span { color: #ddccaa; font-size: 9px; }.fief-influence b { color: #f4da93; font-size: 18px; font-variant-numeric: tabular-nums; }
.fief-influence small { grid-column: 1 / -1; color: #b9aa8e; font-size: 8px; }
.fief-close { width: 44px; height: 44px; flex: 0 0 44px; border: 1px solid #ac8958; background: #201f20; color: #f3e0bd; font-size: 25px; }
.fief-body { box-sizing: border-box; min-width: 0; overflow-x: auto; padding: 10px 14px; overscroll-behavior: contain; scrollbar-color: #96703e #ad8a512c; scrollbar-width: thin; }
.fief-candidates { display: grid; min-width: 590px; height: 100%; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.fief-candidate { display: flex; min-width: 0; min-height: 0; flex-direction: column; align-items: stretch; gap: 5px; padding: 8px 10px; border: 1px solid #af9465; border-top: 2px solid #d0b578; background: linear-gradient(154deg, #fff9e8d9, #e7d8b9dc); color: #332a20; text-align: left; transition: border-color .12s, box-shadow .12s, transform .12s; }
.fief-candidate:hover:not(:disabled), .fief-candidate--selected { transform: translateY(-1px); border-color: #bd9147; box-shadow: inset 0 0 0 1px #cba76185, 0 2px 7px #55350c24; }
.fief-candidate:disabled { cursor: default; }.fief-candidate--winner { border-color: #688655; box-shadow: inset 0 0 0 1px #6886556e; }
.fief-candidate-top { display: flex; min-height: 17px; align-items: center; justify-content: space-between; gap: 4px; }
.fief-rank { color: #8b744e; font-size: 9px; letter-spacing: .1em; }.fief-player, .fief-winner-mark { color: #53724c; font-size: 9px; font-weight: 700; }
.fief-clan { overflow: hidden; font-size: 16px; text-overflow: ellipsis; white-space: nowrap; }.fief-leader { color: #75664f; font-size: 10px; }
.fief-support-label, .fief-domain { display: flex; align-items: center; justify-content: space-between; color: #78684f; font-size: 10px; }
.fief-support-label b { color: #795b32; font-variant-numeric: tabular-nums; }.fief-track { height: 7px; overflow: hidden; border: 1px solid #9d835460; background: #79644624; }
.fief-track-fill { display: block; height: 100%; background: linear-gradient(90deg, #68774f, #bc9b52); box-shadow: inset 0 1px #ffffff55; transition: width .2s; }
.fief-domain { padding-top: 2px; border-top: 1px solid #a3875c39; }.fief-domain b { color: #493927; }
.fief-supporters-title { margin-top: auto; color: #826c49; font-size: 9px; }.fief-supporters { display: -webkit-box; min-height: 29px; overflow: hidden; color: #544735; font-size: 10px; line-height: 1.45; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.fief-empty { display: grid; height: 100%; place-items: center; color: #806b4a; font-size: 13px; }
.fief-footer { display: flex; min-height: 65px; flex: 0 0 65px; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 14px; border-top: 1px solid #aa814b; background: #c1a16a47; }
.fief-spending { display: flex; min-width: 0; align-items: center; gap: 6px; }.fief-spending-label { flex: 0 0 auto; margin-right: 2px; color: #756147; font-size: 10px; }
.fief-spend { display: flex; min-width: 56px; min-height: 44px; flex-direction: column; align-items: center; justify-content: center; padding: 2px 7px; border: 1px solid #aa8856; background: linear-gradient(#44464b, #25262a); color: #eee0c3; font-size: 9px; line-height: 1.15; }
.fief-spend b { color: #f1d58f; font-size: 12px; font-variant-numeric: tabular-nums; }.fief-spend--active { border-color: #e0bd76; background: linear-gradient(#82663c, #574329); box-shadow: inset 0 0 0 1px #f0d18d5c; }
.fief-spend:disabled { opacity: .4; cursor: not-allowed; }.fief-final-winner { overflow: hidden; color: #426241; font-size: 14px; font-weight: 800; text-overflow: ellipsis; white-space: nowrap; }
.fief-primary { min-width: 137px; min-height: 46px; padding: 0 14px; border: 1px solid #ddba77; background: linear-gradient(#963e30, #60241f); color: #ffebc2; font-size: 12px; font-weight: 800; }
.fief-primary:disabled { opacity: .44; cursor: not-allowed; }
@media (max-width: 620px) {
  .fief-header { flex-basis: 70px; gap: 7px; padding-inline: 8px; }.fief-seal { width: 38px; height: 38px; flex-basis: 38px; }
  .fief-influence { min-width: 68px; padding-inline: 5px; }.fief-body { padding-inline: 8px; }.fief-candidates { min-width: 550px; gap: 7px; }
  .fief-candidate { padding-inline: 7px; }.fief-footer { padding-inline: 7px; gap: 5px; }.fief-spending { gap: 3px; }
  .fief-spending-label { display: none; }.fief-spend { min-width: 48px; padding-inline: 4px; }.fief-primary { min-width: 112px; padding-inline: 8px; font-size: 10px; }
}
@media (prefers-reduced-motion: reduce) { .fief-candidate, .fief-track-fill { transition: none; } }
</style>
