import * as THREE from 'three'
import worldConfigJson from '../config/worldChunks.json'
import townsJson from '../config/towns.json'
import factionsJson from '../config/factions.json'
import { BIOME_PALETTES, getProceduralWaterTexture, getToonMaterial } from '../engine/ToonMaterialFactory'
import { animateMiniatureFlags, createMiniatureTown, createMiniatureTreeGeometry, createRockGeometry } from '../engine/WorldModels'
import type { TownConfig, WorldBounds, WorldChunkConfig, WorldMapConfig, RoadNode } from '../types/overworld'

const defaultWorldConfig = worldConfigJson as WorldMapConfig
const defaultTowns = townsJson as TownConfig[]

interface LoadedChunk {
  root: THREE.Group
  terrain: THREE.Mesh
  trees: THREE.InstancedMesh
  rocks: THREE.InstancedMesh
  lights: THREE.PointLight[]
  townIds: string[]
  townBuildings: TownBuildingInstance[]
}

interface TownBuildingInstance {
  assetId: string
  geometry: THREE.BufferGeometry
  material: THREE.Material
  matrix: THREE.Matrix4
}

function hash2d(x: number, z: number): number {
  const value = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return value - Math.floor(value)
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function smoothNoise(x: number, z: number): number {
  const x0 = Math.floor(x)
  const z0 = Math.floor(z)
  const tx = x - x0
  const tz = z - z0
  const sx = tx * tx * (3 - 2 * tx)
  const sz = tz * tz * (3 - 2 * tz)
  const a = lerp(hash2d(x0, z0), hash2d(x0 + 1, z0), sx)
  const b = lerp(hash2d(x0, z0 + 1), hash2d(x0 + 1, z0 + 1), sx)
  return lerp(a, b, sz)
}

// 所有区块都调用同一世界坐标函数，因此边界顶点不会因区块局部坐标不同而产生裂缝。
export function getWorldHeight(worldX: number, worldZ: number): number {
  const broad = smoothNoise(worldX * 0.018, worldZ * 0.018)
  const detail = smoothNoise(worldX * 0.07 + 11, worldZ * 0.07 - 7)
  const ridge = Math.max(0, Math.sin(worldX * 0.032 + worldZ * 0.021) * 0.5 + 0.5)
  return Number((broad * 2.2 + detail * 0.8 + ridge * ridge * 4.2).toFixed(6))
}

function riverCenterX(worldZ: number): number {
  return 100 + Math.sin(worldZ * 0.045) * 5
}

function riverCenterZ(worldX: number): number {
  return 100 + Math.sin(worldX * 0.045) * 5
}

export function isRiver(worldX: number, worldZ: number): boolean {
  return Math.abs(worldX - riverCenterX(worldZ)) < 2.8 || Math.abs(worldZ - riverCenterZ(worldX)) < 2.8
}

function distanceToSegment(
  x: number,
  z: number,
  start: RoadNode,
  end: RoadNode,
): number {
  const dx = end.x - start.x
  const dz = end.z - start.z
  const lengthSquared = dx * dx + dz * dz
  if (lengthSquared === 0) return Math.hypot(x - start.x, z - start.z)
  const projection = Math.max(0, Math.min(1, ((x - start.x) * dx + (z - start.z) * dz) / lengthSquared))
  return Math.hypot(x - (start.x + projection * dx), z - (start.z + projection * dz))
}

function isNearBridge(worldX: number, worldZ: number, config: WorldMapConfig): boolean {
  const bridgeNodeIds = new Set(config.roadNodes.filter((node) => node.bridge).map((node) => node.id))
  for (const node of config.roadNodes) {
    if (!bridgeNodeIds.has(node.id)) continue
    if (Math.hypot(worldX - node.x, worldZ - node.z) <= 7) return true
  }
  for (const segment of config.roadSegments ?? []) {
    if (!segment.bridge) continue
    const start = config.roadNodes.find((node) => node.id === segment.from)
    const end = config.roadNodes.find((node) => node.id === segment.to)
    if (start && end && distanceToSegment(worldX, worldZ, start, end) <= 3.5) return true
  }
  return false
}

export function isOnBridge(worldX: number, worldZ: number): boolean {
  const defaultBridgePoints = [[100, 45], [100, 150], [45, 100], [150, 100]]
  return defaultBridgePoints.some(([x, z]) => Math.hypot(worldX - x, worldZ - z) <= 7)
    || (Math.abs(worldX - 100) <= 4 && Math.abs(worldZ - 100) <= 8)
    || (Math.abs(worldX - 100) <= 8 && Math.abs(worldZ - 100) <= 4)
}

function isOnConfiguredRoad(worldX: number, worldZ: number, config: WorldMapConfig): boolean {
  for (const segment of config.roadSegments ?? []) {
    const start = config.roadNodes.find((node) => node.id === segment.from)
    const end = config.roadNodes.find((node) => node.id === segment.to)
    if (start && end && distanceToSegment(worldX, worldZ, start, end) <= 2.5) return true
  }
  return config.roadNodes.some((node) => Math.hypot(worldX - node.x, worldZ - node.z) <= 3)
}

function calculateBounds(config: WorldMapConfig): WorldBounds {
  // 空配置也返回有限边界，避免相机钳制产生 NaN。
  if (config.chunks.length === 0) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }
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

function disposeObject(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    // 实例属性缓冲由 InstancedMesh 独立持有，卸载时一并释放。
    if (mesh instanceof THREE.InstancedMesh) mesh.dispose()
    if (mesh.geometry?.userData.chunkOwned === true) mesh.geometry.dispose()
    if (Array.isArray(mesh.material)) {
      for (const material of mesh.material) {
        if (material.userData.chunkOwned === true) material.dispose()
      }
    } else if (mesh.material?.userData.chunkOwned === true) {
      mesh.material.dispose()
    }
  })
}

