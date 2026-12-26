<script lang="ts">
// 导出围城面板使用的类型，方便父组件以独立契约传入战况。
export type SiegeStructureStatus = 'empty' | 'building' | 'ready' | 'destroyed'
export type SiegeEngineStatus = SiegeStructureStatus | 'reserved' | 'deployed'
export type SiegeEngineKind = 'onager' | 'trebuchet' | 'ballista'

export interface SiegeRamSlot {
  status: SiegeStructureStatus
  progress: number
  hp: number
  maxHp: number
}

export interface SiegeTowerSlot {
  side: 'left' | 'right'
  status: SiegeStructureStatus
  progress: number
  hp: number
  maxHp: number
}

export interface SiegeAttackerEngineSlot {
  slot: number
  kind: SiegeEngineKind | null
  status: SiegeEngineStatus
  progress: number
  hp: number
  maxHp: number
}

export interface SiegeDefenderEngineSlot {
  slot: number
  kind: 'onager' | 'ballista' | null
  status: SiegeStructureStatus
  progress: number
  hp: number
  maxHp: number
}

export interface SiegeCampPanelProps {
  visible: boolean
  townName: string
  defenderFactionName?: string
  engineerName?: string
  engineerSkill?: number
  buildRateLabel?: string
  defenderTroopCount: number
  defenderFoodDays: number
  starving: boolean
  leftWallHp: number
  leftWallMaxHp: number
  leftWallBreached: boolean
  rightWallHp: number
  rightWallMaxHp: number
  rightWallBreached: boolean
  ramSlot: SiegeRamSlot
  towerSlots: SiegeTowerSlot[]
  attackerEngines: SiegeAttackerEngineSlot[]
  defenderEngines: SiegeDefenderEngineSlot[]
  reservedCount: number
  isWaiting: boolean
  timeScale: 0 | 1 | 2
  logs?: string[]
}
</script>

<script setup lang="ts">
import GameIcon from './GameIcon.vue'
import { computed } from 'vue'

const props = defineProps<SiegeCampPanelProps>()
const emit = defineEmits<{
  buildRam: []
  buildTower: [side: 'left' | 'right']
  buildEngine: [slot: number, kind: SiegeEngineKind]
  reserveEngine: [slot: number]
  deployEngine: [slot: number]
  deployAllReserved: []
  toggleWait: []
  cycleSpeed: []
  launchAssault: []
  liftSiege: []
}>()

const engineKinds: { kind: SiegeEngineKind; label: string; shortLabel: string }[] = [
  { kind: 'onager', label: '轻投石机', shortLabel: '轻投' },
  { kind: 'trebuchet', label: '重抛石机', shortLabel: '重抛' },
  { kind: 'ballista', label: '弩炮', shortLabel: '弩炮' },
]
const towerSides = [
  { side: 'left', label: '左翼' },
  { side: 'right', label: '右翼' },
] as const
const statusLabels: Record<SiegeEngineStatus, string> = {
  empty: '空置',
  building: '建造中',
  ready: '待命',
  reserved: '预备队',
  deployed: '已部署',
  destroyed: '已摧毁',
}
const engineLabels: Record<SiegeEngineKind, string> = {
  onager: '轻投石机',
  trebuchet: '重抛石机',
  ballista: '弩炮',
}

// 槽位始终展示四个，兼容从零或从一开始编号并保留原始事件槽位号。
const attackerPositions = computed(() => {
  const firstSlot = props.attackerEngines.some(engine => engine.slot === 0) ? 0 : 1
  return Array.from({ length: 4 }, (_, index) => ({
    displaySlot: index + 1,
    engine: props.attackerEngines.find(engine => engine.slot === firstSlot + index) ?? {
      slot: firstSlot + index,
      kind: null,
      status: 'empty' as const,
      progress: 0,
      hp: 0,
      maxHp: 0,
    },
  }))
})
const defenderPositions = computed(() => {
  const firstSlot = props.defenderEngines.some(engine => engine.slot === 0) ? 0 : 1
  return Array.from({ length: 4 }, (_, index) => ({
    displaySlot: index + 1,
    engine: props.defenderEngines.find(engine => engine.slot === firstSlot + index) ?? {
      slot: firstSlot + index,
      kind: null,
      status: 'empty' as const,
      progress: 0,
      hp: 0,
      maxHp: 0,
    },
  }))
})
const towerPositions = computed(() => towerSides.map(({ side, label }) => ({
  side,
  label,
  slot: props.towerSlots.find(tower => tower.side === side) ?? {
    side,
    status: 'empty' as const,
    progress: 0,
    hp: 0,
    maxHp: 0,
  },
})))
const recentLogs = computed(() => props.logs?.slice(-4) ?? [])
const speedLabel = computed(() => props.timeScale === 0 ? '暂停' : `${props.timeScale}x`)

// 所有进度条统一限幅，避免旧存档或瞬时数据撑破面板。
const percent = (value: number, max: number) => max > 0
  ? Math.max(0, Math.min(100, value / max * 100))
  : 0
const statusLabel = (status: SiegeEngineStatus) => statusLabels[status]
const engineLabel = (kind: SiegeEngineKind | null) => kind ? engineLabels[kind] : '未装配'
</script>

