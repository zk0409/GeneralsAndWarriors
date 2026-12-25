import worldConfigJson from '../config/worldChunks.json'
import { getWorldHeight, isOnBridge, isRiver } from './ChunkManager'
import type { RoadNode, WorldBounds, WorldMapConfig } from '../types/overworld'

const defaultWorldConfig = worldConfigJson as WorldMapConfig

interface GridCache {
  width: number
  height: number
  walkable: Uint8Array
  cost: Float32Array
}

interface HeapEntry {
  index: number
  priority: number
}

function calculateBounds(config: WorldMapConfig): WorldBounds {
  return config.chunks.reduce(
    (bounds, chunk) => ({
      minX: Math.min(bounds.minX, chunk.cx * config.chunkSize),
      maxX: Math.max(bounds.maxX, (chunk.cx + 1) * config.chunkSize),
      minZ: Math.min(bounds.minZ, chunk.cz * config.chunkSize),
      maxZ: Math.max(bounds.maxZ, (chunk.cz + 1) * config.chunkSize),
    }),
    {
      minX: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      minZ: Number.POSITIVE_INFINITY,
      maxZ: Number.NEGATIVE_INFINITY,
    },
  )
}

function distanceToSegment(x: number, z: number, start: RoadNode, end: RoadNode): number {
  const dx = end.x - start.x
  const dz = end.z - start.z
  const lengthSquared = dx * dx + dz * dz
  if (lengthSquared === 0) return Math.hypot(x - start.x, z - start.z)
  const projection = Math.max(0, Math.min(1, ((x - start.x) * dx + (z - start.z) * dz) / lengthSquared))
  return Math.hypot(x - (start.x + projection * dx), z - (start.z + projection * dz))
}

function pushHeap(heap: HeapEntry[], entry: HeapEntry): void {
  heap.push(entry)
  let index = heap.length - 1
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2)
    if (heap[parent]!.priority <= entry.priority) break
    heap[index] = heap[parent]!
    index = parent
  }
  heap[index] = entry
}

function popHeap(heap: HeapEntry[]): HeapEntry | undefined {
  if (heap.length === 0) return undefined
  const result = heap[0]!
  const last = heap.pop()
  if (heap.length > 0 && last) {
    let index = 0
    while (true) {
      const left = index * 2 + 1
      const right = left + 1
      if (left >= heap.length) break
      let child = left
      if (right < heap.length && heap[right]!.priority < heap[left]!.priority) child = right
      if (heap[child]!.priority >= last.priority) break
      heap[index] = heap[child]!
      index = child
    }
    heap[index] = last
  }
  return result
}

export class NavGrid {
  private config: WorldMapConfig
  private bounds: WorldBounds
  private readonly gridCache = new Map<string, GridCache>()
  private readonly roadGraph = new Map<string, RoadNode>()

  constructor(config: WorldMapConfig = defaultWorldConfig) {
    this.config = config
    this.bounds = calculateBounds(config)
    this.rebuildRoadGraph()
  }

  setWorldConfig(config: WorldMapConfig): void {
    this.config = config
    this.bounds = calculateBounds(config)
    this.gridCache.clear()
    this.rebuildRoadGraph()
  }

  private rebuildRoadGraph(): void {
    this.roadGraph.clear()
    for (const node of this.config.roadNodes) this.roadGraph.set(node.id, node)
  }

  private configuredBridge(x: number, z: number): boolean {
    if (isOnBridge(x, z)) return true
    for (const segment of this.config.roadSegments ?? []) {
      if (!segment.bridge) continue
      const start = this.roadGraph.get(segment.from)
      const end = this.roadGraph.get(segment.to)
      if (start && end && distanceToSegment(x, z, start, end) <= 3.5) return true
    }
    return this.config.roadNodes.some((node) => node.bridge && Math.hypot(x - node.x, z - node.z) <= 7)
  }

  isOnRoad(x: number, z: number): boolean {
    if (this.config.roadNodes.some((node) => Math.hypot(x - node.x, z - node.z) <= 3)) return true
    return (this.config.roadSegments ?? []).some((segment) => {
      const start = this.roadGraph.get(segment.from)
      const end = this.roadGraph.get(segment.to)
      return !!start && !!end && distanceToSegment(x, z, start, end) <= 2.5
    })
  }

