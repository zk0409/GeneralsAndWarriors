import * as THREE from 'three'
import worldConfigJson from '../config/worldChunks.json'
import townsJson from '../config/towns.json'
import factionsJson from '../config/factions.json'
import { BIOME_PALETTES, getProceduralGroundTexture, getProceduralWaterTexture, getToonMaterial } from '../engine/ToonMaterialFactory'
import { animateMiniatureFlags, createMiniatureShrubGeometry, createMiniatureTown, createMiniatureTreeGeometry, createRockGeometry, setMiniatureTownNightIntensity } from '../engine/WorldModels'
import type { TownConfig, WorldBounds, WorldChunkConfig, WorldMapConfig, RoadNode } from '../types/overworld'

const defaultWorldConfig = worldConfigJson as WorldMapConfig
const defaultTowns = townsJson as TownConfig[]

interface LoadedChunk {
  root: THREE.Group
  terrain: THREE.Mesh
  trees: THREE.InstancedMesh
  shrubs: THREE.InstancedMesh
  rocks: THREE.InstancedMesh
  townIds: string[]
  townBuildings: TownBuildingInstance[]
  townAuras: TownAuraInstance[]
}

interface TownBuildingInstance {
  assetId: string
  geometry: THREE.BufferGeometry
  material: THREE.Material
  matrix: THREE.Matrix4
}

interface TownBuildingBatch {
  mesh: THREE.InstancedMesh
}

interface TownAuraInstance {
  townId: string
  x: number
  y: number
  z: number
  radius: number
  color: string
}

function hash2d(x: number, z: number): number {
  const value = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return value - Math.floor(value)
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function smoothstep(minimum: number, maximum: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - minimum) / (maximum - minimum)))
  return t * t * (3 - 2 * t)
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
  const ground = broad * 2.2 + detail * 0.8 + ridge * ridge * 4.2
  // A smooth bank uses the same height field as picking and every moving unit.
  // The two crossing channels share one continuous, seam-free water level.
  return Number(lerp(0.32, ground, smoothstep(2.35, 7.2, riverDistance(worldX, worldZ))).toFixed(6))
}

function riverCenterX(worldZ: number): number {
  return 100 + Math.sin(worldZ * 0.045) * 5
}

function riverCenterZ(worldX: number): number {
  return 100 + Math.sin(worldX * 0.045) * 5
}

function riverDistance(worldX: number, worldZ: number): number {
  return Math.min(Math.abs(worldX - riverCenterX(worldZ)), Math.abs(worldZ - riverCenterZ(worldX)))
}