<template>
  <section
    v-if="visible"
    class="siege-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="siege-panel-title"
  >
    <div class="panel-frame">
      <header class="panel-header">
          <div class="crest" aria-hidden="true"><GameIcon name="anvil" :size="42" /></div>
        <div class="title-block">
          <span class="eyebrow">CAMPAIGN · SIEGE COMMAND</span>
          <h2 id="siege-panel-title" :title="townName">{{ townName }} · 围城营地</h2>
        </div>
        <div class="header-meta">
          <div class="meta-chip faction-chip">
            <span class="meta-label">守城势力</span>
            <strong>{{ defenderFactionName || '守城军' }}</strong>
          </div>
          <div class="meta-chip engineer-chip">
            <span class="meta-label">总工程师</span>
            <strong>{{ engineerName || '工兵队' }} · {{ engineerSkill ?? '—' }}</strong>
          </div>
          <div class="meta-chip rate-chip">
            <span class="meta-label">建造效率</span>
            <strong>{{ buildRateLabel || '1.00x' }}</strong>
          </div>
        </div>
      </header>

      <!-- 中部两栏独立滚动，确保底部总攻与撤营指令始终可触达。 -->
      <main class="content-grid">
        <section class="column left-column" aria-label="城墙与守军">
          <header class="column-heading">
            <span>城墙与守军</span>
            <span class="section-code">DEFENSE / 01</span>
          </header>
          <div class="column-scroll">
            <div class="garrison-strip">
              <div class="fact-card">
                <span class="fact-mark">兵</span>
                <div>
                  <span class="fact-label">守军兵力</span>
                  <strong class="fact-value">{{ defenderTroopCount.toLocaleString() }} <small>人</small></strong>
                </div>
              </div>
              <div class="fact-card" :class="{ 'food-critical': starving }">
                <span class="fact-mark">{{ starving ? '!' : '粮' }}</span>
                <div>
                  <span class="fact-label">{{ starving ? '粮尽告急' : '存粮倒计时' }}</span>
                  <strong class="fact-value">{{ starving ? '已断粮' : `${Math.max(0, defenderFoodDays).toFixed(1)} 天` }}</strong>
                </div>
              </div>
            </div>

            <section class="inner-section wall-section" aria-label="城墙耐久">
              <div class="inner-heading">
                <span>城墙防线</span>
                <span class="heading-note">破口将暴露守军</span>
              </div>
              <article
                class="wall-card"
                :class="{ breached: leftWallBreached }"
                :aria-label="`左墙耐久 ${Math.max(0, Math.ceil(leftWallHp))} / ${leftWallMaxHp}`"
              >
                <div class="wall-title">
                  <strong>左翼城墙</strong>
                  <span v-if="leftWallBreached" class="breach-mark">破口</span>
                  <span v-else class="wall-value">{{ Math.max(0, Math.ceil(leftWallHp)) }} / {{ leftWallMaxHp }}</span>
                </div>
                <div class="meter wall-meter" role="meter" :aria-valuenow="Math.max(0, Math.ceil(leftWallHp))" :aria-valuemin="0" :aria-valuemax="leftWallMaxHp">
                  <i :style="{ width: `${percent(leftWallHp, leftWallMaxHp)}%` }" />
                </div>
              </article>
              <article
                class="wall-card"
                :class="{ breached: rightWallBreached }"
                :aria-label="`右翼墙耐久 ${Math.max(0, Math.ceil(rightWallHp))} / ${rightWallMaxHp}`"
              >
                <div class="wall-title">
                  <strong>右翼城墙</strong>
                  <span v-if="rightWallBreached" class="breach-mark">破口</span>
                  <span v-else class="wall-value">{{ Math.max(0, Math.ceil(rightWallHp)) }} / {{ rightWallMaxHp }}</span>
                </div>
                <div class="meter wall-meter" role="meter" :aria-valuenow="Math.max(0, Math.ceil(rightWallHp))" :aria-valuemin="0" :aria-valuemax="rightWallMaxHp">
                  <i :style="{ width: `${percent(rightWallHp, rightWallMaxHp)}%` }" />
                </div>
              </article>
            </section>

            <section class="inner-section battery-section" aria-label="守城炮台">
              <div class="inner-heading">
                <span>守城炮台</span>
                <span class="heading-note">4 个阵位</span>
              </div>
              <div class="defender-grid">
                <article v-for="{ engine, displaySlot } in defenderPositions" :key="engine.slot" class="defender-card">
                  <span class="slot-number">{{ String(displaySlot).padStart(2, '0') }}</span>
                  <div class="defender-copy">
                    <strong>{{ engineLabel(engine.kind) }}</strong>
                    <span :class="{ 'danger-text': engine.status === 'destroyed' }">{{ statusLabel(engine.status) }}</span>
                  </div>
                  <div v-if="engine.maxHp > 0" class="meter mini-meter" role="meter" :aria-valuenow="Math.max(0, Math.ceil(engine.hp))" :aria-valuemin="0" :aria-valuemax="engine.maxHp">
                    <i :style="{ width: `${percent(engine.hp, engine.maxHp)}%` }" />
                  </div>
                </article>
              </div>
            </section>

            <section class="inner-section log-section" aria-label="围城战报">
              <div class="inner-heading">
                <span>围城战报</span>
                <span class="heading-note">最新 {{ recentLogs.length }} 条</span>
              </div>
              <ol v-if="recentLogs.length" class="log-list">
                <li v-for="(log, index) in recentLogs" :key="`${index}-${log}`">
                  <span class="log-index">{{ String(index + 1).padStart(2, '0') }}</span>
                  <span>{{ log }}</span>
                </li>
              </ol>
              <p v-else class="empty-log">暂无交火记录，战报将在交锋后更新。</p>
            </section>
          </div>
        </section>

        <section class="column right-column" aria-label="攻城器械部署">
          <header class="column-heading">
            <span>攻城器械</span>
            <span class="section-code">BATTERING / 02</span>
          </header>
          <div class="column-scroll">
            <section class="inner-section structure-section" aria-label="冲车与攻城塔">
              <div class="inner-heading">
                <span>攻城前列</span>
                <span class="heading-note">冲击城门 · 登墙</span>
              </div>
              <article class="structure-card ram-card">
                <div class="structure-copy">
                  <span class="structure-icon" aria-hidden="true">槌</span>
                  <div>
                    <strong>攻城冲车</strong>
                    <span>{{ statusLabel(ramSlot.status) }}<template v-if="ramSlot.maxHp > 0"> · {{ Math.max(0, Math.ceil(ramSlot.hp)) }}/{{ ramSlot.maxHp }}</template></span>
                  </div>
                </div>
                <button
                  v-if="ramSlot.status === 'empty'"
                  class="action-button forge-button"
                  type="button"
                  @click="emit('buildRam')"
                >建造冲车</button>
                <span v-else-if="ramSlot.status === 'building'" class="inline-progress">{{ Math.round(percent(ramSlot.progress, 100)) }}%</span>
                <span v-else class="state-stamp" :class="{ 'danger-text': ramSlot.status === 'destroyed' }">{{ ramSlot.status === 'ready' ? '待投入' : statusLabel(ramSlot.status) }}</span>
                <div v-if="ramSlot.status === 'building'" class="meter structure-meter" role="meter" :aria-valuenow="Math.round(percent(ramSlot.progress, 100))" aria-valuemin="0" aria-valuemax="100">
                  <i class="build-meter" :style="{ width: `${percent(ramSlot.progress, 100)}%` }" />
                </div>
                <div v-else-if="ramSlot.maxHp > 0" class="meter structure-meter" role="meter" :aria-valuenow="Math.max(0, Math.ceil(ramSlot.hp))" aria-valuemin="0" :aria-valuemax="ramSlot.maxHp">
                  <i :style="{ width: `${percent(ramSlot.hp, ramSlot.maxHp)}%` }" />
                </div>
              </article>
              <div class="tower-grid">
                <article v-for="tower in towerPositions" :key="tower.side" class="tower-card">
                  <div class="tower-copy">
                    <strong>{{ tower.label }}攻城塔</strong>
                    <span>{{ statusLabel(tower.slot.status) }}<template v-if="tower.slot.status === 'building'"> · {{ Math.round(percent(tower.slot.progress, 100)) }}%</template></span>
                  </div>
                  <button
                    v-if="tower.slot.status === 'empty'"
                    class="action-button forge-button"
                    type="button"
                    @click="emit('buildTower', tower.side)"
                  >建造攻城塔</button>
                  <div v-else-if="tower.slot.status === 'building'" class="meter structure-meter" role="meter" :aria-valuenow="Math.round(percent(tower.slot.progress, 100))" aria-valuemin="0" aria-valuemax="100">
                    <i class="build-meter" :style="{ width: `${percent(tower.slot.progress, 100)}%` }" />
                  </div>
                  <div v-else-if="tower.slot.maxHp > 0" class="meter structure-meter" role="meter" :aria-valuenow="Math.max(0, Math.ceil(tower.slot.hp))" aria-valuemin="0" :aria-valuemax="tower.slot.maxHp">
                    <i :style="{ width: `${percent(tower.slot.hp, tower.slot.maxHp)}%` }" />
                  </div>
                  <span v-else class="tower-stamp" :class="{ 'danger-text': tower.slot.status === 'destroyed' }">{{ tower.slot.status === 'ready' ? '待投入' : statusLabel(tower.slot.status) }}</span>
                </article>
              </div>
            </section>

            <section class="inner-section ranged-section" aria-label="攻方远程器械">
              <div class="inner-heading ranged-heading">
                <span>攻方远程器械 <small>4 个阵位</small></span>
                <button
                  v-if="reservedCount > 0"
                  class="action-button volley-button"
                  type="button"
                  @click="emit('deployAllReserved')"
                >齐射部署 <b>({{ reservedCount }})</b></button>
              </div>
              <article v-for="{ engine, displaySlot } in attackerPositions" :key="engine.slot" class="engine-card">
                <div class="engine-topline">
                  <span class="slot-number">{{ String(displaySlot).padStart(2, '0') }}</span>
                  <strong>器械位 {{ displaySlot }}</strong>
                  <span class="engine-kind">{{ engineLabel(engine.kind) }}</span>
                  <span class="engine-status" :class="{ 'danger-text': engine.status === 'destroyed' }">{{ statusLabel(engine.status) }}</span>
                </div>
                <div v-if="engine.status === 'building'" class="meter engine-meter" role="meter" :aria-valuenow="Math.round(percent(engine.progress, 100))" aria-valuemin="0" aria-valuemax="100">
                  <i class="build-meter" :style="{ width: `${percent(engine.progress, 100)}%` }" />
                </div>
                <div v-else-if="engine.maxHp > 0" class="meter engine-meter" role="meter" :aria-valuenow="Math.max(0, Math.ceil(engine.hp))" aria-valuemin="0" :aria-valuemax="engine.maxHp">
                  <i :style="{ width: `${percent(engine.hp, engine.maxHp)}%` }" />
                </div>
                <div v-if="engine.status === 'empty'" class="engine-build-options">
                  <button
                    v-for="choice in engineKinds"
                    :key="choice.kind"
                    class="action-button kind-button"
                    type="button"
                    :aria-label="`在器械位 ${engine.slot} 建造${choice.label}`"
                    @click="emit('buildEngine', engine.slot, choice.kind)"
                  >{{ choice.shortLabel }}</button>
                </div>
                <div v-else-if="engine.status === 'ready'" class="engine-command">
                  <button class="action-button reserve-button" type="button" @click="emit('reserveEngine', engine.slot)">移入预备队</button>
                </div>
                <div v-else-if="engine.status === 'reserved'" class="engine-command">
                  <button class="action-button deploy-button" type="button" @click="emit('deployEngine', engine.slot)">单个部署</button>
                </div>
              </article>
            </section>
          </div>
        </section>
      </main>

      <footer class="control-bar" aria-label="围城主操作">
        <button class="action-button wait-button" type="button" :aria-pressed="isWaiting" @click="emit('toggleWait')">
          <span class="button-symbol" aria-hidden="true">{{ isWaiting ? 'Ⅱ' : '⌛' }}</span>
          {{ isWaiting ? '继续建造' : '等待建造' }}
        </button>
        <button class="action-button speed-button" type="button" :aria-label="`当前速度 ${speedLabel}，切换速度`" @click="emit('cycleSpeed')">
          <span class="button-symbol" aria-hidden="true">◷</span>
          {{ speedLabel }}
        </button>
        <button class="action-button assault-button" type="button" @click="emit('launchAssault')">
                <span class="button-symbol" aria-hidden="true"><GameIcon name="sword" :size="24" /></span>
          发起总攻
        </button>
        <button class="action-button lift-button" type="button" @click="emit('liftSiege')">
          <span class="button-symbol" aria-hidden="true">↶</span>
          撤营解围
        </button>
      </footer>
    </div>
  </section>