  // 行军文化加成与寻路读取同一份区块地貌。
  getTerrainAt(x: number, z: number): WorldMapConfig['chunks'][number]['biome'] | undefined {
    const cx = Math.floor(x / this.config.chunkSize)
    const cz = Math.floor(z / this.config.chunkSize)
    return this.config.chunks.find((chunk) => chunk.cx === cx && chunk.cz === cz)?.biome
  }

  isWalkable(x: number, z: number): boolean {
    if (x < this.bounds.minX || x > this.bounds.maxX || z < this.bounds.minZ || z > this.bounds.maxZ) return false
    const chunk = this.config.chunks.find((entry) => (
      x >= entry.cx * this.config.chunkSize
      && x <= (entry.cx + 1) * this.config.chunkSize
      && z >= entry.cz * this.config.chunkSize
      && z <= (entry.cz + 1) * this.config.chunkSize
    ))
    if (!chunk) return false
    if (isRiver(x, z) && !this.configuredBridge(x, z)) return false
    const height = getWorldHeight(x, z)
    const slope = Math.abs(getWorldHeight(x + 1, z) - getWorldHeight(x - 1, z))
      + Math.abs(getWorldHeight(x, z + 1) - getWorldHeight(x, z - 1))
    return height < (chunk.biome === 'highland' ? 6.7 : 7.1) && slope < 3.2
  }

  private chunkKey(cx: number, cz: number): string {
    return `${cx}:${cz}`
  }

  private getGrid(cx: number, cz: number): GridCache {
    const key = this.chunkKey(cx, cz)
    const cached = this.gridCache.get(key)
    if (cached) return cached
    const resolution = this.config.gridResolution
    const grid: GridCache = {
      width: resolution,
      height: resolution,
      walkable: new Uint8Array(resolution * resolution),
      cost: new Float32Array(resolution * resolution),
    }
    const size = this.config.chunkSize
    for (let row = 0; row < resolution; row += 1) {
      for (let column = 0; column < resolution; column += 1) {
        const x = cx * size + (column + 0.5) * size / resolution
        const z = cz * size + (row + 0.5) * size / resolution
        const index = row * resolution + column
        grid.walkable[index] = this.isWalkable(x, z) ? 1 : 0
        grid.cost[index] = this.isOnRoad(x, z) ? 0.35 : 1
      }
    }
    this.gridCache.set(key, grid)
    return grid
  }

  private nearestRoadNode(x: number, z: number): RoadNode | undefined {
    let nearest: RoadNode | undefined
    let nearestDistance = Number.POSITIVE_INFINITY
    for (const node of this.roadGraph.values()) {
      const distance = Math.hypot(x - node.x, z - node.z)
      if (distance < nearestDistance) {
        nearest = node
        nearestDistance = distance
      }
    }
    return nearest
  }

  private findRoadRoute(start: RoadNode | undefined, goal: RoadNode | undefined): RoadNode[] {
    if (!start || !goal) return []
    if (start.id === goal.id) return [start]
    const distances = new Map<string, number>([[start.id, 0]])
    const previous = new Map<string, string>()
    const queue: HeapEntry[] = []
    pushHeap(queue, { index: [...this.roadGraph.keys()].indexOf(start.id), priority: 0 })
    const ids = [...this.roadGraph.keys()]
    while (queue.length > 0) {
      const currentEntry = popHeap(queue)
      if (!currentEntry) break
      const currentId = ids[currentEntry.index]
      if (!currentId) continue
      if (currentId === goal.id) break
      const current = this.roadGraph.get(currentId)
      if (!current) continue
      for (const neighborId of current.neighbors) {
        const neighbor = this.roadGraph.get(neighborId)
        if (!neighbor) continue
        const edge = this.config.roadSegments?.find((segment) => (
          (segment.from === currentId && segment.to === neighborId)
          || (segment.from === neighborId && segment.to === currentId)
        ))
        const distance = Math.hypot(current.x - neighbor.x, current.z - neighbor.z) * (edge?.cost ?? 1)
        const nextDistance = (distances.get(currentId) ?? Number.POSITIVE_INFINITY) + distance
        if (nextDistance >= (distances.get(neighborId) ?? Number.POSITIVE_INFINITY)) continue
        distances.set(neighborId, nextDistance)
        previous.set(neighborId, currentId)
        pushHeap(queue, { index: ids.indexOf(neighborId), priority: nextDistance })
      }
    }
    if (!distances.has(goal.id)) return []
    const route: RoadNode[] = []
    let currentId: string | undefined = goal.id
    while (currentId) {
      const node = this.roadGraph.get(currentId)
      if (!node) break
      route.unshift(node)
      currentId = previous.get(currentId)
    }
    return route
  }

