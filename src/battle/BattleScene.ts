import * as THREE from 'three'
import { disposeAll, getBiomePalette, getProceduralGroundTexture, getProceduralStoneWallTexture, getToonMaterial, setOutlinesVisible } from '../engine/ToonMaterialFactory'
import { createLod0Unit, createPineTreeGeometry, createRockGeometry, disposeProceduralGeometries, type Lod0UnitRig, type UnitVisualSpec } from '../engine/ProceduralModels'
import { boxGeometry, cachedGeometry, composeGeometry, coneGeometry, cylinderGeometry, type GeometryPart } from '../engine/ProceduralGeometry'
import type { RendererManager } from '../engine/RendererManager'
import type { QualityLevel } from '../types/game'
import type { BattleLaunchConfig, BattleOutcome } from './CombatEngine'
import { CombatEngine, createSkirmish50v50Config, createTournamentConfig } from './CombatEngine'
import { ARENA_RADIUS, battleRoster, troopById } from './CombatConfig'
import { BattleCamera } from './BattleCamera'
import { BattleVFX } from './BattleVFX'
import { LODManager } from './LODManager'
import type { AttackDirection, BattleGroupId, CombatUnit, FireOrder, FormationOrder, MoveOrder, OrderPosition, WeaponSlotIndex } from './CombatTypes'
import kingdoms from '../config/factions.json'

export class BattleScene {
  readonly scene = new THREE.Scene()
  readonly camera: BattleCamera
  readonly vfx: BattleVFX
  readonly combat: CombatEngine
  lod: LODManager
  private readonly world = new THREE.Group()
  private readonly arena = new THREE.Group()
  private readonly hideout = new THREE.Group()
  private readonly daySky = new THREE.Group()
  private readonly ambient = new THREE.HemisphereLight('#F5EFE2', '#355748', 2.25)
  private readonly fireLights: THREE.PointLight[] = []
  private flagCloth?: THREE.PlaneGeometry
  private readonly siegeGroup = new THREE.Group()
  private gate?: THREE.Mesh
  private ram?: THREE.Mesh
  private readonly keyLight = new THREE.DirectionalLight('#FFE0A3', 3)
  private readonly sceneGeometries: THREE.BufferGeometry[] = []
  private readonly sceneMaterials: THREE.Material[] = []
  private outlineEnabled: boolean
  private quality: QualityLevel = 'high'
  private frameTime = 0
  private heroDownObserved = false
  private disposed = false

