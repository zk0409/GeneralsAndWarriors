<script setup lang="ts">
import { computed, ref, watch } from 'vue'

type PersuasionStage = 'persuade' | 'barter' | 'success' | 'failed'
type PersuasionOption = { id: string; label: string; traitLabel: string; chancePct: number; critPct: number; description?: string }

const props = withDefaults(defineProps<{
  modelValue: boolean
  lordName: string
  clanName: string
  factionName: string
  charmLevel: number
  relation: number
  isLandless: boolean
  stage: PersuasionStage
  round: number
  maxRounds?: number
  successes: number
  requiredSuccesses: number
  options: PersuasionOption[]
  barterGoldRequired: number
  playerGold: number
  bringsFiefs?: boolean
  logMessages?: string[]
}>(), {
  maxRounds: 4,
  bringsFiefs: false,
  logMessages: () => [],
})
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  selectOption: [optionId: string]
  confirmBarter: [withFiefPromise: boolean]
  close: []
}>()

const withFiefPromise = ref(false)
const canAfford = computed(() => props.playerGold >= props.barterGoldRequired)
const progressRound = computed(() => Math.max(1, Math.min(4, Math.floor(props.round))))
const hasExistingFiefs = computed(() => props.bringsFiefs && !props.isLandless)
const resultWon = computed(() => props.stage === 'success')

// 重开或进入议价阶段时清空旧的分封承诺。
watch(() => [props.modelValue, props.stage] as const, ([open, stage]) => {
  if (open && stage === 'barter') withFiefPromise.value = false
})

function closeModal(): void {
  emit('update:modelValue', false)
  emit('close')
}

function confirmBarter(): void {
  if (!canAfford.value) return
  emit('confirmBarter', withFiefPromise.value)
}
</script>

