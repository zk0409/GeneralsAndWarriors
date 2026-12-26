import * as THREE from 'three'
import townsJson from '../config/towns.json'
import enemyPartiesJson from '../config/enemyParties.json'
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
  // 主城正在举办比武时供铭牌显示。
  hasTournament?: boolean
  underSiege?: boolean
  besiegerName?: string
  name: string
  faction: string
  label: string
  x: number
  y: number
  visible: boolean
  footprint?: { left: number; right: number; top: number; bottom: number }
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

export interface OverlayWorldParty {
  id: string
  name: string
  x: number
  y: number
  troopCount: number
  visible: boolean
  factionId?: string
  bannerColor?: string
  hostile?: boolean
}

export interface OverworldOverlaySnapshot {
  towns: OverlayTown[]
  enemies: OverlayEnemy[]
  lords: OverlayWorldParty[]
  villagers: OverlayWorldParty[]
  caravans: OverlayWorldParty[]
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
  private readonly fillLight = new THREE.DirectionalLight('#BAD8EE', 0.3)
  private readonly rimLight = new THREE.DirectionalLight('#FCE2B5', 0.44)
  private readonly sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  private elapsedSeconds = 0
  private siegeCampWasActive = false
  private readonly snapshot: OverworldOverlaySnapshot = {
    towns: [],
    enemies: [],
    lords: [],
    villagers: [],
    caravans: [],
    worldBounds: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
    chunks: [],
    roads: [],
    player: { x: 0, z: 0 },
    enemyPositions: [],
  }
  private readonly screenPoint = new THREE.Vector3()
  private readonly lightDay = new THREE.Color('#9ED8FF')
  private readonly lightWarm = new THREE.Color('#FFF0CE')
  private readonly lightNight = new THREE.Color('#8D9FC8')
  private readonly fillDay = new THREE.Color('#B4D0E8')
  private readonly rimDay = new THREE.Color('#FFE0B2')
  private readonly fogDay = new THREE.Color('#CBE8FA')
  private readonly fogWarm = new THREE.Color('#F3DFC2')
  private readonly fogNight = new THREE.Color('#34476D')
  private readonly lightResult = new THREE.Color()
  private readonly fogResult = new THREE.Color()
  private disposed = false
  timeScale: 0 | 1 | 2 = 1
  private lastMoveScale: 1 | 2 = 1
  private targetLordId: string | null = null
  private targetHideoutId: string | null = null
  modalOpen = false
  onEnterTown: ((townId: string) => void) | null = null
  onEncounter: ((enemyId: string) => void) | null = null

