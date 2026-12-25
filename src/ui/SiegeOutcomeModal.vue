<script setup lang="ts">
import { computed, ref, watch } from 'vue'

type SiegeChoice = 'mercy' | 'pillage' | 'devastate'
type Preview = { gold: number; honor: number; loyaltyDelta: number; prosperityDelta: number }

const props = withDefaults(defineProps<{
  modelValue: boolean
  townName: string
  prevFactionName?: string
  mercyPreview?: Preview
  pillagePreview?: Preview
  devastatePreview?: Preview
}>(), {
  prevFactionName: '',
  mercyPreview: () => ({ gold: 0, honor: 0, loyaltyDelta: 0, prosperityDelta: 0 }),
  pillagePreview: () => ({ gold: 0, honor: 0, loyaltyDelta: 0, prosperityDelta: 0 }),
  devastatePreview: () => ({ gold: 0, honor: 0, loyaltyDelta: 0, prosperityDelta: 0 }),
})
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  choose: [choice: SiegeChoice]
}>()

const selectedChoice = ref<SiegeChoice | null>(null)
const choices = computed<Array<{ id: SiegeChoice; title: string; subtitle: string; emblem: string; tone: string; preview: Preview }>>(() => [
  { id: 'mercy', title: '仁慈安抚', subtitle: '保全民生与忠诚，以仁政安定新土', emblem: '恩', tone: 'jade', preview: props.mercyPreview },
  { id: 'pillage', title: '劫掠洗劫', subtitle: '搜取丰厚战利品，承受繁荣与忠诚损失', emblem: '掠', tone: 'bronze', preview: props.pillagePreview },
  { id: 'devastate', title: '摧毁城防', subtitle: '掠取巨额财富，夷毁防御并折损声望', emblem: '烽', tone: 'iron', preview: props.devastatePreview },
])

// 每次开启都要求重新颁令，避免沿用上次围城的处置。
watch(() => props.modelValue, (open) => {
  if (open) selectedChoice.value = null
})

function closeModal(): void {
  emit('update:modelValue', false)
}

function confirmChoice(): void {
  if (!selectedChoice.value) return
  emit('choose', selectedChoice.value)
  emit('update:modelValue', false)
}
</script>

