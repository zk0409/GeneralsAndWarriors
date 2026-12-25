import * as THREE from 'three'
import townsJson from '../config/towns.json'
import type { RendererManager } from '../engine/RendererManager'
import { disposeAll } from '../engine/ToonMaterialFactory'
import { disposeProceduralGeometries } from '../engine/ProceduralModels'
import { useGameStore } from '../store/useGameStore'
import { useWorldStore } from '../store/useWorldStore'
import { ChunkManager, getWorldHeight } from './ChunkManager'
import { NavGrid } from './NavGrid'
import { OverworldCamera } from './OverworldCamera'
import { OverworldAI } from './OverworldAI'
import { PartyController } from './PartyController'
import type { TownConfig } from '../types/overworld'

export interface OverlayTown {
  id: string
  name: string
  faction: string
  label: string
  x: number
  y: number
  visible: boolean
}

export interface OverlayEnemy {
  id: string
  name: string
  troopCount: number
  tierLabel: string
  x: number
  y: number
  visible: boolean
}

export interface OverworldOverlaySnapshot {
  towns: OverlayTown[]
  enemies: OverlayEnemy[]
  worldBounds: { minX: number; maxX: number; minZ: number; maxZ: number }
  chunks: Array<{ id: string; cx: number; cz: number }>
  roads: Array<{ from: string; to: string }>
  player: { x: number; z: number }
  enemyPositions: Array<{ x: number; z: number }>
}

const townData = townsJson as TownConfig[]

// 总场景只负责组装系统、昼夜环境和投影快照，规则逻辑留在两个控制器中。
export class OverworldScene {
  readonly scene = new THREE.Scene()
  readonly camera: OverworldCamera
  readonly chunkManager: ChunkManager
  readonly navGrid: NavGrid
  readonly party: PartyController
  readonly ai: OverworldAI
  private readonly gameStore = useGameStore()
  private readonly worldStore = useWorldStore()
  private readonly ambient: THREE.HemisphereLight
  private readonly sun: THREE.DirectionalLight
  private readonly snapshot: OverworldOverlaySnapshot = {
    towns: [],
    enemies: [],
    worldBounds: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
    chunks: [],
    roads: [],
    player: { x: 0, z: 0 },
    enemyPositions: [],
  }
  private readonly screenPoint = new THREE.Vector3()
  private readonly lightDay = new THREE.Color('#B7E5D0')
  private readonly lightWarm = new THREE.Color('#FFD09B')
  private readonly lightNight = new THREE.Color('#4B6298')
  private readonly fogDay = new THREE.Color('#8FC4AA')
  private readonly fogWarm = new THREE.Color('#D78963')
  private readonly fogNight = new THREE.Color('#172447')
  private readonly lightResult = new THREE.Color()
  private readonly fogResult = new THREE.Color()
  private disposed = false
  timeScale: 0 | 1 | 2 = 1
  modalOpen = false
  onEnterTown: ((townId: string) => void) | null = null
  onEncounter: ((enemyId: string) => void) | null = null

  constructor(
    private readonly manager: RendererManager,
    width: number,
    height: number,
  ) {
    this.scene.background = new THREE.Color('#8FC4AA')
    this.scene.fog = new THREE.Fog('#8FC4AA', 80, 430)
    this.chunkManager = new ChunkManager(this.scene, this.worldStore.worldConfig)
    for (const town of townData) {
      this.chunkManager.setTownFaction(town.id, this.worldStore.townStates[town.id]?.ownerId ?? town.faction)
    }
    this.navGrid = new NavGrid(this.worldStore.worldConfig)
    this.camera = new OverworldCamera(manager.renderer.domElement, this.chunkManager, (x, y) => this.handleTap(x, y))
    this.camera.resize(width, height)
    this.party = new PartyController(this.scene, this.chunkManager, this.navGrid, {
      onEnterTown: (townId) => this.onEnterTown?.(townId),
    })
    this.ai = new OverworldAI(this.scene, this.chunkManager, this.navGrid, {
      onEncounter: (enemyId) => this.onEncounter?.(enemyId),
    })
    this.ambient = new THREE.HemisphereLight('#B7E5D0', '#355748', 1.7)
    this.sun = new THREE.DirectionalLight('#FFD09B', 2.2)
    this.sun.position.set(-80, 120, 60)
    this.scene.add(this.ambient, this.sun)
    this.camera.centerOn(this.party.position.x, this.party.position.z)
    this.chunkManager.updateActiveChunks(this.party.position.x, this.party.position.z)
    this.camera.update(0)
  }