  constructor(
    private readonly manager: RendererManager,
    width: number,
    height: number,
  ) {
    this.scene.background = new THREE.Color('#CBE8FA')
    // 稍薄的远雾保留微缩纵深，同时让远处城堡轮廓与旗色更清楚。
    this.scene.fog = new THREE.FogExp2('#CBE8FA', 0.0038)
    // 天穹、两层山脊与远处薄雾共用一批；俯视镜头下映入地图边缘的留白区。
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: {
        haze: { value: this.scene.fog.color },
        time: { value: 0 },
      },
      vertexShader: `varying vec3 direction;
        void main() {
          direction = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `varying vec3 direction;
        uniform vec3 haze;
        uniform float time;
        void main() {
          vec3 ray = normalize(direction);
          float azimuth = atan(ray.z, ray.x);
          float h = ray.y + 0.56;
          float peaks = 0.06 * sin(11.0 * azimuth) + 0.024 * sin(35.0 * azimuth) + 0.012 * sin(83.0 * azimuth);
          vec3 horizon = haze * vec3(1.06, 1.02, 0.96);
          vec3 middle = haze * vec3(0.80, 0.96, 1.10);
          vec3 zenith = haze * vec3(0.54, 0.83, 1.18);
          vec3 sky = mix(horizon, middle, smoothstep(-.10, .12, h));
          sky = mix(sky, zenith, smoothstep(.10, .58, h));
          sky = mix(haze * vec3(.82, .88, .94), sky, smoothstep(peaks, peaks + .018, h));
          sky = mix(haze * vec3(.68, .78, .90), sky, smoothstep(-.11-peaks, -.065-peaks, h));
          float cloudField = sin(azimuth * 7.0 + ray.y * 20.0 + time * 0.012)
            + cos(azimuth * 12.0 - ray.y * 29.0 + time * 0.008) * 0.46
            + sin(azimuth * 4.0 + ray.y * 12.0) * 0.30;
          float cloudBand = smoothstep(0.52, 1.03, cloudField)
            * smoothstep(-0.08, 0.08, h)
            * (1.0 - smoothstep(0.36, 0.62, h));
          float daylight = smoothstep(0.10, 0.56, dot(haze, vec3(0.299, 0.587, 0.114)));
          vec3 cloudTint = mix(haze * 1.14, vec3(0.94, 0.97, 1.0), daylight);
          sky = mix(sky, cloudTint, cloudBand * mix(0.08, 0.42, daylight));
          gl_FragColor = vec4(sky, 1.0);
          #include <colorspace_fragment>
        }`,
    }))
    this.scene.add(this.sky)
    this.chunkManager = new ChunkManager(this.scene, this.worldStore.worldConfig)
    for (const town of townData) {
      const state = this.worldStore.townStates[town.id]
      this.chunkManager.setTownFaction(town.id, state?.ownerId ?? town.faction, this.gameStore.hero.banner.bgColor, state?.ownerFactionId)
    }
    this.navGrid = new NavGrid(this.worldStore.worldConfig)
    this.camera = new OverworldCamera(manager.renderer.domElement, this.chunkManager, (x, y) => this.handleTap(x, y))
    this.camera.resize(width, height)
    this.party = new PartyController(this.scene, this.chunkManager, this.navGrid, {
      onEnterTown: (townId) => {
        this.targetLordId = null
        this.onEnterTown?.(townId)
      },
    })
    this.ai = new OverworldAI(this.scene, this.chunkManager, this.navGrid, {
      onEncounter: (enemyId) => {
        this.targetLordId = null
        this.targetHideoutId = null
        this.onEncounter?.(enemyId)
      },
    })
    this.ambient = new THREE.HemisphereLight('#C2DDF4', '#A7AF8C', 0.82)
    this.sun = new THREE.DirectionalLight('#FFF1D8', 1.8)
    this.sun.position.set(-80, 120, 60)
    this.sun.shadow.mapSize.set(2048, 2048)
    Object.assign(this.sun.shadow.camera, { left: -38, right: 38, top: 38, bottom: -38, near: 1, far: 250 })
    this.sun.shadow.camera.updateProjectionMatrix()
    this.sun.shadow.normalBias = .025
    this.sun.shadow.bias = -0.00015
    this.sun.shadow.radius = 1.8
    this.fillLight.position.set(74, 55, 42)
    this.rimLight.position.set(18, 76, -62)
    this.scene.add(this.ambient, this.sun, this.sun.target, this.fillLight, this.fillLight.target, this.rimLight, this.rimLight.target)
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
    const siegeCampActive = Boolean(this.gameStore.activeSiegeCamp)
    if (siegeCampActive && !this.siegeCampWasActive) this.party.setResting(true)
    else if (!siegeCampActive && this.siegeCampWasActive) this.party.setResting(false)
    this.siegeCampWasActive = siegeCampActive
    this.elapsedSeconds += dt
    this.chunkManager.updateEnvironment(this.elapsedSeconds)
    this.sky.position.copy(this.camera.camera.position)
    this.sky.material.uniforms.time!.value = this.elapsedSeconds
    // 软阴影范围跟随镜头，仅近景建筑投影，低画质关闭投影。
    this.sun.castShadow = this.manager.renderer.shadowMap.enabled
    if (this.sun.castShadow) {
      this.sun.target.position.set(this.camera.focusX, 0, this.camera.focusZ)
      this.sun.position.set(this.camera.focusX - 80, 120, this.camera.focusZ + 60)
    }
    this.fillLight.target.position.set(this.camera.focusX, 0, this.camera.focusZ)
    this.fillLight.position.set(this.camera.focusX + 74, 55, this.camera.focusZ + 42)
    this.rimLight.target.position.set(this.camera.focusX, 0, this.camera.focusZ)
    this.rimLight.position.set(this.camera.focusX + 18, 76, this.camera.focusZ - 62)
    // 静止且未等待时世界完全暂停；点击移动或主动等待才驱动所有实体。
    const effectiveScale = this.isTimeFlowing ? this.timeScale : 0
    if (this.timeScale !== 0) this.lastMoveScale = this.timeScale
    this.party.setTimeScale(this.timeScale)
    this.party.update(dt, effectiveScale)
    this.ai.update(dt, effectiveScale)
    const siegeTownIds = [
      ...(this.gameStore.activeSiegeCamp ? [this.gameStore.activeSiegeCamp.townId] : []),
      ...this.worldStore.activeAiSieges.map((siege) => siege.townId),
    ]
    this.chunkManager.setSiegeSites(siegeTownIds)
    // 只有主动点选且抵达后才发起夜袭，白天行军经过不强制打断。
    if (effectiveScale && this.targetHideoutId && !this.party.isMoving) {
      const id = this.targetHideoutId
      this.targetHideoutId = null
      if (this.gameStore.startHideoutRaid(id)) this.onEncounter?.(id)
    }
    // 追踪被点击的移动领主，接近后只弹出遭遇，由玩家决定是否开战。
    if (effectiveScale && this.targetLordId) {
      const lord = this.worldStore.worldLords.find((entry) => entry.id === this.targetLordId)
      if (!lord || lord.action === 'resting') this.targetLordId = null
      else if (Math.hypot(lord.x - this.party.position.x, lord.z - this.party.position.z) < 4.2) {
        this.targetLordId = null
        this.party.resetPosition(this.party.position.x, this.party.position.z)
        this.onEncounter?.(lord.id)
      } else if (!this.party.isMoving) this.party.moveTo(lord.x, lord.z)
    }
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
    const townBounds = this.chunkManager.getTownBounds()
    const aspectWidth = Math.max(1, width)
    const aspectHeight = Math.max(1, height)
    let townIndex = 0
    for (const town of townData) {
      const anchor = anchorPositions.get(town.id)
      if (!anchor) continue
      // ChunkManager stores the final GLB tower tip after settlement scaling,
      // so HUD labels stay pinned to the silhouette instead of the town center.
      this.project(anchor.x, anchor.y, anchor.z, aspectWidth, aspectHeight)
      const depth = this.screenPoint.z
      const output = this.snapshot.towns[townIndex] ?? {
        id: '', name: '', faction: '', label: '', x: 0, y: 0, visible: false,
      }
      output.id = town.id
      output.name = town.name
      output.faction = this.worldStore.townStates[town.id]?.ownerId ?? town.faction
      output.hasTournament = this.worldStore.townStates[town.id]?.hasTournament ?? false
      const playerCampSiege = this.gameStore.activeSiegeCamp?.townId === town.id
      const aiSiege = this.worldStore.activeAiSieges.find((siege) => siege.townId === town.id)
      output.underSiege = playerCampSiege || Boolean(aiSiege)
      output.besiegerName = playerCampSiege
        ? this.gameStore.hero.name
        : this.worldStore.worldLords.find((lord) => lord.id === aiSiege?.attackerLordId)?.name
      output.label = town.tags?.[0] ?? '据点'
      output.x = this.screenPoint.x
      output.y = this.screenPoint.y
      const bounds = townBounds.get(town.id)
      if (bounds && !bounds.isEmpty()) {
        let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
        for (const x of [bounds.min.x, bounds.max.x]) {
          for (const y of [bounds.min.y, bounds.max.y]) {
            for (const z of [bounds.min.z, bounds.max.z]) {
              this.project(x, y, z, aspectWidth, aspectHeight)
              left = Math.min(left, this.screenPoint.x)
              right = Math.max(right, this.screenPoint.x)
              top = Math.min(top, this.screenPoint.y)
              bottom = Math.max(bottom, this.screenPoint.y)
            }
          }
        }
        output.footprint = { left: left - 5, right: right + 5, top: top - 5, bottom: bottom + 5 }
        output.x = (left + right) / 2
        output.y = top - 12
      } else {
        output.footprint = undefined
      }
      output.visible = depth >= 0 && depth <= 1
        && output.x >= 44 && output.x <= aspectWidth - 44
        && output.y >= 54 && output.y <= aspectHeight - 48
      if (!this.snapshot.towns[townIndex]) this.snapshot.towns.push(output)
      townIndex += 1
    }
    this.snapshot.towns.length = townIndex
    let enemyIndex = 0
    let enemyPositionIndex = 0
    // 小地图与主地图使用同一侦察距离，不泄露视野之外的敌军位置。
    const sight = 120 * (1 + (this.gameStore.culturePassives.visionBonus ?? 0) + this.gameStore.activeSkillModifiers.vision)
    for (const enemy of this.worldStore.worldEnemies) {
      if (!enemy.defeated && Math.hypot(enemy.x - this.party.position.x, enemy.z - this.party.position.z) <= sight) {
        const enemyPosition = this.snapshot.enemyPositions[enemyPositionIndex] ?? { x: 0, z: 0 }
        enemyPosition.x = enemy.x
        enemyPosition.z = enemy.z
        this.snapshot.enemyPositions[enemyPositionIndex] = enemyPosition
        enemyPositionIndex += 1
      }
      if (enemy.defeated || !this.ai.isEnemyMeshActive(enemy.id)) continue
      const heightAtEnemy = getWorldHeight(enemy.x, enemy.z)
      this.project(enemy.x, heightAtEnemy + 2.2, enemy.z, aspectWidth, aspectHeight)
      const templateName = enemyPartiesJson.find((entry) => entry.id === enemy.templateId)?.name ?? '野外盗匪'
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
        && this.screenPoint.x >= 44 && this.screenPoint.x <= aspectWidth - 44
        && this.screenPoint.y >= 54 && this.screenPoint.y <= aspectHeight - 48
      if (!this.snapshot.enemies[enemyIndex]) this.snapshot.enemies.push(enemyOutput)
      enemyIndex += 1
    }
    for (const camp of this.worldStore.banditHideouts) {
      if (!camp.discovered || camp.respawnDay || !this.ai.isSandboxMeshActive(camp.id)) continue
      this.project(camp.x, getWorldHeight(camp.x, camp.z) + 2.2, camp.z, aspectWidth, aspectHeight)
      this.snapshot.enemies[enemyIndex++] = { id: camp.id, name: camp.name, tierLabel: '夜袭',
        troopCount: camp.troops.reduce((sum, stack) => sum + stack.count, 0), x: this.screenPoint.x, y: this.screenPoint.y,
        visible: this.screenPoint.z >= 0 && this.screenPoint.z <= 1 }
      this.snapshot.enemyPositions[enemyPositionIndex++] = { x: camp.x, z: camp.z }
    }
    this.snapshot.enemies.length = enemyIndex
    this.snapshot.enemyPositions.length = enemyPositionIndex
    this.snapshot.lords.length = 0
    for (const lord of [...this.worldStore.worldLords, ...this.worldStore.clanParties]) {
      if (!this.ai.isSandboxMeshActive(lord.id)) continue
      const factionId = 'factionId' in lord ? lord.factionId : 'player'
      this.project(lord.x, getWorldHeight(lord.x, lord.z) + 2.3, lord.z, aspectWidth, aspectHeight)
      this.snapshot.lords.push({
        id: lord.id, name: lord.name, x: this.screenPoint.x, y: this.screenPoint.y,
        factionId, hostile: factionId !== 'player' && this.worldStore.isFactionHostile(factionId),
        bannerColor: factionId === 'player' ? this.gameStore.hero.banner.bgColor
          : this.worldStore.factions.find((entry) => entry.id === factionId)?.primaryColor,
        troopCount: lord.troops.reduce((sum, stack) => sum + stack.count + stack.wounded, 0),
        visible: this.screenPoint.z >= 0 && this.screenPoint.z <= 1
          && this.screenPoint.x >= 44 && this.screenPoint.x <= aspectWidth - 44
          && this.screenPoint.y >= 54 && this.screenPoint.y <= aspectHeight - 48,
      })
    }
    this.snapshot.villagers.length = 0
    for (const party of this.worldStore.villagerParties) {
      if (!this.ai.isSandboxMeshActive(party.id)) continue
      this.project(party.x, getWorldHeight(party.x, party.z) + 1.8, party.z, aspectWidth, aspectHeight)
      this.snapshot.villagers.push({
        id: party.id, name: party.name, x: this.screenPoint.x, y: this.screenPoint.y,
        factionId: party.factionId, troopCount: 8,
        visible: this.screenPoint.z >= 0 && this.screenPoint.z <= 1
          && this.screenPoint.x >= 44 && this.screenPoint.x <= aspectWidth - 44
          && this.screenPoint.y >= 54 && this.screenPoint.y <= aspectHeight - 48,
      })
    }
    // 商队铭牌独立于村民与敌军，人数只显示当前存活的护卫。
    this.snapshot.caravans.length = 0
    for (const caravan of [...this.worldStore.playerCaravans, ...this.worldStore.questCaravans]) {
      if (!this.ai.isSandboxMeshActive(caravan.id)) continue
      this.project(caravan.x, getWorldHeight(caravan.x, caravan.z) + 2.3, caravan.z, aspectWidth, aspectHeight)
      this.snapshot.caravans.push({
        id: caravan.id, name: caravan.name, troopCount: caravan.guards, factionId: 'player',
        x: this.screenPoint.x, y: this.screenPoint.y, bannerColor: this.gameStore.hero.banner.bgColor,
        visible: this.screenPoint.z >= 0 && this.screenPoint.z <= 1
          && this.screenPoint.x >= 44 && this.screenPoint.x <= aspectWidth - 44
          && this.screenPoint.y >= 54 && this.screenPoint.y <= aspectHeight - 48,
      })
    }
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
    this.sun.target.removeFromParent()
    this.fillLight.removeFromParent()
    this.fillLight.target.removeFromParent()
    this.rimLight.removeFromParent()
    this.rimLight.target.removeFromParent()
    this.sun.shadow.dispose()
    this.sky.removeFromParent()
    this.sky.geometry.dispose()
    this.sky.material.dispose()
    disposeProceduralGeometries()
    disposeAll()
  }

  private handleTap(clientX: number, clientY: number): void {
    // 模态期间即使收到残留触点，也不允许覆盖行军目的地。
    if (this.modalOpen) return
    this.screenPoint.set(0, 0, 0)
    if (!this.camera.raycastGround(clientX, clientY, this.screenPoint)) return
    this.targetLordId = null
    this.targetHideoutId = null
    const camp = this.worldStore.banditHideouts.find(c => c.discovered && !c.respawnDay
      && Math.hypot(c.x - this.screenPoint.x, c.z - this.screenPoint.z) < 3)
    if (camp) {
      if (this.gameStore.startHideoutRaid(camp.id)) this.onEncounter?.(camp.id)
      else if (this.party.moveTo(camp.x, camp.z)) this.targetHideoutId = camp.id
      return
    }
    const lord = this.worldStore.worldLords.find((entry) => entry.action !== 'resting'
      && Math.hypot(entry.x - this.screenPoint.x, entry.z - this.screenPoint.z) < 2.5)
    if (lord) {
      this.approachLord(lord.id)
      return
    }
    let townId: string | undefined
    for (const town of townData) {
      if (Math.hypot(town.x - this.screenPoint.x, town.z - this.screenPoint.z) < 5) {
        townId = town.id
        break
      }
    }
    const town = townData.find((entry) => entry.id === townId)
    this.party.moveTo(town?.x ?? this.screenPoint.x, town?.z ?? this.screenPoint.z, townId)
  }

  // 供领主铭牌和领主大厅共用的交谈入口。
  approachLord(lordId: string): boolean {
    // 旧铭牌的领主入口也可追上己方家族分队，不会发起敌对遭遇。
    const group = this.worldStore.clanParties.find(entry => entry.id === lordId)
    if (group) {
      this.targetLordId = null
      this.targetHideoutId = null
      return this.party.moveTo(group.x, group.z)
    }
    const lord = this.worldStore.worldLords.find((entry) => entry.id === lordId)
    if (!lord) return false
    this.party.setResting(false)
    if (Math.hypot(lord.x - this.party.position.x, lord.z - this.party.position.z) < 4.2) {
      this.party.resetPosition(this.party.position.x, this.party.position.z)
      this.onEncounter?.(lord.id)
      return true
    }
    this.targetLordId = lord.id
    return this.party.moveTo(lord.x, lord.z)
  }

  get isTimeFlowing(): boolean {
    return this.timeScale > 0 && (this.party.isMoving || this.party.isWaiting()) && !this.modalOpen
  }

  get isWaiting(): boolean {
    return this.party.isWaiting()
  }

  setWaiting(waiting: boolean): void {
    this.targetLordId = null
    this.targetHideoutId = null
    this.party.setResting(waiting)
  }

  setMoveSpeedScale(scale: 1 | 2): void {
    this.lastMoveScale = scale
    this.timeScale = scale
  }

  togglePause(): void {
    if (this.timeScale !== 0) this.lastMoveScale = this.timeScale
    this.timeScale = this.timeScale === 0 ? this.lastMoveScale : 0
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
    const fogColor = (this.scene.fog as THREE.FogExp2).color
    this.lightResult.copy(this.lightWarm).lerp(this.lightDay, dawnBlend).lerp(this.lightWarm, warmth).lerp(this.lightNight, night)
    this.fogResult.copy(this.fogDay).lerp(this.fogWarm, warmth).lerp(this.fogNight, night)
    sunColor.copy(this.lightResult)
    fogColor.copy(this.fogResult)
    this.sun.intensity = 0.9 + daylight * 0.9 - night * 0.35
    this.ambient.intensity = 0.5 + daylight * 0.32 - night * 0.18
    this.fillLight.color.copy(this.lightResult).lerp(this.fillDay, 0.48)
    this.fillLight.intensity = Math.max(0.16, 0.18 + daylight * 0.12 - night * 0.04)
    this.rimLight.color.copy(this.lightResult).lerp(this.rimDay, 0.62)
    this.rimLight.intensity = Math.max(0.2, 0.22 + daylight * 0.22 - night * 0.05)
    this.chunkManager.setNightLightIntensity(Math.max(0, night * 1.8 + warmth * 0.15))
  }

  private project(x: number, y: number, z: number, width: number, height: number): void {
    this.screenPoint.set(x, y, z).project(this.camera.camera)
    this.screenPoint.x = (this.screenPoint.x + 1) * 0.5 * width
    this.screenPoint.y = (1 - this.screenPoint.y) * 0.5 * height
  }
}
