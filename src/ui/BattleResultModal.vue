<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'
import type { TroopConfig } from '../types/battle'
import type { CampaignResult } from '../store/gameProgression'
import troopsData from '../config/troops.json'
import items from '../config/items.json'

const props = withDefaults(defineProps<{
  modelValue: boolean
  result: CampaignResult | null
  campaign: boolean
  primaryActionLabel?: string
  secondaryActionLabel?: string
}>(), {
  primaryActionLabel: '再来一战（50v50）',
  secondaryActionLabel: '关闭结算',
})
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  rematch: []
  close: [result: CampaignResult]
}>()

const troopNames = new Map((troopsData as TroopConfig[]).map((troop) => [troop.id, troop.name]))
const lootNames = new Map(items.map(item => [item.id, item.name]))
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
  .map(([id, losses]) => ({ id, name: troopNames.get(id) ?? '未知兵种', ...losses })))
const enemyLosses = computed(() => Object.entries(props.result?.enemy.casualtiesByTroop ?? {})
  .filter(([, losses]) => losses.wounded > 0 || losses.killed > 0)
  .map(([id, losses]) => ({ id, name: troopNames.get(id) ?? '未知兵种', ...losses })))

// 结算前只改临时勾选，普通俘虏受容量限制，领主另册登记。
const game = useGameStore()
const world = useWorldStore()
// 只列出实际触发的技能，达到学习上限时明确提示需要加点。
const gains = computed(() => game.skillDefinitions.flatMap(({ id, name }) => {
  const count = props.result?.skillUsage?.[id]
  if (!count) return []
  return [{ id, name, xp: Number((count * 8).toFixed(1)), capped: !game.getSkillLearning(id).learningRate }]
}))
const woundedNames = computed(() => (props.result?.woundedCompanionIds ?? []).map(id =>
  game.companions.find(c => c.id === id)?.name ?? game.kingdom?.generals.find(g => g.id === id)?.name ?? id))
const selected = ref<Record<string, number>>({})
const takeLord = ref(false)
const skippedLoot = ref<string[]>([])
const lord = computed(() => world.worldLords.find(entry => entry.id === props.result?.capturedLordId))
const captives = computed(() => props.result?.capturedPrisoners ?? enemyLosses.value.filter(row => row.wounded)
  .map(row => ({ troopId: row.id, count: row.wounded })))
const occupied = computed(() => game.prisonerCount + Object.values(selected.value).reduce((n, count) => n + count, 0))
function captureAll(): void {
  let left = Math.max(0, game.prisonerCapacity - game.prisonerCount)
  selected.value = {}
  for (const row of captives.value) {
    const count = Math.min(left, row.count)
    selected.value[row.troopId] = count
    left -= count
  }
  takeLord.value = !!lord.value
}
watch(() => props.result, () => {
  skippedLoot.value = []
  captureAll()
}, { immediate: true })

function closeModal(): void {
  if (!props.result) return
  emit('update:modelValue', false)
  // 所有离开入口提交同一份选择，空名单显式表示放行。
  emit('close', {
    ...props.result,
    loot: props.result.loot.filter(item => !skippedLoot.value.includes(item.itemId)),
    capturedPrisoners: Object.entries(selected.value).filter(([,count]) => count > 0).map(([troopId,count]) => ({ troopId, count })),
    capturedLordId: takeLord.value ? lord.value?.id : null,
  })
}

function rematch(): void {
  if (props.campaign) return closeModal()
  emit('update:modelValue', false)
  emit('rematch')
}
</script>