  update(dt: number, modalOpen = this.modalOpen, timeScale = this.timeScale): void {
    if (this.disposed) return
    this.modalOpen = modalOpen
    this.timeScale = timeScale
    this.camera.update(dt)
    this.chunkManager.updateActiveChunks(this.party.position.x, this.party.position.z)
    // 模态暂停与手动倍速共同驱动行军、敌军和世界时钟。
    const effectiveScale = this.modalOpen ? 0 : this.timeScale
    this.party.setTimeScale(this.timeScale)
    this.party.update(dt, effectiveScale)
    this.ai.update(dt, effectiveScale)
    this.updateLighting(this.gameStore.timeOfDay)
    this.manager.stats.activeChunks = this.chunkManager.getActiveChunkCount()
  }

  getOverlaySnapshot(width: number, height: number): OverworldOverlaySnapshot {
    const bounds = this.chunkManager.getWorldBounds()
    this.snapshot.worldBounds.minX = bounds.minX
    this.snapshot.worldBounds.maxX = bounds.maxX
    this.snapshot.worldBounds.minZ = bounds.minZ
    this.snapshot.worldBounds.maxZ = bounds.maxZ
    this.snapshot.player.x = this.party.position.x
    this.snapshot.player.z = this.party.position.z
    const config = this.worldStore.worldConfig
    if (this.snapshot.chunks.length !== config.chunks.length) {
      this.snapshot.chunks.length = 0
      for (const chunk of config.chunks) this.snapshot.chunks.push({ id: chunk.id, cx: chunk.cx, cz: chunk.cz })
    } else {
      for (let index = 0; index < config.chunks.length; index += 1) {
        const chunk = config.chunks[index]!
        const output = this.snapshot.chunks[index]!
        output.id = chunk.id
        output.cx = chunk.cx
        output.cz = chunk.cz
      }
    }
    const roadSegments = config.roadSegments ?? []
    if (this.snapshot.roads.length !== roadSegments.length) {
      this.snapshot.roads.length = 0
      for (const road of roadSegments) this.snapshot.roads.push({ from: road.from, to: road.to })
    } else {
      for (let index = 0; index < roadSegments.length; index += 1) {
        const road = roadSegments[index]!
        const output = this.snapshot.roads[index]!
        output.from = road.from
        output.to = road.to
      }
    }
    const anchorPositions = this.chunkManager.getTownAnchorPositions()
    const aspectWidth = Math.max(1, width)
    const aspectHeight = Math.max(1, height)
    let townIndex = 0
    for (const town of townData) {
      const anchor = anchorPositions.get(town.id)
      if (!anchor) continue
      this.project(anchor.x, anchor.y + 2.4, anchor.z, aspectWidth, aspectHeight)
      const output = this.snapshot.towns[townIndex] ?? {
        id: '', name: '', faction: '', label: '', x: 0, y: 0, visible: false,
      }
      output.id = town.id
      output.name = town.name
      output.faction = this.worldStore.townStates[town.id]?.ownerId ?? town.faction
      output.label = town.tags?.[0] ?? '据点'
      output.x = this.screenPoint.x
      output.y = this.screenPoint.y
      output.visible = this.screenPoint.z >= 0 && this.screenPoint.z <= 1
        && this.screenPoint.x >= -40 && this.screenPoint.x <= aspectWidth + 40
        && this.screenPoint.y >= 0 && this.screenPoint.y <= aspectHeight + 40
      if (!this.snapshot.towns[townIndex]) this.snapshot.towns.push(output)
      townIndex += 1
    }
    this.snapshot.towns.length = townIndex
    let enemyIndex = 0
    let enemyPositionIndex = 0
    for (const enemy of this.worldStore.worldEnemies) {
      if (!enemy.defeated) {
        const enemyPosition = this.snapshot.enemyPositions[enemyPositionIndex] ?? { x: 0, z: 0 }
        enemyPosition.x = enemy.x
        enemyPosition.z = enemy.z
        this.snapshot.enemyPositions[enemyPositionIndex] = enemyPosition
        enemyPositionIndex += 1
      }
      if (enemy.defeated || !this.ai.isEnemyMeshActive(enemy.id)) continue
      const heightAtEnemy = getWorldHeight(enemy.x, enemy.z)
      this.project(enemy.x, heightAtEnemy + 2.2, enemy.z, aspectWidth, aspectHeight)
      const templateName = enemy.templateId === 'bandit_small' ? '流寇' : enemy.templateId === 'rebel_medium' ? '叛军偏师' : enemy.templateId === 'heifeng_boss' ? '黑风寨首领' : '敌国精锐'
      const troopCount = enemy.troops.reduce((sum, stack) => sum + stack.count + stack.wounded, 0)
      const enemyOutput = this.snapshot.enemies[enemyIndex] ?? {
        id: '', name: '', troopCount: 0, tierLabel: '', x: 0, y: 0, visible: false,
      }
      enemyOutput.id = enemy.id
      enemyOutput.name = templateName
      enemyOutput.troopCount = troopCount
      enemyOutput.tierLabel = enemy.templateId === 'bandit_small' ? '流寇' : enemy.templateId === 'rebel_medium' ? '偏师' : '精锐'
      enemyOutput.x = this.screenPoint.x
      enemyOutput.y = this.screenPoint.y
      enemyOutput.visible = this.screenPoint.z >= 0 && this.screenPoint.z <= 1
        && this.screenPoint.x >= -40 && this.screenPoint.x <= aspectWidth + 40
        && this.screenPoint.y >= 0 && this.screenPoint.y <= aspectHeight + 40
      if (!this.snapshot.enemies[enemyIndex]) this.snapshot.enemies.push(enemyOutput)
      enemyIndex += 1
    }
    this.snapshot.enemies.length = enemyIndex
    this.snapshot.enemyPositions.length = enemyPositionIndex
    return this.snapshot
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.camera.dispose()
    this.party.dispose()
    this.ai.dispose()
    this.chunkManager.dispose()
    this.ambient.removeFromParent()
    this.sun.removeFromParent()
    disposeProceduralGeometries()
    disposeAll()
  }

