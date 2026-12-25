import * as THREE from 'three'
import itemsJson from '../config/items.json'
import originsJson from '../config/origins.json'
import { useGameStore } from '../store/useGameStore'
import { getLod2Geometry } from '../engine/ProceduralModels'
import { getToonMaterial } from '../engine/ToonMaterialFactory'
import { getWorldHeight, ChunkManager } from './ChunkManager'
import { NavGrid } from './NavGrid'
import type { ItemConfig, OriginConfig } from '../types/overworld'

export interface PartyControllerOptions {
  onEnterTown?: (townId: string) => void
  baseSpeed?: number
}

const items = itemsJson as ItemConfig[]
const origins = originsJson as OriginConfig[]

// 管理大地图棋子、贴地路径和时间推进，所有移动状态都保存在这里。
export class PartyController {
  readonly root = new THREE.Group()
  readonly position = new THREE.Vector3()
  readonly pathPreview = new THREE.Group()
  readonly gameStore = useGameStore()
  readonly baseSpeed: number
  onEnterTown: ((townId: string) => void) | null
  timeScale: 0 | 1 | 2 = 1
  resting = false
  private readonly marker = new THREE.Mesh(
    new THREE.RingGeometry(1.15, 1.45, 20),
    getToonMaterial('#D9A441'),
  )
  private readonly token: THREE.Mesh
  private readonly pathLine = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineDashedMaterial({ color: '#D9A441', dashSize: 0.55, gapSize: 0.35 }),
  )
  private readonly pathPoints: Array<{ x: number; z: number }> = []
  private readonly target = new THREE.Vector3()
  private pathIndex = 0
  private targetTownId: string | undefined
  private targetTownX = 0
  private targetTownZ = 0
  private moving = false
  private disposed = false
  private previewDirty = false

  constructor(
    private readonly scene: THREE.Scene,
    private readonly chunkManager: ChunkManager,
    private readonly navGrid: NavGrid,
    options: PartyControllerOptions = {},
  ) {
    this.baseSpeed = options.baseSpeed ?? 5
    this.onEnterTown = options.onEnterTown ?? null
    this.position.set(this.gameStore.playerMapPos.x, getWorldHeight(this.gameStore.playerMapPos.x, this.gameStore.playerMapPos.z), this.gameStore.playerMapPos.z)
    this.root.name = 'player-party-token'
    this.token = new THREE.Mesh(getLod2Geometry(true), getToonMaterial('#B13A2E'))
    this.token.scale.setScalar(1.9)
    this.token.position.y = 0.2
    this.refreshHeroVisual()
    this.root.add(this.token, this.marker)
    this.marker.rotation.x = -Math.PI / 2
    this.pathLine.visible = false
    this.pathPreview.add(this.pathLine)
    // 路径顶点已是世界坐标，不能随棋子再次平移。
    this.scene.add(this.root, this.pathPreview)
    this.syncVisualPosition()
  }

  get isMoving(): boolean { return this.moving }

  get moveSpeed(): number {
    // 规格书 5.2：玩家战略机动优势、骑兵占比和官道加成按顺序相乘。
    const roadBonus = this.navGrid.isOnRoad(this.position.x, this.position.z) ? 1.25 : 1
    const horseBonus = items.find((item) => item.id === this.gameStore.hero.equipment.horseId)?.speedBonus ?? 0
    // 文化只强化对应地貌或骑兵占比；沙漠行军惩罚对阿塞莱免除。
    const biome = this.navGrid.getTerrainAt(this.position.x, this.position.z)
    const passives = this.gameStore.culturePassives
    const perks = this.gameStore.activeSkillModifiers
    const terrain = biome === 'desert' ? (passives.desertSpeedBonus ? 1 + passives.desertSpeedBonus : 0.85)
      : biome === 'highland' ? 1 + (passives.snowForestSpeedBonus ?? 0) + (passives.forestSpeedBonus ?? 0)
        : biome === 'plains' ? 1 + (passives.forestSpeedBonus ?? 0) : 1
    return this.baseSpeed * (1 + this.gameStore.cavalryRatio * (0.35 + (passives.mountedMapSpeedBonus ?? 0)))
      * roadBonus * 1.1 * (1 + horseBonus) * terrain * (1 + perks.mapSpeed)
      * (this.gameStore.hero.equipment.horseId ? 1 + perks.mountedSpeed : 1)
  }

  refreshHeroVisual(): void {
    // 主角换出身或坐骑时同步更新大地图棋子颜色与骑乘几何。
    const origin = origins.find((entry) => entry.id === this.gameStore.hero.originId)
    const horse = items.find((item) => item.id === this.gameStore.hero.equipment.horseId && item.category === 'horse')
    this.token.geometry = getLod2Geometry(Boolean(horse))
    this.token.material = getToonMaterial(this.gameStore.hero.banner?.bgColor ?? origin?.theme.primary ?? '#B13A2E')
  }

  setTimeScale(scale: 0 | 1 | 2): void {
    this.timeScale = scale
  }

  setResting(resting: boolean): void {
    if (resting) this.clearPath()
    this.resting = resting
  }

  resetPosition(worldX: number, worldZ: number): void {
    const point = this.findNearestWalkable(worldX, worldZ)
    this.position.set(point.x, getWorldHeight(point.x, point.z), point.z)
    this.gameStore.playerMapPos = { x: point.x, z: point.z }
    this.clearPath()
    this.syncVisualPosition()
  }

  moveTo(worldX: number, worldZ: number, targetTownId?: string): boolean {
    // 点击地面即退出等待，随后按当前倍速重新开始行军。
    this.resting = false
    // 已在进城半径内时直接触发，避免单点路径无法进入移动更新。
    if (targetTownId && Math.hypot(this.position.x - worldX, this.position.z - worldZ) < 4.2) {
      this.clearPath()
      this.onEnterTown?.(targetTownId)
      return true
    }
    const destination = this.findNearestWalkable(worldX, worldZ)
    const path = this.navGrid.findPath(this.position.x, this.position.z, destination.x, destination.z)
    if (path.length === 0) return false
    if (targetTownId && path.length <= 1 && Math.hypot(this.position.x - worldX, this.position.z - worldZ) < 4.2) {
      this.clearPath()
      this.onEnterTown?.(targetTownId)
      return true
    }
    this.pathPoints.length = 0
    for (const point of path) this.pathPoints.push(point)
    this.pathIndex = this.pathPoints.length > 1 ? 1 : 0
    this.targetTownId = targetTownId
    this.targetTownX = worldX
    this.targetTownZ = worldZ
    this.moving = this.pathIndex > 0
    this.previewDirty = true
    this.updatePathPreview()
    return true
  }

  update(dt: number, effectiveScale = this.timeScale): void {
    if (this.disposed) return
    // 先限制真实帧间隔再乘倍速，让移动和世界时钟使用同一步长。
    const safeDt = Math.max(0, Math.min(dt, 0.1)) * Math.max(0, effectiveScale)
    if (safeDt === 0) return
    const wasMoving = this.moving
    if (this.moving) {
      const pathPoint = this.pathPoints[this.pathIndex]
      if (!pathPoint) {
        this.finishMovement()
      } else {
        this.target.set(pathPoint.x, getWorldHeight(pathPoint.x, pathPoint.z), pathPoint.z)
        const dx = this.target.x - this.position.x
        const dz = this.target.z - this.position.z
        const distance = Math.hypot(dx, dz)
        const step = this.moveSpeed * safeDt
        // 按实际走过的距离积累侦察经验，原地等待与越过终点的余量不计。
        this.gameStore.grantSkillXp('scouting', Math.min(step, distance) * 0.25)
        if (distance <= step || distance < 0.03) {
          this.position.x = this.target.x
          this.position.z = this.target.z
          this.pathIndex += 1
          this.previewDirty = true
          if (this.pathIndex >= this.pathPoints.length) this.finishMovement()
        } else {
          this.position.x += dx / distance * step
          this.position.z += dz / distance * step
        }
        this.position.y = getWorldHeight(this.position.x, this.position.z)
        this.gameStore.playerMapPos = { x: this.position.x, z: this.position.z }
        this.syncVisualPosition()
        this.updatePathPreview()
      }
    }
    if (wasMoving || this.resting) {
      // 行军结束的最后一帧仍计时，避免短路径漏算时间。
      this.gameStore.advanceTime(safeDt * 0.25)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.root.removeFromParent()
    this.pathPreview.removeFromParent()
    this.pathLine.geometry.dispose()
    ;(this.pathLine.material as THREE.Material).dispose()
    this.marker.geometry.dispose()
  }

  private finishMovement(): void {
    this.moving = false
    this.pathIndex = 0
    this.updatePathPreview()
    if (this.targetTownId && Math.hypot(this.position.x - this.targetTownX, this.position.z - this.targetTownZ) < 4.2) {
      const townId = this.targetTownId
      this.targetTownId = undefined
      this.onEnterTown?.(townId)
    }
  }

  private clearPath(): void {
    this.pathPoints.length = 0
    this.pathIndex = 0
    this.targetTownId = undefined
    this.targetTownX = 0
    this.targetTownZ = 0
    this.moving = false
    this.updatePathPreview()
  }

  isWaiting(): boolean {
    return this.resting
  }

  private updatePathPreview(): void {
    if (!this.previewDirty && this.pathLine.visible === this.moving) {
      if (this.moving) {
        // 同一路段只移动首顶点和虚线距离，不重复分配几何缓冲。
        const positions = this.pathLine.geometry.getAttribute('position')
        const distances = this.pathLine.geometry.getAttribute('lineDistance')
        positions.setXYZ(0, this.position.x, this.position.y + 0.08, this.position.z)
        distances.setX(0, 0)
        let distance = 0
        for (let index = 1; index < positions.count; index++) {
          distance += Math.hypot(
            positions.getX(index) - positions.getX(index - 1),
            positions.getY(index) - positions.getY(index - 1),
            positions.getZ(index) - positions.getZ(index - 1),
          )
          distances.setX(index, distance)
        }
        positions.needsUpdate = true
        distances.needsUpdate = true
      }
      return
    }
    this.previewDirty = false
    if (!this.moving || this.pathPoints.length < 2) {
      this.pathLine.visible = false
      return
    }
    const vertices = new Float32Array((this.pathPoints.length - this.pathIndex + 1) * 3)
    let offset = 0
    vertices[offset++] = this.position.x
    vertices[offset++] = getWorldHeight(this.position.x, this.position.z) + 0.08
    vertices[offset++] = this.position.z
    for (let index = this.pathIndex; index < this.pathPoints.length; index += 1) {
      const point = this.pathPoints[index]!
      vertices[offset++] = point.x
      vertices[offset++] = getWorldHeight(point.x, point.z) + 0.08
      vertices[offset++] = point.z
    }
    this.pathLine.geometry.dispose()
    this.pathLine.geometry = new THREE.BufferGeometry()
    this.pathLine.geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
    this.pathLine.computeLineDistances()
    this.pathLine.visible = true
  }

  private syncVisualPosition(): void {
    this.root.position.set(this.position.x, this.position.y, this.position.z)
    this.token.rotation.y = Math.atan2(this.target.x - this.position.x, this.target.z - this.position.z)
  }

  private findNearestWalkable(worldX: number, worldZ: number): { x: number; z: number } {
    const bounds = this.chunkManager.getWorldBounds()
    const x = THREE.MathUtils.clamp(worldX, bounds.minX, bounds.maxX)
    const z = THREE.MathUtils.clamp(worldZ, bounds.minZ, bounds.maxZ)
    if (this.navGrid.isWalkable(x, z)) return { x, z }
    for (let radius = 2; radius <= 20; radius += 2) {
      for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 8) {
        const candidateX = THREE.MathUtils.clamp(x + Math.cos(angle) * radius, bounds.minX, bounds.maxX)
        const candidateZ = THREE.MathUtils.clamp(z + Math.sin(angle) * radius, bounds.minZ, bounds.maxZ)
        if (this.navGrid.isWalkable(candidateX, candidateZ)) return { x: candidateX, z: candidateZ }
      }
    }
    return { x: this.gameStore.playerMapPos.x, z: this.gameStore.playerMapPos.z }
  }
}