  private toCell(x: number, z: number): { column: number; row: number } {
    const cellSize = this.config.chunkSize / this.config.gridResolution
    return {
      column: Math.max(0, Math.min(
        Math.ceil((this.bounds.maxX - this.bounds.minX) / cellSize) - 1,
        Math.floor((x - this.bounds.minX) / cellSize),
      )),
      row: Math.max(0, Math.min(
        Math.ceil((this.bounds.maxZ - this.bounds.minZ) / cellSize) - 1,
        Math.floor((z - this.bounds.minZ) / cellSize),
      )),
    }
  }

  private cellToWorld(column: number, row: number): { x: number; z: number } {
    const cellSize = this.config.chunkSize / this.config.gridResolution
    return {
      x: this.bounds.minX + (column + 0.5) * cellSize,
      z: this.bounds.minZ + (row + 0.5) * cellSize,
    }
  }

  private isGlobalCellWalkable(column: number, row: number): boolean {
    // 全局格坐标直接映射到区块缓存，A* 邻居展开不再采样高度场。
    const resolution = this.config.gridResolution
    const cx = Math.floor(this.bounds.minX / this.config.chunkSize) + Math.floor(column / resolution)
    const cz = Math.floor(this.bounds.minZ / this.config.chunkSize) + Math.floor(row / resolution)
    const grid = this.getGrid(cx, cz)
    return grid.walkable[(row % resolution) * grid.width + column % resolution] === 1
  }

  private findLocalPath(start: { x: number; z: number }, goal: { x: number; z: number }): Array<{ x: number; z: number }> {
    const cellSize = this.config.chunkSize / this.config.gridResolution
    const width = Math.ceil((this.bounds.maxX - this.bounds.minX) / cellSize)
    const height = Math.ceil((this.bounds.maxZ - this.bounds.minZ) / cellSize)
    const startCell = this.toCell(start.x, start.z)
    const goalCell = this.toCell(goal.x, goal.z)
    const startIndex = startCell.row * width + startCell.column
    const goalIndex = goalCell.row * width + goalCell.column
    if (!this.isGlobalCellWalkable(startCell.column, startCell.row)
      || !this.isGlobalCellWalkable(goalCell.column, goalCell.row)) return []
    const open: HeapEntry[] = []
    const cameFrom = new Int32Array(width * height)
    cameFrom.fill(-1)
    const gScore = new Float32Array(width * height)
    gScore.fill(Number.POSITIVE_INFINITY)
    const closed = new Uint8Array(width * height)
    // 启发值使用最低官道代价，避免高估后错误提前关闭最优路径。
    const heuristic = (column: number, row: number): number => Math.hypot(goalCell.column - column, goalCell.row - row) * cellSize * 0.35
    gScore[startIndex] = 0
    pushHeap(open, { index: startIndex, priority: heuristic(startCell.column, startCell.row) })
    const directions = [
      [-1, -1], [0, -1], [1, -1],
      [-1, 0], [1, 0],
      [-1, 1], [0, 1], [1, 1],
    ]
    while (open.length > 0) {
      const entry = popHeap(open)
      if (!entry || closed[entry.index]) continue
      closed[entry.index] = 1
      if (entry.index === goalIndex) break
      const column = entry.index % width
      const row = Math.floor(entry.index / width)
      for (const [dx, dz] of directions) {
        const nextColumn = column + dx!
        const nextRow = row + dz!
        if (nextColumn < 0 || nextColumn >= width || nextRow < 0 || nextRow >= height) continue
        const nextIndex = nextRow * width + nextColumn
        if (closed[nextIndex] || !this.isGlobalCellWalkable(nextColumn, nextRow)) continue
        // 禁止斜穿不可走的拐角，复用同一份 walkable 缓存。
        if (dx !== 0 && dz !== 0 && (
          !this.isGlobalCellWalkable(nextColumn, row) || !this.isGlobalCellWalkable(column, nextRow)
        )) continue
        const resolution = this.config.gridResolution
        const cx = Math.floor(this.bounds.minX / this.config.chunkSize) + Math.floor(nextColumn / resolution)
        const cz = Math.floor(this.bounds.minZ / this.config.chunkSize) + Math.floor(nextRow / resolution)
        const localGrid = this.getGrid(cx, cz)
        const localColumn = nextColumn % resolution
        const localRow = nextRow % resolution
        const terrainCost = localGrid.cost[localRow * localGrid.width + localColumn] || 1
        const nextScore = gScore[entry.index]! + Math.hypot(dx!, dz!) * cellSize * terrainCost
        if (nextScore >= gScore[nextIndex]!) continue
        cameFrom[nextIndex] = entry.index
        gScore[nextIndex] = nextScore
        pushHeap(open, { index: nextIndex, priority: nextScore + heuristic(nextColumn, nextRow) })
      }
    }
    if (cameFrom[goalIndex] < 0 && goalIndex !== startIndex) return []
    const path: Array<{ x: number; z: number }> = []
    let currentIndex = goalIndex
    while (currentIndex >= 0) {
      path.unshift(this.cellToWorld(currentIndex % width, Math.floor(currentIndex / width)))
      if (currentIndex === startIndex) break
      currentIndex = cameFrom[currentIndex]!
    }
    path[0] = start
    path[path.length - 1] = goal
    return path
  }

