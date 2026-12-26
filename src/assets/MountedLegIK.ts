import * as THREE from 'three'

export interface StirrupTargets {
  left: THREE.Object3D
  right: THREE.Object3D
}

// The three authored VRM rigs share +Z forward, but the ankle pivots sit at
// different heights. The tread meets the ball of the foot, not the ankle.
export class MountedLegIK {
  private readonly hip = new THREE.Vector3()
  private readonly knee = new THREE.Vector3()
  private readonly ankle = new THREE.Vector3()
  private readonly axis = new THREE.Vector3()
  private readonly pole = new THREE.Vector3()
  private readonly target = new THREE.Vector3()
  private readonly kneeGoal = new THREE.Vector3()
  private readonly from = new THREE.Vector3()
  private readonly to = new THREE.Vector3()
  private readonly turn = new THREE.Quaternion()
  private readonly parent = new THREE.Quaternion()
  private readonly world = new THREE.Quaternion()
  private readonly mixed = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()]
  private applied = false

  constructor(
    private readonly thigh: THREE.Bone,
    private readonly shin: THREE.Bone,
    private readonly foot: THREE.Bone,
    private readonly side: 1 | -1,
    private readonly soleOffset: THREE.Vector3,
  ) {}

  static create(root: THREE.Object3D, side: 'L' | 'R'): MountedLegIK | undefined {
    const thigh = root.getObjectByName(`J_Bip_${side}_UpperLeg`)
    const shin = root.getObjectByName(`J_Bip_${side}_LowerLeg`)
    const foot = root.getObjectByName(`J_Bip_${side}_Foot`)
    if (!(thigh instanceof THREE.Bone && shin instanceof THREE.Bone && foot instanceof THREE.Bone)) return
    const soleOffset = new THREE.Vector3(0, -.12, .07)
    root.traverse(object => {
      if (!(object instanceof THREE.SkinnedMesh) || /outline|face/i.test(object.name)) return
      const footIndex = object.skeleton.bones.indexOf(foot)
      if (footIndex < 0) return
      const inverse = object.skeleton.boneInverses[footIndex]
      if (!inverse) return
      const bindAnkle = new THREE.Vector3().setFromMatrixPosition(inverse.clone().invert())
      const { position, skinIndex, skinWeight } = object.geometry.attributes
      if (!position || !skinIndex || !skinWeight) return
      const points: THREE.Vector3[] = []
      for (let vertex = 0; vertex < position.count; vertex++) {
        let weight = 0
        for (let channel = 0; channel < 4; channel++) {
          const bone = object.skeleton.bones[skinIndex.getComponent(vertex, channel)]
          if (bone === foot || bone?.parent === foot) weight += skinWeight.getComponent(vertex, channel)
        }
        if (weight < .25) continue
        points.push(new THREE.Vector3().fromBufferAttribute(position, vertex)
          .applyMatrix4(object.bindMatrix).sub(bindAnkle))
      }
      if (!points.length) return
      const bottom = Math.min(...points.map(point => point.y))
      const sole = points.filter(point => point.y < bottom + .015)
      const back = Math.min(...sole.map(point => point.z))
      const front = Math.max(...sole.map(point => point.z))
      soleOffset.set(0, bottom, (back + front) / 2)
    })
    return new MountedLegIK(thigh, shin, foot, side === 'L' ? 1 : -1, soleOffset)
  }

  restore(): void {
    if (!this.applied) return
    this.thigh.quaternion.copy(this.mixed[0]!)
    this.shin.quaternion.copy(this.mixed[1]!)
    this.foot.quaternion.copy(this.mixed[2]!)
    this.applied = false
  }

  private aim(bone: THREE.Bone, start: THREE.Vector3, current: THREE.Vector3, goal: THREE.Vector3): void {
    this.from.subVectors(current, start).normalize()
    this.to.subVectors(goal, start).normalize()
    this.turn.setFromUnitVectors(this.from, this.to)
    bone.getWorldQuaternion(this.world)
    bone.parent!.getWorldQuaternion(this.parent).invert()
    bone.quaternion.copy(this.parent).multiply(this.turn).multiply(this.world)
    bone.updateWorldMatrix(false, true)
  }

  solve(tread: THREE.Object3D, facing: THREE.Quaternion): void {
    this.mixed[0]!.copy(this.thigh.quaternion)
    this.mixed[1]!.copy(this.shin.quaternion)
    this.mixed[2]!.copy(this.foot.quaternion)
    this.applied = true
    this.thigh.getWorldPosition(this.hip)
    this.shin.getWorldPosition(this.knee)
    this.foot.getWorldPosition(this.ankle)
    const upper = this.hip.distanceTo(this.knee)
    const lower = this.knee.distanceTo(this.ankle)
    tread.getWorldPosition(this.target)
    this.target.sub(this.from.copy(this.soleOffset).applyQuaternion(facing))
    this.axis.subVectors(this.target, this.hip)
    const length = THREE.MathUtils.clamp(this.axis.length(), Math.abs(upper - lower) + 1e-5, upper + lower - 1e-5)
    this.axis.normalize()
    // Keep the knees to either side of the barrel even during a torso twist.
    this.pole.set(this.side * 0.66, 0, 1).applyQuaternion(facing)
    this.pole.addScaledVector(this.axis, -this.pole.dot(this.axis)).normalize()
    const along = (upper * upper + length * length - lower * lower) / (2 * length)
    this.kneeGoal.copy(this.hip).addScaledVector(this.axis, along)
      .addScaledVector(this.pole, Math.sqrt(Math.max(0, upper * upper - along * along)))
    this.aim(this.thigh, this.hip, this.knee, this.kneeGoal)
    this.shin.getWorldPosition(this.knee)
    this.foot.getWorldPosition(this.ankle)
    this.aim(this.shin, this.knee, this.ankle, this.target)
    this.foot.parent!.getWorldQuaternion(this.parent).invert()
    this.foot.quaternion.copy(this.parent).multiply(facing)
    this.foot.updateWorldMatrix(false, true)
  }
}