<template>
  <div v-if="modelValue" class="siege-veil" @click.self="closeModal">
    <section class="siege-scroll" role="dialog" aria-modal="true" aria-labelledby="siege-title">
      <!-- 固定铁甲题首标示城池归属与封锁战况。 -->
      <header class="siege-header">
        <div class="siege-heading">
          <span class="siege-kicker">围城已破 · 战后处置</span>
          <h2 id="siege-title">{{ townName }}</h2>
          <span class="siege-origin">{{ prevFactionName ? `原属 · ${prevFactionName}` : '王旗将于城头升起' }}</span>
        </div>
        <span class="siege-seal" aria-hidden="true">⚔</span>
        <button class="siege-close" aria-label="关闭破城军令" @click="closeModal">×</button>
      </header>

      <!-- 三种军令保持并排；窄屏可横向查看完整卡片。 -->
      <div class="siege-body min-h-0 flex-1 overflow-y-auto">
        <div class="siege-options">
          <button
            v-for="(choice, index) in choices"
            :key="choice.id"
            class="siege-card"
            :class="[`siege-card--${choice.tone}`, { 'siege-card--selected': selectedChoice === choice.id }]"
            :aria-pressed="selectedChoice === choice.id"
            @click="selectedChoice = choice.id"
          >
            <span class="siege-card-top">
              <span class="siege-emblem" aria-hidden="true">{{ choice.emblem }}</span>
              <span class="siege-card-index">军令 · 0{{ index + 1 }}</span>
            </span>
            <strong class="siege-card-title">{{ choice.title }}</strong>
            <span class="siege-card-description">{{ choice.subtitle }}</span>
            <span class="siege-rule" />
            <span class="siege-preview">
              <span>战利品 <b>{{ choice.preview.gold >= 0 ? '+' : '' }}{{ choice.preview.gold }}</b></span>
              <span>荣誉 <b>{{ choice.preview.honor >= 0 ? '+' : '' }}{{ choice.preview.honor }}</b></span>
              <span>忠诚 <b>{{ choice.preview.loyaltyDelta >= 0 ? '+' : '' }}{{ choice.preview.loyaltyDelta }}</b></span>
              <span>繁荣 <b>{{ choice.preview.prosperityDelta >= 0 ? '+' : '' }}{{ choice.preview.prosperityDelta }}</b></span>
            </span>
          </button>
        </div>
      </div>

      <!-- 常驻底栏只在明确选定一项处置后接受确认。 -->
      <footer class="siege-footer">
        <span class="siege-footer-note">{{ selectedChoice ? `已选军令 · ${choices.find(choice => choice.id === selectedChoice)?.title}` : '请选择一项破城处置军令' }}</span>
        <button class="siege-confirm" :disabled="!selectedChoice" @click="confirmChoice">颁布破城军令</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.siege-veil {
  position: fixed; inset: 0; z-index: 50; display: grid; place-items: center;
  overflow: hidden; background: radial-gradient(ellipse at 50% 42%, #303039db, #101115f2 78%);
  color: #2c271f; font-family: "Noto Serif SC", "Songti SC", serif;
}
.siege-scroll {
  display: flex; flex-direction: column; width: min(844px, 100%); height: min(390px, 100%);
  min-height: 0; overflow: hidden; border: 2px solid #a98042;
  background: repeating-linear-gradient(122deg, #704a1808 0 1px, transparent 1px 5px), radial-gradient(ellipse at 50% 40%, #fff5de, #e9d9b5 76%, #d5bd91);
  box-shadow: inset 0 0 30px #8f641a35, 0 18px 62px #000b;
}
.siege-header {
  position: relative; display: flex; flex: 0 0 82px; align-items: center; gap: 12px;
  padding: 8px 18px; border-bottom: 2px solid #b38a4c;
  background: repeating-linear-gradient(104deg, #ffffff06 0 1px, transparent 1px 4px), linear-gradient(135deg, #30333a, #17191d 65%, #252327);
  color: #f3dbab;
}
.siege-heading { min-width: 0; flex: 1; }
.siege-kicker, .siege-origin, .siege-card-index { display: block; color: #cfb88c; font-size: 10px; letter-spacing: .12em; }
.siege-heading h2 { overflow: hidden; margin: 0; font-size: 22px; line-height: 1.25; text-overflow: ellipsis; white-space: nowrap; }
.siege-origin { margin-top: 2px; }
.siege-seal { display: grid; width: 48px; height: 48px; place-items: center; border: 1px solid #c39b59; border-radius: 50%; color: #e8c77e; font-size: 27px; }
.siege-close { width: 44px; height: 44px; flex: 0 0 44px; border: 1px solid #b08c59; background: #211f20; color: #f2dfbb; font-size: 26px; }
.siege-body { box-sizing: border-box; min-width: 0; overflow-x: auto; padding: 12px 16px; overscroll-behavior: contain; scrollbar-color: #96703e #ad8a512c; scrollbar-width: thin; }
.siege-options { display: grid; min-width: 612px; height: 100%; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.siege-card {
  display: flex; min-width: 0; min-height: 0; flex-direction: column; align-items: stretch; gap: 7px;
  padding: 10px 12px; border: 1px solid #9e804f; border-top: 2px solid #dec68e; border-radius: 3px;
  background: linear-gradient(155deg, #fff9e9c9, #e5d5b4d9); color: #31271d; text-align: left;
  box-shadow: inset 0 0 16px #8b641a12, 0 2px 5px #38240d20; transition: transform .14s, box-shadow .14s, border-color .14s;
}
.siege-card:hover, .siege-card--selected { transform: translateY(-2px); border-color: #d2a455; box-shadow: inset 0 0 0 1px #d0aa63, 0 4px 12px #38240d35; }
.siege-card-top { display: flex; align-items: center; justify-content: space-between; }
.siege-emblem { display: grid; width: 36px; height: 36px; place-items: center; border: 1px solid currentColor; border-radius: 50%; font-size: 17px; font-weight: 800; }
.siege-card--jade .siege-emblem, .siege-card--jade .siege-card-index { color: #35644e; }
.siege-card--bronze .siege-emblem, .siege-card--bronze .siege-card-index { color: #98642b; }
.siege-card--iron .siege-emblem, .siege-card--iron .siege-card-index { color: #873b32; }
.siege-card-title { font-size: 17px; letter-spacing: .06em; }
.siege-card-description { min-height: 31px; color: #665644; font-size: 11px; line-height: 1.55; }
.siege-rule { height: 1px; background: linear-gradient(90deg, #9c763983, transparent); }
.siege-preview { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 8px; color: #726047; font-size: 11px; }
.siege-preview b { color: #36291c; font-variant-numeric: tabular-nums; }
.siege-footer { display: flex; min-height: 58px; flex: 0 0 58px; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 16px; border-top: 1px solid #aa814b; background: #c1a16a47; }
.siege-footer-note { overflow: hidden; color: #756044; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.siege-confirm { min-width: 160px; min-height: 44px; padding: 0 18px; border: 1px solid #dfba72; background: linear-gradient(#963c2e, #60251f); color: #ffe9bc; font-size: 14px; font-weight: 800; letter-spacing: .08em; }
.siege-confirm:disabled { opacity: .48; cursor: not-allowed; }
@media (max-width: 560px) {
  .siege-header { flex-basis: 72px; padding-inline: 10px; }
  .siege-seal { width: 40px; height: 40px; }
  .siege-body { padding: 9px; }
  .siege-options { min-width: 570px; gap: 8px; }
  .siege-card { padding: 8px; }
  .siege-footer { padding-inline: 9px; }
}
@media (prefers-reduced-motion: reduce) { .siege-card { transition: none; } }
</style>
