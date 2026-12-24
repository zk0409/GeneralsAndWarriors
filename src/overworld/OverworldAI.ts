import * as THREE from 'three'
import troopsJson from '../config/troops.json'
import enemyPartiesJson from '../config/enemyParties.json'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'
import { getLod2Geometry } from '../engine/ProceduralModels'
import { getToonMaterial } from '../engine/ToonMaterialFactory'
import { ChunkManager, getWorldHeight } from './ChunkManager'
import { NavGrid } from './NavGrid'
import type { EnemyPartyTemplate, WorldEnemyEntity } from '../types/overworld'

interface TroopConfig {
  id: string
  mounted?: boolean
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

const troopConfigs = troopsJson as TroopConfig[]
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
    for (const agent of this.agents.values()) {
      if (agent.entity.defeated) continue
      const dx = playerX - agent.entity.x
      const dz = playerZ - agent.entity.z
      const distance = Math.hypot(dx, dz)
      const power = this.worldStore.assessEncounter(agent.entity.id, this.gameStore.playerPowerScore).estimatedPower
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
    this.updateMeshes()
    this.checkEncounters()
  }

  pushEnemyAwayAfterRetreat(enemyId: string, playerX: number, playerZ: number): boolean {
    const agent = this.agents.get(enemyId)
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
    for (const agent of this.agents.values()) {
      const active = !agent.entity.defeated && this.isActive(agent.entity.x, agent.entity.z)
      if (active && !agent.mesh) this.mountAgent(agent)
      else if (!active && agent.mesh) this.unmountAgent(agent)
      if (agent.mesh) this.updateAgentMesh(agent)
    }
  }

  private isActive(x: number, z: number): boolean {
    const playerX = this.gameStore.playerMapPos.x
    const playerZ = this.gameStore.playerMapPos.z
    if (Math.hypot(x - playerX, z - playerZ) > 120) return false
    const config = this.worldStore.worldConfig
    const size = config.chunkSize
    return this.chunkManager.isChunkLoaded(Math.floor(x / size), Math.floor(z / size))
  }

  private mountAgent(agent: EnemyAgent): void {
    const group = new THREE.Group()
    const isBandit = agent.template?.faction === 'bandit'
    const token = new THREE.Mesh(getLod2Geometry(true), getToonMaterial(isBandit ? '#6B3A32' : '#405C8A'))
    token.scale.setScalar(1.55)
    token.position.y = 0.18
    const marker = new THREE.Mesh(this.markerGeometry, getToonMaterial(isBandit ? '#A63E32' : '#557BB5'))
    marker.rotation.x = -Math.PI / 2
    group.add(token, marker)
    group.name = `enemy-party-${agent.entity.id}`
    agent.mesh = group
    this.root.add(group)
    this.updateAgentMesh(agent)
  }

  private unmountAgent(agent: EnemyAgent): void {
    agent.mesh?.removeFromParent()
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
    for (const agent of this.agents.values()) {
      if (agent.entity.defeated) continue
      if (Math.hypot(agent.entity.x - playerX, agent.entity.z - playerZ) < 3.5) {
        this.onEncounter?.(agent.entity.id)
        return
      }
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