<template>
  <div v-if="modelValue" class="persuasion-veil" @click.self="closeModal">
    <section class="persuasion-scroll" role="dialog" aria-modal="true" aria-labelledby="persuasion-title">
      <!-- 顶栏同时呈现领主来历、谈判加成与四轮圆点进度。 -->
      <header class="persuasion-header">
        <span class="persuasion-portrait" aria-hidden="true">✦</span>
        <div class="persuasion-identity">
          <span class="persuasion-kicker">王廷密谈 · 领主归附</span>
          <h2 id="persuasion-title">{{ lordName }}</h2>
          <span class="persuasion-line">{{ clanName }} 家族 · 原属 {{ factionName }}</span>
          <div class="persuasion-badges">
            <span>魅力 {{ charmLevel }}</span><span>好感 {{ relation >= 0 ? '+' : '' }}{{ relation }}</span>
            <span :class="isLandless ? 'is-landless' : 'has-fiefs'">{{ isLandless ? '无地游侠' : hasExistingFiefs ? '麾下有地' : '封地未明' }}</span>
          </div>
        </div>
        <div class="persuasion-progress" aria-label="四轮说服进度">
          <span v-for="index in 4" :key="index" class="persuasion-pip" :class="{ 'persuasion-pip--lit': index < progressRound || (index === progressRound && successes > 0) }">
            <b>{{ String(index).padStart(2, '0') }}</b>
          </span>
        </div>
        <button class="persuasion-close" aria-label="结束会谈" @click="closeModal">×</button>
      </header>

      <!-- 对话记录与选择区共用可滚动正文，底部操作栏始终可见。 -->
      <div class="persuasion-body min-h-0 flex-1 overflow-y-auto">
        <template v-if="stage === 'persuade'">
          <div class="persuasion-roundline">
            <div><span class="persuasion-kicker">耳语与誓言</span><strong>第 {{ progressRound }} / {{ Math.min(4, Math.max(1, maxRounds)) }} 轮说服</strong></div>
            <span class="persuasion-score">进展 <b>{{ successes }}</b> / {{ requiredSuccesses }}</span>
          </div>
          <div v-if="options.length" class="persuasion-options">
            <button v-for="option in options" :key="option.id" class="persuasion-option" @click="emit('selectOption', option.id)">
              <span class="persuasion-option-copy">
                <strong>{{ option.label }}</strong>
                <small>{{ option.description || '以言辞与诚意打动这位领主。' }}</small>
              </span>
              <span class="persuasion-trait">{{ option.traitLabel }}</span>
              <span class="persuasion-chances"><b>{{ option.chancePct }}%</b><small>成功率</small></span>
              <span class="persuasion-critical"><b>{{ option.critPct }}%</b><small>暴击率</small></span>
              <span class="persuasion-arrow" aria-hidden="true">›</span>
            </button>
          </div>
          <p v-else class="persuasion-empty">暂无可用论点，静候下一道王命。</p>
          <section class="persuasion-log" aria-label="游说对话记录">
            <span class="persuasion-log-mark" aria-hidden="true">卷</span>
            <div v-if="logMessages.length" class="persuasion-log-lines">
              <p v-for="(message, index) in logMessages" :key="`${index}-${message}`">{{ message }}</p>
            </div>
            <p v-else class="persuasion-log-idle">席间烛火微摇，领主正等候你的开场白。</p>
          </section>
        </template>

        <section v-else-if="stage === 'barter'" class="persuasion-bar"><span class="persuasion-bar-seal" aria-hidden="true">银</span>
          <div class="persuasion-bar-copy">
            <span class="persuasion-kicker">盟约已动其心 · 请立下最后信约</span>
            <h3>向 {{ clanName }} 家族支付归附彩礼</h3>
            <p>一次性礼金 <b>{{ barterGoldRequired }}</b> 第纳尔 <span :class="canAfford ? 'enough-gold' : 'short-gold'">（国库 {{ playerGold }}）</span></p>
            <button class="persuasion-promise" :aria-pressed="withFiefPromise" @click="withFiefPromise = !withFiefPromise">
              <span class="persuasion-checkbox" aria-hidden="true">{{ withFiefPromise ? '✓' : '' }}</span>
              <span>{{ hasExistingFiefs ? '允诺携城与封地归附' : '承诺分封一处王国领地' }}</span>
              <small>{{ hasExistingFiefs ? '接受者将带来现有家族封地' : '在盟约中写入新封地的许诺' }}</small>
            </button>
          </div>
        </section>

        <section v-else class="persuasion-result" :class="{ 'persuasion-result--lost': !resultWon }">
          <span class="persuasion-result-seal" aria-hidden="true">{{ resultWon ? '盟' : '拒' }}</span>
          <span class="persuasion-kicker">{{ resultWon ? '盟书既成 · 家族易帜' : '密谈落幕 · 忠誓未动' }}</span>
          <h3>{{ resultWon ? `${clanName} 家族归附王庭` : `${lordName} 拒绝了你的提议` }}</h3>
          <p>{{ resultWon ? '新的盟友将与王国共赴下一场风暴。' : '此番劝说已告终，家族仍效忠于原有王国。' }}</p>
        </section>
      </div>

      <!-- 议价按钮会核对国库余额；其余阶段由玩家主动结束会谈。 -->
      <footer class="persuasion-footer">
        <span class="persuasion-footer-note" v-if="stage === 'persuade'">择一论点，展开本轮交锋</span>
        <span class="persuasion-footer-note" v-else-if="stage === 'barter'">{{ canAfford ? '礼金备妥，可缔结盟约' : `尚缺 ${barterGoldRequired - playerGold} 第纳尔` }}</span>
        <span class="persuasion-footer-note" v-else>{{ resultWon ? '盟约已载入家族史册' : '保全王国颜面，择日再议' }}</span>
        <button v-if="stage === 'barter'" class="persuasion-primary" :disabled="!canAfford" @click="confirmBarter">支付彩礼 · 欢迎倒戈</button>
        <button v-else-if="stage === 'success' || stage === 'failed'" class="persuasion-primary" @click="closeModal">关闭并返回</button>
        <button v-else class="persuasion-secondary" @click="closeModal">暂离密谈</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.persuasion-veil {
  position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; overflow: hidden;
  padding: max(8px, var(--safe-area-top)) max(10px, var(--safe-area-right)) max(8px, var(--safe-area-bottom)) max(10px, var(--safe-area-left));
  background: radial-gradient(ellipse at 50% 35%, #b7e4f545, #334d6d73); color: #34445b; backdrop-filter: blur(3px);
  font-family: "Noto Serif SC", "Songti SC", serif;
}
.persuasion-scroll {
  display: flex; width: min(844px, 100%); height: min(390px, 100%); min-height: 0; flex-direction: column; overflow: hidden;
  border: 1px solid #e3c27a; border-radius: 20px; background: linear-gradient(135deg, #fffefaf5, #fcf8f0eb 60%, #edf6faf0); backdrop-filter: blur(10px);
  box-shadow: inset 0 0 0 3px #ffffff9c, 0 18px 48px #29364840;
}
.persuasion-header {
  display: flex; min-width: 0; min-height: 0; flex: 0 0 96px; align-items: center; gap: 11px; padding: 8px 14px;
  border-bottom: 1px solid #e3c27a; background: linear-gradient(105deg, #f1f9ff, #fff8e8); color: #344b65;
}
.persuasion-portrait { display: grid; width: 48px; height: 48px; flex: 0 0 48px; place-items: center; border: 1px solid #e3c27a; border-radius: 50%; background: linear-gradient(#fffdf7, #f6e8c5); color: #aa7623; font-size: 27px; }
.persuasion-identity { min-width: 0; flex: 1; }
.persuasion-kicker { display: block; color: #9a7743; font-size: 10px; letter-spacing: .15em; }
.persuasion-header .persuasion-kicker { color: #9a681f; }
.persuasion-identity h2 { overflow: hidden; margin: 1px 0; font-size: 20px; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }
.persuasion-line { display: block; overflow: hidden; color: #66758a; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.persuasion-badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
.persuasion-badges span { padding: 2px 6px; border: 1px solid #d6c79e; border-radius: 999px; background: #fffdf4c9; color: #716142; font-size: 9px; }
.persuasion-badges .is-landless { color: #98651d; }
.persuasion-badges .has-fiefs { color: #36724e; }
.persuasion-progress { display: flex; flex: 0 0 auto; gap: 5px; }
.persuasion-pip { display: grid; width: 31px; height: 31px; place-items: center; border: 1px solid #cbdbe0; border-radius: 50%; background: #f6fafb; color: #74849a; font-size: 9px; }
.persuasion-pip--lit { border-color: #e0b25a; background: radial-gradient(circle at 40% 30%, #fff5c4, #f5c162); color: #8d5e17; box-shadow: 0 0 10px #eac36759, inset 0 1px #fff; }
.persuasion-close { width: 44px; height: 44px; flex: 0 0 44px; border: 1px solid #b8d5df; background: linear-gradient(#fff, #e8f5fa); color: #3f718c; font-size: 25px; }
.persuasion-body { box-sizing: border-box; min-width: 0; padding: 10px 15px; overscroll-behavior: contain; scrollbar-color: #96703e #ad8a512c; scrollbar-width: thin; }
.persuasion-roundline { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.persuasion-roundline > div { display: flex; align-items: baseline; gap: 9px; }
.persuasion-roundline strong { font-size: 13px; }
.persuasion-score { color: #756044; font-size: 11px; }
.persuasion-score b { color: #89612c; font-size: 15px; font-variant-numeric: tabular-nums; }
.persuasion-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.persuasion-option {
  display: flex; min-width: 0; min-height: 58px; align-items: center; gap: 8px; padding: 6px 9px;
  border: 1px solid #e1d8bf; border-left: 3px solid #e2ba6b; border-radius: 12px; background: linear-gradient(100deg, #fffefa, #f3f6f5);
  color: #405169; text-align: left; transition: border-color .12s, background .12s;
}
.persuasion-option:hover { border-color: #d0a75c; background: #fff5dcea; }
.persuasion-option-copy { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 2px; }
.persuasion-option-copy strong { overflow: hidden; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.persuasion-option-copy small { overflow: hidden; color: #71614b; font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.persuasion-trait { max-width: 82px; overflow: hidden; padding: 3px 5px; border: 1px solid #dec895; border-radius: 999px; background: #fff9e9; color: #8c641f; font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.persuasion-chances, .persuasion-critical { display: flex; min-width: 35px; flex-direction: column; align-items: center; }
.persuasion-chances b, .persuasion-critical b { color: #386748; font-size: 13px; font-variant-numeric: tabular-nums; }
.persuasion-critical b { color: #94662b; }
.persuasion-chances small, .persuasion-critical small { color: #78664d; font-size: 8px; }
.persuasion-arrow { color: #906a34; font-size: 23px; }
.persuasion-empty { margin: 5px 0; color: #78654a; font-size: 12px; }
.persuasion-log { display: flex; min-height: 42px; align-items: flex-start; gap: 9px; margin-top: 8px; padding: 6px 9px; border: 1px solid #e1ddd0; border-radius: 12px; background: #eef4f3; }
.persuasion-log-mark { display: grid; width: 25px; height: 25px; flex: 0 0 25px; place-items: center; border: 1px solid #b29158; border-radius: 50%; color: #876438; font-size: 10px; }
.persuasion-log-lines { min-width: 0; max-height: 61px; overflow-y: auto; }
.persuasion-log-lines p { margin: 0 0 2px; color: #574836; font-size: 10px; line-height: 1.5; }
.persuasion-log-idle { margin: 3px 0; color: #806d50; font-size: 10px; }
.persuasion-bar { display: flex; max-width: 610px; align-items: center; gap: 20px; margin: 8px auto; padding: 12px 18px; border: 1px solid #e4cc91; border-radius: 16px; background: #fffdf3e6; box-shadow: inset 0 1px #fff, 0 3px 12px #657e8e14; }
.persuasion-bar-seal { display: grid; width: 64px; height: 64px; flex: 0 0 64px; place-items: center; border: 2px solid #a98247; border-radius: 50%; color: #9a733b; font-size: 29px; box-shadow: inset 0 0 0 3px #ad854329; }
.persuasion-bar-copy { min-width: 0; flex: 1; }
.persuasion-bar h3, .persuasion-result h3 { margin: 3px 0; font-size: 17px; }
.persuasion-bar p, .persuasion-result p { margin: 3px 0; color: #716149; font-size: 11px; }
.persuasion-bar p b { color: #42301b; font-size: 15px; font-variant-numeric: tabular-nums; }
.enough-gold { color: #386748; }.short-gold { color: #91382f; }
.persuasion-promise { display: grid; min-height: 48px; grid-template-columns: 22px minmax(0, 1fr); align-items: center; column-gap: 8px; margin-top: 7px; padding: 5px 9px; border: 1px solid #bfd9df; background: #edf8fb; color: #43596c; text-align: left; }
.persuasion-checkbox { display: grid; width: 20px; height: 20px; place-items: center; border: 1px solid #c8af72; border-radius: 6px; background: #fffdf4; color: #396548; font-weight: 800; }
.persuasion-promise[aria-pressed="true"] { border-color: #ddb761; background: #fff1c9; color: #73501a; text-shadow: none; }
.persuasion-promise small { grid-column: 2; color: #786347; font-size: 9px; }
.persuasion-result { display: flex; min-height: 100%; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
.persuasion-result-seal { display: grid; width: 66px; height: 66px; place-items: center; border: 2px solid #a27d43; border-radius: 50%; color: #936c36; font-size: 29px; box-shadow: inset 0 0 0 4px #ad854329; }
.persuasion-result .persuasion-kicker { margin-top: 8px; }
.persuasion-result h3 { font-size: 19px; }
.persuasion-result--lost .persuasion-result-seal { border-color: #895447; color: #88463b; }
.persuasion-footer { display: flex; min-height: 57px; flex: 0 0 57px; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 14px; border-top: 1px solid #e3c27a; background: #f3f7f4d9; }
.persuasion-footer-note { overflow: hidden; color: #76634a; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.persuasion-primary, .persuasion-secondary { min-width: 124px; min-height: 44px; padding: 0 14px; border: 1px solid #df9e3c; border-radius: 999px; background: linear-gradient(#ffcf70, #e88b28); color: #684417; font-size: 12px; font-weight: 800; }
.persuasion-secondary { border-color: #a6c9db; background: linear-gradient(#fff, #d8f1fc); color: #386d8c; }
.persuasion-primary:disabled { border-color: #d3dee4; background: #eaf0f3; color: #80909d; opacity: .76; cursor: not-allowed; }
@media (max-width: 590px) {
  .persuasion-header { flex-basis: 91px; gap: 7px; padding-inline: 8px; }
  .persuasion-portrait { width: 39px; height: 39px; flex-basis: 39px; }
  .persuasion-pip { width: 24px; height: 24px; font-size: 8px; }
  .persuasion-progress { gap: 3px; }
  .persuasion-body { padding-inline: 8px; }
  .persuasion-options { grid-template-columns: 1fr; }
  .persuasion-option { min-height: 50px; }
  .persuasion-log { display: none; }
  .persuasion-bar { gap: 10px; margin-inline: 0; padding: 9px; }
  .persuasion-bar-seal { width: 44px; height: 44px; flex-basis: 44px; font-size: 20px; }
  .persuasion-footer { padding-inline: 8px; }
}
@media (prefers-reduced-motion: reduce) { .persuasion-option { transition: none; } }
</style>
