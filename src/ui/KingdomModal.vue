<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import townsJson from '../config/towns.json'
import troopsJson from '../config/troops.json'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'
import type { KingdomFlagColor } from '../types/game'
import type { TownConfig } from '../types/overworld'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  siegeAttack: [townId: string]
  siegeDefense: [townId: string, enemyId: string]
}>()
const game = useGameStore()
const world = useWorldStore()
const towns = townsJson as TownConfig[]
const troopNames = new Map((troopsJson as Array<{ id: string; name: string }>).map((troop) => [troop.id, troop.name]))
const kingdomName = ref('大夏')
const flagColor = ref<KingdomFlagColor>('vermilion')
const flagOptions: Array<{ value: KingdomFlagColor; color: string; label: string }> = [
  { value: 'vermilion', color: '#B8322A', label: '朱红' },
  { value: 'jade', color: '#438A78', label: '玉青' },
  { value: 'ink', color: '#393B3A', label: '玄墨' },
  { value: 'gold', color: '#BE913E', label: '鎏金' },
]
const townRows = computed(() => towns.map((town) => ({
  ...town,
  state: world.townStates[town.id]!,
  threat: world.findThreateningEnemyForTown(town.id, 32),
})))
const ownedTowns = computed(() => townRows.value.filter((town) => town.state?.ownerId === 'player'))
const ceremonyMessage = ref('')

watch(() => props.modelValue, (open) => {
  if (open && !game.kingdom) kingdomName.value = '大夏'
})

function createKingdom(): void {
  game.foundKingdom(kingdomName.value, flagColor.value)
}

function collectTaxes(): void {
  game.collectKingdomTaxes()
}

function holdCoronation(): void {
  if (game.holdCoronation()) {
    ceremonyMessage.value = '登基大典礼成！赏赐1000 第纳尔、声望+50，全军士气大振。'
  }
}

function launchSiege(townId: string): void {
  emit('update:modelValue', false)
  emit('siegeAttack', townId)
}

function launchDefense(townId: string, enemyId: string): void {
  emit('update:modelValue', false)
  emit('siegeDefense', townId, enemyId)
}

function updateGeneral(generalId: string, event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (value === 'companion') {
    game.appointGeneral(generalId, 'companion')
  } else if (value.startsWith('governor:')) {
    game.appointGeneral(generalId, 'governor', value.slice('governor:'.length))
  } else {
    game.appointGeneral(generalId, null)
  }
}
</script>