export class ChunkManager {
  private readonly scene: THREE.Scene
  private terrainTexture: THREE.CanvasTexture
  private config: WorldMapConfig
  private readonly loadedChunks = new Map<string, LoadedChunk>()
  private readonly townAnchors = new Map<string, THREE.Vector3>()
  private readonly townFactions = new Map<string, TownConfig['faction']>()
  private readonly townBanners = new Map<string, string>()
  private readonly townBuildingBatches = new Map<string, THREE.InstancedMesh>()
  private readonly waterTexture = getProceduralWaterTexture()
  private readonly wantedChunks = new Set<string>()
  private readonly siegeTents: THREE.InstancedMesh
  private readonly siegeFlags: THREE.InstancedMesh
  private bounds: WorldBounds
  private focusCx = Number.NaN
  private focusCz = Number.NaN
  private nightLightIntensity = 1

  constructor(scene: THREE.Scene, config: WorldMapConfig = defaultWorldConfig) {
    this.scene = scene
    this.config = config
    this.bounds = calculateBounds(config)
    this.terrainTexture = this.createTerrainTexture()
    this.siegeTents = new THREE.InstancedMesh(
      new THREE.ConeGeometry(1, 1.25, 4),
      getToonMaterial('#9B7655'),
      512,
    )
    this.siegeFlags = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.7, 0.9, 0.08),
      getToonMaterial('#A92E35'),
      512,
    )
    this.siegeTents.name = 'overworld-siege-tents'
    this.siegeFlags.name = 'overworld-siege-banners'
    this.siegeTents.count = 0
    this.siegeFlags.count = 0
    this.siegeTents.frustumCulled = false
    this.siegeFlags.frustumCulled = false
    scene.add(this.siegeTents, this.siegeFlags)
  }

  // 围城点使用两批实例绘制营帐和环形战旗，普通据点不生成额外模型。
  setSiegeSites(townIds: string[]): void {
    const matrix = new THREE.Matrix4()
    const sites = [...new Set(townIds)]
      .map((townId) => defaultTowns.find((town) => town.id === townId))
      .filter((town): town is TownConfig => Boolean(town))
    let instance = 0
    for (const town of sites) {
      for (let index = 0; index < 6 && instance < 512; index += 1) {
        const angle = index * Math.PI / 3
        const x = town.x + Math.cos(angle) * 7
        const z = town.z + Math.sin(angle) * 7
        matrix.compose(
          new THREE.Vector3(x, getWorldHeight(x, z) + 0.55, z),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, angle, 0)),
          new THREE.Vector3(1, 1, 1),
        )
        this.siegeTents.setMatrixAt(instance++, matrix)
      }
    }
    this.siegeTents.count = instance
    this.siegeTents.instanceMatrix.needsUpdate = true
    instance = 0
    for (const town of sites) {
      for (let index = 0; index < 6 && instance < 512; index += 1) {
        const angle = (index + 0.5) * Math.PI / 3
        const x = town.x + Math.cos(angle) * 11
        const z = town.z + Math.sin(angle) * 11
        matrix.compose(
          new THREE.Vector3(x, getWorldHeight(x, z) + 1.3, z),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -angle, 0)),
          new THREE.Vector3(1, 1, 1),
        )
        this.siegeFlags.setMatrixAt(instance++, matrix)
      }
    }
    this.siegeFlags.count = instance
    this.siegeFlags.instanceMatrix.needsUpdate = true
  }

  setWorldConfig(config: WorldMapConfig): void {
    this.dispose(false)
    this.terrainTexture = this.createTerrainTexture()
    this.config = config
    this.bounds = calculateBounds(config)
    this.townAnchors.clear()
  }

  private getChunk(cx: number, cz: number): WorldChunkConfig | undefined {
    return this.config.chunks.find((chunk) => chunk.cx === cx && chunk.cz === cz)
  }

  private createTerrain(chunk: WorldChunkConfig): THREE.Mesh {
    const resolution = this.config.gridResolution
    const size = this.config.chunkSize
    const positions: number[] = []
    const colors: number[] = []
    const waterMask: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    const palette = BIOME_PALETTES[chunk.biome]
    // 细分六种地表色，沿用引擎现有基础地貌材质与统一高度场。
    const terrainColor = chunk.terrain ? {
      plains: '#8DA654', coast: '#A4B66B', snow_forest: '#CAD7D5',
      steppe: '#C1AD62', desert: '#D5AD62', forest: '#568050',
    }[chunk.terrain] : palette.grass
    const color = new THREE.Color()
    for (let row = 0; row <= resolution; row += 1) {
      for (let column = 0; column <= resolution; column += 1) {
        const worldX = chunk.cx * size + (column / resolution) * size
        const worldZ = chunk.cz * size + (row / resolution) * size
        const river = isRiver(worldX, worldZ) && !isNearBridge(worldX, worldZ, this.config)
        const road = isOnConfiguredRoad(worldX, worldZ, this.config)
        const height = river ? 0.3 : getWorldHeight(worldX, worldZ)
        waterMask.push(river ? 1 : 0)
        const colorHex = river ? palette.river : road ? palette.road : height > 5 ? palette.mountain : terrainColor
        color.set(colorHex)
        positions.push(worldX, height, worldZ)
        colors.push(color.r, color.g, color.b)
        uvs.push((column / resolution) * 4, (row / resolution) * 4)
      }
    }
    for (let row = 0; row < resolution; row += 1) {
      for (let column = 0; column < resolution; column += 1) {
        const index = row * (resolution + 1) + column
        indices.push(index, index + 1, index + resolution + 1, index + 1, index + resolution + 2, index + resolution + 1)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    geometry.setAttribute('waterMask', new THREE.Float32BufferAttribute(waterMask, 1))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    // 顶点地貌色使用同一三阶渐变，材质交由场景统一释放。
    const material = getToonMaterial(0xffffff, {
      vertexColors: true,
      side: THREE.DoubleSide,
      map: this.terrainTexture,
    })
    // 在同一地表批次中按河床顶点混合水纹，桥面保持陆地纹理。
    material.onBeforeCompile = shader => {
      shader.uniforms.riverMap = { value: this.waterTexture }
      shader.uniforms.riverFlow = { value: this.waterTexture.offset }
      shader.vertexShader = `attribute float waterMask; varying float vWater;\n${shader.vertexShader}`
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWater = waterMask;')
      shader.fragmentShader = `uniform sampler2D riverMap; uniform vec2 riverFlow; varying float vWater;\n${shader.fragmentShader}`
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 waves = texture2D(riverMap, vMapUv * 3.0 + riverFlow).rgb;
          diffuseColor.rgb *= mix(vec3(1.0), waves * 1.55, smoothstep(0.12, 0.92, vWater));`)
    }
    geometry.userData.chunkOwned = true
    const terrain = new THREE.Mesh(geometry, material)
    terrain.receiveShadow = true
    return terrain
  }

  private createTerrainTexture(): THREE.CanvasTexture {
    // 以低对比笔触打散纯色地表，颜色仍由地形顶点色控制。
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 512
    const context = canvas.getContext('2d')
    if (!context) return new THREE.CanvasTexture(canvas)
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    let seed = 9137
    const random = (): number => {
      seed = (seed * 48271) % 2147483647
      return seed / 2147483647
    }
    const pigments = ['#526B50', '#8DA57B', '#C9AB7A', '#E0D0A8']
    for (let index = 0; index < 2200; index += 1) {
      const x = random() * canvas.width
      const y = random() * canvas.height
      const length = 2 + random() * 13
      context.globalAlpha = 0.035 + random() * 0.07
      context.strokeStyle = pigments[Math.floor(random() * pigments.length)]!
      context.lineWidth = 1 + random() * 3
      context.lineCap = 'round'
      context.beginPath()
      context.moveTo(x, y)
      context.quadraticCurveTo(x + length * 0.4, y - length * 0.2, x + length, y + length * 0.15)
      context.stroke()
    }
    context.globalAlpha = 1
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
    texture.anisotropy = 4
    return texture
  }

  private createProps(chunk: WorldChunkConfig, root: THREE.Group): { trees: THREE.InstancedMesh; rocks: THREE.InstancedMesh } {
    const instanceCount = chunk.terrain === 'forest' ? 48 : chunk.terrain === 'snow_forest' ? 32
      : chunk.terrain === 'desert' || chunk.terrain === 'steppe' ? 6 : 14
    const treeKind = chunk.biome === 'watertown' ? 'cherry'
      : chunk.terrain === 'forest' || chunk.terrain === 'snow_forest' ? 'round' : 'pine'
    const treeGeometry = createMiniatureTreeGeometry(treeKind).clone()
    const rockGeometry = createRockGeometry().clone()
    const treeMaterial = getToonMaterial(BIOME_PALETTES[chunk.biome].grass)
    const rockMaterial = getToonMaterial(BIOME_PALETTES[chunk.biome].mountain)
    treeGeometry.userData.chunkOwned = true
    rockGeometry.userData.chunkOwned = true
    const trees = new THREE.InstancedMesh(treeGeometry, treeMaterial, instanceCount)
    const rocks = new THREE.InstancedMesh(rockGeometry, rockMaterial, instanceCount / 2)
    // 实例矩阵采用世界坐标，禁止按原点包围球误剔除整块植被。
    trees.frustumCulled = false
    rocks.frustumCulled = false
    const matrix = new THREE.Matrix4()
    for (let index = 0; index < instanceCount; index += 1) {
      const worldX = chunk.cx * this.config.chunkSize + 5 + hash2d(chunk.cx + index, chunk.cz + 3) * (this.config.chunkSize - 10)
      const worldZ = chunk.cz * this.config.chunkSize + 5 + hash2d(chunk.cx + 8, chunk.cz + index) * (this.config.chunkSize - 10)
      matrix.compose(
        new THREE.Vector3(worldX, getWorldHeight(worldX, worldZ), worldZ),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, hash2d(index, chunk.cx) * Math.PI, 0)),
        new THREE.Vector3(0.7 + hash2d(index, chunk.cz) * 0.5, 0.7 + hash2d(index, chunk.cz) * 0.5, 0.7 + hash2d(index, chunk.cz) * 0.5),
      )
      trees.setMatrixAt(index, matrix)
    }
    for (let index = 0; index < instanceCount / 2; index += 1) {
      const worldX = chunk.cx * this.config.chunkSize + 5 + hash2d(chunk.cx + index + 17, chunk.cz + 3) * (this.config.chunkSize - 10)
      const worldZ = chunk.cz * this.config.chunkSize + 5 + hash2d(chunk.cx + 8, chunk.cz + index + 13) * (this.config.chunkSize - 10)
      matrix.compose(
        new THREE.Vector3(worldX, getWorldHeight(worldX, worldZ), worldZ),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, hash2d(index + 3, chunk.cz) * Math.PI, 0)),
        new THREE.Vector3(0.8 + hash2d(index + 5, chunk.cx) * 0.5, 0.8 + hash2d(index + 5, chunk.cx) * 0.5, 0.8 + hash2d(index + 5, chunk.cx) * 0.5),
      )
      rocks.setMatrixAt(index, matrix)
    }
    trees.instanceMatrix.needsUpdate = true
    rocks.instanceMatrix.needsUpdate = true
    root.add(trees, rocks)
    return { trees, rocks }
  }

  private createChunk(chunk: WorldChunkConfig): LoadedChunk {
    const root = new THREE.Group()
    root.name = chunk.id
    const terrain = this.createTerrain(chunk)
    root.add(terrain)
    const { trees, rocks } = this.createProps(chunk, root)
    const lights: THREE.PointLight[] = []
    const townBuildings: TownBuildingInstance[] = []
    for (const town of defaultTowns.filter((entry) => chunk.townIds.includes(entry.id))) {
      const faction = this.townFactions.get(town.id) ?? town.faction
      const bannerHex = this.townBanners.get(town.id) ?? factionsJson.find(entry => entry.id === town.ownerFactionId)?.primaryColor
      const style = town.style === 'windmill-village' ? town.style
        : town.settlementType === 'castle' ? 'fortress' : town.settlementType === 'town' ? 'city' : town.settlementType ?? town.style
      const townRoot = createMiniatureTown(style, faction, bannerHex)
      townRoot.name = town.id
      townRoot.traverse((object) => {
        const mesh = object as THREE.Mesh
        if (!mesh.geometry) return
        // 共享建筑几何只在退出场景时统一回收，小旗不增加阴影批次。
        mesh.castShadow = mesh.userData.isFactionBanner !== true && mesh.userData.isFactionFlag !== true
      })
      const height = getWorldHeight(town.x, town.z)
      townRoot.position.set(town.x, height, town.z)
      townRoot.updateMatrix()
      const building = townRoot.children.find((object): object is THREE.Mesh =>
        object instanceof THREE.Mesh
        && object.name.startsWith('town-')
        && typeof object.geometry.userData.modularAssetId === 'string',
      )
      if (building && !Array.isArray(building.material)) {
        building.updateMatrix()
        townBuildings.push({
          assetId: building.geometry.userData.modularAssetId,
          geometry: building.geometry,
          material: building.material,
          matrix: townRoot.matrix.clone().multiply(building.matrix),
        })
        building.removeFromParent()
      }
      root.add(townRoot)
      const light = new THREE.PointLight('#FFD27A', this.nightLightIntensity, 14, 2)
      light.position.set(town.x, height + 2.8, town.z)
      light.visible = this.nightLightIntensity > 0
      root.add(light)
      lights.push(light)
      this.townAnchors.set(town.id, new THREE.Vector3(town.x, height, town.z))
    }
    this.scene.add(root)
    return { root, terrain, trees, rocks, lights, townIds: chunk.townIds, townBuildings }
  }

  private rebuildTownBuildingBatches(): void {
    for (const batch of this.townBuildingBatches.values()) {
      batch.removeFromParent()
      batch.dispose()
    }
    this.townBuildingBatches.clear()

    const grouped = new Map<string, TownBuildingInstance[]>()
    for (const loaded of this.loadedChunks.values()) {
      for (const building of loaded.townBuildings) {
        const instances = grouped.get(building.assetId) ?? []
        instances.push(building)
        grouped.set(building.assetId, instances)
      }
    }
    for (const [assetId, instances] of grouped) {
      const first = instances[0]
      if (!first) continue
      const batch = new THREE.InstancedMesh(first.geometry, first.material, instances.length)
      batch.name = `overworld-town-batch:${assetId}`
      batch.castShadow = true
      batch.receiveShadow = false
      for (let index = 0; index < instances.length; index += 1) {
        batch.setMatrixAt(index, instances[index]!.matrix)
      }
      batch.instanceMatrix.needsUpdate = true
      batch.computeBoundingBox()
      batch.computeBoundingSphere()
      this.townBuildingBatches.set(assetId, batch)
      this.scene.add(batch)
    }
  }

  updateActiveChunks(focusX: number, focusZ: number): void {
    const focusCx = Math.floor(focusX / this.config.chunkSize)
    const focusCz = Math.floor(focusZ / this.config.chunkSize)
    // 焦点未跨区块时沿用加载集合，避免每帧分配 Set 和重复遍历。
    if (focusCx === this.focusCx && focusCz === this.focusCz) return
    this.focusCx = focusCx
    this.focusCz = focusCz
    const wanted = this.wantedChunks
    wanted.clear()
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const chunk = this.getChunk(focusCx + dx, focusCz + dz)
        if (!chunk) continue
        wanted.add(chunk.id)
        if (!this.loadedChunks.has(chunk.id)) this.loadedChunks.set(chunk.id, this.createChunk(chunk))
      }
    }
    for (const [id, loaded] of this.loadedChunks) {
      if (wanted.has(id)) continue
      loaded.root.removeFromParent()
      disposeObject(loaded.root)
      this.loadedChunks.delete(id)
      // 只删除被卸载区块持有的锚点，其他已加载区块仍可投影铭牌。
      for (const townId of loaded.townIds) this.townAnchors.delete(townId)
    }
    this.rebuildTownBuildingBatches()
  }

  getActiveChunkCount(): number {
    return this.loadedChunks.size
  }

  getWorldBounds(): WorldBounds {
    return this.bounds
  }

  isChunkLoaded(cx: number, cz: number): boolean {
    const chunk = this.getChunk(cx, cz)
    return chunk ? this.loadedChunks.has(chunk.id) : false
  }

  getTownAnchorPositions(): ReadonlyMap<string, THREE.Vector3> {
    // 返回只读视图，铭牌系统无需每帧复制整张 Map。
    return this.townAnchors
  }

  // 未加载据点也保留动态旗色，跨区块往返后不会恢复初始王国颜色。
  setTownFaction(townId: string, faction: TownConfig['faction'], playerFlagHex?: string, ownerFactionId?: string): void {
    const owner = ownerFactionId ?? defaultTowns.find(town => town.id === townId)?.ownerFactionId
    const color = faction === 'player' || owner === 'player' ? playerFlagHex ?? '#C83E37'
      : factionsJson.find(entry => entry.id === owner)?.primaryColor ?? '#3A8C7D'
    this.townFactions.set(townId, faction)
    if (this.townBanners.get(townId) === color) return
    this.townBanners.set(townId, color)
    const townRoot = [...this.loadedChunks.values()]
      .map((loaded) => loaded.root.getObjectByName(townId))
      .find((object): object is THREE.Object3D => Boolean(object))
    if (!townRoot) return
    const material = getToonMaterial(color)
    townRoot.traverse((object) => {
      if (object instanceof THREE.Mesh && (object.userData.isFactionFlag === true || object.name === 'town-faction-flags')) {
        object.material = material
      }
    })
  }

  // 水面与战旗共用视觉时间，静止暂停时仍随风变化。
  updateEnvironment(elapsedSeconds: number): void {
    this.waterTexture.offset.set((elapsedSeconds * .018) % 1, (elapsedSeconds * .035) % 1)
    for (const loaded of this.loadedChunks.values()) animateMiniatureFlags(loaded.root, elapsedSeconds)
  }

  setNightLightIntensity(intensity: number): void {
    this.nightLightIntensity = Math.max(0, intensity)
    for (const loaded of this.loadedChunks.values()) {
      for (const light of loaded.lights) {
        light.intensity = this.nightLightIntensity
        light.visible = this.nightLightIntensity > 0
      }
    }
  }

  dispose(final = true): void {
    for (const loaded of this.loadedChunks.values()) {
      loaded.root.removeFromParent()
      disposeObject(loaded.root)
    }
    this.loadedChunks.clear()
    for (const batch of this.townBuildingBatches.values()) {
      batch.removeFromParent()
      batch.dispose()
    }
    this.townBuildingBatches.clear()
    if (final) {
      this.siegeTents.removeFromParent()
      this.siegeFlags.removeFromParent()
      this.siegeTents.dispose()
      this.siegeFlags.dispose()
    }
    this.townAnchors.clear()
    this.wantedChunks.clear()
    this.terrainTexture.dispose()
    this.focusCx = Number.NaN
    this.focusCz = Number.NaN
  }
}