  private hasLineOfSight(start: { x: number; z: number }, goal: { x: number; z: number }): boolean {
    const distance = Math.hypot(goal.x - start.x, goal.z - start.z)
    const samples = Math.ceil(distance / 1.25)
    for (let index = 1; index < samples; index += 1) {
      const ratio = index / samples
      const x = start.x + (goal.x - start.x) * ratio
      const z = start.z + (goal.z - start.z) * ratio
      if (!this.isWalkable(x, z)) return false
    }
    return true
  }

  private smoothPath(path: Array<{ x: number; z: number }>): Array<{ x: number; z: number }> {
    if (path.length <= 2) return path
    const result: Array<{ x: number; z: number }> = [path[0]!]
    let anchor = 0
    while (anchor < path.length - 1) {
      let furthest = anchor + 1
      for (let candidate = anchor + 2; candidate < path.length; candidate += 1) {
        if (this.hasLineOfSight(path[anchor]!, path[candidate]!)) furthest = candidate
        else break
      }
      result.push(path[furthest]!)
      anchor = furthest
    }
    return result
  }

  findPath(startX: number, startZ: number, goalX: number, goalZ: number): Array<{ x: number; z: number }> {
    if (!this.isWalkable(startX, startZ) || !this.isWalkable(goalX, goalZ)) return []
    // 近距离直达无需走最近的道路节点，避免领主追击时反复绕路。
    if (Math.hypot(goalX - startX, goalZ - startZ) < 48
      && this.hasLineOfSight({ x: startX, z: startZ }, { x: goalX, z: goalZ })) {
      return [{ x: startX, z: startZ }, { x: goalX, z: goalZ }]
    }
    // 先求官道路网路线，让宏观层参与路径规划；局部层再按 32×32 网格执行 A*。
    const macroRoute = this.findRoadRoute(
      this.nearestRoadNode(startX, startZ),
      this.nearestRoadNode(goalX, goalZ),
    )
    const routePoints = macroRoute.map((node) => ({ x: node.x, z: node.z }))
    const anchors = [{ x: startX, z: startZ }, ...routePoints, { x: goalX, z: goalZ }]
    const combined: Array<{ x: number; z: number }> = []
    for (let index = 0; index < anchors.length - 1; index += 1) {
      const segment = this.findLocalPath(anchors[index]!, anchors[index + 1]!)
      if (segment.length === 0) {
        const fallback = this.findLocalPath({ x: startX, z: startZ }, { x: goalX, z: goalZ })
        return fallback.length > 0 ? this.smoothPath(fallback) : []
      }
      if (combined.length > 0) segment.shift()
      combined.push(...segment)
    }
    return this.smoothPath(combined)
  }
}
