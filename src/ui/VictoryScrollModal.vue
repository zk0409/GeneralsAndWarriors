<script setup lang="ts">
import { computed } from 'vue'

type VictoryStats = { days: number; clanTier: number; battlesWon: number; enemiesDefeated: number; fiefsConquered: number; vassalClans: number; renown: number; totalGold: number }
type VictoryBanner = { bgColor: string; sigilColor: string; iconId: string }

const props = defineProps<{
  modelValue: boolean
  kingdomName: string
  rulerName: string
  banner: VictoryBanner
  stats: VictoryStats
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  continueSandbox: []
  returnMenu: []
}>()

const sigilPaths: Record<string, string> = {
  eagle: 'M8 18 4 10l9 3 3-9 3 9 9-3-4 8 5 8-10-3-10 3 5-8Zm8-3-3 6 3-2 3 2Z',
  lion: 'M16 4 19 8 25 7 23 13 26 19 21 20 19 27 15 23 10 25 11 19 6 16 11 13 10 8 15 10Z',
  wolf: 'm6 8 6 3 4-5 4 5 6-3-2 8 2 9-8-3-8 3 2-9Zm7 6-2 3h3Zm6 0-2 3h3Z',
  axe: 'M7 7 22 22m-11-19 11 3 4 8-8-1-6-5Zm4 14 4 4-8 8-3-3Z',
  crescent: 'M23 5a12 12 0 1 0 0 22 10 10 0 1 1 0-22Z',
  oak: 'M16 5c-5 0-7 4-6 7-5 0-6 7 0 8-1 5 7 7 9 2 6 2 9-5 4-8 2-5-2-10-7-9Zm-1 12h2v9h-2Z',
  dragon: 'M6 11 3 6l9 3 4-5 4 5 9-3-3 7 3 4-8 1-5 8-5-8-8-1 3-4Z',
  sun: 'M16 3 19 9 26 6 23 13 29 16 23 19 26 26 19 23 16 29 13 23 6 26 9 19 3 16 9 13 6 6 13 9Z',
}
const records = computed(() => [
  { title: '征途岁月', value: props.stats.days.toLocaleString('zh-CN'), unit: '日', mark: '历' },
  { title: '家族阶位', value: props.stats.clanTier.toLocaleString('zh-CN'), unit: '阶', mark: '阶' },
  { title: '凯旋胜场', value: props.stats.battlesWon.toLocaleString('zh-CN'), unit: '场', mark: '胜' },
  { title: '斩敌名录', value: props.stats.enemiesDefeated.toLocaleString('zh-CN'), unit: '人', mark: '刃' },
  { title: '收复城池', value: props.stats.fiefsConquered.toLocaleString('zh-CN'), unit: '处', mark: '城' },
  { title: '麾下封臣', value: props.stats.vassalClans.toLocaleString('zh-CN'), unit: '家', mark: '盟' },
  { title: '累世声望', value: props.stats.renown.toLocaleString('zh-CN'), unit: '点', mark: '名' },
  { title: '王室国库', value: props.stats.totalGold.toLocaleString('zh-CN'), unit: '第纳尔', mark: '金' },
])

// 两个终局去向都先通知父层关闭，再交由战役层切换场景。
function continueSandbox(): void {
  emit('update:modelValue', false)
  emit('continueSandbox')
}

function returnMenu(): void {
  emit('update:modelValue', false)
  emit('returnMenu')
}
</script>