<template>
  <!-- 王国事务与驻军列表共用正文卷轴，建国和税粮操作常驻底栏。 -->
  <div v-if="modelValue" class="veil">
    <section class="scroll-panel max-w-3xl" role="dialog" aria-modal="true" aria-labelledby="kingdom-title">
      <header class="shrink-0">
        <h2 id="kingdom-title">{{ game.kingdom ? `${game.kingdom.name} · 朝政` : '建立王国' }}</h2>
        <span class="text-xs">领地 {{ world.playerTownCount }}/{{ townRows.length }} · 声望 {{ game.renown }} · {{ game.gold }} 第纳尔</span>
        <button aria-label="关闭朝政" @click="emit('update:modelValue', false)">×</button>
      </header>
      <div class="scroll-body min-h-0 flex-1 overflow-y-auto">
        <template v-if="!game.kingdom">
          <!-- 建国门槛与家族的政治阶梯共用声望表。 -->
          <p class="mb-3 text-sm">占有两座城池，家族达到 T4（声望 {{ game.clanThresholds[4] }}）后，可自立为王。</p>
          <label class="block text-sm font-semibold">
            国号
            <input v-model="kingdomName" maxlength="4" class="mt-1 min-h-11 w-full border border-[#9C7639]/60 bg-white px-3" />
          </label>
          <fieldset class="mt-3">
            <legend class="mb-2 text-sm font-semibold">王旗</legend>
            <div class="flex gap-3">
              <button
                v-for="option in flagOptions"
                :key="option.value"
                class="grid min-h-12 min-w-12 place-items-center border-2 p-1"
                :class="flagColor === option.value ? 'border-[#1F1E1C]' : 'border-transparent'"
                :title="option.label"
                :aria-label="option.label"
                :aria-pressed="flagColor === option.value"
                @click="flagColor = option.value"
              >
                <span class="h-8 w-8 border border-[#1F1E1C]/30" :style="{ backgroundColor: option.color }" />
              </button>
            </div>
          </fieldset>
          <p class="mt-3 text-sm text-[#76613C]">家族 T{{ game.clanTier }}/6 · 声望 {{ game.renown }} · 控城 {{ world.playerTownCount }}/2</p>
        </template>

        <template v-else>
          <div class="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#9C7639]/35 pb-3">
            <div class="text-sm">
              <p>胜场 {{ game.battlesWon }} · 声望 {{ game.renown }} · 第纳尔 {{ game.gold }} · 粮草 {{ game.food }}</p>
              <p v-if="game.hasUnifiedKingdom" class="mt-1 font-bold text-[#B8322A]">
                {{ game.kingdom.coronationHeld ? '山河一统 · 万邦来朝（已行大典）' : '山河一统 · 可举行登基大典' }}
              </p>
              <p v-if="ceremonyMessage" class="mt-1 text-xs text-[#2B6D62]">{{ ceremonyMessage }}</p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                v-if="game.hasUnifiedKingdom && !game.kingdom.coronationHeld"
                class="min-h-11 border border-[#D9A441] bg-[#1F1E1C] px-4 font-bold text-[#D9A441]"
                @click="holdCoronation"
              >举行登基大典</button>
            </div>
          </div>

          <section class="border-b border-[#9C7639]/35 pb-3">
            <h3 class="mb-2 font-bold">城池与驻军</h3>
            <div v-for="town in townRows" :key="town.id" class="border-t border-[#9C7639]/25 py-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span class="font-semibold">{{ town.name }}</span>
                  <span class="ml-2 text-xs text-[#76613C]">
                    {{ town.state?.ownerId === 'player' ? '王国领地' : town.state?.ownerId === 'enemy' ? '敌对势力' : '中立' }}
                    · {{ town.state?.garrison.reduce((sum, stack) => sum + stack.count, 0) ?? 0 }} 驻军
                    · 税粮 {{ town.state?.treasury ?? 0 }}/{{ town.state?.foodReserve ?? 0 }}
                  </span>
                </div>
                <div v-if="town.state?.ownerId === 'neutral'" class="flex flex-wrap gap-2">
                  <button
                    class="min-h-11 border border-[#9C7639] px-3 text-sm disabled:opacity-45"
                    :disabled="game.gold < 500 || game.renown < 40"
                    @click="game.resolveTownDiplomacy(town.id, 'pacify')"
                  >招安 · 500 第纳尔 / 40 声望</button>
                  <button
                    class="primary px-3 text-sm"
                    @click="game.resolveTownDiplomacy(town.id, 'declareWar')"
                  >宣战</button>
                </div>
                <div v-else-if="town.state?.ownerId === 'enemy'" class="flex gap-2">
                  <button
                    class="primary px-3 text-sm"
                    @click="launchSiege(town.id)"
                  >讨伐攻城</button>
                </div>
                <div v-else-if="town.threat" class="flex gap-2">
                  <button
                    class="primary px-3 text-sm"
                    @click="launchDefense(town.id, town.threat.id)"
                  >守城迎敌</button>
                </div>
              </div>
              <div v-if="town.state?.ownerId === 'player'" class="mt-2 flex flex-wrap gap-2">
                <template v-for="stack in game.party" :key="`${town.id}-party-${stack.troopId}`">
                  <button
                    v-if="stack.count > 0"
                    class="min-h-11 border border-[#9C7639]/50 px-2 text-xs"
                    @click="game.stationGarrison(town.id, stack.troopId, 1)"
                  >驻 {{ troopNames.get(stack.troopId) ?? '未知兵种' }} +1</button>
                </template>
                <template v-for="stack in town.state.garrison" :key="`${town.id}-garrison-${stack.troopId}`">
                  <button
                    v-if="stack.count > 0"
                    class="min-h-11 border border-[#3A8C7D]/60 px-2 text-xs"
                    @click="game.recallGarrison(town.id, stack.troopId, 1)"
                    :disabled="game.totalPartySize >= game.partyCapacity"
                  >调回 {{ troopNames.get(stack.troopId) ?? '未知兵种' }} +1</button>
                </template>
              </div>
            </div>
          </section>

          <section class="pt-3">
            <h3 class="mb-2 font-bold">部将任命</h3>
            <label v-for="general in game.kingdom.generals" :key="general.id" class="flex min-h-12 items-center justify-between gap-3 border-t border-[#9C7639]/25 py-1 text-sm">
              <span>{{ general.name }} · {{ general.trait === 'warrior' ? '猛将（随军武力+3）' : general.trait === 'strategist' ? '谋士（太守税粮增益）' : '守城校尉（太守协防+4）' }}</span>
              <select
                class="min-h-11 max-w-44 border border-[#9C7639]/50 bg-white px-2"
                :value="general.appointment === 'companion' ? 'companion' : general.appointment === 'governor' ? `governor:${general.townId}` : ''"
                @change="updateGeneral(general.id, $event)"
              >
                <option value="">未任命</option>
                <option value="companion">随军副将</option>
                <option v-for="town in ownedTowns" :key="town.id" :value="`governor:${town.id}`">{{ town.name }}太守</option>
              </select>
            </label>
          </section>
        </template>
      </div>

      <footer class="shrink-0">
        <span class="flex-1 truncate text-xs">{{ game.kingdom ? `立国第 ${game.day - game.kingdom.foundedDay + 1} 日` : '国号限一至四个汉字' }}</span>
        <button v-if="!game.kingdom" class="primary" :disabled="!game.canFoundKingdom || !/^[\u4e00-\u9fff]{1,4}$/.test(kingdomName.trim())" @click="createKingdom">登基建国</button>
        <button v-else class="primary" @click="collectTaxes">征收税粮</button>
        <button @click="emit('update:modelValue',false)">返回大地图</button>
      </footer>
    </section>
  </div>
</template>