  private handleTap(clientX: number, clientY: number): void {
    // 模态期间即使收到残留触点，也不允许覆盖行军目的地。
    if (this.modalOpen) return
    this.screenPoint.set(0, 0, 0)
    if (!this.camera.raycastGround(clientX, clientY, this.screenPoint)) return
    let townId: string | undefined
    for (const town of townData) {
      if (Math.hypot(town.x - this.screenPoint.x, town.z - this.screenPoint.z) < 5) {
        townId = town.id
        break
      }
    }
    this.party.moveTo(this.screenPoint.x, this.screenPoint.z, townId)
  }

  private updateLighting(timeOfDay: number): void {
    const hour = ((timeOfDay % 24) + 24) % 24
    let warmth = 0
    let night = 0
    if (hour >= 5 && hour < 8) warmth = 1 - (hour - 5) / 3
    else if (hour >= 17 && hour < 20) warmth = (hour - 17) / 3
    else if (hour >= 20 || hour < 5) night = hour >= 20 ? (hour - 20) / 4 : 1 - hour / 5
    const dawnBlend = hour >= 5 && hour < 8 ? (hour - 5) / 3 : 0
    const daylight = hour >= 8 && hour < 17 ? 1 : 0.35
    const sunColor = this.sun.color
    const fogColor = (this.scene.fog as THREE.Fog).color
    this.lightResult.copy(this.lightWarm).lerp(this.lightDay, dawnBlend).lerp(this.lightWarm, warmth).lerp(this.lightNight, night)
    this.fogResult.copy(this.fogDay).lerp(this.fogWarm, warmth).lerp(this.fogNight, night)
    sunColor.copy(this.lightResult)
    fogColor.copy(this.fogResult)
    this.sun.intensity = 1.05 + daylight * 1.5 - night * 0.45
    this.ambient.intensity = 0.75 + daylight * 1.15 - night * 0.3
    this.chunkManager.setNightLightIntensity(Math.max(0, night * 1.8 + warmth * 0.15))
  }

  private project(x: number, y: number, z: number, width: number, height: number): void {
    this.screenPoint.set(x, y, z).project(this.camera.camera)
    this.screenPoint.x = (this.screenPoint.x + 1) * 0.5 * width
    this.screenPoint.y = (1 - this.screenPoint.y) * 0.5 * height
  }
}