<template>
  <!-- 退出、重赛与结算均在滚动区之外，长战损表不会挤走操作键。 -->
  <div v-if="modelValue && result" class="veil" @click.self="closeModal">
    <section class="scroll-panel max-w-3xl" role="dialog" aria-modal="true" aria-labelledby="battle-result-title">
      <header class="shrink-0">
        <h2 id="battle-result-title">{{ victory ? '此战告捷' : '整军再战' }}</h2>
        <span class="text-xs">战时 {{ duration }} · 最高连斩 {{ result.killStreak }}</span>
        <button aria-label="关闭结算" @click="closeModal">×</button>
      </header>
      <div class="scroll-body min-h-0 flex-1 overflow-y-auto">
          <!-- 选择战利品前展示训练与伤情，关闭后由战役统一结算。 -->
          <article v-if="campaign && (gains.length || woundedNames.length)" class="ledger mb-2 text-xs">
            <p v-if="woundedNames.length" class="font-bold text-[#8d3026]">负伤休养 · {{ woundedNames.join('、') }}，次日可再次出战。</p>
            <div v-if="gains.length" class="flex flex-wrap items-center gap-x-4 gap-y-1 leading-6">
              <b>技能历练 · 基础经验</b>
              <span v-for="gain in gains" :key="gain.id" :class="gain.capped ? 'text-[#81582e]' : 'text-[#245843]'">{{ gain.name }} {{ gain.capped ? '已达上限' : `+${gain.xp}` }}</span>
            </div>
          </article>
          <div class="grid grid-cols-3 gap-2 border border-[#9C7639]/40 bg-[#EFE7D7] p-3 text-center">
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

          <article v-if="campaign" class="ledger mt-3">
            <h3 class="font-bold text-[#76613C]">战利品拾取 · 离开时入库</h3>
            <div class="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
              <span>经验 <b class="text-[#9C7639]">+{{ result.experienceGained }}</b></span>
              <span>第纳尔 <b class="text-[#9C7639]">+{{ result.copperGained }}</b></span>
            </div>
            <div class="mt-2 flex flex-wrap gap-2">
              <button v-for="item in result.loot" :key="item.itemId" class="px-3 text-xs" :aria-pressed="!skippedLoot.includes(item.itemId)"
                @click="skippedLoot = skippedLoot.includes(item.itemId) ? skippedLoot.filter(id => id !== item.itemId) : [...skippedLoot, item.itemId]">
                {{ skippedLoot.includes(item.itemId) ? '放弃' : '✓ 拾取' }} · {{ lootNames.get(item.itemId) ?? '战利品' }} ×{{ item.quantity }}
              </button>
              <span v-if="result.loot.length === 0" class="text-[10px] text-[#76613C]">暂无战利品</span>
            </div>
          </article>
          <article v-if="campaign && victory" class="ledger mt-2 space-y-1">
            <div class="flex items-center gap-2">
              <b class="flex-1">俘虏收押 · 随队 {{ game.prisonerCount }} → {{ occupied }}/{{ game.prisonerCapacity }}</b>
              <button class="px-3" @click="selected = {}; takeLord = false">全部放行</button>
              <button class="primary px-3" @click="captureAll">全部收押</button>
            </div>
            <button v-if="lord" class="w-full" :aria-pressed="takeLord" @click="takeLord = !takeLord">{{ takeLord ? '✓ 收押' : '放行' }}敌将 · {{ lord.name }}（单独关押）</button>
            <div v-for="row in captives" :key="row.troopId" class="flex items-center gap-2 border-t border-[#96703e55] pt-1">
              <span class="flex-1">{{ troopNames.get(row.troopId) }}</span>
              <button :disabled="!selected[row.troopId]" :aria-label="`减少收押${troopNames.get(row.troopId)}`" @click="selected[row.troopId]--">−</button>
              <b class="w-16 text-center tabular-nums">{{ selected[row.troopId] || 0 }}/{{ row.count }}</b>
              <button :disabled="occupied >= game.prisonerCapacity || selected[row.troopId] >= row.count" :aria-label="`增加收押${troopNames.get(row.troopId)}`" @click="selected[row.troopId] = (selected[row.troopId] || 0) + 1">＋</button>
            </div>
            <p v-if="!captives.length && !lord">没有可收押的战俘</p>
          </article>
      </div>
      <footer class="shrink-0">
        <button class="primary flex-1" @click="rematch">{{ primaryActionLabel }}</button>
        <button v-if="!campaign" @click="closeModal">{{ secondaryActionLabel }}</button>
      </footer>
    </section>
  </div>
</template>
