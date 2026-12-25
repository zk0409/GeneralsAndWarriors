import * as THREE from 'three'
import troopsJson from '../config/troops.json'
import enemyPartiesJson from '../config/enemyParties.json'
import settlementsJson from '../config/settlements.json'
import factionsJson from '../config/factions.json'
import type { TroopStack } from '../types/game'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'
import { getLod2Geometry } from '../engine/ProceduralModels'
import { getToonMaterial } from '../engine/ToonMaterialFactory'
import { getModularGeometry, getModularNode } from '../engine/ModularAssetRegistry'
import { ChunkManager, getWorldHeight } from './ChunkManager'
import { NavGrid } from './NavGrid'
import { computeArmyFollowerTargets, stepLordTowardTarget } from './OverworldPoliticsHelper'
import type { ArmyFollowerPosition } from './OverworldPoliticsHelper'
import type { EnemyPartyTemplate, FactionConfig, TownConfig, WorldEnemyEntity, WorldLordEntity } from '../types/overworld'

interface TroopConfig {
  id: string
  mounted?: boolean
  powerScore: number
}

interface EnemyAgent {
  entity: WorldEnemyEntity
  template: EnemyPartyTemplate | undefined
  mode: 'patrol' | 'chase' | 'evade'
  mesh: THREE.Group | null
  directionX: number
  directionZ: number
  lowFrequencyAt: number
  retargetAt: number
}

interface SandboxVisual {
  mounted: boolean
  camp: boolean
}

const troopConfigs = troopsJson as TroopConfig[]
const troopPower = new Map(troopConfigs.map((troop) => [troop.id, troop.powerScore]))
const settlements = settlementsJson as TownConfig[]
const factions = factionsJson as FactionConfig[]
const lordTemplates = new Map(factions.flatMap((faction) => faction.lords.map((lord) => [lord.id, lord] as const)))
const factionColors = new Map(factions.map((faction) => [faction.id, faction.primaryColor]))

// 战力只计算健康士兵，伤员等待补给后归队。
function partyPower(troops: TroopStack[]): number {
  return troops.reduce((sum, stack) => sum + (troopPower.get(stack.troopId) ?? 1) * stack.count, 0)
}
const enemyTemplates = enemyPartiesJson as EnemyPartyTemplate[]
const mountedTroops = new Set(troopConfigs.filter((troop) => troop.mounted).map((troop) => troop.id))

export interface OverworldAIOptions {
  onEncounter?: (enemyId: string) => void
  baseSpeed?: number
}

// 野外敌军在逻辑层持续运行，只有进入玩家附近的活跃区块才挂载棋子。
export class OverworldAI {
  readonly root = new THREE.Group()
  readonly worldStore = useWorldStore()
  readonly gameStore = useGameStore()
  readonly baseSpeed: number
  onEncounter: ((enemyId: string) => void) | null
  private readonly agents = new Map<string, EnemyAgent>()
  private readonly markerGeometry = new THREE.RingGeometry(0.7, 0.9, 12)
  private lowFrequencyAccumulator = 0
  private simulationTime = 0
  private readonly sandboxMeshes = new Map<string, SandboxVisual>()
  private readonly routes = new Map<string, { targetX: number; targetZ: number; points: Array<{ x: number; z: number }> }>()
  private readonly flagGeometry: THREE.BufferGeometry
  private readonly poleGeometry: THREE.BufferGeometry
  private readonly sandboxFootTokens: THREE.InstancedMesh
  private readonly sandboxMountedTokens: THREE.InstancedMesh
  private readonly sandboxPoles: THREE.InstancedMesh
  private readonly sandboxFlags: THREE.InstancedMesh
  private readonly enemyTokens: THREE.InstancedMesh
  private readonly enemyMarkers: THREE.InstancedMesh
  private readonly instanceCapacity = 1024
  private readonly instanceMatrix = new THREE.Matrix4()
  private readonly instancePosition = new THREE.Vector3()
  private readonly instanceScale = new THREE.Vector3()
  private readonly instanceRotation = new THREE.Quaternion()
  private readonly instanceColor = new THREE.Color()
  private disposed = false

  constructor(
    private readonly scene: THREE.Scene,
    private readonly chunkManager: ChunkManager,
    private readonly navGrid: NavGrid,
    options: OverworldAIOptions = {},
  ) {
    this.baseSpeed = options.baseSpeed ?? 3.8
    this.onEncounter = options.onEncounter ?? null
    this.root.name = 'overworld-enemy-parties'
    const sourceFlag = getModularNode('faction-banner', 'Banner_Flag')
    const sourcePole = getModularNode('faction-banner', 'Banner_Staff')
    this.flagGeometry = sourceFlag instanceof THREE.Mesh
      ? sourceFlag.geometry : getModularGeometry('faction-banner', 'Banner_Flag')
        ?? new THREE.BoxGeometry(0.42, 0.25, 0.03).translate(0.21, 0, 0)
    this.poleGeometry = sourcePole instanceof THREE.Mesh
      ? sourcePole.geometry : getModularGeometry('faction-banner', 'Banner_Staff')
        ?? new THREE.CylinderGeometry(0.018, 0.025, 1.1, 5)
    const makeInstances = (name: string, geometry: THREE.BufferGeometry, color: string | number): THREE.InstancedMesh => {
      const batch = new THREE.InstancedMesh(geometry, getToonMaterial(color, {
        vertexColors: geometry.hasAttribute('color'),
      }), this.instanceCapacity)
      batch.name = name
      batch.count = 0
      batch.frustumCulled = false
      batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      batch.setColorAt(0, new THREE.Color(0xffffff))
      if (batch.instanceColor) batch.instanceColor.setUsage(THREE.DynamicDrawUsage)
      batch.castShadow = false
      return batch
    }
    this.sandboxFootTokens = makeInstances('overworld-sandbox-foot-tokens', getLod2Geometry(false), 0xffffff)
    this.sandboxMountedTokens = makeInstances('overworld-sandbox-mounted-tokens', getLod2Geometry(true), 0xffffff)
    this.sandboxPoles = makeInstances('overworld-sandbox-banner-poles', this.poleGeometry, '#62472E')
    this.sandboxFlags = makeInstances('overworld-sandbox-banner-cloth', this.flagGeometry, 0xffffff)
    this.enemyTokens = makeInstances('overworld-enemy-party-tokens', getLod2Geometry(true), 0xffffff)
    this.enemyMarkers = makeInstances('overworld-enemy-party-markers', this.markerGeometry, 0xffffff)
    this.root.add(this.sandboxFootTokens, this.sandboxMountedTokens, this.sandboxPoles,
      this.sandboxFlags, this.enemyTokens, this.enemyMarkers)
    this.scene.add(this.root)
    this.worldStore.maintainWorldEnemies()
    this.syncEntities()
    this.updateMeshes()
  }

