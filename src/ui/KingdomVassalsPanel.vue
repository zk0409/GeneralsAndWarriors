<script lang="ts">
export interface KingdomVassalClanView {
  id: string
  name: string
  leaderName: string
  tier: number
  relation: number
  fiefNames: string[]
  totalStrength: number
  isRuler: boolean
  isPlayer: boolean
  inActiveArmy: boolean
}

export interface DefectionCandidateView {
  lordId: string
  lordName: string
  clanName: string
  factionName: string
  factionColor: string
  relation: number
  fiefCount: number
  isLandless: boolean
  atWar: boolean
}
</script>

<script setup lang="ts">
const props = defineProps<{
  kingdomName: string
  politicalRank: 'independent' | 'mercenary' | 'vassal' | 'ruler'
  playerInfluence: number
  activeArmySummary: { lordCount: number; totalTroops: number; cohesion: number } | null
  vassals: KingdomVassalClanView[]
  defectionCandidates: DefectionCandidateView[]
  canAssembleArmy: boolean
  canPersuadeLords: boolean
}>()
const emit = defineEmits<{
  openArmyAssembly: []
  openPersuasion: [lordId: string]
  grantFiefBonus: [clanId: string]
}>()

const politicalRankLabel: Record<typeof props.politicalRank, string> = {
  independent: '独立家族',
  mercenary: '雇佣军',
  vassal: '王国封臣',
  ruler: '王国君主',
}
</script>