  constructor(
    private readonly manager: RendererManager,
    width: number,
    height: number,
    outlineEnabled: boolean,
    particleDensity: number,
    initialBattleConfig: BattleLaunchConfig = createSkirmish50v50Config(),
  ) {
    this.outlineEnabled = outlineEnabled
    this.scene.background = new THREE.Color('#C3B39C')
    this.scene.fog = new THREE.FogExp2('#C3B39C', 0.0052)
    this.camera = new BattleCamera(width / Math.max(1, height))
    this.buildSkyDome()
    this.scene.add(this.world, this.arena, this.hideout, this.daySky, this.ambient)
    // 单个主光源仅投射近景刚体阴影，静态地面只接收阴影。
    this.keyLight.position.set(-34, 65, 26)
    this.keyLight.shadow.mapSize.set(1024, 1024)
    Object.assign(this.keyLight.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 150 })
    this.keyLight.shadow.camera.updateProjectionMatrix()
    this.keyLight.shadow.normalBias = 0.025
    this.scene.add(this.keyLight, this.keyLight.target)
    this.buildGround()
    this.buildDecorations()
    this.world.add(this.siegeGroup)
    this.vfx = new BattleVFX(particleDensity)
    this.scene.add(this.vfx.root)
    this.combat = new CombatEngine(this.vfx, this.camera)
    this.startBattle(initialBattleConfig)
    this.lod = new LODManager(this.scene, this.combat.units, this.quality)
    this.setQuality(this.quality)
    this.lod.setOutlineEnabled(outlineEnabled)
    this.camera.update(1, this.heroPosition, this.mounted)
    this.lod.update(this.camera.camera, this.heroPosition, 1 / 60)
    this.hudState.killFeed = this.combat.killFeed
  }

  // 顶点渐变天穹与远山共用固定批次，补足战场纵深而不增加单位绘制开销。
  private buildSkyDome(night = false): void {
    const skyGeometry = new THREE.SphereGeometry(230, 32, 20)
    const positions = skyGeometry.getAttribute('position')
    const colors = new Float32Array(positions.count * 3)
    const horizon = new THREE.Color(night ? '#425C80' : '#EDC893')
    const middle = new THREE.Color(night ? '#172949' : '#A7BAC2')
    const zenith = new THREE.Color(night ? '#050C22' : '#354F70')
    const color = new THREE.Color()
    for (let index = 0; index < positions.count; index++) {
      const elevation = THREE.MathUtils.clamp((positions.getY(index) / 230 + 0.12) / 1.12, 0, 1)
      color.copy(horizon).lerp(middle, THREE.MathUtils.smoothstep(elevation, 0.02, 0.32))
      color.lerp(zenith, THREE.MathUtils.smoothstep(elevation, 0.30, 1))
      colors[index * 3] = color.r
      colors[index * 3 + 1] = color.g
      colors[index * 3 + 2] = color.b
    }
    skyGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    const skyMaterial = new THREE.MeshBasicMaterial({
      side: THREE.BackSide,
      vertexColors: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
    const sky = new THREE.Mesh(skyGeometry, skyMaterial)
    sky.name = 'Battle layered sky'
    sky.renderOrder = -2
    const skyGroup = night ? this.hideout : this.daySky
    skyGroup.add(sky)
    this.sceneGeometries.push(skyGeometry)
    this.sceneMaterials.push(skyMaterial)

    const ridgeGeometry = new THREE.ConeGeometry(12, 36, 5)
    const ridge = new THREE.InstancedMesh(ridgeGeometry, getToonMaterial(0xffffff), 28)
    ridge.name = 'Distant mountain ridge'
    ridge.frustumCulled = false
    for (let index = 0; index < 28; index++) {
      const angle = index / 28 * Math.PI * 2
      const radius = 136 + (index % 3) * 8
      const height = 0.55 + (index % 5) * 0.13
      transformDecoration.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
      transformDecoration.rotation.set(0, -angle, 0)
      transformDecoration.scale.set(0.85 + (index % 4) * 0.18, height, 0.85 + (index % 4) * 0.18)
      transformDecoration.updateMatrix()
      ridge.setMatrixAt(index, transformDecoration.matrix)
      ridge.setColorAt(index, new THREE.Color(index % 2 ? '#526D68' : '#3D5B6B'))
    }
    const landscape = night ? this.hideout : this.world
    landscape.add(ridge)
    this.sceneGeometries.push(ridgeGeometry)
  }

  // 草地、石路和栅栏共享现有卡通材质，不再引入第二套模型工厂。
  private buildGround(): void {
    const palette = getBiomePalette('plains')
    const soil = getProceduralGroundTexture()
    soil.repeat.set(24, 24)
    const groundGeometry = new THREE.PlaneGeometry(160, 160)
    this.sceneGeometries.push(groundGeometry)
    const ground = new THREE.Mesh(groundGeometry, getToonMaterial(palette.grass, { map: soil }))
    ground.receiveShadow = true
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.08
    this.world.add(ground)
    const roadGeometry = new THREE.PlaneGeometry(11, 138)
    this.sceneGeometries.push(roadGeometry)
    const road = new THREE.Mesh(roadGeometry, getToonMaterial(palette.land, { map: soil }))
    road.receiveShadow = true
    road.rotation.x = -Math.PI / 2
    road.position.set(0, -0.055, -1)
    this.world.add(road)
    const stoneGeometry = new THREE.CircleGeometry(1, 5)
    this.sceneGeometries.push(stoneGeometry)
    const stones = new THREE.InstancedMesh(stoneGeometry, getToonMaterial(0xffffff), 40)
    stones.frustumCulled = false
    for (let index = 0; index < 40; index++) {
      const radius = 0.13 + (index % 4) * 0.035
      transformDecoration.position.set((index % 5 - 2) * 1.1 + (index % 2) * 0.3, -0.025, -19 + Math.floor(index / 5) * 8.6)
      transformDecoration.rotation.set(-Math.PI / 2, 0, 0)
      transformDecoration.scale.setScalar(radius)
      transformDecoration.updateMatrix()
      stones.setMatrixAt(index, transformDecoration.matrix)
      stones.setColorAt(index, new THREE.Color(index % 3 ? '#C9B28B' : '#AD9777'))
    }
    this.world.add(stones)

    const postGeometry = new THREE.BoxGeometry(0.16, 1.35, 0.16)
    const railGeometry = new THREE.BoxGeometry(2.1, 0.16, 0.16)
    postGeometry.clearGroups()
    railGeometry.clearGroups()
    this.sceneGeometries.push(postGeometry, railGeometry)
    const posts = new THREE.InstancedMesh(postGeometry, getToonMaterial('#79563B'), 76 * 5)
    const rails = new THREE.InstancedMesh(railGeometry, getToonMaterial('#79563B'), 76 * 2)
    posts.frustumCulled = false
    rails.frustumCulled = false
    let postIndex = 0
    let railIndex = 0
    const localPosts = [-0.95, -0.38, 0.19, 0.76, 1]
    for (let index = 0; index < 76; index++) {
      const side = Math.floor(index / 19)
      const offset = (index % 19) * 8 - 72
      const baseX = side === 0 ? -80 : side === 1 ? 80 : offset
      const baseZ = side === 2 ? -80 : side === 3 ? 80 : offset
      const rotation = side < 2 ? Math.PI / 2 : 0
      const cosine = Math.cos(rotation)
      const sine = Math.sin(rotation)
      for (const localX of localPosts) {
        const scaledX = localX * 3.8
        transformDecoration.position.set(baseX + scaledX * cosine, 0.67, baseZ - scaledX * sine)
        transformDecoration.rotation.set(0, rotation, 0)
        transformDecoration.scale.set(1, 1, 1)
        transformDecoration.updateMatrix()
        posts.setMatrixAt(postIndex++, transformDecoration.matrix)
      }
      for (const y of [0.32, 0.82]) {
        transformDecoration.position.set(baseX, y, baseZ)
        transformDecoration.rotation.set(0, rotation, 0)
        transformDecoration.scale.set(3.8, 1, 1)
        transformDecoration.updateMatrix()
        rails.setMatrixAt(railIndex++, transformDecoration.matrix)
      }
    }
    this.world.add(posts, rails)
  }

  private buildDecorations(): void {
    for (const [geometry, color, count, seed, minX, maxX, minZ, maxZ, scale] of [
      [createPineTreeGeometry(), '#38675B', 112, 137, -94, 94, -94, 94, 3.6],
      [createRockGeometry(), '#64786C', 60, 911, -94, 94, -94, 94, 3],
    ] as const) {
      const mesh = new THREE.InstancedMesh(geometry, getToonMaterial(color), count)
      mesh.frustumCulled = false
      // 种子化线性生成让同类装饰保持稳定的散布形态。
      let state = seed
      const sample = (): number => {
        state = (state * 9301 + 49297) % 233280
        return state / 233280
      }
      for (let index = 0; index < count; index++) {
        let x = minX + sample() * (maxX - minX)
        let z = minZ + sample() * (maxZ - minZ)
        if (Math.abs(x) < 85 && Math.abs(z) < 85) { x = x < 0 ? -88 - sample() * 5 : 88 + sample() * 5; z = (sample() - 0.5) * 190 }
        transformDecoration.position.set(x, 0, z)
        transformDecoration.rotation.set(0, sample() * Math.PI * 2, 0)
        const size = scale * (0.7 + sample() * 0.75)
        transformDecoration.scale.set(size, size, size)
        transformDecoration.updateMatrix()
        mesh.setMatrixAt(index, transformDecoration.matrix)
      }
      this.world.add(mesh)
    }
  }

  // 月夜山林仅在首次潜入时建立，重复参战复用同一组静态实例。
  private buildHideout(): void {
    this.hideout.name = '月夜山林匪巢'
    this.buildSkyDome(true)
    const moonGeo = new THREE.SphereGeometry(6, 16, 10)
    const moonMat = new THREE.MeshBasicMaterial({ color: '#E2F1FF', fog: false, toneMapped: false })
    const moon = new THREE.Mesh(moonGeo, moonMat)
    moon.position.set(-42, 34, -146)
    const soil = new THREE.CircleGeometry(120, 48).rotateX(-Math.PI / 2)
    const ground = new THREE.Mesh(soil, getToonMaterial('#88765D', { map: getProceduralGroundTexture() }))
    ground.position.y = -0.05
    this.hideout.add(ground, moon)
    this.sceneGeometries.push(soil, moonGeo)
    this.sceneMaterials.push(moonMat)

    // 三层松林和山岩环绕空地，主路留作小队潜入的视线通道。
    const pines = new THREE.InstancedMesh(createPineTreeGeometry(), getToonMaterial('#35665A'), 150)
    const rocks = new THREE.InstancedMesh(createRockGeometry(), getToonMaterial('#566479'), 48)
    const matrix = new THREE.Matrix4()
    for (const mesh of [pines, rocks]) {
      for (let i = 0; i < mesh.count; i++) {
        const angle = i * 2.39996
        const radius = (mesh === pines ? 27 : 35) + 5 * (i % 4) + Math.sin(3 * i)
        const size = (mesh === pines ? 3.8 : 11) * (1 + 0.32 * Math.cos(i))
        matrix.makeScale(size, size * (mesh === pines ? 1.3 : 2), size)
        mesh.setMatrixAt(i, matrix.setPosition(Math.cos(angle) * radius, 0, Math.sin(angle) * radius))
      }
    }
    this.hideout.add(pines, rocks)

    // 帐篷的布面、入口和支杆合批；尖桩与横梁组成可沿营地边缘重复的栅段。
    const wood = new THREE.Color('#72472A')
    const colored = getToonMaterial(0xffffff, { vertexColors: true })
    const tents = new THREE.InstancedMesh(composeGeometry('hideout:tent', [
      { geometry: coneGeometry(2.55, 3.7, 8), position: new THREE.Vector3(0, 1.8, 0), color: new THREE.Color('#E4B681') },
      { geometry: coneGeometry(1.05, 2.3, 4), position: new THREE.Vector3(0, 1.08, 1.6), color: new THREE.Color('#392431') },
      { geometry: cylinderGeometry(0.055, 0.085, 4.1, 5), position: new THREE.Vector3(0, 2, 0), color: wood },
    ]), colored, 8)
    const stakes: GeometryPart[] = [{ geometry: boxGeometry(4.25, 0.21, 0.18), position: new THREE.Vector3(0, 0.78, 0.2), color: wood }]
    for (let i = 0; i < 7; i++) {
      const x = (i - 3) * 0.6
      stakes.push(
        { geometry: cylinderGeometry(0.2, 0.23, 1.8, 6), position: new THREE.Vector3(x, 0.9, 0), color: wood },
        { geometry: coneGeometry(0.2, 0.42, 6), position: new THREE.Vector3(x, 2, 0), color: new THREE.Color('#B58254') },
      )
    }
    const fence = new THREE.InstancedMesh(composeGeometry('hideout:palisade', stakes), colored, 22)
    for (let i = 0; i < 8; i++) {
      const side = i % 2 ? 1 : -1
      tents.setMatrixAt(i, matrix.makeRotationY(-side * 1.2).setPosition(side * 13, 0, 4 - Math.floor(i / 2) * 6.5))
    }
    for (let i = 0; i < fence.count; i++) {
      const side = i % 2 ? 1 : -1
      const row = Math.floor(i / 2)
      fence.setMatrixAt(i, row < 7 ? matrix.makeRotationY(side * Math.PI / 2).setPosition(17 * side, 0, 7 - row * 4.2)
        : matrix.identity().setPosition((row - 6.5) * 4.2 * side, 0, -20))
    }
    this.hideout.add(tents, fence)

    // 多处火盆共用三批：盆架、明火和地面光晕，仅两处近景火光参与人物照明。
    const sites = [[-5, 4], [5, -7], [-7, -11], [8, 5], [0, -17]] as const
    const braziers = new THREE.InstancedMesh(composeGeometry('hideout:brazier', [
      { geometry: cylinderGeometry(0.13, 0.33, 0.65, 6), position: new THREE.Vector3(0, 0.325, 0) },
      { geometry: cylinderGeometry(0.55, 0.28, 0.32, 8), position: new THREE.Vector3(0, 0.76, 0) },
    ]), getToonMaterial('#5A4037'), sites.length)
    const flameMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
    const flames = new THREE.InstancedMesh(composeGeometry('hideout:fire', [
      { geometry: coneGeometry(0.46, 1.1, 6), position: new THREE.Vector3(0, 1.4, 0), color: new THREE.Color('#FF7724') },
      { geometry: coneGeometry(0.34, 0.73, 5), position: new THREE.Vector3(0.11, 1.23, 0.14), color: new THREE.Color('#FFE393') },
    ]), flameMat, sites.length)
    const haloGeo = new THREE.CircleGeometry(4, 24).rotateX(-Math.PI / 2)
    const glow = new Float32Array(haloGeo.getAttribute('position').count * 3)
    glow.set([1, 0.27, 0.045])
    haloGeo.setAttribute('color', new THREE.BufferAttribute(glow, 3))
    const haloMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.58, depthWrite: false, blending: THREE.AdditiveBlending })
    const halos = new THREE.InstancedMesh(haloGeo, haloMat, sites.length)
    sites.forEach(([x, z], i) => {
      matrix.makeTranslation(x, 0, z)
      for (const mesh of [braziers, flames, halos]) mesh.setMatrixAt(i, matrix)
      if (i >= 2) return
      const light = new THREE.PointLight('#FF8C35', 35, 10, 2)
      light.position.set(x, 1.65, z)
      this.fireLights.push(light)
      this.hideout.add(light)
    })
    this.sceneGeometries.push(haloGeo)
    this.sceneMaterials.push(flameMat, haloMat)
    this.hideout.add(braziers, flames, halos)
  }

  // 竞技场只在首次入场时创建。沙地、石廊、护栏、旗帜和观众各提交一批。
  private buildArena(): void {
    this.arena.name = '卡拉迪亚竞技场'
    const segments = 30
    const sandGeo = new THREE.CircleGeometry(33, 60).rotateX(-Math.PI / 2)
    const sand = new THREE.InstancedMesh(sandGeo, getToonMaterial('#F3CC84', { map: getProceduralGroundTexture() }), 1)
    sand.receiveShadow = true
    sand.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, -0.035, 0))
    const sandstone = new THREE.Color('#CE975A'), trim = new THREE.Color('#F2CF92')
    // 每段台阶向外抬高，贯通拱券与两侧石柱合为一个带顶点色的模块。
    const parts: GeometryPart[] = []
    for (let row = 0; row < 6; row++) {
      const h = 1.5 + row * 0.67
      parts.push({ geometry: boxGeometry(5.6 + row * 0.18, h, 1.1), position: new THREE.Vector3(0, h / 2 - 0.1, row * 0.95), color: row % 2 ? sandstone : trim })
    }
    const arch = cachedGeometry('arena:arch', () => {
      const shape = new THREE.Shape()
      shape.moveTo(-3.33, 0)
      shape.lineTo(-2.32, 0)
      shape.absarc(0, 0, 2.32, Math.PI, 0, true)
      shape.lineTo(3.33, 0)
      shape.lineTo(3.33, 2.95)
      shape.lineTo(-3.33, 2.95)
      shape.closePath()
      return new THREE.ExtrudeGeometry(shape, { bevelEnabled: false, depth: 1.1, curveSegments: 8 })
    })
    parts.push(
      { geometry: arch, position: new THREE.Vector3(0, 7.55, 4.25), color: sandstone },
      { geometry: boxGeometry(6.75, 0.42, 1.65), position: new THREE.Vector3(0, 10.6, 4.8), color: trim },
      { geometry: boxGeometry(0.55, 0.78, 1.36), position: new THREE.Vector3(0, 10, 4.8), color: trim },
      { geometry: cylinderGeometry(0.62, 0.78, 3.1, 10), position: new THREE.Vector3(-3.2, 6.05, 4.6), color: sandstone },
      { geometry: boxGeometry(1.62, 0.4, 1.7), position: new THREE.Vector3(-3.2, 7.38, 4.6), color: trim },
    )
    const stands = new THREE.InstancedMesh(composeGeometry('arena:stands', parts), getToonMaterial(0xffffff, { vertexColors: true }), segments)
    const rails = new THREE.InstancedMesh(composeGeometry('arena:wood', [
      { geometry: boxGeometry(5.25, 0.16, 0.16), position: new THREE.Vector3(0, 0.46, 0) },
      { geometry: boxGeometry(5.25, 0.16, 0.16), position: new THREE.Vector3(0, 1.04, 0) },
      { geometry: boxGeometry(0.2, 1.45, 0.2), position: new THREE.Vector3(-2.58, 0.65, 0) },
      { geometry: boxGeometry(0.2, 1.45, 0.2), position: new THREE.Vector3(0, 0.65, 0) },
      { geometry: cylinderGeometry(0.058, 0.1, 4.6, 6), position: new THREE.Vector3(0, 11.9, 5.85) },
    ]), getToonMaterial('#71472D'), segments)
    // 布面从旗杆向右延伸，所有实例共享一份动态顶点缓冲。
    this.flagCloth = new THREE.PlaneGeometry(3.25, 1.8, 12, 2).translate(1.625, 0, 0)
    const flags = new THREE.InstancedMesh(this.flagCloth, getToonMaterial(0xffffff, { side: THREE.DoubleSide }), segments)
    const crowd = new THREE.InstancedMesh(composeGeometry('arena:crowd', [
      { geometry: cylinderGeometry(0.26, 0.18, 0.68, 6), color: new THREE.Color(0xffffff) },
      { geometry: cylinderGeometry(0.16, 0.18, 0.33, 6), position: new THREE.Vector3(0, 0.48, 0), color: new THREE.Color('#F9CC95') },
    ]), getToonMaterial(0xffffff, { vertexColors: true }), segments * 15)
    const colors = kingdoms.map(kingdom => new THREE.Color(kingdom.primaryColor))
    const matrix = new THREE.Matrix4()
    for (let i = 0; i < segments; i++) {
      const angle = i * Math.PI * 2 / segments
      const sin = Math.sin(angle), cos = Math.cos(angle)
      matrix.makeRotationY(angle)
      stands.setMatrixAt(i, matrix.setPosition(sin * 26, 0, cos * 26))
      rails.setMatrixAt(i, matrix.setPosition(sin * 24.9, 0, cos * 24.9))
      flags.setMatrixAt(i, matrix.setPosition(sin * 30.75, 13.1, cos * 30.75))
      flags.setColorAt(i, colors[i % colors.length]!)
      for (let j = 0; j < 15; j++) {
        const row = Math.floor(j / 5)
        const x = j % 5 - 2 + 0.14 * Math.sin(i + j)
        const r = 26.95 + row * 0.95
        crowd.setMatrixAt(i * 15 + j, matrix.setPosition(r * sin + x * cos, 2.45 + row * 0.67, r * cos - x * sin))
        crowd.setColorAt(i * 15 + j, colors[(i + j * 5) % colors.length]!)
      }
    }
    this.sceneGeometries.push(sandGeo, this.flagCloth)
    this.arena.add(sand, stands, rails, flags, crowd)
  }

  // 攻城与守城共用三批实例化城垣与门楼，中央留出宽阔瓮城通道供骑步兵冲杀。
  private syncSiegeFortifications(battleType: BattleLaunchConfig['battleType']): void {
    this.siegeGroup.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose()
      if (object instanceof THREE.Mesh && object !== this.gate && object !== this.ram) object.geometry.dispose()
    })
    this.siegeGroup.clear()
    this.gate = this.ram = undefined
    if (battleType !== 'siege_attack' && battleType !== 'siege_defense') return

    const wallGeo = new THREE.BoxGeometry(5.6, 3.6, 2.4)
    const merlonGeo = new THREE.BoxGeometry(1.4, 0.85, 0.7)
    const roofGeo = new THREE.ConeGeometry(4.2, 2.4, 4)
    wallGeo.clearGroups()
    merlonGeo.clearGroups()
    const wallSegments = 24
    const stone = getProceduralStoneWallTexture()
    stone.repeat.set(2, 2)
    const walls = new THREE.InstancedMesh(wallGeo, getToonMaterial('#A7A29B', { map: stone }), wallSegments + 2)
    const merlons = new THREE.InstancedMesh(merlonGeo, getToonMaterial('#8E8C86', { map: stone }), wallSegments * 2)
    walls.receiveShadow = merlons.receiveShadow = true
    const roofs = new THREE.InstancedMesh(roofGeo, getToonMaterial(battleType === 'siege_defense' ? '#8B352D' : '#3E4652'), 2)
    walls.frustumCulled = false
    merlons.frustumCulled = false
    roofs.frustumCulled = false

    let wallIdx = 0
    let merlonIdx = 0
    for (const side of [-1, 1] as const) {
      for (let seg = 0; seg < 12; seg++) {
        const x = side * (11.5 + seg * 5.6)
        transformDecoration.position.set(x, 1.8, 0)
        transformDecoration.rotation.set(0, 0, 0)
        transformDecoration.scale.set(1, 1, 1)
        transformDecoration.updateMatrix()
        walls.setMatrixAt(wallIdx++, transformDecoration.matrix)
        for (const offset of [-1.4, 1.4]) {
          transformDecoration.position.set(x + offset, 4.0, side > 0 ? -0.8 : -0.8)
          transformDecoration.updateMatrix()
          merlons.setMatrixAt(merlonIdx++, transformDecoration.matrix)
        }
      }
      const towerX = side * 9.6
      transformDecoration.position.set(towerX, 2.6, 0)
      transformDecoration.rotation.set(0, 0, 0)
      transformDecoration.scale.set(0.72, 1.45, 1.45)
      transformDecoration.updateMatrix()
      walls.setMatrixAt(wallIdx++, transformDecoration.matrix)

      transformDecoration.position.set(towerX, 6.3, 0)
      transformDecoration.rotation.set(0, Math.PI / 4, 0)
      transformDecoration.scale.set(1, 1, 1)
      transformDecoration.updateMatrix()
      roofs.setMatrixAt(side < 0 ? 0 : 1, transformDecoration.matrix)
    }
    walls.instanceMatrix.needsUpdate = true
    merlons.instanceMatrix.needsUpdate = true
    roofs.instanceMatrix.needsUpdate = true
    this.siegeGroup.add(walls, merlons, roofs)
    // 门板和冲车各合成单网格，破门后同时让出通道，缓存几何由场景统一销毁。
    const wood = new THREE.Color('#865734'), steel = new THREE.Color('#697279')
    const material = getToonMaterial(0xffffff, { vertexColors: true })
    const panels: GeometryPart[] = []
    for (const side of [-1, 1]) {
      panels.push({ geometry: boxGeometry(8, 4.2, 0.44), position: new THREE.Vector3(side * 4.05, 2.1, 0), color: wood })
      for (const y of [0.65, 3.5]) panels.push({ geometry: boxGeometry(8, 0.24, 0.52), position: new THREE.Vector3(side * 4.05, y, 0), color: steel })
    }
    this.gate = new THREE.Mesh(composeGeometry('siege:gate', panels), material)
    this.ram = new THREE.Mesh(composeGeometry('siege:ram', [
      { geometry: cylinderGeometry(0.24, 0.24, 3.6, 8), position: new THREE.Vector3(0, 1.25, 0), rotation: new THREE.Euler(Math.PI / 2, 0, 0), color: wood },
      { geometry: boxGeometry(0.6, 0.6, 0.55), position: new THREE.Vector3(0, 1.25, -1.6), color: steel },
      { geometry: boxGeometry(1.4, 0.85, 1.8), position: new THREE.Vector3(0, 0.62, 0), color: wood },
    ]), material)
    this.ram.rotation.y = battleType === 'siege_defense' ? Math.PI : 0
    this.ram.position.set(-3, 0, battleType === 'siege_defense' ? -2.75 : 2.75)
    this.siegeGroup.add(this.gate, this.ram)
  }

  // 初次建立百人模型槽位，后续启动只重置战斗数据与单位位置。
  startBattle(config: BattleLaunchConfig = createSkirmish50v50Config()): void {
    if (this.lod) this.lod.dispose()
    // 按轮次重建演武名册，忽略战役后备兵和主角生命值。
    const tournament = config.battleType === 'tournament'
    if (tournament) config = createTournamentConfig(config.tournamentRound, config.tournamentLoadout)
    const hideout = config.battleType === 'hideout'
    this.world.visible = !tournament && !hideout
    this.daySky.visible = !hideout
    this.hideout.visible = hideout
    this.arena.visible = tournament
    if (hideout && !this.hideout.children.length) this.buildHideout()
    // 每次切场恢复日夜光照，月夜使用无阴影冷光，为篝火与多武器预留批次。
    const fogColor = hideout ? '#243956' : '#C3B39C'
    this.scene.background = new THREE.Color(fogColor)
    this.scene.fog = new THREE.FogExp2(fogColor, hideout ? 0.024 : 0.0052)
    this.ambient.color.set(hideout ? '#97B8EB' : '#F5EFE2')
    this.ambient.groundColor.set(hideout ? '#30354D' : '#355748')
    this.ambient.intensity = hideout ? 1.3 : 2.25
    this.keyLight.color.set(hideout ? '#A1C9FF' : '#FFE0A3')
    this.keyLight.intensity = hideout ? 1.55 : 3
    this.keyLight.castShadow = !hideout && this.quality !== 'low'
    if (tournament && !this.flagCloth) this.buildArena()
    this.syncSiegeFortifications(config.battleType)
    const isDefense = config.battleType === 'siege_defense'
    const isSiege = config.battleType === 'siege_attack' || isDefense
    const computeSpawnZ = (enemy: boolean, heroSlot: boolean, rosterIndex: number, row: number): number => {
      if (isDefense) {
        if (heroSlot) return 4.5
        return enemy ? (rosterIndex === 0 ? -15 : -17 - row * 1.8) : 6.5 + row * 1.8
      }
      if (isSiege) {
        if (heroSlot) return 15
        return enemy ? (rosterIndex === 0 ? -5.5 : -7.5 - row * 1.8) : 17 + row * 1.8
      }
      return heroSlot ? 12 : enemy && rosterIndex === 0 ? -8 : enemy ? -4 - row * 1.8 : 12 + row * 1.8
    }
    const { playerTroops, companions, allySlots: playerSlots, enemies, enemySlots } = battleRoster(config)
    const requiredSlots = playerSlots + enemySlots
    // 小规模战斗按实际人数建立槽位，切换到演武时再重建为 50v50。
    if (this.combat.units.length !== requiredSlots) {
      for (const unit of this.combat.units) unit.rig.root.removeFromParent()
      this.combat.units.length = 0
      this.hudState.unitPositions.length = 0
    }
    // 相同人数切换兵种或轮次时只替换外观不匹配的骨架。
    for (let index = 0; index < requiredSlots; index++) {
      const enemy = index >= playerSlots
      const rosterIndex = enemy ? index - playerSlots : index
      const heroSlot = index === 0
      const companion = companions[index - 1]
      const troopId = heroSlot ? tournament ? enemies[0]! : 'heavy_cav'
        : (enemy ? enemies[rosterIndex] : companion?.troopId ?? playerTroops[rosterIndex - 1 - companions.length]) ?? 'militia'
      const troop = troopById.get(troopId) ?? troopById.get('militia')!
      const profile = heroSlot ? config.heroProfile : companion
      const row = Math.floor(rosterIndex / 10)
      let x = heroSlot ? 0 : (rosterIndex % 10 - 4.5) * (isSiege ? 1.45 : 1.7)
      let z = computeSpawnZ(enemy, heroSlot, rosterIndex, row)
      if (hideout) {
        // 守卫分驻前哨和营地深处，突击队从林间入口列队。
        z = enemy ? 1.5 - Math.floor(rosterIndex / 4) * 4.5 % 18 : heroSlot ? 16 : 18 + row
        if (enemy) x = (rosterIndex % 4 - 1.5) * 4 + Math.floor(rosterIndex / 16) * 0.95
      }
      if (companion) {
        x = (index % 2 ? -1 : 1) * (1.9 + Math.floor((index - 1) / 2) % 4 * 1.8)
        z = (hideout ? 16 : computeSpawnZ(false, true, 0, 0)) + Math.floor((index - 1) / 8) * 1.8
      } else if (!enemy && !heroSlot && !hideout && companions.length) z += 1.8
      if (tournament) {
        // 首轮四角朝内，组队赛并肩对阵，决赛沿中轴线起步。
        const freeForAll = config.tournamentRound === 1
        x = freeForAll ? Math.sin(index * Math.PI / 2) * 10 : config.tournamentRound === 2 ? (rosterIndex - 0.5) * 5 : 0
        z = freeForAll ? Math.cos(index * Math.PI / 2) * 10 : enemy ? -8 : 8
      }
      const weapon = profile?.weapon ?? troop.weapon
      const mounted = !hideout && (companion?.mounted ?? profile?.hasHorse ?? troop.mounted)
      const hasShield = heroSlot ? weapon === 'dao' : troop.hasShield
      const accentColor = enemy ? '#71809A' : profile?.accentColor
      const unit = this.combat.units[index]
      if (unit && unit.faction === (enemy ? 'enemy' : 'player') && unit.troopId === troop.id
        && unit.rig.root.userData.training === tournament
        && unit.tier === troop.tier && unit.mounted === mounted && unit.accentColor === accentColor
        && Boolean(unit.rig.horse) === (mounted || troop.squadType === 'cavalry')) {
        unit.spawn.set(x, 0, z)
        continue
      }
      const spec: UnitVisualSpec = {
        faction: enemy ? 'enemy' : 'player', squadType: troop.squadType, weapon, hasShield, mounted,
        isHero: heroSlot, training: tournament, tier: troop.tier, ...(accentColor ? { accentColor } : {}),
      }
      const rig = createLod0Unit(spec, this.outlineEnabled)
      if (unit) {
        unit.rig.root.removeFromParent()
        unit.rig = rig
        unit.position = rig.root.position
        unit.spawn.set(x, 0, z)
      } else this.combat.addUnit(rig, spec, x, z, troop.id)
    }
    for (const unit of this.combat.units) {
      unit.updateLod0 ??= (rig, deltaSeconds) => this.animateUnit(unit, rig, deltaSeconds)
    }
    this.combat.startBattle(config)
    if (hideout) {
      this.camera.yaw = 0
      this.combat.announce('月夜潜入 · 清剿匪巢')
    }
    if (tournament) {
      this.camera.yaw = 0
      for (const unit of this.combat.units) unit.facing = Math.atan2(-unit.position.x, -unit.position.z)
      this.combat.announce(config.tournamentRound === 1 ? '首轮 · 四人混战' : config.tournamentRound === 2 ? '次轮 · 双人对抗' : '决赛 · 一对一')
    }
    if (config.battleType === 'siege_attack') this.combat.announce('攻城破门 · 夺取据点')
    else if (config.battleType === 'siege_defense') this.combat.announce('据城死守 · 击退来犯敌军')
    this.frameTime = 0
    this.combat.timeScale = 1
    this.heroDownObserved = false
    this.camera.setOverview(false)
    this.hudState.unitPositions.length = this.combat.units.length
    for (let index = 0; index < this.combat.units.length; index++) {
      const unit = this.combat.units[index]!
      const snapshot = this.hudState.unitPositions[index] ?? (this.hudState.unitPositions[index] = { x: 0, z: 0, team: unit.team, hp: unit.hp })
      snapshot.x = unit.position.x
      snapshot.z = unit.position.z
      snapshot.team = unit.team
      snapshot.hp = unit.hp
    }
    this.hudState.killFeed = this.combat.killFeed
    if (this.lod) {
      this.camera.update(1, this.heroPosition, this.mounted)
      this.lod = new LODManager(this.scene, this.combat.units, this.quality)
      this.lod.setOutlineEnabled(this.outlineEnabled)
      this.lod.update(this.camera.camera, this.heroPosition, 1 / 60)
    }
  }

  startSkirmish50v50(): void { this.startBattle(createSkirmish50v50Config()) }
  // HUD 可直接发送方向、槽位和兵组命令，无需持有战斗内核内部对象。
  selectWeaponSlot(index: WeaponSlotIndex): void { this.combat.selectWeaponSlot(index) }
  couchLance(): void { this.combat.couchLance() }
  setAttackDirection(dir: AttackDirection): void { this.combat.setAttackDirection(dir) }
  setBlockDirection(dir: AttackDirection): void { this.combat.setBlockDirection(dir) }
  issueGroupMoveOrder(id: BattleGroupId, order: MoveOrder, target?: OrderPosition): void { this.combat.issueGroupMoveOrder(id, order, target) }
  setGroupHoldPosition(id: BattleGroupId, x: number, z: number, facing: number): void { this.combat.setGroupHoldPosition(id, x, z, facing) }
  issueGroupFormationOrder(id: BattleGroupId, formation: FormationOrder): void { this.combat.issueGroupFormationOrder(id, formation) }
  issueGroupFireOrder(id: BattleGroupId, order: FireOrder): void { this.combat.issueGroupFireOrder(id, order) }
  getTacticalGroupsSnapshot() { return this.combat.getTacticalGroupsSnapshot() }
  retreatBattle(): BattleOutcome { return this.combat.retreatBattle() }
  runCrowdStressTest(): void { this.combat.gatherAllUnitsAroundHero(12) }
  setTimeScale(scale: 1 | 3): void { this.combat.timeScale = scale }
  simulateToResult(): BattleOutcome { return this.combat.simulateRemainingBattle() }
  setQuality(quality: QualityLevel): void {
    this.quality = quality
    this.manager.setShadowQuality(quality)
    this.keyLight.castShadow = !this.hideout.visible && quality !== 'low'
    this.lod.setQuality(quality)
  }

  get heroPosition(): THREE.Vector3 { return this.combat.hero.position }
  get mounted(): boolean { return this.combat.hero.mounted }
  get isAiming(): boolean { return this.combat.aiming }
  get lockScreen(): Readonly<{ x: number; y: number; visible: boolean }> { return this.combat.lockScreen }
  get announcement(): string { return this.combat.announcement }
  get announcementTime(): number { return this.combat.announcementTime }

  fillHeroRage(): void { this.combat.hero.rage = 100; this.combat.announce('战意已满 · 按战意技出击') }
  respawnTrainingEnemies(): void { this.combat.respawnTrainingEnemies() }
  getHudSnapshot() { return this.combat.hero }

  setOutlineEnabled(value: boolean): void {
    this.outlineEnabled = value
    for (const unit of this.combat.units) setOutlinesVisible(unit.rig.root, value)
    this.lod?.setOutlineEnabled(value)
  }

  setParticleDensity(value: number): void { this.vfx.setParticleDensity(value) }

  getBattleHudState(): {
    playerAlive: number
    enemyAlive: number
    playerReinforcements: number
    enemyReinforcements: number
    playerMorale: number
    enemyMorale: number
    killFeed: readonly import('../types/battle').BattleKillFeedItem[]
    heroStreak: number
    heroDown: boolean
    battleEnded: boolean
    result: BattleOutcome | null
    unitPositions: readonly { x: number; z: number; team: 'ally' | 'enemy'; hp: number }[]
  } {
    const state = this.hudState
    state.playerAlive = this.combat.playerAlive
    state.enemyAlive = this.combat.enemyAlive
    state.playerReinforcements = this.combat.playerReinforcements
    state.enemyReinforcements = this.combat.enemyReinforcements
    state.playerMorale = this.combat.playerMorale
    state.enemyMorale = this.combat.enemyMorale
    state.killFeed = this.combat.killFeed
    state.heroStreak = this.combat.heroStreak
    state.heroDown = this.combat.heroDown
    state.battleEnded = this.combat.battleEnded
    state.result = this.combat.result
    return state
  }

  private readonly hudState: {
    playerAlive: number
    enemyAlive: number
    playerReinforcements: number
    enemyReinforcements: number
    playerMorale: number
    enemyMorale: number
    killFeed: readonly import('../types/battle').BattleKillFeedItem[]
    heroStreak: number
    heroDown: boolean
    battleEnded: boolean
    result: BattleOutcome | null
    unitPositions: { x: number; z: number; team: 'ally' | 'enemy'; hp: number }[]
  } = {
    playerAlive: 50,
    enemyAlive: 50,
    playerReinforcements: 0,
    enemyReinforcements: 0,
    playerMorale: 100,
    enemyMorale: 100,
    killFeed: [],
    heroStreak: 0,
    heroDown: false,
    battleEnded: false,
    result: null,
    unitPositions: [],
  }

  update(dt: number, input: Parameters<CombatEngine['update']>[1], width: number, height: number): void {
    if (this.camera.isOverview) this.camera.panOverview(-input.lookX * 0.14, input.lookY * 0.14)
    this.combat.update(dt, input, width, height)
    if (this.gate && this.ram) {
      this.gate.visible = this.ram.visible = this.combat.gateHp > 0
      const side = this.combat.battleType === 'siege_defense' ? -1 : 1
      this.ram.position.z = side * (2.36 + 0.35 * Math.sin(this.combat.time * Math.PI / 0.8))
    }
    if (this.combat.heroDown && !this.heroDownObserved) this.camera.setOverview(true)
    this.heroDownObserved = this.combat.heroDown
    this.camera.update(dt, this.heroPosition, this.mounted)
    if (this.hideout.visible) {
      // 只更新灯光强度，静态营地矩阵不逐帧上传。
      for (const fire of this.fireLights) fire.intensity = 35 + Math.sin(this.frameTime * 10 + fire.position.x) * 3
    }
    if (this.arena.visible && this.flagCloth) {
      // 跟随镜头贴近栏杆时从上方俯看，避免石墙遮挡主角。
      const camera = this.camera.camera
      const r = Math.hypot(camera.position.x, camera.position.z)
      if (!this.camera.isOverview && r > ARENA_RADIUS + 0.5) {
        const ratio = (ARENA_RADIUS + 0.5) / r
        camera.position.x *= ratio
        camera.position.z *= ratio
        camera.lookAt(this.camera.getLookTarget())
      }
      const vertices = this.flagCloth.getAttribute('position')
      for (let i = 0; i < vertices.count; i++) {
        const x = vertices.getX(i)
        vertices.setZ(i, x * 0.105 * Math.sin(x * 2.8 - this.frameTime * 5 + vertices.getY(i) * 0.6))
      }
      vertices.needsUpdate = true
      this.flagCloth.computeVertexNormals()
    }
    // 阴影相机随英雄移动，近景保持固定阴影分辨率。
    this.keyLight.target.position.copy(this.heroPosition)
    this.keyLight.position.set(this.heroPosition.x - 34, 65, this.heroPosition.z + 26)
    this.frameTime += dt
    this.lod.update(this.camera.camera, this.camera.isOverview ? this.camera.getLookTarget() : this.heroPosition, dt)
    const lodStats = this.lod.getStats()
    this.manager.stats.lod0 = lodStats.lod0
    this.manager.stats.lod1 = lodStats.lod1
    this.manager.stats.lod2 = lodStats.lod2
    this.manager.stats.culled = lodStats.culled
    this.manager.stats.activeChunks = 1
    this.vfx.update(dt, this.camera.camera, width, height, this.combat.units)
    const positions = this.hudState.unitPositions
    for (let index = 0; index < positions.length; index++) {
      const unit = this.combat.units[index]!
      const snapshot = positions[index]!
      snapshot.x = unit.position.x
      snapshot.z = unit.position.z
      snapshot.team = unit.team
      snapshot.hp = unit.hp
    }
  }

  // 仅动画当前帧由 LOD 选中的近景单位。
  private animateUnit(unit: CombatUnit, rig: Lod0UnitRig, dt: number): void {
    const speed = Math.min(1, Math.hypot(unit.velocity.x, unit.velocity.z) / 4)
    const gait = unit.gait * (unit.mounted ? 0.9 : 1.6)
    const attack = unit.attackTime > 0 ? THREE.MathUtils.clamp(1 - unit.attackTime / Math.max(0.01, unit.attackDuration), 0, 1) : 0
    const phase = Math.sin(attack * Math.PI)
    const windup = phase * (1 - THREE.MathUtils.smoothstep(attack, 0.24, 0.52))
    const strike = phase * THREE.MathUtils.smoothstep(attack, 0.24, 0.56)
    // 横斩从两侧反向转腰，上劈抬臂过顶，突刺前送右肩。
    const melee = unit.attackKind !== 'shot' && unit.weapon !== 'bow'
    const side = unit.attackDir === 'left' ? 1 : unit.attackDir === 'right' ? -1 : 0
    const slash = melee ? side * (strike - windup) * (unit.attackKind === 'heavy' ? 1.35 : 1) : 0
    const overhead = melee && unit.attackDir === 'up' ? 1 : 0
    const thrust = melee && unit.attackDir === 'down' ? strike : 0
    const couch = unit.couchedLance ? 1 : 0
    const recoil = Math.min(1, Math.max(unit.stagger * 3, unit.flashTime * 10))
    const stagger = Math.sin(this.frameTime * 39 + unit.id) * recoil
    const guard = unit.blocking ? 1 : 0
    const highGuard = unit.blockDir === 'up' ? guard : unit.blockDir === 'down' ? -guard : 0
    const sideGuard = unit.blockDir === 'left' ? guard : unit.blockDir === 'right' ? -guard : 0
    const parry = unit.hasShield ? 0 : guard
    const crossbow = unit.weaponSubType === 'crossbow'
    const throwing = unit.weaponSubType === 'throwing'
    const draw = unit.weapon === 'bow' && !throwing ? (unit.isHero && this.combat.aiming ? 1 : phase) : 0
    // 斩击先蓄力再转体；枪刺前送右肩，受击时反向后仰。
    rig.bodyPivot.rotation.x = THREE.MathUtils.damp(rig.bodyPivot.rotation.x, -recoil * 0.29 + speed * 0.10 + couch * 0.24 + overhead * (strike * 0.36 - windup * 0.3) + strike * 0.15 - highGuard * 0.12, 14, dt)
    rig.bodyPivot.rotation.y = THREE.MathUtils.damp(rig.bodyPivot.rotation.y, slash * 0.82 - thrust * 0.42 + draw * 0.35 + sideGuard * 0.48, 15, dt)
    rig.bodyPivot.rotation.z = THREE.MathUtils.damp(rig.bodyPivot.rotation.z, stagger * 0.14 - slash * 0.13, 14, dt)
    rig.leftLeg.rotation.x = Math.sin(gait) * speed * (unit.mounted ? 0.22 : 0.78)
    rig.rightLeg.rotation.x = Math.sin(gait + Math.PI) * speed * (unit.mounted ? 0.22 : 0.78)
    rig.leftArm.rotation.x = Math.sin(gait + Math.PI) * speed * 0.45 * (1 - guard) - guard * 1.22 - highGuard * 0.66 - draw * 1.05
    rig.rightArm.rotation.x = couch ? -1.22 : -Math.sin(gait) * speed * 0.38 - draw * 1.48 - thrust * 1.42 - Math.abs(slash) * 0.85
      - overhead * (windup * 3.6 + strike * 1.38) - parry * (1.16 + highGuard * 0.96)
    rig.rightArm.rotation.z = -draw * 0.31 - slash * 1.2 - parry * sideGuard * 0.84
    rig.rightArm.position.z = thrust * 0.35 - windup * 0.10 + couch * 0.26
    rig.leftArm.rotation.z = guard * 0.52 + sideGuard * 0.55 + draw * 0.42
    rig.shieldAnchor.rotation.x = guard * 1.10 + highGuard * 0.46
    rig.shieldAnchor.rotation.y = guard * 0.32 - sideGuard * 0.68
    // 武器沿局部 Y 轴建模，架枪时抵消躯干俯角和肩关节，枪身水平前压。
    rig.weaponAnchor.rotation.x = couch ? Math.PI / 2 - rig.rightArm.rotation.x - rig.bodyPivot.rotation.x
      : unit.weapon === 'bow' ? draw * 1.48 : 0.44 + thrust * 2.36 + overhead * (windup * 1.56 + strike * 2.42) + Math.abs(slash) * 1.5 + parry * 0.98
    rig.weaponAnchor.rotation.z = parry * (sideGuard * 0.35 + highGuard * 1.4) + slash * 0.84
    // 十字弩平托后压低上弦，投枪过肩前掷，双手剑由左臂同步助力。
    if (crossbow) {
      const reload = Math.min(1, unit.cooldown / 1.65)
      rig.rightArm.rotation.x = -1.24 + reload * 0.58
      rig.rightArm.rotation.z = -0.28
      rig.leftArm.rotation.x = -1.35 + reload * 0.72
      rig.leftArm.rotation.z = 0.52
      rig.weaponAnchor.rotation.x = -rig.rightArm.rotation.x + reload * 0.36
    } else if (throwing) {
      rig.rightArm.rotation.x = -0.4 - windup * 3.1 - strike * 1.15
      rig.weaponAnchor.rotation.x = -rig.rightArm.rotation.x + 0.7 + phase * 0.84
    } else if (unit.weaponSubType === 'two_handed') {
      rig.leftArm.rotation.x = rig.rightArm.rotation.x - 0.15
      rig.leftArm.rotation.z = 0.7 - slash * 0.4
      rig.rightArm.rotation.z -= 0.4
    }
    rig.head.rotation.z = -stagger * 0.1
    if (rig.cape) {
      rig.cape.rotation.x = 0.13 + speed * 0.52 + Math.sin(this.frameTime * 7 + unit.id) * speed * 0.07
      rig.cape.rotation.z = Math.sin(this.frameTime * 5 + unit.id) * (0.025 + speed * 0.08)
    }
    if (rig.horse) {
      rig.horse.horseHead.rotation.x = Math.sin(gait * 0.5) * (0.035 + speed * 0.10)
      for (let index = 0; index < rig.horse.horseLegs.length; index++) {
        rig.horse.horseLegs[index]!.rotation.x = Math.sin(gait + (index < 2 ? 0 : Math.PI) + (index % 2 ? Math.PI : 0)) * speed * 0.8
      }
      rig.horse.horseRoot.position.y = Math.abs(Math.sin(gait)) * speed * 0.1
      if (rig.horse.horseTail) {
        rig.horse.horseTail.rotation.x = 0.18 + speed * 0.65 + Math.sin(gait * 0.9) * 0.12
        rig.horse.horseTail.rotation.z = Math.sin(this.frameTime * 4 + unit.id) * (0.1 + speed * 0.16)
      }
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.lod.dispose()
    for (const unit of this.combat.units) {
      this.vfx.restoreFlash(unit)
      unit.rig.root.removeFromParent()
    }
    this.vfx.dispose()
    this.keyLight.shadow.dispose()
    this.syncSiegeFortifications(undefined)
    // 装饰实例缓冲不属于几何缓存，清空世界节点前单独释放。
    this.world.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose()
    })
    this.arena.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose()
    })
    this.hideout.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose()
    })
    this.fireLights.length = 0
    this.hideout.clear()
    this.daySky.clear()
    this.arena.clear()
    for (const geometry of this.sceneGeometries) geometry.dispose()
    this.sceneGeometries.length = 0
    for (const material of this.sceneMaterials) material.dispose()
    this.sceneMaterials.length = 0
    this.world.clear()
    this.scene.clear()
    disposeProceduralGeometries()
    disposeAll()
  }
}

const transformDecoration = new THREE.Object3D()
