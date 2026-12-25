<script setup lang="ts">
export interface DiplomacyFactionView {
  id: string
  name: string
  cultureName: string
  color: string
  leaderName: string
  relation: number
  fiefCount: number
  totalStrength: number
  atWar: boolean
  isPlayerKingdom: boolean
  tributeDaily: number
  estimatedPeaceTribute: number
  warLedger?: {
    ourCasualties: number
    enemyCasualties: number
    ourCapturedLords: number
    enemyCapturedLords: number
    ourCapturedFiefs: number
    enemyCapturedFiefs: number
  }
}

const props = defineProps<{
  politicalRank: 'independent' | 'mercenary' | 'vassal' | 'ruler'
  clanTier: number
  playerKingdomId: string | null
  playerKingdomName: string | null
  playerInfluence: number
  factions: DiplomacyFactionView[]
  canFoundKingdom: boolean
  diplomacyMessage?: string
}>()

const emit = defineEmits<{
  declareWar: [factionId: string]
  proposePeace: [factionId: string]
  joinMercenary: [factionId: string]
  swearVassal: [factionId: string]
  leaveKingdom: [keepFiefs: boolean]
  openFoundKingdom: []
}>()

const rankLabel = {
  independent: '独立家族',
  mercenary: '雇佣兵契约',
  vassal: '王国封臣',
  ruler: '一国之君',
} as const
</script>

<template>
  <section class="flex h-full min-h-0 flex-col text-sm">
    <div class="shrink-0 border-b border-[#9C7639]/35 px-2 py-1.5">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong>{{ rankLabel[politicalRank] }}<span v-if="playerKingdomName"> · {{ playerKingdomName }}</span></strong>
        <span class="text-xs text-[#76613C]">家族 T{{ clanTier }}/6</span>
        <span class="text-xs tabular-nums text-[#76613C]">影响力 {{ playerInfluence }}</span>
        <span v-if="playerKingdomId" class="text-xs text-[#76613C]">王国编号 {{ playerKingdomId }}</span>
      </div>
      <div class="mt-1.5 flex flex-wrap gap-1.5">
        <button v-if="politicalRank === 'mercenary'" class="min-h-11 px-3 text-xs" @click="emit('leaveKingdom', false)">和平解约</button>
        <template v-else-if="politicalRank === 'vassal'">
          <button class="min-h-11 px-3 text-xs" @click="emit('leaveKingdom', false)">交还封地和平脱离</button>
          <button class="min-h-11 border-[#e1aa9b] bg-[#fff0e8] px-3 text-xs text-[#a54c3f]" @click="emit('leaveKingdom', true)">携封地叛乱独立</button>
        </template>
        <button
          v-if="canFoundKingdom && politicalRank !== 'ruler'"
          class="primary min-h-11 px-3 text-xs"
          @click="emit('openFoundKingdom')"
        >自立建国</button>
      </div>
      <p v-if="diplomacyMessage" class="mt-1 border border-[#9C7639]/40 bg-[#fff7e6]/70 px-2 py-1 text-xs text-[#5d4828]" role="status">{{ diplomacyMessage }}</p>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      <div class="grid grid-cols-1 gap-2 md:grid-cols-2">
        <article v-for="faction in factions" :key="faction.id" class="ledger min-w-0 p-2">
          <div class="flex items-start gap-2">
            <span class="mt-1 h-3.5 w-3.5 shrink-0 border border-[#1F1E1C]/35" :style="{ backgroundColor: faction.color }" aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 class="font-bold">{{ faction.name }}</h3>
                <span class="border px-1.5 py-0.5 text-[11px] tabular-nums" :class="faction.relation >= 0 ? 'border-[#2B6D62]/40 text-[#24594f]' : 'border-[#B8322A]/35 text-[#9d2b24]'">关系 {{ faction.relation > 0 ? '+' : '' }}{{ faction.relation }}</span>
                <span
                  class="border px-1.5 py-0.5 text-[11px]"
                  :class="faction.atWar ? 'border-[#B8322A]/50 bg-[#B8322A]/10 text-[#9d2b24]' : faction.tributeDaily !== 0 ? 'border-[#9C7639]/55 bg-[#9C7639]/10 text-[#76551e]' : 'border-[#2B6D62]/40 bg-[#2B6D62]/10 text-[#24594f]'"
                >{{ faction.atWar ? '交战中' : faction.tributeDaily !== 0 ? '纳贡中' : '和平' }}</span>
              </div>
              <p class="mt-0.5 text-xs text-[#5c5141]">
                {{ faction.cultureName }}文化 · 领袖 {{ faction.leaderName }} · 封地 {{ faction.fiefCount }} · 军力 {{ faction.totalStrength }}
              </p>
            </div>
          </div>

          <template v-if="faction.atWar">
            <div class="mt-1.5 grid grid-cols-3 gap-x-2 gap-y-0.5 border-t border-[#9C7639]/25 pt-1 text-[11px] tabular-nums text-[#5c5141]">
              <span>伤亡 我 {{ faction.warLedger?.ourCasualties ?? 0 }} / 敌 {{ faction.warLedger?.enemyCasualties ?? 0 }}</span>
              <span>俘领主 我 {{ faction.warLedger?.ourCapturedLords ?? 0 }} / 敌 {{ faction.warLedger?.enemyCapturedLords ?? 0 }}</span>
              <span>夺城 我 {{ faction.warLedger?.ourCapturedFiefs ?? 0 }} / 敌 {{ faction.warLedger?.enemyCapturedFiefs ?? 0 }}</span>
            </div>
            <button class="primary mt-1.5 min-h-11 w-full px-2 text-xs" @click="emit('proposePeace', faction.id)">
              议和提议 · {{ faction.estimatedPeaceTribute > 0 ? `敌方日贡 +${faction.estimatedPeaceTribute}` : faction.estimatedPeaceTribute < 0 ? `我方日贡 -${Math.abs(faction.estimatedPeaceTribute)}` : '无条件停战' }}
            </button>
          </template>

          <div v-else-if="!faction.isPlayerKingdom" class="mt-1.5 flex flex-wrap gap-1.5">
            <template v-if="politicalRank === 'independent'">
              <button class="min-h-11 px-2 text-xs" :disabled="clanTier < 1" @click="emit('joinMercenary', faction.id)">签订雇佣兵契约</button>
              <button class="min-h-11 px-2 text-xs" :disabled="clanTier < 2" @click="emit('swearVassal', faction.id)">宣誓效忠封臣</button>
              <button class="min-h-11 border-[#B8322A] px-3 text-xs" @click="emit('declareWar', faction.id)">宣战</button>
            </template>
            <template v-else-if="politicalRank === 'ruler'">
              <button class="min-h-11 border-[#B8322A] px-3 text-xs" @click="emit('declareWar', faction.id)">宣战 · 需影响力</button>
              <span v-if="faction.tributeDaily > 0" class="flex min-h-11 items-center border border-[#9C7639]/35 px-2 text-xs text-[#76551e]">每日收贡 +{{ faction.tributeDaily }}</span>
              <span v-else-if="faction.tributeDaily < 0" class="flex min-h-11 items-center border border-[#9C7639]/35 px-2 text-xs text-[#76551e]">每日纳贡 -{{ Math.abs(faction.tributeDaily) }}</span>
            </template>
          </div>
        </article>
        <p v-if="!factions.length" class="ledger col-span-full text-center text-[#76613C]">暂无可显示的王国</p>
      </div>
    </div>
  </section>
</template>