<template>
  <section class="flex h-full min-h-0 flex-col gap-2 text-[#29211c]" aria-label="王国封臣与军团">
    <!-- 顶栏把军团摘要、政治身份和集结入口固定在滚动列表之外。 -->
    <header class="flex shrink-0 items-center justify-between gap-2 border-b border-[#9c7639]/40 pb-2">
      <div class="min-w-0 flex-1">
        <div class="flex min-w-0 items-center gap-2">
          <h2 class="truncate text-sm font-extrabold tracking-wide">{{ kingdomName }} · 封臣与军团</h2>
          <span class="shrink-0 border border-[#9c7639]/45 bg-[#fff7e6]/70 px-1.5 py-0.5 text-[10px]">{{ politicalRankLabel[politicalRank] }}</span>
        </div>
        <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
          <span v-if="activeArmySummary" class="rounded-sm border border-[#305748]/35 bg-[#305748]/10 px-2 py-1 text-[#244d3e]">
            军团集结中：{{ activeArmySummary.lordCount }} 将 / {{ activeArmySummary.totalTroops }} 兵 / 凝聚力 {{ Math.round(activeArmySummary.cohesion) }}%
          </span>
          <span v-else class="rounded-sm border border-[#9c7639]/30 bg-[#fff7e6]/70 px-2 py-1 text-[#76613c]">暂无大军团</span>
          <span class="text-[#76613c]">影响力 {{ playerInfluence }}</span>
        </div>
      </div>
      <button
        type="button"
        class="primary min-h-11 shrink-0 px-3 text-xs"
        :disabled="!canAssembleArmy"
        @click="emit('openArmyAssembly')"
      >{{ activeArmySummary ? '管理大军团' : '召集大军团' }}</button>
    </header>

    <!-- 家族与劝降目标共用一个触屏滚动区，短屏仍保留完整操作高度。 -->
    <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
      <section class="border-b border-[#9c7639]/35 pb-2">
        <h3 class="mb-1.5 flex items-center gap-2 text-xs font-extrabold tracking-wide">
          本国封臣家族
          <span class="h-px flex-1 bg-[#9c7639]/25" />
          <span class="font-normal text-[#76613c]">{{ vassals.length }} 家</span>
        </h3>
        <div v-if="vassals.length" class="grid grid-cols-2 gap-2 max-[560px]:grid-cols-1">
          <article v-for="clan in vassals" :key="clan.id" class="min-w-0 border border-[#9c7639]/40 bg-[#fff7e6]/55 px-2 py-1.5 shadow-[inset_0_0_8px_#a2783a12]">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <h4 class="truncate text-xs font-bold">{{ clan.name }} <span class="font-normal text-[#76613c]">· {{ clan.leaderName }}</span></h4>
                <div class="mt-1 flex flex-wrap items-center gap-1 text-[9px]">
                  <span class="border border-[#9c7639]/40 px-1">T{{ clan.tier }}</span>
                  <span v-if="clan.isRuler" class="border border-[#b8322a]/35 bg-[#b8322a]/10 px-1 text-[#8d3026]">君主</span>
                  <span v-if="clan.isPlayer" class="border border-[#305748]/35 bg-[#305748]/10 px-1 text-[#305748]">玩家</span>
                  <span v-if="clan.inActiveArmy" class="border border-[#9c7639]/40 bg-[#d9a441]/15 px-1 text-[#79551f]">军团中</span>
                </div>
              </div>
              <div class="shrink-0 text-right text-[10px] tabular-nums text-[#76613c]">
                <div>关系 {{ clan.relation }}</div>
                <div class="font-semibold text-[#29211c]">兵力 {{ clan.totalStrength }}</div>
              </div>
            </div>
            <div class="mt-1 flex min-h-5 flex-wrap items-center gap-1 text-[9px]">
              <span class="text-[#76613c]">领地</span>
              <span v-if="!clan.fiefNames.length" class="text-[#8a7963]">无</span>
              <span v-for="fief in clan.fiefNames" :key="fief" class="border border-[#9c7639]/25 bg-white/55 px-1">{{ fief }}</span>
            </div>
            <button
              v-if="!clan.isPlayer && playerInfluence >= 20"
              type="button"
              class="mt-1 min-h-11 w-full border border-[#9c7639]/60 px-2 text-[10px] text-[#f9e9ca]"
              :title="`消耗 20 影响力，提升 ${clan.name} 关系 10 点`"
              @click="emit('grantFiefBonus', clan.id)"
            >赏赐影响力 (+10 关系)</button>
          </article>
        </div>
        <p v-else class="border border-dashed border-[#9c7639]/30 px-2 py-2 text-[10px] text-[#76613c]">尚无封臣家族。</p>
      </section>

      <section class="pt-2">
        <h3 class="mb-1.5 flex items-center gap-2 text-xs font-extrabold tracking-wide">
          他国可劝降领主
          <span class="h-px flex-1 bg-[#9c7639]/25" />
          <span class="font-normal text-[#76613c]">{{ defectionCandidates.length }} 人</span>
        </h3>
        <div v-if="defectionCandidates.length" class="grid gap-1.5">
          <article
            v-for="lord in defectionCandidates"
            :key="lord.lordId"
            class="flex min-w-0 items-center justify-between gap-2 border border-[#9c7639]/35 bg-[#fff7e6]/45 px-2 py-1.5"
          >
            <div class="min-w-0 flex-1">
              <div class="flex min-w-0 items-center gap-1.5 text-[10px]">
                <span class="h-2.5 w-2.5 shrink-0 border border-[#29211c]/25" :style="{ backgroundColor: lord.factionColor }" :aria-label="`${lord.factionName}旗色`" />
                <span class="truncate font-bold">{{ lord.lordName }}</span>
                <span class="truncate text-[#76613c]">{{ lord.clanName }}</span>
                <span v-if="lord.isLandless" class="shrink-0 border border-[#b57827]/45 bg-[#d9a441]/20 px-1 text-[#79551f]">无地家族</span>
                <span v-if="lord.atWar" class="shrink-0 border border-[#b8322a]/30 bg-[#b8322a]/10 px-1 text-[#8d3026]">交战中</span>
              </div>
              <div class="mt-0.5 truncate text-[9px] text-[#76613c]">
                {{ lord.factionName }} · {{ lord.fiefCount }} 处领地 · 关系 {{ lord.relation }}
              </div>
            </div>
            <button
              type="button"
              class="primary min-h-11 shrink-0 px-2 text-[10px]"
              :disabled="!canPersuadeLords"
              @click="emit('openPersuasion', lord.lordId)"
            >四轮游说劝降</button>
          </article>
        </div>
        <p v-else class="border border-dashed border-[#9c7639]/30 px-2 py-2 text-[10px] text-[#76613c]">当前没有可劝降的领主。</p>
      </section>
    </div>
  </section>
</template>
