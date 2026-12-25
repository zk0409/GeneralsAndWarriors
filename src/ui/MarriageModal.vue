<script setup lang="ts">
// 婚姻簿只展示父级提供的家族状态，并将提亲请求交给父级裁定。
defineProps<{
  modelValue: boolean
  currentSpouse?: {
    id: string
    name: string
    clanName: string
    cultureName: string
    roleLabel: string
  } | null
  candidates: Array<{
    id: string
    name: string
    clanName: string
    factionName: string
    cultureName: string
    traits: string[]
    topSkills: Array<{ label: string; level: number }>
    dowryCost: number
    relation: number
    chancePct: number
    bio: string
  }>
  playerGold: number
  playerCharm: number
  feedback?: string
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  propose: [candidateId: string]
  close: []
}>()

// 关闭操作同步通知 v-model 与需要单独处理收尾的父组件。
function closeModal(): void {
  emit('update:modelValue', false)
  emit('close')
}
</script>

<template>
  <div v-if="modelValue" class="veil">
    <section class="scroll-panel max-w-6xl" role="dialog" aria-modal="true" aria-labelledby="marriage-title">
      <header class="shrink-0">
        <div class="min-w-0">
          <h2 id="marriage-title">贵族联姻</h2>
          <p class="truncate text-xs text-[#69798d]">家族姻亲簿 · 魅力 {{ playerCharm }} · 金库 {{ playerGold }} 第纳尔</p>
        </div>
        <span class="hidden text-xs sm:block">盟誓、彩礼与家族荣誉</span>
        <button class="min-h-11 min-w-11" aria-label="关闭联姻簿" @click="closeModal">×</button>
      </header>

      <!-- 已婚状态突出配偶职责；未婚状态提供候选资料与提亲决策。 -->
      <div class="scroll-body min-h-0 flex-1 overflow-y-auto">
        <section v-if="currentSpouse" class="mx-auto grid max-w-3xl gap-3 md:grid-cols-[minmax(13rem,0.8fr)_minmax(0,1.2fr)]">
          <div class="ledger flex min-h-52 flex-col items-center justify-center border-[#c5a162] bg-gradient-to-br from-[#fff7e2] via-[#ead7ad] to-[#c6a36a] text-center">
            <div class="grid h-24 w-24 place-items-center rounded-full border-4 border-[#e3c27a] bg-gradient-to-br from-[#fffdf4] to-[#f7e4b5] text-4xl text-[#a87422] shadow-[0_5px_16px_#657e8e29]" aria-hidden="true">♔</div>
            <p class="mt-3 text-xs tracking-[0.2em] text-[#76522a]">王室配偶</p>
            <h3 class="mt-1 text-xl font-extrabold">{{ currentSpouse.name }}</h3>
            <p class="text-sm text-[#59462d]">{{ currentSpouse.clanName }} · {{ currentSpouse.cultureName }}</p>
          </div>
          <div class="ledger flex flex-col justify-between">
            <div>
              <p class="text-xs tracking-[0.16em] text-[#76613c]">盟誓与家族职责</p>
              <h3 class="mt-1 text-lg font-extrabold">配偶风采</h3>
              <p class="mt-3 leading-relaxed text-[#493a28]">{{ currentSpouse.name }}已加入家族，成为王室姻亲。联姻将巩固贵族关系，并让配偶在家族事务中承担重要职责。</p>
              <div class="mt-3 border-l-4 border-[#b89155] bg-[#fff7e4]/70 px-3 py-2">
                <span class="block text-xs text-[#76613c]">当前族职</span>
                <b class="text-[#305748]">{{ currentSpouse.roleLabel }}</b>
              </div>
            </div>
            <p class="mt-4 text-xs text-[#76613c]">配偶可随军作战，或受命担任城池总督。</p>
          </div>
        </section>

        <template v-else>
          <div class="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#96703e]/30 pb-2">
            <div>
              <p class="text-xs tracking-[0.16em] text-[#76613c]">六国贵族名册</p>
              <h3 class="font-bold">觅得良缘，缔结盟约</h3>
            </div>
            <span class="border border-[#b89155] bg-[#fff8e8]/80 px-2 py-1 text-xs">候选 {{ candidates.length }} 位</span>
          </div>
          <p v-if="feedback" class="mb-3 border border-[#a87838] bg-[#f7e8c8] px-3 py-2 text-sm font-bold text-[#744823]" role="status">{{ feedback }}</p>
          <p v-if="!candidates.length" class="py-8 text-center text-sm text-[#76613c]">暂无线索传来，待贵族使节送上新的婚约人选。</p>
          <div class="grid gap-3 md:grid-cols-2">
            <article v-for="candidate in candidates" :key="candidate.id" class="flex min-w-0 flex-col border border-[#96703e]/45 bg-gradient-to-br from-[#fff9e9] to-[#e8d6b1] p-3 shadow-[0_2px_8px_#5c3d1815]">
              <div class="flex items-start gap-3">
                <div class="grid h-14 w-14 shrink-0 place-items-center rounded-2xl border-2 border-[#e3c27a] bg-gradient-to-br from-[#fffdf4] to-[#f7e4b5] text-2xl text-[#a87422]" aria-hidden="true">✦</div>
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-baseline justify-between gap-x-2">
                    <h4 class="text-base font-extrabold">{{ candidate.name }}</h4>
                    <span class="text-xs font-bold text-[#305748]">成功率 {{ candidate.chancePct }}%</span>
                  </div>
                  <p class="truncate text-xs text-[#76613c]">{{ candidate.clanName }} · {{ candidate.factionName }}</p>
                  <p class="mt-1 text-xs text-[#59462d]">文化 · {{ candidate.cultureName }}</p>
                </div>
              </div>
              <p class="mt-2 line-clamp-2 text-xs leading-relaxed text-[#59462d]">{{ candidate.bio }}</p>
              <div class="mt-2 flex flex-wrap gap-1">
                <span v-for="trait in candidate.traits" :key="trait" class="border border-[#96703e]/40 bg-[#fff8e8] px-2 py-1 text-xs">{{ trait }}</span>
              </div>
              <div class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#59462d]">
                <span v-for="skill in candidate.topSkills" :key="skill.label">{{ skill.label }} <b class="text-[#8d3026]">{{ skill.level }}</b></span>
              </div>
              <div class="mt-2 flex items-center justify-between gap-2 border-t border-[#96703e]/25 pt-2 text-xs">
                <span>好感 <b>{{ candidate.relation }}</b></span>
                <span>彩礼 <b>{{ candidate.dowryCost }}</b> 第纳尔</span>
              </div>
              <button
                class="primary mt-2 min-h-11 w-full px-3 text-sm"
                :disabled="playerGold < candidate.dowryCost"
                @click="emit('propose', candidate.id)"
              >{{ playerGold < candidate.dowryCost ? '金库不足以备彩礼' : '遣使提亲' }}</button>
            </article>
          </div>
        </template>
      </div>

      <footer class="shrink-0">
        <span class="min-w-0 flex-1 truncate text-xs text-[#59462d]">{{ currentSpouse ? `与 ${currentSpouse.clanName} 结为姻亲 · 配偶职务：${currentSpouse.roleLabel}` : '诚意、声望与彩礼将共同左右婚约结果。' }}</span>
        <button class="primary min-h-11" @click="closeModal">{{ currentSpouse ? '合上族谱' : '返回王庭' }}</button>
      </footer>
    </section>
  </div>
</template>