  get activeMeshCount(): number {
    let count = 0
    for (const agent of this.agents.values()) if (agent.mesh) count += 1
    return count
  }

  isEnemyMeshActive(enemyId: string): boolean {
    return !!this.agents.get(enemyId)?.mesh
  }

  isSandboxMeshActive(id: string): boolean {
    return this.sandboxMeshes.has(id)
  }

  update(dt: number, effectiveScale = 1): void {
    if (this.disposed) return
    // 使用模拟时间，暂停时不移动、不耗保护时间，也不触发遭遇。
    const safeDt = Math.max(0, Math.min(dt, 0.1)) * Math.max(0, effectiveScale)
    if (safeDt === 0) {
      this.updateMeshes()
      return
    }
    this.simulationTime += safeDt
    this.worldStore.tickRetreatImmunity(safeDt)
    this.worldStore.maintainWorldEnemies()
    this.syncEntities()
    this.lowFrequencyAccumulator += safeDt
    if (this.lowFrequencyAccumulator < 0.5) {
      this.updateMeshes()
      this.checkEncounters()
      return
    }
    const logicDt = this.lowFrequencyAccumulator
    this.lowFrequencyAccumulator = 0
    const playerX = this.gameStore.playerMapPos.x
    const playerZ = this.gameStore.playerMapPos.z
    const vision = 1 + this.gameStore.activeSkillModifiers.vision + (this.gameStore.culturePassives.visionBonus ?? 0)
    for (const camp of this.worldStore.banditHideouts) {
      if (camp.discovered || camp.respawnDay || Math.hypot(camp.x - playerX, camp.z - playerZ) > 12 * vision) continue
      camp.discovered = true
      this.gameStore.grantSkillXp('scouting', 80)
    }
    for (const agent of this.agents.values()) {
      if (agent.entity.defeated) continue
      const dx = playerX - agent.entity.x
      const dz = playerZ - agent.entity.z
      const distance = Math.hypot(dx, dz)
      if (!agent.entity.spotted && distance <= 40 * vision) {
        agent.entity.spotted = true
        this.gameStore.grantSkillXp('scouting', 24)
      }
      // 任务追兵锁定商队，村匪停留在勒索点，不受普通逃跑逻辑干扰。
      if (agent.entity.questId) {
        const caravan = this.worldStore.questCaravans.find(group => group.questId === agent.entity.questId)
        if (caravan) this.moveEntity(agent.entity, caravan.x, caravan.z, logicDt * 1.2)
        continue
      }
      const power = partyPower(agent.entity.troops)
      const canChase = distance <= 22 && this.worldStore.retreatImmunityRemaining <= 0
      if (canChase && power >= this.gameStore.playerPowerScore * 0.75) agent.mode = 'chase'
      else if (canChase) agent.mode = 'evade'
      else agent.mode = 'patrol'
      if (agent.mode === 'chase') {
        agent.directionX = dx / Math.max(0.001, distance)
        agent.directionZ = dz / Math.max(0.001, distance)
      } else if (agent.mode === 'evade') {
        agent.directionX = -dx / Math.max(0.001, distance)
        agent.directionZ = -dz / Math.max(0.001, distance)
      } else if (this.simulationTime >= agent.retargetAt) {
        this.retargetPatrol(agent, this.simulationTime)
      }
      this.moveAgent(agent, logicDt)
    }
    this.updateClanParties(logicDt)
    this.updateQuestCaravans(logicDt)
    this.updateWorldLords(logicDt)
    this.updateVillagerParties(logicDt)
    this.updatePlayerCaravans(logicDt)
    this.updateMeshes()
    this.checkEncounters()
  }