</template>

<style scoped>
/* 玄铁底色与旧金属边线形成营帐内的战术沙盘层次。 */
.siege-overlay {
  position: fixed;
  z-index: 60;
  inset: 0;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  padding: 6px 8px;
  color: #eee4cf;
  background: rgb(8 10 11 / 72%);
  font-family: Georgia, "Noto Serif SC", "Songti SC", serif;
}

.panel-frame {
  --iron: #171b1b;
  --iron-raised: #222726;
  --iron-soft: #2a302d;
  --gilt: #d3ad68;
  --gilt-bright: #f0cf8e;
  --muted: #a99e87;
  --danger: #c75b4d;
  display: flex;
  flex-direction: column;
  gap: 6px;
  box-sizing: border-box;
  width: min(1040px, 100%);
  height: min(640px, 100%);
  min-height: 0;
  padding: 7px;
  overflow: hidden;
  border: 1px solid #a8874e;
  outline: 1px solid rgb(211 173 104 / 25%);
  outline-offset: -4px;
  background:
    radial-gradient(ellipse at 50% -30%, rgb(194 157 88 / 16%), transparent 59%),
    linear-gradient(128deg, #1d2221 0%, #121616 48%, #202523 100%);
  box-shadow: 0 18px 62px #000b, inset 0 0 34px #0005;
}

.panel-header {
  display: flex;
  flex: 0 0 42px;
  min-width: 0;
  align-items: center;
  gap: 9px;
  padding: 0 5px 5px;
  border-bottom: 1px solid rgb(211 173 104 / 48%);
}

.crest {
  display: grid;
  flex: 0 0 34px;
  width: 34px;
  height: 34px;
  place-items: center;
  border: 1px solid #967846;
  color: var(--gilt-bright);
  background: linear-gradient(145deg, #343a34, #171b1a 70%);
  box-shadow: inset 0 0 0 2px #1115, 0 2px 7px #0008;
  font-size: 19px;
}

.title-block {
  flex: 0 1 255px;
  min-width: 140px;
  overflow: hidden;
}

.eyebrow,
.meta-label,
.section-code {
  color: #b5a47f;
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
  font-size: 8px;
  letter-spacing: 0.14em;
}

.eyebrow {
  display: block;
  margin-bottom: 1px;
  color: var(--gilt);
  font-size: 7px;
}

.title-block h2 {
  overflow: hidden;
  margin: 0;
  color: #f2e5c9;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.15;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.header-meta {
  display: grid;
  flex: 1 1 auto;
  min-width: 0;
  grid-template-columns: minmax(70px, 0.9fr) minmax(120px, 1.35fr) minmax(76px, 0.8fr);
  gap: 5px;
  align-items: center;
  margin-left: auto;
}

.meta-chip {
  display: flex;
  min-width: 0;
  flex-direction: column;
  justify-content: center;
  padding-left: 8px;
  border-left: 1px solid rgb(211 173 104 / 35%);
  line-height: 1.25;
}

.meta-chip strong {
  overflow: hidden;
  color: #e7d7b7;
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
  font-size: 10px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rate-chip strong {
  color: var(--gilt-bright);
  font-variant-numeric: tabular-nums;
}

.content-grid {
  display: grid;
  flex: 1 1 auto;
  min-height: 0;
  grid-template-columns: minmax(0, 0.96fr) minmax(0, 1.04fr);
  gap: 6px;
}

.column {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid #53564a;
  background: linear-gradient(145deg, rgb(42 48 45 / 77%), rgb(21 25 24 / 93%));
}

.column-heading {
  display: flex;
  flex: 0 0 25px;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px;
  border-bottom: 1px solid rgb(211 173 104 / 25%);
  color: #ebd8ad;
  background: linear-gradient(90deg, rgb(168 132 65 / 16%), transparent 74%);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.section-code {
  color: #8c846e;
  font-size: 7px;
  letter-spacing: 0.12em;
}

.column-scroll {
  min-height: 0;
  flex: 1 1 auto;
  padding: 6px;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-color: #77633c #171b1b;
  scrollbar-width: thin;
}

.garrison-strip {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
  margin-bottom: 6px;
}

.fact-card {
  display: flex;
  min-width: 0;
  min-height: 42px;
  align-items: center;
  gap: 7px;
  padding: 4px 7px;
  border: 1px solid #4a5049;
  background: linear-gradient(115deg, #303731, #202523 70%);
}

.fact-mark {
  display: grid;
  flex: 0 0 25px;
  width: 25px;
  height: 25px;
  place-items: center;
  border: 1px solid rgb(211 173 104 / 45%);
  color: var(--gilt-bright);
  background: #161a19;
  font-size: 12px;
  font-weight: 700;
}

.fact-card > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  line-height: 1.15;
}

.fact-label,
.wall-value,
.heading-note {
  color: var(--muted);
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
  font-size: 9px;
}

.fact-value {
  color: #f0dfbd;
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.fact-value small {
  color: #b9ab8e;
  font-size: 9px;
  font-weight: 400;
}

.food-critical {
  border-color: #99483e;
  background: linear-gradient(115deg, #4a2a27, #272321 75%);
}

.food-critical .fact-mark,
.food-critical .fact-value {
  border-color: #a84c40;
  color: #ef8d77;
}

.inner-section + .inner-section {
  margin-top: 6px;
}

.inner-heading {
  display: flex;
  min-height: 17px;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 3px;
  color: #d8c8a5;
  font-size: 10px;
  font-weight: 700;
}

.heading-note {
  font-size: 8px;
  font-weight: 400;
  letter-spacing: 0;
}

.wall-card {
  padding: 4px 7px 5px;
  border: 1px solid #454b45;
  background: linear-gradient(90deg, #2a312d, #202523);
}

.wall-card + .wall-card {
  margin-top: 3px;
}

.wall-card.breached {
  border-color: #914c42;
  background: linear-gradient(90deg, #402a27, #272322);
}

.wall-title {
  display: flex;
  min-height: 13px;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
  font-size: 9px;
}

.wall-title strong {
  color: #e8ddc7;
}

.wall-value {
  font-size: 8px;
  font-variant-numeric: tabular-nums;
}

.breach-mark {
  padding: 1px 5px;
  border: 1px solid #bd6555;
  color: #ffb09c;
  background: #682f2a;
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0.1em;
}

.meter {
  height: 4px;
  overflow: hidden;
  border: 1px solid #090c0b;
  background: #101312;
  box-shadow: inset 0 1px 2px #000b;
}

.meter i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, #8b9c66, #d2bd76);
  box-shadow: 0 0 7px rgb(210 189 118 / 35%);
  transition: width 180ms ease-out;
}

.breached .meter i {
  background: linear-gradient(90deg, #9d3f36, #d47555);
}

.defender-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px;
}

.defender-card {
  display: grid;
  min-width: 0;
  min-height: 34px;
  grid-template-columns: 20px minmax(0, 1fr);
  align-items: center;
  column-gap: 4px;
  padding: 3px 5px;
  border: 1px solid #424943;
  background: #1b201f;
}

.slot-number {
  display: grid;
  width: 18px;
  height: 18px;
  place-items: center;
  border: 1px solid #76633d;
  color: var(--gilt);
  background: #282a24;
  font-family: "Trebuchet MS", sans-serif;
  font-size: 8px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.defender-copy {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 3px;
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
}

.defender-copy strong,
.defender-copy span {
  overflow: hidden;
  color: #ddd2b8;
  font-size: 8px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.defender-copy span {
  color: #9f9b87;
}

.mini-meter {
  grid-column: 2;
  height: 3px;
  margin-top: 2px;
}

.danger-text {
  color: #e57d6b !important;
}

.log-list {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.log-list li {
  display: flex;
  min-height: 17px;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  padding: 1px 5px;
  border-left: 2px solid #b39255;
  color: #c6bda9;
  background: rgb(11 14 13 / 46%);
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-index {
  flex: 0 0 auto;
  color: #b8985b;
  font-size: 8px;
  font-variant-numeric: tabular-nums;
}

.empty-log {
  margin: 0;
  padding: 4px 6px;
  color: #847f71;
  background: #141817;
  font-size: 9px;
}

.structure-card,
.tower-card,
.engine-card {
  min-width: 0;
  border: 1px solid #505449;
  background: linear-gradient(112deg, #2b312d, #1b201f 72%);
}

.ram-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 3px 7px;
  padding: 5px 6px;
}

.structure-copy {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 7px;
}

.structure-icon {
  display: grid;
  flex: 0 0 26px;
  width: 26px;
  height: 26px;
  place-items: center;
  border: 1px solid #987c48;
  color: var(--gilt-bright);
  background: #181d1c;
  font-size: 12px;
}

.structure-copy > div,
.tower-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
}

.structure-copy strong,
.tower-copy strong {
  overflow: hidden;
  color: #e7dabb;
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.structure-copy span:not(.structure-icon),
.tower-copy span {
  color: #aaa18d;
  font-size: 8px;
}

.structure-meter {
  grid-column: 1 / -1;
}

.meter i.build-meter {
  background: linear-gradient(90deg, #947040, #e1bc70);
}

.tower-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  margin-top: 4px;
}

.tower-card {
  display: flex;
  min-width: 0;
  min-height: 61px;
  flex-direction: column;
  justify-content: space-between;
  gap: 3px;
  padding: 5px;
}

.tower-copy {
  gap: 2px;
}

.tower-stamp {
  color: #b4a274;
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
  font-size: 8px;
}

.action-button {
  display: inline-flex;
  min-width: 44px;
  min-height: 44px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  box-sizing: border-box;
  padding: 0 9px;
  border: 1px solid #76623c;
  border-radius: 2px;
  color: #e6d3a9;
  background: linear-gradient(180deg, #34392f, #202522);
  box-shadow: inset 0 1px rgb(255 242 200 / 8%), 0 2px 4px #0006;
  cursor: pointer;
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
  font-size: 9px;
  font-weight: 700;
  line-height: 1.15;
  text-align: center;
  touch-action: manipulation;
  transition: border-color 120ms ease, color 120ms ease, background 120ms ease, transform 120ms ease;
}

.action-button:hover {
  border-color: #d0ae6b;
  color: #fff0ca;
  background: linear-gradient(180deg, #494630, #272923);
}

.action-button:active {
  transform: translateY(1px);
}

.action-button:focus-visible {
  outline: 2px solid #f0cf8e;
  outline-offset: 2px;
}

.action-button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.forge-button {
  min-height: 44px;
  padding: 0 8px;
  border-color: #8b7041;
  color: #f0d294;
  background: linear-gradient(180deg, #48402b, #29271e);
  white-space: nowrap;
}

.inline-progress,
.state-stamp {
  color: #c9af75;
  font-family: "Trebuchet MS", sans-serif;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ranged-section {
  padding-top: 2px;
  border-top: 1px solid rgb(211 173 104 / 23%);
}

.ranged-heading {
  min-height: 44px;
  margin-bottom: 3px;
}

.ranged-heading > span {
  display: flex;
  flex-direction: column;
  gap: 1px;
  color: #e1d1af;
}

.ranged-heading small {
  color: #918a76;
  font-size: 8px;
  font-weight: 400;
}

.volley-button {
  min-width: 124px;
  border-color: #bf9c57;
  color: #fff0c6;
  background: linear-gradient(180deg, #88682c, #4b3a1d);
  font-size: 10px;
  box-shadow: 0 0 12px rgb(198 157 72 / 15%), inset 0 1px rgb(255 240 198 / 20%);
}

.engine-card {
  padding: 5px;
}

.engine-card + .engine-card {
  margin-top: 4px;
}

.engine-topline {
  display: flex;
  min-width: 0;
  min-height: 19px;
  align-items: center;
  gap: 5px;
  font-family: "Trebuchet MS", "Noto Sans SC", sans-serif;
}

.engine-topline strong {
  flex: 0 0 auto;
  color: #e2d5ba;
  font-size: 9px;
}

.engine-kind {
  overflow: hidden;
  color: #bcb093;
  font-size: 8px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.engine-status {
  flex: 0 0 auto;
  margin-left: auto;
  color: #b9a874;
  font-size: 8px;
}

.engine-meter {
  height: 3px;
  margin-top: 3px;
}

.engine-build-options,
.engine-command {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin-top: 4px;
}

.engine-command {
  grid-template-columns: minmax(120px, 1fr);
}

.kind-button {
  min-width: 44px;
  min-height: 44px;
  padding: 0 3px;
  font-size: 9px;
}

.reserve-button {
  border-color: #867143;
  color: #ead7a8;
}

.deploy-button {
  border-color: #ac8d4c;
  color: #f1d895;
  background: linear-gradient(180deg, #57492c, #30281c);
}

.control-bar {
  display: grid;
  flex: 0 0 50px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr) minmax(0, 0.72fr) minmax(0, 1.28fr) minmax(0, 1fr);
  gap: 6px;
  padding-top: 5px;
  border-top: 1px solid rgb(211 173 104 / 42%);
}

.control-bar .action-button {
  min-height: 44px;
  overflow: hidden;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.button-symbol {
  color: var(--gilt-bright);
  font-size: 14px;
  line-height: 1;
}

.wait-button,
.speed-button {
  border-color: #5d6254;
  color: #d2c9b4;
  background: linear-gradient(180deg, #343a34, #222725);
}

.assault-button {
  border-color: #cfad67;
  color: #241d10;
  background: linear-gradient(180deg, #e4c276, #a67e37);
  box-shadow: inset 0 1px #ffedb4aa, 0 0 12px rgb(201 157 68 / 22%);
  font-size: 11px !important;
  letter-spacing: 0.04em;
}

.assault-button .button-symbol {
  color: #312514;
  font-size: 16px;
}

.lift-button {
  border-color: #784e43;
  color: #d8b9a7;
  background: linear-gradient(180deg, #422e2a, #282321);
}

@media (max-height: 430px) {
  .panel-frame {
    gap: 4px;
    padding: 5px;
  }

  .panel-header {
    flex-basis: 40px;
    gap: 7px;
    padding-bottom: 3px;
  }

  .column-scroll {
    padding: 5px;
  }

  .control-bar {
    flex-basis: 49px;
    gap: 4px;
    padding-top: 4px;
  }
}

@media (max-width: 700px) {
  .panel-header {
    gap: 6px;
  }

  .title-block {
    flex-basis: 190px;
  }

  .header-meta {
    grid-template-columns: minmax(56px, 0.8fr) minmax(88px, 1.2fr) minmax(60px, 0.7fr);
    gap: 3px;
  }

  .meta-chip {
    padding-left: 5px;
  }

  .meta-label {
    font-size: 9px;
    letter-spacing: 0.06em;
  }

  .meta-chip strong {
    font-size: 9px;
  }
}

@media (max-width: 440px) {
  .panel-header {
    display: grid;
    flex: 0 0 auto;
    grid-template-columns: 34px minmax(0, 1fr);
    gap: 4px 6px;
    align-items: center;
  }

  .crest {
    grid-column: 1;
    grid-row: 1;
  }

  .title-block {
    min-width: 0;
    grid-column: 2;
    grid-row: 1;
    flex: none;
  }

  .header-meta {
    width: 100%;
    grid-column: 1 / -1;
    grid-row: 2;
    grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.25fr) minmax(0, 0.8fr);
    margin-left: 0;
  }

  .meta-chip {
    padding-left: 4px;
  }
}

/* 象牙奶油玻璃与浅金描边让围城数据在亮色战场中保持清楚。 */
.siege-overlay {
  color: #34445b;
  background: rgb(65 80 101 / 32%);
  backdrop-filter: blur(3px);
}

.panel-frame {
  --iron: #f8f6ef;
  --iron-raised: #fffefa;
  --iron-soft: #eef3f6;
  --gilt: #a87422;
  --gilt-bright: #8e5b13;
  --muted: #66758a;
  --danger: #b84f45;
  border: 1px solid #e3c27a;
  border-radius: 22px;
  outline-color: rgb(227 194 122 / 52%);
  background:
    radial-gradient(ellipse at 50% -30%, rgb(255 255 255 / 96%), transparent 64%),
    linear-gradient(135deg, #fffefa 0%, #f7f4ec 52%, #edf5f8 100%);
  box-shadow: 0 18px 54px rgb(41 54 72 / 25%), inset 0 1px 0 #fff;
}

.panel-header { border-bottom-color: rgb(191 134 48 / 42%); }

.crest {
  border-color: #e3c27a;
  border-radius: 12px;
  color: #a87422;
  background: linear-gradient(145deg, #fffefa, #f4e8c8);
  box-shadow: inset 0 0 0 2px #fff8, 0 3px 9px rgb(88 75 44 / 12%);
}

.eyebrow,
.meta-label,
.section-code { color: #79869a; }
.eyebrow { color: #9a681f; }
.title-block h2 { color: #34445b; }
.meta-chip { border-left-color: rgb(191 134 48 / 32%); }
.meta-chip strong { color: #42536a; }
.rate-chip strong { color: #946319; }

.column {
  border-color: #dfd9c9;
  border-radius: 15px;
  background: linear-gradient(145deg, rgb(255 255 255 / 92%), rgb(244 247 246 / 96%));
}

.column-heading {
  border-bottom-color: #e6ddca;
  border-radius: 14px 14px 0 0;
  color: #43546b;
  background: linear-gradient(90deg, rgb(255 239 199 / 76%), rgb(248 251 251 / 86%) 78%);
}

.section-code { color: #8792a1; }
.column-scroll { scrollbar-color: #d7bb7a #eef1f1; }

.fact-card {
  border-color: #e1dac9;
  border-radius: 12px;
  background: linear-gradient(115deg, #fffefa, #f0f5f6 78%);
  box-shadow: 0 2px 7px rgb(65 79 100 / 7%);
}

.fact-mark {
  border-color: #e4cc91;
  border-radius: 9px;
  color: #92621a;
  background: linear-gradient(145deg, #fffaf0, #f7ebcb);
}

.fact-label,
.wall-value,
.heading-note { color: #718095; }
.fact-value { color: #35465d; }
.fact-value small { color: #728096; }

.food-critical {
  border-color: #e8b2a4;
  background: linear-gradient(115deg, #fff3ec, #fff9f3 75%);
}
.food-critical .fact-mark,
.food-critical .fact-value { border-color: #dfaa9d; color: #ae4e43; }

.inner-heading { color: #52627a; }
.wall-card {
  border-color: #e4dfd2;
  border-radius: 10px;
  background: linear-gradient(90deg, #fffefa, #f2f5f5);
}
.wall-card.breached { border-color: #e6b7ac; background: linear-gradient(90deg, #fff1eb, #fff8f3); }
.wall-title strong { color: #43546b; }
.breach-mark { border-color: #d99386; border-radius: 999px; color: #a7473d; background: #ffe4dc; }
.meter { border: 1px solid #d6dfe1; border-radius: 999px; background: #e7edef; box-shadow: inset 0 1px 2px rgb(52 68 91 / 10%); }
.meter i { background: linear-gradient(90deg, #78c994, #ecc766); box-shadow: 0 0 7px rgb(126 200 138 / 30%); }
.breached .meter i { background: linear-gradient(90deg, #df796c, #ecad73); }

.defender-card {
  border-color: #e4dfd2;
  border-radius: 9px;
  background: #f7f8f5;
}
.slot-number {
  border-color: #e2ce9c;
  border-radius: 7px;
  color: #93651e;
  background: #fffaf0;
}
.defender-copy strong { color: #4a5a70; }
.defender-copy span { color: #718095; }
.danger-text { color: #ad4b40 !important; }

.log-list li {
  border-left-color: #d9ae57;
  border-radius: 0 8px 8px 0;
  color: #596a81;
  background: #f4f6f5;
}
.log-index { color: #9b6b22; }
.empty-log { border-radius: 8px; color: #748196; background: #f1f4f4; }

.structure-card,
.tower-card,
.engine-card {
  border-color: #e2ddcf;
  border-radius: 11px;
  background: linear-gradient(112deg, #fffefa, #f1f5f5 78%);
}
.structure-icon {
  border-color: #e2ca8f;
  border-radius: 8px;
  color: #946319;
  background: #fff9e9;
}
.structure-copy strong,
.tower-copy strong { color: #465770; }
.structure-copy span:not(.structure-icon),
.tower-copy span { color: #748196; }
.inline-progress,
.state-stamp,
.tower-stamp { color: #946b26; }

.action-button {
  border: 1px solid #d7c18e;
  border-radius: 999px;
  color: #52627a;
  background: linear-gradient(180deg, #fffefa, #edf3f6);
  box-shadow: inset 0 1px #fff, 0 3px 8px rgb(65 79 100 / 10%);
  transition: border-color 140ms ease, color 140ms ease, background 140ms ease, transform 140ms cubic-bezier(.2,.8,.2,1);
}
.action-button:hover {
  border-color: #d7a34d;
  color: #805819;
  background: linear-gradient(180deg, #fffefa, #fff0cf);
}
.action-button:active { transform: scale(.92); }
.action-button:focus-visible { outline-color: #348fc1; }
.action-button:disabled { color: #8490a0; background: #edf1f4; }

.forge-button,
.volley-button {
  border-color: #e1b44f;
  color: #5a421a;
  background: linear-gradient(180deg, #ffd277, #f0a23e);
}
.volley-button { box-shadow: inset 0 1px #fff7d8, 0 4px 10px rgb(201 157 68 / 20%); }
.reserve-button { border-color: #a7c6d6; color: #3d6e89; background: linear-gradient(180deg, #fff, #e8f5fa); }
.deploy-button { border-color: #dbad5b; color: #744d16; background: linear-gradient(180deg, #ffe7a9, #efaf4b); }

.control-bar { border-top-color: rgb(191 134 48 / 38%); }
.button-symbol { color: #986516; }
.wait-button,
.speed-button { border-color: #c7d8df; color: #52677b; background: linear-gradient(180deg, #fff, #eaf3f6); }
.assault-button {
  border-color: #d99236;
  color: #fff;
  background: linear-gradient(180deg, #ffc95f, #e8872b);
  box-shadow: inset 0 1px #fff8d8aa, 0 5px 14px rgb(201 126 43 / 22%);
}
.assault-button .button-symbol { color: #fff; }
.lift-button { border-color: #e4b8ac; color: #9b5144; background: linear-gradient(180deg, #fff7f1, #f9e6df); }

@media (max-height: 430px) {
  .panel-frame { border-radius: 18px; }
}
</style>
