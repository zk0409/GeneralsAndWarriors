// Phase 5 的大地图政治辅助逻辑只处理数据，不依赖场景、状态管理或渲染对象。

export interface ArmyFollowerPosition {
  lordId: string
  targetX: number
  targetZ: number
  distanceToLeader: number
  arrived: boolean
}

export interface RebelSpawnPacket {
  rebelFactionId: string
  rebelFactionName: string
  rebelClanId: string
  rebelLordId: string
  rebelLordName: string
  garrison: Array<{ troopId: string; count: number; wounded: number }>
  fieldTroops: Array<{ troopId: string; count: number; wounded: number }>
}

type Point2D = { x: number; z: number }

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function nonNegativeInteger(value: unknown): number {
  return Math.max(0, Math.floor(finiteNumber(value, 0)))
}

function safePoint(value: Point2D): Point2D {
  return {
    x: finiteNumber(value.x, 0),
    z: finiteNumber(value.z, 0),
  }
}

function normalizeId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function distanceBetween(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

/**
 * 将领按固定的后方半圆分布，并在人数较多时增加第二圈，避免所有将领重叠在同一点。
 */
export function computeArmyFollowerTargets(
  leaderPos: { x: number; z: number },
  joinedLords: ReadonlyArray<{ id: string; x: number; z: number }>,
  followRadius?: number,
): ArmyFollowerPosition[] {
  const leader = safePoint(leaderPos)
  const arrivalRadius = Math.max(0, finiteNumber(followRadius, 9))
  const total = joinedLords.length
  if (total === 0) return []

  const result: ArmyFollowerPosition[] = []
  const ringCapacity = 6
  for (let index = 0; index < total; index += 1) {
    const lord = joinedLords[index]!
    const lordPosition = safePoint(lord)
    const ring = Math.floor(index / ringCapacity)
    const slotInRing = index % ringCapacity
    const slotsInRing = Math.min(ringCapacity, total - ring * ringCapacity)
    // 目标半径保持在约 3.2～4.5，第二圈只在队伍很长时启用。
    const formationRadius = Math.min(4.5, 3.2 + ring * 1.25)
    const spread = Math.PI / (slotsInRing + 1)
    const angle = Math.PI + (slotInRing - (slotsInRing - 1) / 2) * spread
    const targetX = leader.x + Math.cos(angle) * formationRadius
    const targetZ = leader.z + Math.sin(angle) * formationRadius
    const distanceToLeader = distanceBetween(lordPosition, leader)
    result.push({
      lordId: typeof lord.id === 'string' ? lord.id : '',
      targetX,
      targetZ,
      distanceToLeader,
      arrived: distanceToLeader <= arrivalRadius,
    })
  }
  return result
}

export function stepLordTowardTarget(
  pos: { x: number; z: number },
  target: { x: number; z: number },
  speed: number,
  dt: number,
): { x: number; z: number; moved: boolean } {
  const current = safePoint(pos)
  const destination = safePoint(target)
  const dx = destination.x - current.x
  const dz = destination.z - current.z
  const distance = Math.hypot(dx, dz)
  if (distance <= Number.EPSILON) {
    return { x: current.x, z: current.z, moved: false }
  }

  const step = Math.max(0, finiteNumber(speed, 0)) * Math.max(0, finiteNumber(dt, 0))
  if (step <= 0) return { x: current.x, z: current.z, moved: false }
  if (step >= distance) {
    return { x: destination.x, z: destination.z, moved: true }
  }
  const ratio = step / distance
  return {
    x: current.x + dx * ratio,
    z: current.z + dz * ratio,
    moved: true,
  }
}

export function collectArmyBattleReinforcements(
  leaderPos: { x: number; z: number },
  joinedLords: ReadonlyArray<{
    id: string
    name: string
    x: number
    z: number
    troops: ReadonlyArray<{ troopId: string; count: number; wounded?: number }>
  }>,
  joinRadius?: number,
): {
  participatingLordIds: string[]
  mergedTroops: Array<{ troopId: string; count: number; wounded: number }>
  totalAddedTroops: number
} {
  const leader = safePoint(leaderPos)
  const radius = Math.max(0, finiteNumber(joinRadius, 14))
  const radiusSquared = radius * radius
  const participatingLordIds: string[] = []
  const seenLordIds = new Set<string>()
  const merged = new Map<string, number>()

  for (const lord of joinedLords) {
    const lordId = normalizeId(lord.id)
    if (!lordId || seenLordIds.has(lordId)) continue
    const lordPosition = safePoint(lord)
    const dx = lordPosition.x - leader.x
    const dz = lordPosition.z - leader.z
    if (dx * dx + dz * dz > radiusSquared) continue

    seenLordIds.add(lordId)
    participatingLordIds.push(lordId)
    for (const troop of lord.troops) {
      const troopId = normalizeId(troop.troopId)
      const count = nonNegativeInteger(troop.count)
      if (!troopId || count <= 0) continue
      merged.set(troopId, (merged.get(troopId) ?? 0) + count)
    }
  }

  const mergedTroops = Array.from(merged, ([troopId, count]) => ({
    troopId,
    count,
    wounded: 0,
  }))
  return {
    participatingLordIds,
    mergedTroops,
    totalAddedTroops: mergedTroops.reduce((sum, stack) => sum + stack.count, 0),
  }
}

/**
 * 按权重分配整数数量，并使用最大余数法保证分配总和与目标完全一致。
 */
function allocateProportionally(total: number, weights: number[]): number[] {
  const amount = Math.max(0, Math.floor(total))
  const safeWeights = weights.map((weight) => Math.max(0, Math.floor(weight)))
  const weightSum = safeWeights.reduce((sum, weight) => sum + weight, 0)
  if (amount <= 0 || weightSum <= 0) return safeWeights.map(() => 0)

  const allocations = safeWeights.map((weight) => Math.floor(amount * weight / weightSum))
  let remaining = amount - allocations.reduce((sum, value) => sum + value, 0)
  const order = safeWeights
    .map((weight, index) => ({
      index,
      remainder: amount * weight / weightSum - allocations[index]!,
    }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index)
  for (const entry of order) {
    if (remaining <= 0) break
    if (allocations[entry.index]! >= safeWeights[entry.index]!) continue
    allocations[entry.index]! += 1
    remaining -= 1
  }
  return allocations
}

export function distributeArmyBattleCasualties(
  joinedLords: Array<{
    id: string
    troops: Array<{ troopId: string; count: number; wounded: number }>
  }>,
  participatingLordIds: readonly string[],
  casualtyRatio: number,
): Array<{ lordId: string; lost: number; wounded: number }> {
  const ratio = Math.min(1, Math.max(0, finiteNumber(casualtyRatio, 0)))
  const wantedIds = new Set(participatingLordIds.filter((id): id is string => typeof id === 'string'))
  const rows: Array<{
    lord: (typeof joinedLords)[number]
    lordId: string
    available: number
  }> = []
  const seenLordIds = new Set<string>()

  for (const lord of joinedLords) {
    const lordId = normalizeId(lord.id)
    if (!lordId || !wantedIds.has(lordId) || seenLordIds.has(lordId)) continue
    seenLordIds.add(lordId)
    rows.push({
      lord,
      lordId,
      available: lord.troops.reduce((sum, troop) => sum + nonNegativeInteger(troop.count), 0),
    })
  }

  const totalAvailable = rows.reduce((sum, row) => sum + row.available, 0)
  const totalLost = Math.min(totalAvailable, Math.round(totalAvailable * ratio))
  const lordLosses = allocateProportionally(totalLost, rows.map((row) => row.available))
  const lordWounded = allocateProportionally(Math.round(totalLost * 0.7), lordLosses)
  const result: Array<{ lordId: string; lost: number; wounded: number }> = []

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!
    const lost = lordLosses[index]!
    const wounded = lordWounded[index]!
    const stackCounts = row.lord.troops.map((troop) => nonNegativeInteger(troop.count))
    const stackLosses = allocateProportionally(lost, stackCounts)
    const stackWounded = allocateProportionally(wounded, stackLosses)
    for (let stackIndex = 0; stackIndex < row.lord.troops.length; stackIndex += 1) {
      const troop = row.lord.troops[stackIndex]!
      const loss = stackLosses[stackIndex]!
      const woundedInStack = stackWounded[stackIndex]!
      troop.count = Math.max(0, nonNegativeInteger(troop.count) - loss)
      troop.wounded = nonNegativeInteger(troop.wounded) + woundedInStack
    }
    result.push({ lordId: row.lordId, lost, wounded })
  }

  return result
}

const CULTURE_TROOPS: Record<string, { militia: string; infantry: string; ranged: string }> = {
  empire: { militia: 'empire_recruit', infantry: 'empire_infantry', ranged: 'empire_archer' },
  vlandia: { militia: 'vlandia_recruit', infantry: 'vlandia_footman', ranged: 'vlandia_crossbow_recruit' },
  sturgia: { militia: 'sturgia_recruit', infantry: 'sturgia_warrior', ranged: 'sturgia_hunter' },
  khuzait: { militia: 'khuzait_nomad', infantry: 'khuzait_tribal_warrior', ranged: 'khuzait_hunter' },
  aserai: { militia: 'aserai_tribesman', infantry: 'aserai_recruit', ranged: 'aserai_hunter' },
  battania: { militia: 'battania_volunteer', infantry: 'battania_clansman', ranged: 'battania_woodrunner' },
}

function createSpawnStack(troopId: string, count: number): { troopId: string; count: number; wounded: number } | null {
  const safeCount = nonNegativeInteger(count)
  return safeCount > 0 ? { troopId, count: safeCount, wounded: 0 } : null
}

function safeSlug(value: string, fallback: string): string {
  const slug = value.trim().replace(/\s+/g, '_').replace(/^_+|_+$/g, '')
  return slug || fallback
}

export function createRebelSpawnPacket(
  townId: string,
  townName: string,
  cultureId: string,
  day: number,
  militiaCount: number,
): RebelSpawnPacket {
  const safeTownId = safeSlug(typeof townId === 'string' ? townId : '', 'town')
  const safeTownName = typeof townName === 'string' && townName.length > 0 ? townName : safeTownId
  const safeCultureId = typeof cultureId === 'string' && CULTURE_TROOPS[cultureId] ? cultureId : 'empire'
  const safeDay = nonNegativeInteger(day)
  const totalMilitia = nonNegativeInteger(militiaCount)
  const troops = CULTURE_TROOPS[safeCultureId]!
  const garrisonCount = Math.ceil(totalMilitia * 0.6)
  const fieldCount = totalMilitia - garrisonCount
  const fieldInfantry = Math.ceil(fieldCount * 0.7)
  const fieldRanged = fieldCount - fieldInfantry
  const garrison = [createSpawnStack(troops.militia, garrisonCount)].filter(
    (stack): stack is { troopId: string; count: number; wounded: number } => stack !== null,
  )
  const fieldTroops = [
    createSpawnStack(troops.infantry, fieldInfantry),
    createSpawnStack(troops.ranged, fieldRanged),
  ].filter((stack): stack is { troopId: string; count: number; wounded: number } => stack !== null)

  return {
    // 阵营和氏族固定到城镇，领主带日期后缀以区分不同叛乱波次。
    rebelFactionId: `rebel_${safeTownId}`,
    rebelFactionName: `${safeTownName} Rebels`,
    rebelClanId: `rebel_clan_${safeTownId}`,
    rebelLordId: `rebel_lord_${safeTownId}_${safeDay}`,
    rebelLordName: `${safeTownName} Rebel Leader`,
    garrison,
    fieldTroops,
  }
}