export function isRiver(worldX: number, worldZ: number): boolean {
  return riverDistance(worldX, worldZ) < 2.8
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

export function isOnBridge(worldX: number, worldZ: number): boolean {
  const defaultBridgePoints = [[100, 45], [100, 150], [45, 100], [150, 100]]
  return defaultBridgePoints.some(([x, z]) => Math.hypot(worldX - x, worldZ - z) <= 7)
    || (Math.abs(worldX - 100) <= 4 && Math.abs(worldZ - 100) <= 8)
    || (Math.abs(worldX - 100) <= 8 && Math.abs(worldZ - 100) <= 4)
}

function configuredRoadDistance(worldX: number, worldZ: number, config: WorldMapConfig): number {
  let distance = Number.POSITIVE_INFINITY
  for (const segment of config.roadSegments ?? []) {
    const start = config.roadNodes.find((node) => node.id === segment.from)
    const end = config.roadNodes.find((node) => node.id === segment.to)
    if (start && end) distance = Math.min(distance, distanceToSegment(worldX, worldZ, start, end))
  }
  for (const node of config.roadNodes) distance = Math.min(distance, Math.hypot(worldX - node.x, worldZ - node.z))
  return distance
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
  private terrainTexture: THREE.Texture
  private config: WorldMapConfig
  private readonly loadedChunks = new Map<string, LoadedChunk>()
  private readonly townAnchors = new Map<string, THREE.Vector3>()
  private readonly townBounds = new Map<string, THREE.Box3>()
  private readonly townFactions = new Map<string, TownConfig['faction']>()
  private readonly townBanners = new Map<string, string>()
  private readonly townBuildingBatches = new Map<string, TownBuildingBatch>()
  private readonly townAuraIndices = new Map<string, number>()
  private readonly townAura: THREE.InstancedMesh<THREE.RingGeometry, THREE.MeshBasicMaterial>
  private readonly waterTexture = getProceduralWaterTexture()
  private readonly environmentTime = { value: 0 }
  private readonly wantedChunks = new Set<string>()
  private readonly siegeTents: THREE.InstancedMesh
  private readonly siegeFlags: THREE.InstancedMesh
  private bounds: WorldBounds
  private focusCx = Number.NaN
  private focusCz = Number.NaN
  private nightLightIntensity = 0

  constructor(scene: THREE.Scene, config: WorldMapConfig = defaultWorldConfig) {
    this.scene = scene
    this.config = config
    this.bounds = calculateBounds(config)
    // 直接复用现有 1024px 手绘地面贴图；由 ToonMaterialFactory 统一缓存和释放。
    this.terrainTexture = getProceduralGroundTexture()
    const auraGeometry = new THREE.RingGeometry(1, 1.075, 64).rotateX(-Math.PI / 2)
    const auraMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.24,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    })
    auraMaterial.onBeforeCompile = shader => {
      shader.uniforms.auraTime = this.environmentTime
      shader.vertexShader = `varying vec2 vAuraUv;\n${shader.vertexShader}`
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAuraUv = uv;')
      shader.fragmentShader = `uniform float auraTime; varying vec2 vAuraUv;\n${shader.fragmentShader}`
        .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
          float auraRadius = length(vAuraUv - vec2(0.5)) * 2.0;
          float halo = smoothstep(0.92, 0.965, auraRadius) * (1.0 - smoothstep(0.985, 1.0, auraRadius));
          diffuseColor.a *= halo * (0.76 + 0.24 * sin(auraTime * 1.3));`)
    }
    auraMaterial.customProgramCacheKey = () => 'overworld-faction-aura-v41'
    auraMaterial.forceSinglePass = true
    this.townAura = new THREE.InstancedMesh(auraGeometry, auraMaterial, 512)
    this.townAura.name = 'overworld-faction-boundary-rings'
    this.townAura.count = 0
    this.townAura.frustumCulled = false
    this.townAura.renderOrder = 1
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
    scene.add(this.siegeTents, this.siegeFlags, this.townAura)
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
    this.config = config
    this.bounds = calculateBounds(config)
    this.terrainTexture = getProceduralGroundTexture()
    this.townAnchors.clear()
    this.townBounds.clear()
  }

  private getChunk(cx: number, cz: number): WorldChunkConfig | undefined {
    return this.config.chunks.find((chunk) => chunk.cx === cx && chunk.cz === cz)
  }

  private createTerrain(chunk: WorldChunkConfig): THREE.Mesh {
    const resolution = Math.max(64, this.config.gridResolution)
    const size = this.config.chunkSize
    const positions: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    for (let row = 0; row <= resolution; row += 1) {
      for (let column = 0; column <= resolution; column += 1) {
        const worldX = chunk.cx * size + (column / resolution) * size
        const worldZ = chunk.cz * size + (row / resolution) * size
        positions.push(worldX, getWorldHeight(worldX, worldZ), worldZ)
        uvs.push(worldX / 30, worldZ / 30)
      }
    }
    for (let row = 0; row < resolution; row += 1) {
      for (let column = 0; column < resolution; column += 1) {
        const index = row * (resolution + 1) + column
        indices.push(index, index + resolution + 1, index + 1, index + 1, index + resolution + 1, index + resolution + 2)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const material = getToonMaterial(0xffffff, {
      side: THREE.FrontSide,
      map: this.terrainTexture,
      rimIntensity: 0.035,
    }).clone()
    // Per-pixel shoulders keep roads soft at every mesh resolution. World-space
    // color and texture coordinates are continuous across loaded chunk borders.
    const nodes = new Map(this.config.roadNodes.map(node => [node.id, node]))
    const roads = (this.config.roadSegments ?? []).flatMap(segment => {
      const start = nodes.get(segment.from)
      const end = nodes.get(segment.to)
      return start && end ? [{ start, end, bridge: segment.bridge === true }] : []
    })
    const roadCount = Math.max(1, roads.length)
    const palette = BIOME_PALETTES[chunk.biome]
    const roadVectors = roads.map(road => new THREE.Vector4(road.start.x, road.start.z, road.end.x, road.end.z))
    const bridgeMasks = roads.map(road => Number(road.bridge))
    if (!roads.length) { roadVectors.push(new THREE.Vector4(-10000, -10000, -10000, -10000)); bridgeMasks.push(0) }
    const colorLiteral = (hex: string): string => {
      const color = new THREE.Color(hex)
      return `vec3(${color.r.toFixed(5)}, ${color.g.toFixed(5)}, ${color.b.toFixed(5)})`
    }
    const compileToon = getToonMaterial(0xffffff, { map: this.terrainTexture, rimIntensity: 0.035 }).onBeforeCompile
    material.onBeforeCompile = (shader, renderer) => {
      compileToon.call(material, shader, renderer)
      shader.uniforms.riverMap = { value: this.waterTexture }
      shader.uniforms.terrainTime = this.environmentTime
      shader.uniforms.terrainRoads = { value: roadVectors }
      shader.uniforms.terrainBridges = { value: bridgeMasks }
      shader.vertexShader = `varying vec2 vTerrainWorld; varying float vTerrainElevation;\n${shader.vertexShader}`
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrainWorld = position.xz;\nvTerrainElevation = position.y;')
      shader.fragmentShader = `
        uniform sampler2D riverMap;
        uniform vec2 riverFlow;
        uniform float terrainTime;
        uniform vec4 terrainRoads[${roadCount}];
        uniform float terrainBridges[${roadCount}];
        varying vec2 vTerrainWorld;
        varying float vTerrainElevation;
        float terrainHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float terrainNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(terrainHash(i), terrainHash(i + vec2(1.0, 0.0)), f.x),
            mix(terrainHash(i + vec2(0.0, 1.0)), terrainHash(i + vec2(1.0)), f.x), f.y);
        }
        float terrainSegmentDistance(vec2 p, vec4 segment) {
          vec2 delta = segment.zw - segment.xy;
          float t = clamp(dot(p - segment.xy, delta) / max(dot(delta, delta), 0.001), 0.0, 1.0);
          vec2 normal = normalize(vec2(-delta.y, delta.x));
          float bend = (terrainHash(segment.xy * 0.071 + segment.zw * 0.113) - 0.5) * 3.0;
          vec2 curvedCenter = segment.xy + delta * t + normal * sin(t * 3.14159265) * bend;
          return length(p - curvedCenter);
        }
        ${shader.fragmentShader}`
        .replace('#include <map_fragment>', `
          vec2 terrainPoint = vTerrainWorld;
          float meadow = terrainNoise(terrainPoint * 0.035);
          float wash = terrainNoise(terrainPoint * 0.085 + vec2(19.0, 7.0));
          float broadWash = terrainNoise(terrainPoint * 0.014 + vec2(9.0, 3.0));
          vec3 meadowColor = mix(${colorLiteral(palette.grass)}, ${colorLiteral('#B9D88B')}, smoothstep(0.08, 0.85, meadow) * 0.55);
          meadowColor = mix(meadowColor, ${colorLiteral(palette.land)}, smoothstep(0.42, 0.92, wash) * 0.26);
          meadowColor = mix(meadowColor, ${colorLiteral(palette.land)}, smoothstep(0.55, 0.93, broadWash) * 0.18);
          meadowColor = mix(meadowColor, ${colorLiteral(palette.mountain)}, smoothstep(3.8, 7.6, vTerrainElevation) * 0.18);
          float channel = min(abs(terrainPoint.x - 100.0 - sin(terrainPoint.y * 0.045) * 5.0),
            abs(terrainPoint.y - 100.0 - sin(terrainPoint.x * 0.045) * 5.0));
          float channelWidth = 2.85 + (wash - 0.5) * 0.5;
          float water = 1.0 - smoothstep(channelWidth - 0.32, channelWidth + 0.58, channel);
          float shore = smoothstep(channelWidth + 0.18, channelWidth + 1.05, channel)
            * (1.0 - smoothstep(5.8, 8.2, channel));
          vec3 shoreColor = mix(meadowColor, ${colorLiteral('#E9D6A7')}, shore * 0.88);
          vec3 riverColor = mix(${colorLiteral('#7CE3F5')}, ${colorLiteral('#38AEE6')}, 1.0 - smoothstep(0.45, 2.75, channel));
          float roadWarp = (terrainNoise(terrainPoint * 0.021 + vec2(31.0, 13.0)) - 0.5) * 1.12;
          vec2 roadPoint = terrainPoint + vec2(roadWarp, -roadWarp * 0.72);
          float roadDistance = 10000.0, bridgeDistance = 10000.0;
          for (int i = 0; i < ${roadCount}; i++) {
            float d = terrainSegmentDistance(roadPoint, terrainRoads[i]);
            roadDistance = min(roadDistance, d);
            bridgeDistance = min(bridgeDistance, mix(10000.0, d, terrainBridges[i]));
          }
          float roadShoulder = 1.0 - smoothstep(1.65, 3.65, roadDistance);
          float road = 1.0 - smoothstep(0.78, 2.12, roadDistance + (wash - 0.5) * 0.25);
          float bridge = 1.0 - smoothstep(1.2, 2.3, bridgeDistance);
          float flowingWater = water * (1.0 - bridge);
          vec3 terrainColor = mix(shoreColor, riverColor, water);
          float wetBank = smoothstep(channelWidth + 0.03, channelWidth + 0.34, channel)
            * (1.0 - smoothstep(channelWidth + 0.34, channelWidth + 1.05, channel));
          terrainColor = mix(terrainColor, mix(meadowColor, ${colorLiteral(palette.land)}, 0.58), wetBank * 0.42);
          terrainColor = mix(terrainColor, mix(meadowColor, ${colorLiteral(palette.land)}, 0.34), roadShoulder * 0.30);
          terrainColor = mix(terrainColor, ${colorLiteral('#F4E2B5')}, road * mix(1.0, bridge, water));
          vec3 paperWash = texture2D(map, vMapUv * 0.36).rgb;
          paperWash = mix(vec3(0.88, 0.93, 0.83), paperWash * 1.08, 0.72);
          diffuseColor.rgb = mix(terrainColor, terrainColor * 0.66 + paperWash * 0.48, 0.62);
          vec3 waves = texture2D(riverMap, terrainPoint * 0.16 + terrainTime * vec2(0.018, 0.035)).rgb;
          diffuseColor.rgb *= mix(vec3(1.0), 0.94 + waves * 0.22, flowingWater);
          float ripple = sin(terrainPoint.x * 2.8 + terrainPoint.y * 1.15 + terrainTime * 1.6)
            * sin(terrainPoint.y * 4.3 - terrainTime * 1.1);
          float waveGlint = smoothstep(0.82, 0.99, ripple) * flowingWater;
          float foamEdge = smoothstep(channelWidth - 0.12, channelWidth + 0.18, channel)
            * (1.0 - smoothstep(channelWidth + 0.7, channelWidth + 1.35, channel));
          float shoreFoam = foamEdge * smoothstep(-0.05, 0.8, sin(terrainPoint.x * 2.1 + terrainPoint.y * 1.7 - terrainTime * 1.5))
            * (1.0 - bridge);
          diffuseColor.rgb = mix(diffuseColor.rgb, ${colorLiteral('#F5FFFF')}, waveGlint * 0.38 + shoreFoam * 0.5);`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += ${colorLiteral('#B5F7FF')} * (waveGlint * 0.11 + shoreFoam * 0.055);`)
    }
    material.customProgramCacheKey = () => `overworld-watercolor-v41-roads-${roadCount}`
    material.userData.chunkOwned = true
    geometry.userData.chunkOwned = true
    const terrain = new THREE.Mesh(geometry, material)
    terrain.receiveShadow = true
    return terrain
  }

  private createProps(chunk: WorldChunkConfig, root: THREE.Group): {
    trees: THREE.InstancedMesh
    shrubs: THREE.InstancedMesh
    rocks: THREE.InstancedMesh
  } {
    const treeCount = chunk.terrain === 'forest' ? 96 : chunk.terrain === 'snow_forest' ? 78
      : chunk.terrain === 'desert' ? 14 : chunk.terrain === 'steppe' ? 30 : 56
    const shrubCount = chunk.terrain === 'forest' ? 94 : chunk.terrain === 'snow_forest' ? 72
      : chunk.terrain === 'desert' ? 18 : chunk.terrain === 'steppe' ? 36 : 68
    const rockCount = chunk.terrain === 'forest' || chunk.terrain === 'snow_forest' ? 24
      : chunk.terrain === 'desert' || chunk.terrain === 'steppe' ? 16 : 20
    const treeKind = chunk.biome === 'watertown' ? 'cherry'
      : chunk.terrain === 'forest' || chunk.terrain === 'snow_forest' ? 'round' : 'pine'
    const treeGeometry = createMiniatureTreeGeometry(treeKind).clone()
    const shrubGeometry = createMiniatureShrubGeometry().clone()
    const rockGeometry = createRockGeometry().clone()
    const treeMaterial = getToonMaterial(BIOME_PALETTES[chunk.biome].grass, {
      vertexColors: treeGeometry.hasAttribute('color'),
      rimIntensity: 0.18,
    })
    const shrubColor = new THREE.Color(BIOME_PALETTES[chunk.biome].grass).offsetHSL(0.0, 0.02, -0.13)
    const shrubMaterial = getToonMaterial(shrubColor.getHex(), {
      vertexColors: shrubGeometry.hasAttribute('color'),
      rimIntensity: 0.12,
    })
    const rockMaterial = getToonMaterial(BIOME_PALETTES[chunk.biome].mountain, {
      vertexColors: rockGeometry.hasAttribute('color'),
      rimIntensity: 0.1,
    })
    treeGeometry.userData.chunkOwned = true
    shrubGeometry.userData.chunkOwned = true
    rockGeometry.userData.chunkOwned = true
    const trees = new THREE.InstancedMesh(treeGeometry, treeMaterial, treeCount)
    const shrubs = new THREE.InstancedMesh(shrubGeometry, shrubMaterial, shrubCount)
    const rocks = new THREE.InstancedMesh(rockGeometry, rockMaterial, rockCount)
    // 实例矩阵采用世界坐标，禁止按原点包围球误剔除整块植被。
    trees.frustumCulled = shrubs.frustumCulled = rocks.frustumCulled = false
    trees.castShadow = shrubs.castShadow = rocks.castShadow = true
    trees.receiveShadow = shrubs.receiveShadow = rocks.receiveShadow = true
    const matrix = new THREE.Matrix4()
    const chunkTowns = defaultTowns.filter((town) => chunk.townIds.includes(town.id))
    const clearForNature = (x: number, z: number, radius: number): boolean => {
      if (riverDistance(x, z) < radius + 2.8) return false
      if (configuredRoadDistance(x, z, this.config) < radius + 2.4) return false
      return chunkTowns.every((town) => Math.hypot(x - town.x, z - town.z) > radius + 5.5)
    }
    let treeIndex = 0
    for (let attempt = 0; attempt < treeCount * 9 && treeIndex < treeCount; attempt += 1) {
      const worldX = chunk.cx * this.config.chunkSize + 5 + hash2d(chunk.cx + attempt, chunk.cz + 3) * (this.config.chunkSize - 10)
      const worldZ = chunk.cz * this.config.chunkSize + 5 + hash2d(chunk.cx + 8, chunk.cz + attempt) * (this.config.chunkSize - 10)
      if (!clearForNature(worldX, worldZ, 1.25)) continue
      const grove = smoothNoise(worldX * 0.045 + chunk.cx * 4.2, worldZ * 0.045 + chunk.cz * 5.7)
      if (hash2d(attempt + chunk.cx * 17, chunk.cz * 23 + 5) > 0.38 + grove * 0.62) continue
      const scale = 0.78 + hash2d(attempt + 11, chunk.cz + 19) * 0.58
      matrix.compose(
        new THREE.Vector3(worldX, getWorldHeight(worldX, worldZ), worldZ),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, hash2d(attempt, chunk.cx) * Math.PI, 0)),
        new THREE.Vector3(scale, scale * (0.96 + grove * 0.22), scale),
      )
      trees.setMatrixAt(treeIndex++, matrix)
    }
    trees.count = treeIndex
    let shrubIndex = 0
    for (let attempt = 0; attempt < shrubCount * 8 && shrubIndex < shrubCount; attempt += 1) {
      const worldX = chunk.cx * this.config.chunkSize + 4 + hash2d(chunk.cx + attempt + 41, chunk.cz + 9) * (this.config.chunkSize - 8)
      const worldZ = chunk.cz * this.config.chunkSize + 4 + hash2d(chunk.cx + 15, chunk.cz + attempt + 37) * (this.config.chunkSize - 8)
      if (!clearForNature(worldX, worldZ, 0.48)) continue
      const grove = smoothNoise(worldX * 0.062 + 13, worldZ * 0.062 - 9)
      if (hash2d(attempt + 29, chunk.cz * 7 + 43) > 0.28 + grove * 0.72) continue
      const scale = 0.26 + grove * 0.30 + hash2d(attempt + 5, chunk.cx + 31) * 0.16
      matrix.compose(
        new THREE.Vector3(worldX, getWorldHeight(worldX, worldZ) + 0.02, worldZ),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, hash2d(attempt + 7, chunk.cx + 2) * Math.PI, 0)),
        new THREE.Vector3(scale, scale * (0.38 + grove * 0.24), scale),
      )
      shrubs.setMatrixAt(shrubIndex++, matrix)
    }
    shrubs.count = shrubIndex
    let rockIndex = 0
    for (let attempt = 0; attempt < rockCount * 8 && rockIndex < rockCount; attempt += 1) {
      const worldX = chunk.cx * this.config.chunkSize + 5 + hash2d(chunk.cx + attempt + 17, chunk.cz + 3) * (this.config.chunkSize - 10)
      const worldZ = chunk.cz * this.config.chunkSize + 5 + hash2d(chunk.cx + 8, chunk.cz + attempt + 13) * (this.config.chunkSize - 10)
      if (!clearForNature(worldX, worldZ, 0.75)) continue
      const nearBank = riverDistance(worldX, worldZ) > 2.8 && riverDistance(worldX, worldZ) < 9.2
      const bankBias = nearBank ? 0.84 : 0.36
      if (hash2d(attempt + 71, chunk.cz + 67) > bankBias) continue
      matrix.compose(
        new THREE.Vector3(worldX, getWorldHeight(worldX, worldZ), worldZ),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, hash2d(attempt + 3, chunk.cz) * Math.PI, 0)),
        new THREE.Vector3(0.8 + hash2d(attempt + 5, chunk.cx) * 0.5, 0.8 + hash2d(attempt + 5, chunk.cx) * 0.5, 0.8 + hash2d(attempt + 5, chunk.cx) * 0.5),
      )
      rocks.setMatrixAt(rockIndex++, matrix)
    }
    rocks.count = rockIndex
    trees.instanceMatrix.needsUpdate = true
    shrubs.instanceMatrix.needsUpdate = true
    rocks.instanceMatrix.needsUpdate = true
    root.add(trees, shrubs, rocks)
    return { trees, shrubs, rocks }
  }

  private createChunk(chunk: WorldChunkConfig): LoadedChunk {
    const root = new THREE.Group()
    root.name = chunk.id
    const terrain = this.createTerrain(chunk)
    root.add(terrain)
    const { trees, shrubs, rocks } = this.createProps(chunk, root)
    const townBuildings: TownBuildingInstance[] = []
    const townAuras: TownAuraInstance[] = []
    for (const town of defaultTowns.filter((entry) => chunk.townIds.includes(entry.id))) {
      const faction = this.townFactions.get(town.id) ?? town.faction
      const bannerHex = this.townBanners.get(town.id) ?? factionsJson.find(entry => entry.id === town.ownerFactionId)?.primaryColor
      const style: string = town.style === 'windmill-village' ? town.style
        : town.settlementType === 'castle' ? 'fortress' : town.settlementType === 'town' ? 'city' : town.settlementType ?? town.style ?? 'town'
      const townRoot = createMiniatureTown(style, faction, bannerHex)
      townRoot.name = town.id
      const townScale = style === 'fortress' || style === 'pass' ? 2.2
        : style === 'village' || style === 'windmill-village' ? 1.8 : 2.6
      townRoot.scale.setScalar(townScale)
      townRoot.traverse((object) => {
        const mesh = object as THREE.Mesh
        if (!mesh.geometry) return
        // 共享建筑几何只在退出场景时统一回收，小旗不增加阴影批次。
        mesh.castShadow = mesh.userData.isFactionBanner !== true && mesh.userData.isFactionFlag !== true
      })
      const height = getWorldHeight(town.x, town.z)
      townRoot.position.set(town.x, height, town.z)
      townRoot.updateMatrixWorld(true)
      const building = townRoot.children.find((object): object is THREE.Mesh =>
        object instanceof THREE.Mesh
        && object.name.startsWith('town-')
        && typeof object.geometry.userData.modularAssetId === 'string',
      )
      // 铭牌以城堡实体轮廓为准，旗杆与飘带不扩大建筑避让区。
      const bounds = new THREE.Box3().setFromObject(building ?? townRoot)
      this.townBounds.set(town.id, bounds)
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
      this.townAnchors.set(town.id, new THREE.Vector3(town.x, bounds.max.y + 0.12, town.z))
      townAuras.push({
        townId: town.id, x: town.x, y: height + 0.025, z: town.z,
        radius: style === 'fortress' || style === 'pass' ? 5.0 : style === 'village' || style === 'windmill-village' ? 3.35 : 4.0,
        color: faction === 'player' ? '#C83E37' : bannerHex ?? '#3A8C7D',
      })
    }
    this.scene.add(root)
    return { root, terrain, trees, shrubs, rocks, townIds: chunk.townIds, townBuildings, townAuras }
  }

  private rebuildTownBuildingBatches(): void {
    for (const batch of this.townBuildingBatches.values()) {
      batch.mesh.removeFromParent()
      batch.mesh.dispose()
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
      this.townBuildingBatches.set(assetId, { mesh: batch })
      this.scene.add(batch)
    }
    this.rebuildTownAuras()
  }

  private rebuildTownAuras(): void {
    this.townAuraIndices.clear()
    let index = 0
    const color = new THREE.Color()
    const matrix = new THREE.Matrix4()
    for (const loaded of this.loadedChunks.values()) {
      for (const aura of loaded.townAuras) {
        if (index >= 512) break
        matrix.compose(
          new THREE.Vector3(aura.x, aura.y, aura.z),
          new THREE.Quaternion(),
          new THREE.Vector3(aura.radius, aura.radius, aura.radius),
        )
        this.townAura.setMatrixAt(index, matrix)
        color.set(aura.color)
        this.townAura.setColorAt(index, color)
        this.townAuraIndices.set(aura.townId, index)
        index += 1
      }
    }
    this.townAura.count = index
    this.townAura.instanceMatrix.needsUpdate = true
    if (this.townAura.instanceColor) this.townAura.instanceColor.needsUpdate = true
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
      for (const townId of loaded.townIds) {
        this.townAnchors.delete(townId)
        this.townBounds.delete(townId)
      }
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

  getTownBounds(): ReadonlyMap<string, THREE.Box3> {
    return this.townBounds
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
    this.rebuildTownAuras()
  }

  // 水面直接沿 shader UV 演进，不改共享纹理状态，其他材质保持固定朝向。
  updateEnvironment(elapsedSeconds: number): void {
    this.environmentTime.value = elapsedSeconds
    for (const loaded of this.loadedChunks.values()) animateMiniatureFlags(loaded.root, elapsedSeconds)
  }

  setNightLightIntensity(intensity: number): void {
    this.nightLightIntensity = Math.max(0, intensity)
    setMiniatureTownNightIntensity(this.nightLightIntensity)
  }

  dispose(final = true): void {
    for (const loaded of this.loadedChunks.values()) {
      loaded.root.removeFromParent()
      disposeObject(loaded.root)
    }
    this.loadedChunks.clear()
    for (const batch of this.townBuildingBatches.values()) {
      batch.mesh.removeFromParent()
      batch.mesh.dispose()
    }
    this.townBuildingBatches.clear()
    if (final) {
      this.siegeTents.removeFromParent()
      this.siegeFlags.removeFromParent()
      this.townAura.removeFromParent()
      this.siegeTents.dispose()
      this.siegeFlags.dispose()
      this.townAura.dispose()
    }
    this.townAnchors.clear()
    this.townBounds.clear()
    this.townAuraIndices.clear()
    this.wantedChunks.clear()
    // terrainTexture 来自 ToonMaterialFactory 的共享缓存，由 OverworldScene.dispose() 统一释放。
    this.focusCx = Number.NaN
    this.focusCz = Number.NaN
  }
}
