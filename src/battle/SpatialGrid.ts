// 固定容量的二维网格通过整数链表索引存储单位，避免查询期间分配对象。
export class SpatialGrid {
  private readonly columns: number
  private readonly rows: number
  private readonly heads: Int32Array
  private readonly next: Int32Array
  private readonly cellForUnit: Int32Array
  private readonly touchedCells: Int32Array
  private readonly cellTouched: Uint8Array
  private touchedCount = 0
  private readonly positionX: Float64Array
  private readonly positionZ: Float64Array

  constructor(
    readonly cellSize = 4,
    readonly arenaHalfSize = 80,
    readonly maxUnits = 2048,
  ) {
    if (cellSize <= 0 || arenaHalfSize <= 0 || maxUnits <= 0) {
      throw new RangeError('网格尺寸、战场范围和单位容量必须大于零')
    }

    this.columns = Math.ceil(arenaHalfSize * 2 / cellSize) + 1
    this.rows = this.columns
    this.heads = new Int32Array(this.columns * this.rows)
    this.heads.fill(-1)
    this.next = new Int32Array(maxUnits)
    this.next.fill(-1)
    this.cellForUnit = new Int32Array(maxUnits)
    this.cellForUnit.fill(-1)
    this.touchedCells = new Int32Array(this.heads.length)
    this.cellTouched = new Uint8Array(this.heads.length)
    this.positionX = new Float64Array(maxUnits)
    this.positionZ = new Float64Array(maxUnits)
  }

  // 只清空访问过的网格，避免每帧重新填满整个场地数组。
  clear(): void {
    for (let index = 0; index < this.touchedCount; index++) {
      const cell = this.touchedCells[index]!
      this.heads[cell] = -1
      this.cellTouched[cell] = 0
    }
    this.cellForUnit.fill(-1)
    this.touchedCount = 0
  }

  // 在单位离开旧格时解除链表关联，再将它加入新格的表头。
  insert(index: number, x: number, z: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.maxUnits) {
      throw new RangeError('单位索引超出网格容量')
    }
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      this.remove(index)
      return
    }

    const cellX = Math.floor((x + this.arenaHalfSize) / this.cellSize)
    const cellZ = Math.floor((z + this.arenaHalfSize) / this.cellSize)
    if (cellX < 0 || cellX >= this.columns || cellZ < 0 || cellZ >= this.rows) {
      this.remove(index)
      return
    }
    this.positionX[index] = x
    this.positionZ[index] = z
    const cell = cellZ * this.columns + cellX
    const previousCell = this.cellForUnit[index]!
    if (previousCell === cell) return

    if (previousCell >= 0) {
      let current = this.heads[previousCell]!
      let previous = -1
      while (current >= 0) {
        if (current === index) {
          const nextUnit = this.next[current]!
          if (previous < 0) this.heads[previousCell] = nextUnit
          else this.next[previous] = nextUnit
          break
        }
        previous = current
        current = this.next[current]!
      }
    }

    if (!this.cellTouched[cell]) {
      this.cellTouched[cell] = 1
      this.touchedCells[this.touchedCount++] = cell
    }
    this.next[index] = this.heads[cell]!
    this.heads[cell] = index
    this.cellForUnit[index] = cell
  }

  // 解除单位与网格链表的关联，防止离场单位残留在上次所在格。
  remove(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.maxUnits) return
    const cell = this.cellForUnit[index]!
    if (cell < 0) return
    let current = this.heads[cell]!
    let previous = -1
    while (current >= 0) {
      const following = this.next[current]!
      if (current === index) {
        if (previous < 0) this.heads[cell] = following
        else this.next[previous] = following
        break
      }
      previous = current
      current = following
    }
    this.next[index] = -1
    this.cellForUnit[index] = -1
  }

  // 只检查圆形半径覆盖的平铺网格，并将精确命中的索引写入调用方缓冲区。
  queryRadius(x: number, z: number, radius: number, out: number[]): number {
    if (!Number.isFinite(x) || !Number.isFinite(z) || radius < 0 || !Number.isFinite(radius)) return 0

    const minX = Math.max(0, Math.floor((x - radius + this.arenaHalfSize) / this.cellSize))
    const maxX = Math.min(this.columns - 1, Math.floor((x + radius + this.arenaHalfSize) / this.cellSize))
    const minZ = Math.max(0, Math.floor((z - radius + this.arenaHalfSize) / this.cellSize))
    const maxZ = Math.min(this.rows - 1, Math.floor((z + radius + this.arenaHalfSize) / this.cellSize))
    if (minX > maxX || minZ > maxZ) return 0

    const radiusSquared = radius * radius
    let count = 0
    for (let cellZ = minZ; cellZ <= maxZ; cellZ++) {
      for (let cellX = minX; cellX <= maxX; cellX++) {
        let index = this.heads[cellZ * this.columns + cellX]!
        while (index >= 0) {
          const dx = this.positionX[index]! - x
          const dz = this.positionZ[index]! - z
          if (dx * dx + dz * dz <= radiusSquared) out[count++] = index
          index = this.next[index]!
        }
      }
    }
    return count
  }

}
