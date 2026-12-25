<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import settlements from '../config/settlements.json'
import workshops from '../config/workshops.json'
import troops from '../config/troops.json'
import { assetRegistry, createFallbackPortraitUrl } from '../engine/AssetRegistry'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'

const visible = defineModel<boolean>({ required: true })
const emit = defineEmits<{ openMarriage: [] }>()
const game = useGameStore()
const world = useWorldStore()
const memberPortraits = ref<Record<string, string>>({})
const defaultPortraitUrl = createFallbackPortraitUrl('commander')
const tabs = ['成员与军职', '部队与商队', '领地与工坊', '每日财政明细']
const tab = ref(0)
const notice = ref('')
const nextTier = computed(() => game.clanThresholds[game.clanTier + 1])
const renownProgress = computed(() => {
  const start = game.clanThresholds[game.clanTier]!
  return nextTier.value ? 100 * (game.renown - start) / (nextTier.value - start) : 100
})

// 显示当前整支部队的实际生效值，包含军职同伴及主角专长。
const roles = computed(() => {
  const m = game.activeSkillModifiers
  const pct = (n: number) => `${Number((n * 100).toFixed(2))}%`
  return [
    { id: 'quartermasterId', name: '军需官', skill: '管理', bonus: `带兵 +${m.partyCapacity} · 军饷 −${pct(m.partyWageReduction)}` },
    { id: 'scoutId', name: '斥候', skill: '侦察', bonus: `行军 +${pct(m.mapSpeed)} · 视野 +${pct(m.vision)}` },
    { id: 'surgeonId', name: '医生', skill: '医术', bonus: `救活 +${pct(m.survival)} · 恢复 +${pct(m.healing)}` },
    { id: 'engineerId', name: '工程师', skill: '工程', bonus: `攻城 +${pct(m.siegeBonus)} · 盾耐久 +${pct(m.shieldDurability)}` },
  ] as const
})
const members = computed(() => [
  { id: 'hero', name: game.hero.name, trait: `${game.culture.name} · 家主`, governorTownId: null, skills: game.skills },
  ...game.companions.map(c => ({ ...c, trait: `${c.nickname} · ${c.personality}` })),
].map(member => {
  const group = game.clanParties.find(g => g.leaderId === member.id)
  const role = roles.value.filter(r => game.clanRoles[r.id] === member.id).map(r => r.name).join('、')
  const status = member.governorTownId ? `${world.getTownConfig(member.governorTownId)?.name}总督` : group ? '独立领军' : role || '随队'
  const core = game.skillDefinitions.map(({ id, name }) => {
    const skill = member.skills[id]
    return { name, level: typeof skill === 'number' ? skill : skill.level }
  }).sort((a,b) => b.level - a.level).slice(0,3).map(s => `${s.name} ${s.level}`).join(' · ')
  return { ...member, status, core, away: !!(group || member.governorTownId) }
}))
let portraitRequest = 0
watch(() => members.value.map(member => `${member.id}:${member.id === 'hero' ? game.hero.originId : member.id}`).join('|'), async () => {
  const request = ++portraitRequest
  for (const member of members.value) {
    const portraitId = member.id === 'hero' ? game.hero.originId : member.id
    memberPortraits.value[member.id] = createFallbackPortraitUrl(member.id === 'hero' ? portraitId : 'commander')
    const portrait = await assetRegistry.getPortraitUrl(portraitId)
    if (request !== portraitRequest || !members.value.some(current => current.id === member.id)) continue
    memberPortraits.value[member.id] = portrait
  }
}, { immediate: true })

// 拨兵按兵种合并健康人数，商店统一检验并按比例转移经验。
const stances = { aggressive: '进攻', defensive: '防守', balanced: '均衡' }
const leader = ref('')
const transfers = ref<Record<string, number>>({})
const available = computed(() => troops.flatMap(t => {
  const count = game.party.reduce((n, s) => n + (s.troopId === t.id ? s.count : 0), 0)
  return count ? [{ ...t, count }] : []
}))
const selected = computed(() => available.value.flatMap(t => {
  const count = transfers.value[t.id]
  return count > 0 ? [{ troopId: t.id, count }] : []
}))
function dispatch(): void {
  if (!game.createClanParty(leader.value, selected.value)) {
    notice.value = '请核对领队、健康兵数和分队名额'
    return
  }
  leader.value = ''
  transfers.value = {}
  notice.value = '分队已出发，原军职由家主接任'
}

