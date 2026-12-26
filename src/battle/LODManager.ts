import * as THREE from 'three'
import { modelRegistry, type ActorModelId, type AnimatedModelInstance, type ModelAnimationState } from '../assets/ModelRegistry'
import balanceData from '../config/balance.json'
import { createLod0Unit, type Lod0UnitRig } from '../engine/ProceduralModels'
import type { BalanceConfig, LodManagedUnit } from '../types/battle'
import type { QualityLevel } from '../types/game'
import { actorModelId, ActorLodBatches, unitSpeed } from './ActorLodBatches'
import { ActorEquipmentBatches } from './ActorEquipmentBatches'
import { LodHealthBars } from './LodHealthBars'

const balance = balanceData as BalanceConfig
const ANIMATED_BUDGET: Record<QualityLevel, number> = { high: 36, medium: 24, low: 12 }
const OUTLINE_BUDGET: Record<QualityLevel, number> = { high: 28, medium: 16, low: 8 }
interface ActorRecord {
  instance: AnimatedModelInstance
  modelId: ActorModelId
  state: ModelAnimationState
  deathElapsed: number
  lastAttackTime: number
}

// 旧逻辑 rig 只提供装备、马与战斗数据；人物始终使用同源 UV 动漫资产。
export class LODManager {
  private readonly rigs: Lod0UnitRig[]
  private readonly desiredLods: Int8Array
  private readonly actors = new Map<number, ActorRecord>()
  private readonly pendingActorLoads = new Map<number, { modelId: ActorModelId; revision: number }>()
  private readonly unavailableActorModels = new Set<ActorModelId>()
  private readonly parkedActors = new Map<ActorModelId, AnimatedModelInstance[]>()
  private readonly selectedActors = new Set<number>()
  private readonly activeActors = new Set<number>()
  private readonly outlinedActors = new Set<number>()
  private readonly outlineCandidateIndices: number[] = []
  private readonly candidateIndices: number[] = []
  private readonly priorities: Float64Array
  private readonly frustum = new THREE.Frustum()
  private readonly frustumMatrix = new THREE.Matrix4()
  private readonly sphere = new THREE.Sphere()
  private readonly cameraPosition = new THREE.Vector3()
  private readonly mountedSeat = new THREE.Vector3()
  private readonly sameSourceCrowd: ActorLodBatches
  private readonly equipment: ActorEquipmentBatches
  private readonly healthBars: LodHealthBars
  private readonly stats = {
    lod0: 0, lod1: 0, lod2: 0, culled: 0, animatedActors: 0, instancedActors: 0, actorBudget: 36,
    outlinedActors: 0, outlineBudget: 28, actorDrawBatches: 0, horseDrawBatches: 0,
  }
  private modelRegistryRevision = modelRegistry.revision
  private qualityCap: number | undefined
  private outlineEnabled = true
  private elapsed = 0
  private disposed = false

  constructor(private readonly scene: THREE.Scene, private readonly units: readonly LodManagedUnit[], private quality: QualityLevel = 'high') {
    this.desiredLods = new Int8Array(units.length)
    this.desiredLods.fill(-1)
    this.priorities = new Float64Array(units.length)
    this.rigs = units.map(unit => {
      const rig = unit.rig ?? createLod0Unit(unit, false)
      rig.root.visible = false
      rig.root.userData.externalVisual = true
      rig.root.removeFromParent()
      unit.rig = rig
      return rig
    })
    this.sameSourceCrowd = new ActorLodBatches(scene, units)
    this.equipment = new ActorEquipmentBatches(scene, units, this.rigs)
    this.healthBars = new LodHealthBars(scene, units)
  }