<template>
  <div v-if="modelValue" class="victory-veil">
    <section class="victory-scroll" role="dialog" aria-modal="true" aria-labelledby="victory-title">
      <!-- 王旗纹章直接使用安全的内联 SVG 路径与传入配色。 -->
      <header class="victory-header">
        <div class="victory-wreath" aria-hidden="true"><span>♛</span></div>
        <div class="victory-banner" :style="{ backgroundColor: banner.bgColor }">
          <svg viewBox="0 0 32 36" role="img" :aria-label="`${kingdomName} 王旗纹章`">
            <path d="M2 2h28v25L16 34 2 27Z" fill="none" stroke="#e4c680" stroke-width="1.5" />
            <path :d="sigilPaths[banner.iconId] || sigilPaths.eagle" :fill="banner.sigilColor" transform="translate(3 4) scale(.81)" />
          </svg>
        </div>
        <div class="victory-identity"><span class="victory-kicker">史册 · 王朝定鼎</span><h2 id="victory-title">{{ kingdomName }}</h2><span>{{ rulerName }} · 大陆共主</span></div>
        <div class="victory-titlemark"><span>统一大陆</span><strong>霸</strong><span>史诗落幕</span></div>
      </header>

      <!-- 八项战绩铭牌组成固定两行，数据较长时正文自行滚动。 -->
      <div class="victory-body min-h-0 flex-1 overflow-y-auto">
        <div class="victory-proclamation"><span>✦</span><p>烽火已熄，王旗遍及四方；自此山河一统，诸侯皆奉冠冕。</p><span>✦</span></div>
        <div class="victory-records">
          <article v-for="record in records" :key="record.title" class="victory-record">
            <span class="victory-record-mark" aria-hidden="true">{{ record.mark }}</span>
            <span class="victory-record-copy"><span>{{ record.title }}</span><strong>{{ record.value }}<small>{{ record.unit }}</small></strong></span>
            <span class="victory-corner" aria-hidden="true">✦</span>
          </article>
        </div>
      </div>

      <!-- 沙盒续游与返回主菜单始终留在卷轴底部。 -->
      <footer class="victory-footer">
        <span class="victory-footnote">天下初定 · 功业永存</span>
        <button class="victory-sandbox" @click="continueSandbox">继续无限沙盒游玩</button>
        <button class="victory-menu" @click="returnMenu">载入史册 · 返回主菜单</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.victory-veil {
  position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; overflow: hidden;
  padding: max(8px, var(--safe-area-top)) max(10px, var(--safe-area-right)) max(8px, var(--safe-area-bottom)) max(10px, var(--safe-area-left));
  background: radial-gradient(ellipse at 50% 35%, #b7e4f545, #334d6d73); backdrop-filter: blur(3px);
  color: #34445b; font-family: "Noto Serif SC", "Songti SC", serif;
}
.victory-scroll {
  position: relative; display: flex; width: min(844px, 100%); height: min(390px, 100%); min-height: 0; flex-direction: column; overflow: hidden;
  border: 1px solid #e3c27a; border-radius: 20px;
  background: radial-gradient(ellipse at 40% 30%, #fffefaf5, #fcf8f0eb 60%, #edf6faf0); backdrop-filter: blur(10px);
  box-shadow: inset 0 0 0 3px #ffffff9c, 0 18px 48px #29364840;
}
.victory-scroll::before, .victory-scroll::after { position: absolute; z-index: 1; left: 0; width: 100%; height: 3px; background: linear-gradient(90deg, #fff7d9, #e7c877 22%, #fff6d5 49%, #eacb7f 77%, #fff8e0); content: ""; pointer-events: none; }
.victory-scroll::before { top: 0; }.victory-scroll::after { bottom: 0; }
.victory-header {
  display: flex; min-width: 0; flex: 0 0 94px; align-items: center; gap: 13px; padding: 8px 17px;
  border-bottom: 1px solid #e3c27a; background: linear-gradient(105deg, #f1f9ff, #fff8e8); color: #344b65;
}
.victory-wreath { display: grid; width: 53px; height: 53px; flex: 0 0 53px; place-items: center; border: 1px solid #e3c27a; border-radius: 50%; background: radial-gradient(circle at 35% 25%, #fffdf4, #f7e4b5); color: #aa7623; box-shadow: inset 0 0 0 3px #fffaf0, 0 0 14px #e6c57240; }
.victory-wreath span { font-size: 31px; line-height: 1; }
.victory-banner { display: grid; width: 43px; height: 51px; flex: 0 0 43px; place-items: center; padding: 3px; border: 1px solid #e3c27a; border-radius: 8px 8px 14px 14px; box-shadow: 0 2px 7px #475d7829; }
.victory-banner svg { display: block; width: 100%; height: 100%; }
.victory-identity { min-width: 0; flex: 1; }
.victory-kicker { display: block; color: #9a681f; font-size: 10px; letter-spacing: .16em; }
.victory-identity h2 { overflow: hidden; margin: 2px 0; font-size: 22px; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }
.victory-identity > span:last-child { color: #66758a; font-size: 11px; }
.victory-titlemark { display: flex; min-width: 82px; flex-direction: column; align-items: center; padding: 2px 9px; border-inline: 1px solid #e0c789; color: #947137; }
.victory-titlemark span { font-size: 9px; letter-spacing: .14em; }.victory-titlemark strong { color: #a47121; font-size: 24px; line-height: 1.15; }
.victory-body { box-sizing: border-box; min-width: 0; padding: 8px 18px; overscroll-behavior: contain; scrollbar-color: #96703e #ad8a512c; scrollbar-width: thin; }
.victory-proclamation { display: flex; min-height: 31px; align-items: center; justify-content: center; gap: 10px; color: #886b40; }
.victory-proclamation span { color: #b28a45; font-size: 11px; }.victory-proclamation p { margin: 2px 0 6px; font-size: 11px; letter-spacing: .04em; text-align: center; }
.victory-records { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(82px, 1fr)); gap: 8px; }
.victory-record {
  position: relative; display: flex; min-width: 0; min-height: 76px; align-items: center; gap: 9px; overflow: hidden; padding: 9px 10px;
  border: 1px solid #e1dac9; border-top: 2px solid #e3c27a; border-radius: 14px; background: linear-gradient(145deg, #fffefa, #f3f6f3);
  box-shadow: inset 0 1px #fff, 0 2px 8px #657e8e14;
}
.victory-record::before { position: absolute; top: 4px; right: 4px; width: 5px; height: 5px; border-top: 1px solid #9d7b4b; border-right: 1px solid #9d7b4b; content: ""; }
.victory-record-mark { display: grid; width: 36px; height: 36px; flex: 0 0 36px; place-items: center; border: 1px solid #a88a56; border-radius: 50%; color: #8b6835; font-size: 16px; }
.victory-record-copy { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 2px; }
.victory-record-copy > span { overflow: hidden; color: #826b48; font-size: 9px; letter-spacing: .08em; text-overflow: ellipsis; white-space: nowrap; }
.victory-record-copy > strong { overflow: hidden; color: #3e5169; font-size: clamp(15px, 2vw, 21px); font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }
.victory-record-copy small { margin-left: 3px; color: #78644a; font-size: 9px; font-weight: 500; }
.victory-corner { position: absolute; right: 7px; bottom: 4px; color: #ac8b53; font-size: 8px; }
.victory-footer { display: flex; min-height: 60px; flex: 0 0 60px; align-items: center; justify-content: flex-end; gap: 10px; padding: 6px 17px; border-top: 1px solid #e3c27a; background: #f3f7f4d9; }
.victory-footnote { flex: 1; overflow: hidden; color: #806b4d; font-size: 10px; letter-spacing: .08em; text-overflow: ellipsis; white-space: nowrap; }
.victory-sandbox, .victory-menu { min-width: 188px; min-height: 46px; padding: 0 15px; border: 1px solid #df9e3c; border-radius: 999px; background: linear-gradient(#ffcf70, #e88b28); color: #684417; font-size: 12px; font-weight: 800; letter-spacing: .03em; }
.victory-menu { border-color: #a6c9db; background: linear-gradient(#fff, #d8f1fc); color: #386d8c; }
@media (max-width: 620px) {
  .victory-header { flex-basis: 80px; gap: 7px; padding-inline: 8px; }
  .victory-wreath { width: 39px; height: 39px; flex-basis: 39px; }.victory-wreath span { font-size: 24px; }
  .victory-banner { width: 33px; height: 41px; flex-basis: 33px; }.victory-titlemark { min-width: 61px; padding-inline: 5px; }
  .victory-body { padding-inline: 8px; }.victory-records { gap: 5px; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(74px, 1fr)); }
  .victory-record { min-height: 69px; gap: 5px; padding: 5px; }.victory-record-mark { width: 26px; height: 26px; flex-basis: 26px; font-size: 12px; }
  .victory-footer { gap: 5px; padding-inline: 7px; }.victory-footnote { display: none; }
  .victory-sandbox, .victory-menu { min-width: 0; min-height: 46px; flex: 1; padding-inline: 5px; font-size: 10px; }
}
@media (max-width: 390px) { .victory-record-mark { display: none; }.victory-record { padding-inline: 4px; } }
</style>