// 村庄跟随所属城堡治理；同文化优先，其次按管理能力排序。
const lands = computed(() => settlements.filter(t => world.townStates[t.id]?.ownerId === 'player').map(t => ({
  ...t, state: world.townStates[t.id]!,
  governor: game.companions.find(c => c.governorTownId === t.id),
  general: game.kingdom?.generals.find(g => g.appointment === 'governor' && g.townId === t.id),
  candidates: game.companions.filter(c => game.partyCompanions.includes(c) || c.governorTownId === t.id)
    .sort((a,b) => Number(b.cultureId === t.culture) - Number(a.cultureId === t.culture) || b.skills.steward - a.skills.steward),
})))
const finance = computed(() => {
  const f = game.dailyFinanceBreakdown
  return [ ['本队军饷', -f.mainPartyWage], ['工坊收入', f.workshopIncome], ['独立分队军饷', -f.clanPartiesWage],
    ['商队利润', f.caravanIncome], ['城池驻军军饷', -f.garrisonWage], ['领地税赋', f.fiefTaxIncome] ] as const
})
</script>

<template>
  <div v-if="visible" class="veil" @click.self="visible = false">
    <section class="scroll-panel max-w-5xl" role="dialog" aria-modal="true" aria-labelledby="clan-title">
      <!-- 旗帜、声望与政治阶梯始终可见。 -->
      <header class="shrink-0">
        <svg class="h-11 w-9 shrink-0" viewBox="0 0 72 90" role="img" aria-label="家族旗帜">
          <path d="M2 2H70V68L36 88 2 68Z" :fill="game.hero.banner.bgColor" stroke="#eac782" stroke-width="3"/>
          <use :href="`#clan-${game.hero.banner.iconId}`" :fill="game.hero.banner.sigilColor" transform="translate(10 12) scale(.81)"/>
        </svg>
        <h2 id="clan-title" class="min-w-0 truncate">{{ game.hero.clanName }}</h2>
        <b class="shrink-0">T{{ game.clanTier }}/6</b>
        <div class="max-w-60 min-w-32 flex-1 text-xs tabular-nums">
          声望 {{ game.renown }} / {{ nextTier ?? '满级' }}
          <div class="mt-1 h-1.5 rounded-full bg-[#dbe8ea]"><div class="h-full rounded-full bg-[#efbf67]" :style="{width: `${renownProgress}%`}" /></div>
        </div>
        <div class="flex flex-wrap gap-x-3 text-xs">
          <span v-for="(rank,tier) in {1:'雇佣兵',2:'封臣',4:'自立为王'}" :key="tier" :class="game.clanTier >= Number(tier) ? 'text-[#8a672a]' : 'text-[#8c9aa6]'">{{ game.clanTier >= Number(tier) ? '✓' : '锁' }} T{{ tier }} {{ rank }}</span>
        </div>
        <button aria-label="关闭家族面板" @click="visible = false">×</button>
      </header>
      <nav class="grid shrink-0 grid-cols-4 gap-1 px-2 pt-2 text-xs">
        <button v-for="(label,i) in tabs" :key="label" :aria-pressed="tab === i" @click="tab = i; notice = ''">{{ label }}</button>
      </nav>
      <div :key="tab" class="scroll-body min-h-0 flex-1 space-y-2 overflow-y-auto text-xs">
        <template v-if="tab === 0">
          <article v-if="game.spouse" class="ledger flex min-h-12 items-center justify-between gap-2 border-[#c5a162]">
            <div><b>王室配偶</b><p class="text-xs">{{ game.spouse.name }} · {{ game.spouse.nickname }}</p></div>
            <span class="rounded border border-[#305748]/40 px-2 py-1 text-xs text-[#305748]">已婚</span>
          </article>
          <button v-else class="primary min-h-11 w-full" @click="emit('openMarriage')">寻访贵族联姻</button>
          <div class="grid grid-cols-2 gap-2">
            <label v-for="r in roles" :key="r.id" class="ledger flex min-w-0 items-center gap-2">
              <span class="min-w-0 flex-1"><b>{{ r.name }} · {{ r.skill }} {{ game.getActiveRoleSkillLevel(r.id) }}</b>
                <span class="mt-1 block text-[#305748]">{{ r.bonus }}</span></span>
              <select class="w-[40%]" :value="game.clanRoles[r.id]" :aria-label="`任命${r.name}`" @change="game.assignClanRole(r.id, ($event.target as HTMLSelectElement).value); notice = '军职已调整 · 每位同伴只能担任一职'">
                <option value="hero">家主 · {{ game.hero.name }}</option>
                <option v-for="c in game.partyCompanions" :key="c.id" :value="c.id">{{ c.name }}</option>
              </select>
            </label>
          </div>
          <article v-for="m in members" :key="m.id" class="ledger clan-member flex items-center gap-3">
            <img class="clan-member-portrait" :src="memberPortraits[m.id] ?? defaultPortraitUrl" :alt="`${m.name}立绘`" />
            <div class="min-w-0 flex-1"><b class="text-sm">{{ m.name }}</b> · {{ m.trait }}<p>{{ m.core }}</p></div>
            <span v-if="game.woundedCompanionIds.includes(m.id)" class="text-[#8d3026]">负伤 · 次日归队</span>
            <b class="text-[#305748]">{{ m.status }}</b>
            <button v-if="m.id !== 'hero'" class="px-2" :disabled="m.away" @click="game.dismissCompanion(m.id); notice = `${m.name} 已离队`">{{ m.away ? '需先召回' : '解雇' }}</button>
          </article>
          <p v-if="!game.companions.length">前往城镇酒馆招募流浪同伴，分担军职。</p>
        </template>

        <template v-else-if="tab === 1">
          <p class="font-bold">本队 {{ game.totalPartySize }}/{{ game.partyCapacity }} · 健康士兵 {{ game.totalHealthyTroops }} · 伤兵 {{ game.totalWoundedTroops }}　独立部队 {{ game.clanParties.length }}/{{ game.maxClanParties }}</p>
          <article v-for="g in game.clanParties" :key="g.id" class="ledger flex items-center gap-2">
            <b class="flex-1">{{ g.name }} · {{ g.troops.reduce((n,s) => n+s.count+s.wounded,0) }} 人</b>
            <button v-for="(label,id) in stances" :key="id" class="px-3" :aria-pressed="g.stance === id" @click="game.setClanPartyStance(g.id,id)">{{ label }}</button>
            <button class="px-3" @click="game.recallClanParty(g.id); notice = '领队、士兵和伤员已归队'">召回</button>
          </article>
          <section v-if="game.clanParties.length < game.maxClanParties" class="ledger space-y-2">
            <div class="flex items-center gap-2">
              <b>拨兵组建分队</b>
              <select v-model="leader" class="min-w-0 flex-1" aria-label="选择分队领队">
                <option value="">{{ game.partyCompanions.length ? '选择在队同伴' : '请先招募同伴' }}</option>
                <option v-for="c in game.partyCompanions" :key="c.id" :value="c.id" :disabled="game.woundedCompanionIds.includes(c.id)">{{ c.name }} · 统御 {{ c.skills.leadership }}{{ game.woundedCompanionIds.includes(c.id) ? '（负伤）' : '' }}</option>
              </select>
              <button class="primary px-3" :disabled="!game.partyCompanions.some(c => c.id === leader) || !selected.length" @click="dispatch">组建部队 · {{ selected.reduce((n,s) => n+s.count,0) }} 人</button>
            </div>
            <div class="grid grid-cols-3 gap-2">
              <label v-for="t in available" :key="t.id" class="flex items-center justify-between gap-1">{{ t.name }} ×{{ t.count }}
                <input v-model.number="transfers[t.id]" class="w-16 shrink-0" type="number" min="0" :max="t.count" placeholder="0" :aria-label="`拨出${t.name}人数`" />
              </label>
            </div>
            <p v-if="!available.length">暂无可拨出的健康士兵。</p>
          </section>
          <p v-else class="ledger">{{ game.maxClanParties ? '分队已满，召回后可重新组建。' : '家族达到 T1 后可组建第一支分队。' }}</p>
          <h3 class="font-bold">在途商队 {{ game.playerCaravans.length }}/{{ game.maxCaravans }}</h3>
          <p v-for="c in game.playerCaravans" :key="c.id" class="ledger">{{ c.name }} · {{ world.getTownConfig(c.originId)?.name }} → {{ world.getTownConfig(c.destinationId)?.name }} · 护卫 {{ c.guards }} · 昨日净利 {{ c.lastDailyProfit }} 第纳尔</p>
          <p v-if="!game.playerCaravans.length">可在城镇「产业」组建自动商队。</p>
        </template>
        <template v-else-if="tab === 2">
          <h3 class="font-bold">领地 {{ lands.length }} 处 · 同文化总督提高税收与繁荣度</h3>
          <article v-for="t in lands" :key="t.id" class="ledger flex items-center gap-2">
            <div class="min-w-0 flex-1">
              <b>{{ t.name }} · {{ t.settlementType === 'village' ? '村庄' : t.settlementType === 'castle' ? '城堡' : '城镇' }}</b>
              <p>繁荣 {{ t.state.prosperity }} · 驻军 {{ t.state.garrison.reduce((n,s) => n+s.count+s.wounded,0) }}</p>
            </div>
            <span v-if="t.settlementType === 'village'">隶属 {{ world.getTownConfig(t.boundSettlementId ?? '')?.name }}</span>
            <label v-else>总督
              <select class="w-60" :value="t.governor?.id ?? ''" :aria-label="`${t.name}总督`"
                @change="game.assignCompanionGovernor(($event.target as HTMLSelectElement).value || t.governor!.id, ($event.target as HTMLSelectElement).value ? t.id : null)">
                <option value="">{{ t.general ? `太守 · ${t.general.name}` : '家主直辖' }}</option>
                <option v-for="c in t.candidates" :key="c.id" :value="c.id">{{ c.name }} · 管理 {{ c.skills.steward }}{{ c.cultureId === t.culture ? ' · 同文化' : '' }}</option>
              </select>
            </label>
          </article>
          <p v-if="!lands.length" class="ledger">尚未取得领地。</p>
          <h3 class="font-bold">家族工坊 {{ game.ownedWorkshops.length }}/{{ game.maxWorkshops }}</h3>
          <p v-for="w in game.ownedWorkshops" :key="w.id" class="ledger">{{ workshops.find(item => item.id === w.type)?.name }} · {{ world.getTownConfig(w.townId)?.name }} · 昨日净利 {{ w.lastDailyProfit }} 第纳尔</p>
          <p v-if="!game.ownedWorkshops.length">可在城镇「产业」购买工坊。</p>
        </template>

        <!-- 每项金额直接读取当日账簿，支出只在显示时取负。 -->
        <section v-else class="ledger space-y-2 tabular-nums">
          <h3 class="font-bold">第 {{ game.day }} 日 · 预计日结（第纳尔）</h3>
          <div class="grid grid-cols-2 gap-x-6">
            <p v-for="[name,value] in finance" :key="name" class="flex justify-between border-b border-[#96703e55] py-2">
              {{ name }}<b :class="value < 0 ? 'text-[#922f21]' : 'text-[#216449]'">{{ value > 0 ? '+' : '' }}{{ value }}</b>
            </p>
          </div>
          <p class="flex justify-between text-base font-bold" :class="game.dailyFinanceBreakdown.netDailyChange < 0 ? 'text-[#922f21]' : 'text-[#216449]'">
            每日净收支<span>{{ game.dailyFinanceBreakdown.netDailyChange > 0 ? '+' : '' }}{{ game.dailyFinanceBreakdown.netDailyChange }}</span>
          </p>
        </section>
      </div>
      <footer class="shrink-0">
        <span class="min-w-0 flex-1 text-xs" role="status">{{ notice || `同伴 ${game.companions.length}/${game.maxCompanions} · 金库 ${game.gold} 第纳尔` }}</span>
        <button class="primary" @click="visible = false">返回大地图</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.clan-member-portrait {
  width: 42px;
  height: 52px;
  flex: none;
  border: 1px solid #e3c27a;
  border-radius: 12px;
  object-fit: cover;
  background: linear-gradient(145deg, #f4fbff, #f5e8c8);
  box-shadow: 0 2px 6px rgba(56, 76, 91, .15);
}
</style>