  update(camera: THREE.Camera, _focus: THREE.Vector3, deltaSeconds: number): void {
    if (this.disposed) return
    const dt = Math.max(0, Math.min(0.1, deltaSeconds))
    this.elapsed += dt
    if (this.modelRegistryRevision !== modelRegistry.revision) {
      this.modelRegistryRevision = modelRegistry.revision
      this.unavailableActorModels.clear()
      this.pendingActorLoads.clear()
      for (const actor of this.actors.values()) actor.instance.dispose()
      this.actors.clear()
      this.disposeParked()
    }
    camera.updateMatrixWorld()
    camera.getWorldPosition(this.cameraPosition)
    this.frustumMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(this.frustumMatrix)
    this.candidateIndices.length = 0
    this.selectedActors.clear()
    let culled = 0
    let farCount = 0
    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[index]!
      const replacement = unit.rig
      if (replacement && replacement !== this.rigs[index]) {
        this.rigs[index]!.root.removeFromParent()
        this.rigs[index] = replacement
      }
      const rig = this.rigs[index]!
      rig.root.visible = false
      rig.root.userData.externalVisual = true
      rig.root.removeFromParent()
      const dyingActor = this.actors.get(index)
      const dying = unit.hp <= 0 && !!dyingActor && dyingActor.deathElapsed < 1.35
      unit.inFrustum = (unit.hp > 0 || dying) && this.frustum.intersectsSphere(this.sphere.set(unit.position, unit.mounted ? 2.4 : 1.7))
      if (!unit.inFrustum) {
        this.desiredLods[index] = -1
        unit.lod = 2
        culled++
        continue
      }
      const distanceSquared = unit.position.distanceToSquared(this.cameraPosition)
      this.desiredLods[index] = distanceSquared <= balance.lod.lod1MaxDistance ** 2 ? 1 : 2
      if (this.desiredLods[index] === 2) farCount++
      // 主角与敌将优先，其余按照相机距离分配；保留少量滞后避免边界反复切换。
      const general = (unit as LodManagedUnit & { isGeneral?: boolean }).isGeneral === true
      const combat = unit as LodManagedUnit & { attackTime?: number; blocking?: boolean; targetId?: number | string | null }
      const engaged = (combat.attackTime ?? 0) > 0 || combat.blocking === true || combat.targetId != null
      const keepDeathVisible = dying ? -1e5 : 0
      this.priorities[index] = (unit.isHero ? -1e9 : general ? -1e6 : dying ? keepDeathVisible : unit.mounted ? -1e4 : engaged ? -5e3 : 0)
        + distanceSquared * (this.actors.has(index) ? 0.86 : 1)
      if ((unit.hp > 0 && distanceSquared <= balance.lod.lod0MaxDistance ** 2) || dying) this.candidateIndices.push(index)
      rig.root.position.copy(unit.position)
      rig.root.rotation.y = unit.facing
      unit.updateLod0?.(rig, dt)
      rig.root.updateMatrixWorld(true)
    }
    this.candidateIndices.sort((a, b) => this.priorities[a]! - this.priorities[b]!)
    const budget = Math.min(ANIMATED_BUDGET[this.quality], this.qualityCap ?? Number.POSITIVE_INFINITY)
    for (let i = 0; i < Math.min(budget, this.candidateIndices.length); i++) this.selectedActors.add(this.candidateIndices[i]!)
    this.reconcileActorPool()
    this.outlinedActors.clear()
    this.outlineCandidateIndices.length = 0
    const outlineBudget = this.outlineEnabled ? OUTLINE_BUDGET[this.quality] : 0
    if (outlineBudget > 0) {
      for (const index of this.actors.keys()) {
        if (this.selectedActors.has(index) && this.desiredLods[index] !== -1) this.outlineCandidateIndices.push(index)
      }
      // 主角保留清晰轮廓，其余按实际相机距离分配；不减少骨骼演员数量。
      this.outlineCandidateIndices.sort((a, b) => this.priorities[a]! - this.priorities[b]!)
      for (let i = 0; i < Math.min(outlineBudget, this.outlineCandidateIndices.length); i++) {
        this.outlinedActors.add(this.outlineCandidateIndices[i]!)
      }
    }
    this.equipment.prepareMounts(dt, this.desiredLods)
    this.activeActors.clear()
    for (const [index, actor] of this.actors) {
      const unit = this.units[index]!
      const state = this.animationState(unit, actor.instance)
      actor.instance.root.visible = this.selectedActors.has(index) && this.desiredLods[index] !== -1
      if (!actor.instance.root.visible) continue
      if (unit.hp <= 0) actor.deathElapsed += dt
      else actor.deathElapsed = 0
      this.activeActors.add(index)
      this.desiredLods[index] = 0
      unit.lod = 0
      actor.instance.root.position.copy(unit.position)
      actor.instance.root.rotation.set(0, unit.facing, 0)
      actor.instance.setEquipment(unit.weapon, unit.mounted)
      actor.instance.setHitFlash(unit.flashTime && unit.flashTime > 0 ? Math.min(1, unit.flashTime * 9) : 0)
      actor.instance.setOutlineEnabled(this.outlinedActors.has(index))
      const action = unit as LodManagedUnit & { attackTime?: number; attackDuration?: number }
      const attackTime = action.attackTime ?? 0
      const repeatAttack = state === 'Attack' && actor.state === state && attackTime > actor.lastAttackTime + 0.015
      if (actor.state !== state || repeatAttack) {
        // 轻击、重击和弓各自使用战斗系统计算的周期，完整播放同一条挥砍轨道。
        const attackDuration = action.attackDuration && action.attackDuration > 0 ? action.attackDuration : attackTime
        actor.instance.setState(state, 0.12, repeatAttack, state === 'Attack' ? attackDuration : undefined)
        actor.state = state
      }
      actor.lastAttackTime = attackTime
      actor.instance.update(dt)
      if (unit.mounted) {
        if (!this.equipment.getMountedSeat(index, this.mountedSeat)) this.mountedSeat.copy(unit.position).y += 1.70
        actor.instance.alignRiderToSeat(this.mountedSeat, this.equipment.getStirrups(index))
      }
    }
    for (let index = 0; index < this.units.length; index++) {
      if (this.desiredLods[index] !== -1 && !this.activeActors.has(index)) this.units[index]!.lod = this.desiredLods[index] === 2 ? 2 : 1
    }
    this.sameSourceCrowd.updateAnimated(this.actors, this.outlinedActors)
    const instanced = this.sameSourceCrowd.update(
      this.desiredLods,
      this.activeActors,
      this.elapsed,
      (index, target) => this.equipment.getMountedSeat(index, target),
    )
    this.equipment.update(this.desiredLods, this.actors)
    this.healthBars.update(camera)
    this.stats.lod0 = this.activeActors.size
    this.stats.lod1 = Math.max(0, instanced - farCount)
    this.stats.lod2 = Math.min(instanced, farCount)
    this.stats.culled = culled
    this.stats.animatedActors = this.activeActors.size
    this.stats.instancedActors = instanced
    this.stats.actorBudget = budget
    this.stats.outlinedActors = this.outlinedActors.size
    this.stats.outlineBudget = outlineBudget
    this.stats.actorDrawBatches = this.sameSourceCrowd.animatedDrawBatches
    this.stats.horseDrawBatches = this.equipment.horseDrawBatches
  }

  setQualityCap(cap: number): void {
    if (!Number.isFinite(cap)) return
    const requested = Math.max(0, Math.floor(cap))
    if (requested < ANIMATED_BUDGET[this.quality]) {
      console.warn(`LOD actor cap ${requested} cannot lower the explicit ${this.quality} skeleton budget (${ANIMATED_BUDGET[this.quality]}).`)
      return
    }
    this.qualityCap = requested
  }
  setQuality(quality: QualityLevel): void { this.quality = quality; this.qualityCap = undefined }
  setOutlineEnabled(enabled: boolean): void {
    this.outlineEnabled = enabled
    for (const [index, actor] of this.actors) actor.instance.setOutlineEnabled(enabled && this.outlinedActors.has(index))
    this.stats.outlinedActors = enabled ? this.outlinedActors.size : 0
  }
  getStats(): typeof this.stats { return this.stats }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const actor of this.actors.values()) actor.instance.dispose()
    this.actors.clear()
    this.disposeParked()
    this.pendingActorLoads.clear()
    this.sameSourceCrowd.dispose()
    this.equipment.dispose()
    this.healthBars.dispose()
    for (const rig of this.rigs) rig.root.removeFromParent()
    modelRegistry.clearCache()
  }

  private reconcileActorPool(): void {
    for (const [index, actor] of this.actors) {
      if (!this.selectedActors.has(index) || actor.modelId !== actorModelId(this.units[index]!)) {
        actor.instance.root.visible = false
        let pool = this.parkedActors.get(actor.modelId)
        if (!pool) { pool = []; this.parkedActors.set(actor.modelId, pool) }
        // 每种配色只留少量待复用实例；活动池仍严格受画质预算限制。
        if (pool.length < 3) pool.push(actor.instance)
        else actor.instance.dispose()
        this.actors.delete(index)
      }
    }
    for (const index of this.selectedActors) {
      if (this.actors.has(index)) continue
      const modelId = actorModelId(this.units[index]!)
      if (this.unavailableActorModels.has(modelId) || this.pendingActorLoads.has(index)) continue
      const cached = this.parkedActors.get(modelId)?.pop()
      if (cached) this.assignActor(index, modelId, cached)
      else void this.loadAnimatedActor(index, modelId)
    }
  }

  private async loadAnimatedActor(index: number, modelId: ActorModelId): Promise<void> {
    const revision = modelRegistry.revision
    const request = { modelId, revision }
    this.pendingActorLoads.set(index, request)
    const instance = await modelRegistry.loadAnimatedModel(modelId)
    if (this.pendingActorLoads.get(index) === request) this.pendingActorLoads.delete(index)
    if (!instance) { if (revision === modelRegistry.revision) this.unavailableActorModels.add(modelId); return }
    if (this.disposed || revision !== modelRegistry.revision || !this.selectedActors.has(index)
      || actorModelId(this.units[index]!) !== modelId || this.actors.has(index)) {
      instance.dispose()
      return
    }
    this.assignActor(index, modelId, instance)
  }

  private assignActor(index: number, modelId: ActorModelId, instance: AnimatedModelInstance): void {
    instance.root.userData.resetActorPose?.()
    instance.root.name = `VRM animated ${modelId} unit ${this.units[index]!.id}`
    instance.root.visible = false
    this.scene.add(instance.root)
    this.actors.set(index, { instance, state: 'Idle', modelId, deathElapsed: 0, lastAttackTime: 0 })
  }

  private animationState(unit: LodManagedUnit, instance: AnimatedModelInstance): ModelAnimationState {
    const action = unit as LodManagedUnit & { attackTime?: number; blocking?: boolean }
    if (unit.hp <= 0) return 'Death'
    if ((action.attackTime ?? 0) > 0) return 'Attack'
    if (action.blocking) return 'Block'
    const moving = unitSpeed(unit) > 0.55
    const mountedState = unit.mounted ? moving ? 'RideRun' : 'RideIdle' : moving ? 'Run' : 'Idle'
    return instance.hasAnimation(mountedState) ? mountedState : moving ? 'Run' : 'Idle'
  }

  private disposeParked(): void {
    for (const pool of this.parkedActors.values()) for (const instance of pool) instance.dispose()
    this.parkedActors.clear()
  }
}