  pushEnemyAwayAfterRetreat(enemyId: string, playerX: number, playerZ: number): boolean {
    if (this.worldStore.raidTargetId === enemyId) {
      this.worldStore.raidTargetId = null
      this.worldStore.raidParty = []
      this.worldStore.startRetreatImmunity(3)
      return true
    }
    const agent = this.agents.get(enemyId)
    const lord = this.worldStore.worldLords.find((entry) => entry.id === enemyId)
    if (lord) {
      this.worldStore.encounterLordId = null
      this.gameStore.resolveSiegeReliefEncounter(lord.id, false)
      this.worldStore.startRetreatImmunity(3)
      const dx = lord.x - playerX
      const dz = lord.z - playerZ
      const length = Math.hypot(dx, dz) || 1
      Object.assign(lord, this.findNearestWalkable(lord.x + (dx || 1) / length * 7, lord.z + dz / length * 7))
      this.routes.delete(lord.id)
      return true
    }
    if (!agent || agent.entity.defeated) return false
    this.worldStore.startRetreatImmunity(3)
    const dx = agent.entity.x - playerX
    const dz = agent.entity.z - playerZ
    const length = Math.hypot(dx, dz) || 1
    const destination = this.findNearestWalkable(
      agent.entity.x + dx / length * 7,
      agent.entity.z + dz / length * 7,
    )
    agent.entity.x = destination.x
    agent.entity.z = destination.z
    agent.mode = 'evade'
    this.updateAgentMesh(agent)
    return true
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const agent of this.agents.values()) this.unmountAgent(agent)
    this.agents.clear()
    this.sandboxMeshes.clear()
    this.routes.clear()
    for (const mesh of [this.sandboxFootTokens, this.sandboxMountedTokens, this.sandboxPoles,
      this.sandboxFlags, this.enemyTokens, this.enemyMarkers]) mesh.dispose()
    this.root.removeFromParent()
    this.markerGeometry.dispose()
  }

  private syncEntities(): void {
    const current = new Set(this.worldStore.worldEnemies.map((entity) => entity.id))
    for (const entity of this.worldStore.worldEnemies) {
      let agent = this.agents.get(entity.id)
      if (!agent) {
        const template = enemyTemplates.find((entry) => entry.id === entity.templateId)
        agent = {
          entity,
          template,
          mode: 'patrol',
          mesh: null,
          directionX: 1,
          directionZ: 0,
          lowFrequencyAt: 0,
          retargetAt: 0,
        }
        this.agents.set(entity.id, agent)
      } else agent.entity = entity
      const spawnChunk = this.worldStore.worldConfig.chunks.find((chunk) => chunk.spawnZoneIds.includes(entity.spawnZoneId ?? ''))
      const insideSpawnChunk = spawnChunk
        ? entity.x >= spawnChunk.cx * this.worldStore.worldConfig.chunkSize
          && entity.x <= (spawnChunk.cx + 1) * this.worldStore.worldConfig.chunkSize
          && entity.z >= spawnChunk.cz * this.worldStore.worldConfig.chunkSize
          && entity.z <= (spawnChunk.cz + 1) * this.worldStore.worldConfig.chunkSize
        : true
      if (!entity.defeated && (!insideSpawnChunk || !this.navGrid.isWalkable(entity.x, entity.z))) {
        const point = this.findNearestWalkable(
          spawnChunk ? spawnChunk.cx * this.worldStore.worldConfig.chunkSize + this.worldStore.worldConfig.chunkSize * 0.5 : entity.x,
          spawnChunk ? spawnChunk.cz * this.worldStore.worldConfig.chunkSize + this.worldStore.worldConfig.chunkSize * 0.5 : entity.z,
        )
        entity.x = point.x
        entity.z = point.z
      }
    }
    for (const [id, agent] of this.agents) {
      if (!current.has(id)) {
        this.unmountAgent(agent)
        this.agents.delete(id)
        this.routes.delete(id)
      }
    }
  }

  private moveAgent(agent: EnemyAgent, dt: number): void {
    const roadBonus = this.navGrid.isOnRoad(agent.entity.x, agent.entity.z) ? 1.25 : 1
    const cavalryRatio = this.getCavalryRatio(agent.entity)
    const speed = this.baseSpeed * (1 + cavalryRatio * 0.35) * roadBonus
    const nextX = agent.entity.x + agent.directionX * speed * dt
    const nextZ = agent.entity.z + agent.directionZ * speed * dt
    if (!this.navGrid.isWalkable(nextX, nextZ)) {
      agent.directionX = -agent.directionX
      agent.directionZ = -agent.directionZ
      this.retargetPatrol(agent, this.simulationTime)
      return
    }
    agent.entity.x = nextX
    agent.entity.z = nextZ
  }

  private retargetPatrol(agent: EnemyAgent, now: number): void {
    const seed = [...agent.entity.id].reduce((sum, char) => sum + char.charCodeAt(0), 0)
    const angle = (seed + Math.floor(now * 2)) % 360 * Math.PI / 180
    agent.directionX = Math.cos(angle)
    agent.directionZ = Math.sin(angle)
    agent.retargetAt = now + 2 + (seed % 3)
  }

  private updateMeshes(): void {
    this.updateSandboxMeshes()
    let enemyCount = 0
    for (const agent of this.agents.values()) {
      const active = !agent.entity.defeated && this.isActive(agent.entity.x, agent.entity.z)
      if (active && !agent.mesh) this.mountAgent(agent)
      else if (!active && agent.mesh) this.unmountAgent(agent)
      if (agent.mesh) {
        const x = agent.entity.x
        const z = agent.entity.z
        const y = getWorldHeight(x, z)
        this.instancePosition.set(x, y + 0.18, z)
        this.instanceRotation.setFromEuler(new THREE.Euler(0, Math.atan2(agent.directionX, agent.directionZ), 0))
        this.instanceScale.setScalar(1.55)
        this.instanceMatrix.compose(this.instancePosition, this.instanceRotation, this.instanceScale)
        if (enemyCount < this.instanceCapacity) {
          this.enemyTokens.setMatrixAt(enemyCount, this.instanceMatrix)
          this.instanceColor.set(agent.template?.faction === 'bandit' ? '#6B3A32' : '#405C8A')
          this.enemyTokens.setColorAt(enemyCount, this.instanceColor)
          this.instancePosition.set(x, y + 0.025, z)
          this.instanceRotation.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0))
          this.instanceScale.setScalar(1)
          this.instanceMatrix.compose(this.instancePosition, this.instanceRotation, this.instanceScale)
          this.enemyMarkers.setMatrixAt(enemyCount, this.instanceMatrix)
          this.instanceColor.set(agent.template?.faction === 'bandit' ? '#A63E32' : '#557BB5')
          this.enemyMarkers.setColorAt(enemyCount, this.instanceColor)
          enemyCount += 1
        }
      }
    }
    this.enemyTokens.count = enemyCount
    this.enemyMarkers.count = enemyCount
    this.enemyTokens.instanceMatrix.needsUpdate = true
    this.enemyMarkers.instanceMatrix.needsUpdate = true
    if (this.enemyTokens.instanceColor) this.enemyTokens.instanceColor.needsUpdate = true
    if (this.enemyMarkers.instanceColor) this.enemyMarkers.instanceColor.needsUpdate = true
  }

  // 商队用金色骑乘棋子和家族旗，离开可见范围时只卸载模型。
  private updateSandboxMeshes(): void {
    const current = new Set<string>()
    let mountedCount = 0
    let footCount = 0
    let bannerCount = 0
    const world = this.worldStore
    // 匪巢仅在发现后显示，商队与分队沿用家族旗帜。
    for (const entity of [...world.worldLords, ...world.villagerParties, ...world.playerCaravans, ...world.clanParties,
      ...world.questCaravans, ...world.banditHideouts.filter(c => c.discovered && !c.respawnDay)]) {
      if (!this.isActive(entity.x, entity.z)) continue
      const isLord = 'troops' in entity
      const isCaravan = 'guards' in entity
      const isCamp = 'discovered' in entity
      const color = isCamp ? '#A63E32' : 'factionId' in entity ? factionColors.get(entity.factionId) ?? '#D9A441'
        : this.gameStore.hero.banner.bgColor
      current.add(entity.id)
      const visual: SandboxVisual = { mounted: !isCamp && (isLord || isCaravan), camp: isCamp }
      this.sandboxMeshes.set(entity.id, visual)
      const y = getWorldHeight(entity.x, entity.z)
      this.instancePosition.set(entity.x, y + 0.18, entity.z)
      this.instanceRotation.identity()
      this.instanceScale.setScalar(isLord ? 1.7 : isCaravan ? 1.5 : 1.15)
      this.instanceMatrix.compose(this.instancePosition, this.instanceRotation, this.instanceScale)
      const tokenBatch = visual.mounted ? this.sandboxMountedTokens : this.sandboxFootTokens
      const index = visual.mounted ? mountedCount++ : footCount++
      if (index >= this.instanceCapacity) continue
      tokenBatch.setMatrixAt(index, this.instanceMatrix)
      this.instanceColor.set(isCaravan ? '#E8AC35' : isLord ? color : isCamp ? '#A63E32' : '#B69D73')
      tokenBatch.setColorAt(index, this.instanceColor)
      const bannerIndex = bannerCount++
      if (bannerIndex >= this.instanceCapacity) continue
      this.instancePosition.set(entity.x, y, entity.z)
      this.instanceScale.set(1, 1, 1)
      this.instanceMatrix.compose(this.instancePosition, this.instanceRotation, this.instanceScale)
      this.sandboxPoles.setMatrixAt(bannerIndex, this.instanceMatrix)
      this.instancePosition.set(entity.x, y + 1.1, entity.z)
      this.instanceMatrix.compose(this.instancePosition, this.instanceRotation, this.instanceScale)
      this.sandboxFlags.setMatrixAt(bannerIndex, this.instanceMatrix)
      this.instanceColor.set(color)
      this.sandboxFlags.setColorAt(bannerIndex, this.instanceColor)
    }
    for (const id of this.sandboxMeshes.keys()) {
      if (current.has(id)) continue
      this.sandboxMeshes.delete(id)
    }
    this.sandboxMountedTokens.count = Math.min(mountedCount, this.instanceCapacity)
    this.sandboxFootTokens.count = Math.min(footCount, this.instanceCapacity)
    this.sandboxPoles.count = Math.min(bannerCount, this.instanceCapacity)
    this.sandboxFlags.count = Math.min(bannerCount, this.instanceCapacity)
    for (const batch of [this.sandboxMountedTokens, this.sandboxFootTokens, this.sandboxPoles, this.sandboxFlags]) {
      batch.instanceMatrix.needsUpdate = true
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true
    }
  }

  private isActive(x: number, z: number): boolean {
    const playerX = this.gameStore.playerMapPos.x
    const playerZ = this.gameStore.playerMapPos.z
    if (Math.hypot(x - playerX, z - playerZ) > 120 * (1 + (this.gameStore.culturePassives.visionBonus ?? 0)
      + this.gameStore.activeSkillModifiers.vision)) return false
    const config = this.worldStore.worldConfig
    const size = config.chunkSize
    return this.chunkManager.isChunkLoaded(Math.floor(x / size), Math.floor(z / size))
  }

  private mountAgent(agent: EnemyAgent): void {
    const group = new THREE.Group()
    group.name = `enemy-party-${agent.entity.id}`
    agent.mesh = group
  }

  private unmountAgent(agent: EnemyAgent): void {
    agent.mesh = null
  }

  private updateAgentMesh(agent: EnemyAgent): void {
    if (!agent.mesh) return
    agent.mesh.position.set(agent.entity.x, getWorldHeight(agent.entity.x, agent.entity.z), agent.entity.z)
    agent.mesh.rotation.y = Math.atan2(agent.directionX, agent.directionZ)
  }

  private checkEncounters(): void {
    if (this.worldStore.retreatImmunityRemaining > 0) return
    const playerX = this.gameStore.playerMapPos.x
    const playerZ = this.gameStore.playerMapPos.z
    const siegeCamp = this.gameStore.activeSiegeCamp
    if (siegeCamp) {
      const town = this.worldStore.getTownConfig(siegeCamp.townId)
      const reliefLord = town && this.worldStore.worldLords.find((lord) => (
        this.worldStore.isFactionHostile(lord.factionId) && Math.hypot(lord.x - town.x, lord.z - town.z) < 5.5
      ))
      if (reliefLord) {
        this.gameStore.markSiegeReliefEncounter(reliefLord.id)
        this.onEncounter?.(reliefLord.id)
        return
      }
    }
    for (const agent of this.agents.values()) {
      if (agent.entity.defeated) continue
      if (Math.hypot(agent.entity.x - playerX, agent.entity.z - playerZ) < 3.5) {
        this.onEncounter?.(agent.entity.id)
        return
      }
    }
    for (const lord of this.worldStore.worldLords) {
      // 友好领主只接受主动交谈，不会因擦肩而过强制打断玩家行军。
      if (this.gameStore.activeArmy?.status === 'active'
        && this.gameStore.activeArmy.joinedLords.some(member => member.id === lord.id)) continue
      if (!this.worldStore.isFactionHostile(lord.factionId) || lord.action === 'resting') continue
      if (Math.hypot(lord.x - playerX, lord.z - playerZ) >= 3.8) continue
      this.onEncounter?.(lord.id)
      return
    }
  }

  // 防御分队围绕封地截击，进攻分队优先寻找敌对领主，均衡分队沿途清匪。
  private updateClanParties(dt: number): void {
    const world = this.worldStore
    const territory = settlements.filter(town => world.townStates[town.id]?.ownerId === 'player')
    const home = territory.length ? territory : settlements.filter(town => town.culture === this.gameStore.hero.cultureId)
    for (const group of [...world.clanParties]) {
      const leader = this.gameStore.companions.find(c => c.id === group.leaderId)
      const strength = partyPower(group.troops)
      if (!leader || !strength) {
        this.gameStore.recallClanParty(group.id)
        this.routes.delete(group.id)
        continue
      }
      const power = strength * (1 + leader.skills.tactics / 600) + leader.skills.leadership
      const aggressive = group.stance === 'aggressive', defensive = group.stance === 'defensive'
      const distance = (target: { x: number; z: number }) => Math.hypot(target.x - group.x, target.z - group.z)
      const nearHome = (target: { x: number; z: number }) => home.some(t => Math.hypot(t.x - target.x, t.z - target.z) < 32)
      // 先选威胁，不追逐任务专属队伍，也不抢主线首领。
      const bandits = world.worldEnemies.filter(e => !e.defeated && !e.questId
        && !enemyTemplates.find(t => t.id === e.templateId)?.boss && distance(e) < (aggressive ? 95 : 55))
      const enemies = world.worldLords.filter(lord => lord.action !== 'resting' && world.isFactionHostile(lord.factionId)
        && (aggressive || distance(lord) < 50 || nearHome(lord)))
      const threats = [...enemies, ...bandits].filter(e => (!defensive || nearHome(e)) && partyPower(e.troops) > 0
        && partyPower(e.troops) <= power * (aggressive ? 1.15 : 1))
      const priority = (enemy: typeof threats[number]) => distance(enemy) - (aggressive && 'factionId' in enemy ? 200 : 0)
      const target = threats.sort((a, b) => priority(a) - priority(b))[0]
      if (!target) {
        const circuit = aggressive ? settlements.filter(t => t.settlementType !== 'village') : home
        const current = circuit.findIndex(t => t.id === group.targetId)
        const next = current < 0 ? circuit.reduce((a, b) => distance(a) < distance(b) ? a : b)
          : distance(circuit[current]!) < 4 ? circuit[(current + 1) % circuit.length]! : circuit[current]!
        group.action = defensive ? 'defend' : 'patrol'
        group.targetId = next.id
        if (distance(next) > 3) this.moveEntity(group, next.x, next.z, dt)
        continue
      }
      group.action = 'factionId' in target ? 'attack_lord' : 'hunt_bandits'
      group.targetId = target.id
      this.moveEntity(group, target.x, target.z, dt * (1.1 + leader.skills.scouting / 1000))
      if (distance(target) > 3.5) continue
      // 战损写回分队本身，败军带伤员归队，胜方保留可恢复的伤员。
      const opposition = partyPower(target.troops)
      const win = power >= opposition
      for (const stack of group.troops) {
        const losses = win ? Math.round(stack.count * opposition / power * 0.45) : stack.count
        stack.count -= losses
        stack.wounded += Math.round(losses * 0.4)
      }
      if (win) {
        world.markEnemyDefeated(target.id)
        this.gameStore.renown += 'factionId' in target ? 4 : 1
        this.routes.delete(target.id)
      } else this.gameStore.recallClanParty(group.id)
      group.targetId = undefined
      this.routes.delete(group.id)
    }
  }

  // 出发一段路后生成一次埋伏。追兵贴近商队才造成损失，玩家可在路上拦截。
  private updateQuestCaravans(dt: number): void {
    const world = this.worldStore
    for (const group of [...world.questCaravans]) {
      const quest = this.gameStore.activeQuests.find(q => q.id === group.questId)
      const target = world.getTownConfig(group.destinationId)
      if (!quest || !target) continue
      const origin = world.getTownConfig(quest.townId)!
      if (!group.ambushed && Math.hypot(group.x - origin.x, group.z - origin.z) >= 22) {
        group.ambushed = true
        world.worldEnemies.push({ id: `ambush_${quest.id}`, questId: quest.id, templateId: 'bandit_small',
          ...this.findNearestWalkable(group.x + 10, group.z - 9),
          troops: [{ troopId: 'looter', count: 10, wounded: 0, xpPool: 0 }] })
      }
      const enemy = world.worldEnemies.find(e => e.questId === quest.id && !e.defeated)
      if (enemy && Math.hypot(group.x - enemy.x, group.z - enemy.z) < 4) {
        group.attackProgress += dt
        if (group.attackProgress >= 1) {
          group.guards--
          group.attackProgress--
        }
      } else this.moveEntity(group, target.x, target.z, dt * 0.78)
      if (group.guards <= 0 || !world.isOpenCity(group.destinationId) || Math.hypot(group.x - target.x, group.z - target.z) < 4.2) {
        this.gameStore.updateEscort(group.id)
      }
      if (!world.questCaravans.includes(group)) this.routes.delete(group.id)
    }
  }

  // 领主定期决策，补给优先于战斗；掠夺者与主力采用不同的战时目标。
  private updateWorldLords(dt: number): void {
    const day = this.worldStore.worldDay
    const army = this.gameStore.activeArmy
    const joinedLordIds = army?.status === 'active' ? new Set(army.joinedLords.map(lord => lord.id)) : new Set<string>()
    const followerTargets = new Map<string, ArmyFollowerPosition>(
      army?.status === 'active' && joinedLordIds.size > 0
        ? computeArmyFollowerTargets(this.gameStore.playerMapPos,
          this.worldStore.worldLords.filter(lord => joinedLordIds.has(lord.id))).map(target => [target.lordId, target])
        : [],
    )
    for (const lord of this.worldStore.worldLords) {
      const followerTarget = followerTargets.get(lord.id)
      if (followerTarget) {
        for (const siege of this.worldStore.activeAiSieges.filter(entry => entry.attackerLordId === lord.id)) {
          this.worldStore.removeAiSiege(siege.id)
        }
        const next = stepLordTowardTarget(lord, {
          x: followerTarget.targetX,
          z: followerTarget.targetZ,
        }, this.baseSpeed * 1.2, dt)
        Object.assign(lord, this.findNearestWalkable(next.x, next.z))
        lord.action = 'patrol'
        lord.targetId = undefined
        lord.actionProgress = 0
        this.routes.delete(lord.id)
        continue
      }
      const template = lordTemplates.get(lord.id)
      if (!template || lord.recoveryUntilDay > day) continue
      const strength = lord.troops.reduce((sum, stack) => sum + stack.count, 0)
      const power = partyPower(lord.troops)
      const distance = (target: { x: number; z: number }) => Math.hypot(target.x - lord.x, target.z - lord.z)
      const homes = settlements.filter((town) => town.settlementType !== 'village'
        && this.worldStore.townStates[town.id]?.ownerFactionId === lord.factionId)
      const nearestHome = homes.sort((a, b) => distance(a) - distance(b))[0]
      const siege = this.worldStore.activeAiSieges.find((entry) => entry.attackerLordId === lord.id)
      if (siege) {
        const target = settlements.find((town) => town.id === siege.townId)
        if (!target) {
          this.worldStore.removeAiSiege(siege.id)
          lord.action = 'patrol'
          lord.targetId = undefined
          continue
        }
        lord.action = 'besiege'
        lord.targetId = target.id
        if (distance(target) > 5.5) {
          this.moveEntity(lord, target.x, target.z, dt)
          continue
        }
        siege.progress = Math.min(1, siege.progress + dt / 192)
        siege.defenderFoodDays = Math.max(0, siege.defenderFoodDays - dt / 480)
        if (siege.progress < 1) continue
        const defenders = partyPower(this.worldStore.getTownDefenseTroops(target.id))
        if (power > defenders * 0.85 || siege.defenderFoodDays <= 0) {
          const townState = this.worldStore.townStates[target.id]
          this.worldStore.setTownOwnership(target.id, this.worldStore.isFactionHostile(lord.factionId) ? 'enemy' : 'neutral')
          if (townState) townState.ownerFactionId = lord.factionId
          for (const stack of lord.troops) stack.count = Math.max(0, stack.count - Math.ceil(stack.count * 0.18))
        } else {
          for (const stack of lord.troops) stack.count = Math.max(0, stack.count - Math.ceil(stack.count * 0.24))
        }
        this.worldStore.removeAiSiege(siege.id)
        lord.action = 'patrol'
        lord.targetId = undefined
        lord.actionProgress = 0
        this.routes.delete(lord.id)
        continue
      }
      // 低于编制 55% 时必须返回己方城镇或城堡，抵达后按模板补员。
      if (strength < template.partyCapacity * 0.55 || lord.action === 'recruit' || lord.action === 'resting') {
        if (!nearestHome) continue
        lord.action = 'recruit'
        lord.targetId = nearestHome.id
        if (distance(nearestHome) > 3.5) {
          this.moveEntity(lord, nearestHome.x, nearestHome.z, dt)
          continue
        }
        lord.actionProgress += dt
        if (lord.actionProgress < 2) continue
        lord.actionProgress = 0
        for (const source of template.troopTemplate) {
          let stack = lord.troops.find((entry) => entry.troopId === source.troopId)
          if (!stack) {
            stack = { ...source, count: 0, wounded: 0 }
            lord.troops.push(stack)
          }
          stack.count = Math.min(source.count, stack.count + 4 + stack.wounded)
          stack.wounded = 0
        }
        if (partyPower(lord.troops) >= partyPower(template.troopTemplate) * 0.9) {
          lord.action = 'patrol'
          lord.targetId = undefined
        }
        continue
      }
      const enemy = this.worldStore.worldLords.filter((other) => other.id !== lord.id
        && other.recoveryUntilDay <= day && other.action !== 'resting'
        && this.worldStore.areFactionsAtWar(lord.factionId, other.factionId)
        && partyPower(other.troops) > 0 && partyPower(other.troops) < power)
        .sort((a, b) => distance(a) - distance(b))[0]
      const village = settlements.filter((town) => {
        const state = this.worldStore.townStates[town.id]
        return town.settlementType === 'village' && state && state.raidedUntilDay <= day
          && this.worldStore.areFactionsAtWar(lord.factionId, state.ownerFactionId)
      }).sort((a, b) => distance(a) - distance(b))[0]
      const bandit = this.worldStore.worldEnemies.filter((entry) => !entry.defeated && !entry.questId
        && !enemyTemplates.find((template) => template.id === entry.templateId)?.boss
        && partyPower(entry.troops) < power && distance(entry) < 42)
        .sort((a, b) => distance(a) - distance(b))[0]
      const siegeTargets = settlements.filter((town) => town.settlementType !== 'village'
        && this.worldStore.areFactionsAtWar(lord.factionId, this.worldStore.townStates[town.id]?.ownerFactionId ?? 'player')
        && !this.worldStore.activeAiSieges.some((entry) => entry.townId === town.id))
        .sort((a, b) => distance(a) - distance(b))
      if (strength >= 35 && siegeTargets[0] && Math.random() < 0.002) {
        const target = siegeTargets[0]
        const foodDays = Math.max(4, Math.min(7, (this.worldStore.townStates[target.id]?.garrison.length ?? 0) + 4))
        if (this.worldStore.startAiSiege({
          id: `ai_siege_${lord.id}_${target.id}`,
          townId: target.id,
          attackerLordId: lord.id,
          factionId: lord.factionId,
          startDay: day,
          progress: 0,
          defenderFoodDays: foodDays,
        })) {
          lord.action = 'besiege'
          lord.targetId = target.id
          this.moveEntity(lord, target.x, target.z, dt)
          continue
        }
      }
      if (enemy && (distance(enemy) < 45 || !village || !template.traits.includes('raider'))) {
        lord.action = 'attack_lord'
        lord.targetId = enemy.id
        this.moveEntity(lord, enemy.x, enemy.z, dt)
        if (distance(enemy) < 3) this.resolveLordEncounter(lord, enemy)
      } else if (village && (template.traits.includes('raider') || !bandit)) {
        if (lord.targetId !== village.id) lord.actionProgress = 0
        lord.action = 'raid_village'
        lord.targetId = village.id
        this.moveEntity(lord, village.x, village.z, dt)
        if (distance(village) < 3.5) {
          lord.actionProgress += dt
          if (lord.actionProgress >= 3) {
            this.worldStore.raidVillage(village.id, false)
            lord.actionProgress = 0
            lord.action = 'patrol'
          }
        }
      } else if (bandit) {
        lord.action = 'hunt_bandits'
        lord.targetId = bandit.id
        this.moveEntity(lord, bandit.x, bandit.z, dt)
        if (distance(bandit) < 3) {
          const loss = Math.min(0.35, partyPower(bandit.troops) / Math.max(1, power) * 0.4)
          for (const stack of lord.troops) stack.count = Math.max(0, stack.count - Math.round(stack.count * loss))
          this.worldStore.markEnemyDefeated(bandit.id, day)
          lord.action = 'patrol'
          lord.actionProgress = 0
        }
      } else {
        lord.action = 'patrol'
        // 巡逻在本国各据点轮转，不因每次决策重新选点而原地打转。
        const territory = settlements.filter((town) => this.worldStore.townStates[town.id]?.ownerFactionId === lord.factionId)
        let destination = territory.find((town) => town.id === lord.targetId)
        if (!destination || distance(destination) < 4) {
          const index = destination ? territory.indexOf(destination) + 1 : Number(lord.id.slice(-1))
          destination = territory[index % territory.length]
          lord.targetId = destination?.id
        }
        if (destination) this.moveEntity(lord, destination.x, destination.z, dt)
      }
    }
  }

  // 缓存跨区块路径，追击移动目标时仅在目标明显偏移后重新寻路。
  private moveEntity(entity: { id: string; x: number; z: number }, targetX: number, targetZ: number, dt: number): void {
    let route = this.routes.get(entity.id)
    if (!route || Math.hypot(route.targetX - targetX, route.targetZ - targetZ) > 6 || !route.points.length) {
      const goal = this.findNearestWalkable(targetX, targetZ)
      const points = this.navGrid.findPath(entity.x, entity.z, goal.x, goal.z)
      route = { targetX, targetZ, points: points.slice(1) }
      this.routes.set(entity.id, route)
    }
    let remaining = this.baseSpeed * dt * (this.navGrid.isOnRoad(entity.x, entity.z) ? 1.25 : 1)
    while (route.points.length && remaining > 0) {
      const point = route.points[0]!
      const dx = point.x - entity.x
      const dz = point.z - entity.z
      const distance = Math.hypot(dx, dz)
      if (distance <= remaining) {
        entity.x = point.x
        entity.z = point.z
        remaining -= distance
        route.points.shift()
      } else {
        entity.x += dx / distance * remaining
        entity.z += dz / distance * remaining
        remaining = 0
      }
    }
  }

  // 双方按实际兵种战力结算，胜方保留伤亡，败方撤回城内重整。
  private resolveLordEncounter(first: WorldLordEntity, second: WorldLordEntity): void {
    const firstPower = partyPower(first.troops)
    const secondPower = partyPower(second.troops)
    const winner = firstPower >= secondPower ? first : second
    const loser = winner === first ? second : first
    const loss = Math.min(0.55, partyPower(loser.troops) / Math.max(1, partyPower(winner.troops)) * 0.55)
    for (const stack of winner.troops) {
      const casualties = Math.min(stack.count, Math.round(stack.count * loss))
      stack.count -= casualties
      stack.wounded += Math.floor(casualties * 0.35)
    }
    this.worldStore.recoverLord(loser.id)
    winner.action = 'patrol'
    winner.actionProgress = 0
    winner.targetId = undefined
    this.routes.delete(winner.id)
    this.routes.delete(loser.id)
  }

  // 村民运送本村已扣减的特产，交付只执行一次，返村后移除实体。
  private updateVillagerParties(dt: number): void {
    for (let index = this.worldStore.villagerParties.length - 1; index >= 0; index--) {
      const party = this.worldStore.villagerParties[index]!
      const destination = party.returning ? party.villageId : party.destinationId
      const town = this.worldStore.getTownConfig(destination)
      if (!town) continue
      this.moveEntity(party, town.x, town.z, dt * 0.75)
      if (Math.hypot(party.x - town.x, party.z - town.z) > 3) continue
      if (!party.returning) {
        const state = this.worldStore.townStates[party.destinationId]
        if (state) {
          state.marketStock[party.cargo.itemId] = (state.marketStock[party.cargo.itemId] ?? 0) + party.cargo.quantity
          state.prosperity = Math.min(100, state.prosperity + 1)
        }
        party.returning = true
        party.cargo.quantity = 0
      } else {
        this.worldStore.villagerParties.splice(index, 1)
      }
      this.routes.delete(party.id)
    }
  }

  // 商队沿道路寻路，交战后每天最多受袭一次，避免同一伙强盗按帧重复扣人。
  private updatePlayerCaravans(dt: number): void {
    const world = this.worldStore
    const day = world.worldDay
    for (let index = world.playerCaravans.length - 1; index >= 0; index--) {
      const caravan = world.playerCaravans[index]!
      if (!world.isOpenCity(caravan.destinationId) || caravan.destinationId === caravan.originId) {
        this.routes.delete(caravan.id)
        if (!this.gameStore.planCaravanRoute(caravan)) continue
      }
      const target = world.getTownConfig(caravan.destinationId)!
      const distance = (entity: { x: number; z: number }) => Math.hypot(entity.x - caravan.x, entity.z - caravan.z)
      if (caravan.lastAttackDay < day) {
        const threat = world.worldEnemies.find((enemy) => !enemy.defeated && distance(enemy) < 4.5)
          ?? world.worldLords.find((lord) => lord.action !== 'resting' && world.isFactionHostile(lord.factionId) && distance(lord) < 4.5)
        if (threat) {
          caravan.lastAttackDay = day
          const power = partyPower(threat.troops)
          const defense = caravan.guards * (40 + Math.random() * 20)
          const losses = Math.min(caravan.guards, Math.max(0, Math.ceil((power - defense) / 110)))
          caravan.guards -= losses
          const attacker = 'templateId' in threat ? enemyTemplates.find((entry) => entry.id === threat.templateId)?.name ?? '强盗' : threat.name
          const message = !caravan.guards ? `遭${attacker}重创，商队解散` : losses ? `遭${attacker}袭击，损失${losses}名护卫` : `击退了${attacker}`
          world.caravanReports.unshift(`第${day}天，${caravan.name}${message}。`)
          world.caravanReports.splice(20)
          if (!caravan.guards) {
            world.playerCaravans.splice(index, 1)
            this.routes.delete(caravan.id)
            continue
          }
        }
      }
      caravan.lastTravelDay = day
      this.moveEntity(caravan, target.x, target.z, dt * 0.9)
      if (distance(target) > 3.5) continue
      this.gameStore.tradeCaravan(caravan)
      this.routes.delete(caravan.id)
    }
  }

  private getCavalryRatio(entity: WorldEnemyEntity): number {
    let total = 0
    let cavalry = 0
    for (const stack of entity.troops) {
      total += stack.count + stack.wounded
      if (mountedTroops.has(stack.troopId)) cavalry += stack.count + stack.wounded
    }
    return total > 0 ? cavalry / total : 0
  }

  private findNearestWalkable(worldX: number, worldZ: number): { x: number; z: number } {
    const bounds = this.chunkManager.getWorldBounds()
    const x = THREE.MathUtils.clamp(worldX, bounds.minX, bounds.maxX)
    const z = THREE.MathUtils.clamp(worldZ, bounds.minZ, bounds.maxZ)
    if (this.navGrid.isWalkable(x, z)) return { x, z }
    for (let radius = 2; radius <= 24; radius += 2) {
      for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 8) {
        const candidateX = THREE.MathUtils.clamp(x + Math.cos(angle) * radius, bounds.minX, bounds.maxX)
        const candidateZ = THREE.MathUtils.clamp(z + Math.sin(angle) * radius, bounds.minZ, bounds.maxZ)
        if (this.navGrid.isWalkable(candidateX, candidateZ)) return { x: candidateX, z: candidateZ }
      }
    }
    return { x: bounds.minX, z: bounds.minZ }
  }
}
