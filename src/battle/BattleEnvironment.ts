import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { getModularNode } from '../engine/ModularAssetRegistry'
import { getPaintedWoodTexture, getProceduralGroundTexture, getProceduralStoneWallTexture, getToonMaterial } from '../engine/ToonMaterialFactory'

type SurfaceKind = 'grass' | 'stone' | 'wood'
type WindMaterial = THREE.MeshToonMaterial
interface DecorationPart {
  geometry: THREE.BufferGeometry
  matrix: THREE.Matrix4
  tint?: THREE.Color
  replaceColor?: boolean
  breeze?: number
  rotor?: THREE.Vector3
}

const white = new THREE.Color('#FFFFFF')
const up = new THREE.Vector3(0, 1, 0)
const tempTransform = new THREE.Object3D()
const tempColor = new THREE.Color()

function seededRandom(initial: number): () => number {
  let state = initial >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

// Battle surfaces share the authored 1024px disk textures.
export function createBattleSurfaceTexture(kind: SurfaceKind): THREE.Texture {
  if (kind === 'grass') return getProceduralGroundTexture()
  if (kind === 'stone') return getProceduralStoneWallTexture()
  return getPaintedWoodTexture()
}

// GLBs carry their authored vertex palette but do not require generated UVs.
// Projecting in world metres keeps block size and grain scale consistent on
// stretched wall instances, gate planks and all existing Blender siege nodes.
export function createSiegeSurfaceMaterial(kind: 'stone' | 'wood', vertexColors = false): THREE.MeshToonMaterial {
  const material = getToonMaterial('#FFFFFF', {
    map: createBattleSurfaceTexture(kind), vertexColors, rimIntensity: 0.10,
  })
  const baseCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    baseCompile(shader, renderer)
    shader.vertexShader = `varying vec3 vBattleSurfacePosition;\nvarying vec3 vBattleSurfaceNormal;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 battleSurfacePosition = vec4(transformed, 1.0);
        vec3 battleSurfaceNormal = objectNormal;
        #ifdef USE_INSTANCING
          battleSurfacePosition = instanceMatrix * battleSurfacePosition;
          battleSurfaceNormal = mat3(instanceMatrix) * battleSurfaceNormal;
        #endif
        vBattleSurfacePosition = (modelMatrix * battleSurfacePosition).xyz;
        vBattleSurfaceNormal = normalize(mat3(modelMatrix) * battleSurfaceNormal);`)
    shader.fragmentShader = `varying vec3 vBattleSurfacePosition;\nvarying vec3 vBattleSurfaceNormal;\n${shader.fragmentShader}`
      .replace('#include <map_fragment>', `
        vec3 battleSurfaceAxis = abs(normalize(vBattleSurfaceNormal));
        vec2 battleSurfaceUv = battleSurfaceAxis.y > 0.56 ? vBattleSurfacePosition.xz
          : battleSurfaceAxis.x > battleSurfaceAxis.z ? vBattleSurfacePosition.zy : vBattleSurfacePosition.xy;
        vec3 battleSurfaceSample = texture2D(map, battleSurfaceUv * ${kind === 'stone' ? '0.25' : '0.27'}).rgb;
        diffuseColor.rgb *= mix(vec3(1.0), battleSurfaceSample, ${vertexColors ? '0.48' : '0.86'});`)
  }
  material.customProgramCacheKey = () => `battle-v41-surface-${kind}-${vertexColors}`
  return material
}

function ownToonMaterial(vertexColors = true): THREE.MeshToonMaterial {
  const source = getToonMaterial('#FFFFFF', {
    vertexColors, side: THREE.DoubleSide, rimIntensity: 0.07, rimColor: '#F8EECF',
  })
  const material = source.clone()
  material.onBeforeCompile = source.onBeforeCompile
  material.customProgramCacheKey = source.customProgramCacheKey
  return material
}

function roadCenter(z: number): number {
  return 3.2 * Math.sin(z * 0.032) + 1.6 * Math.sin(z * 0.075 + 0.8)
}

function makePlantGeometry(flowers: boolean): THREE.BufferGeometry {
  const positions: number[] = [], colors: number[] = []
  const pushTriangle = (a: number[], b: number[], c: number[], ca: THREE.Color, cb = ca, cc = ca): void => {
    positions.push(...a, ...b, ...c)
    for (const color of [ca, cb, cc]) colors.push(color.r, color.g, color.b)
  }
  const root = new THREE.Color('#547D49'), tip = new THREE.Color('#BDCF80')
  if (!flowers) {
    for (let blade = 0; blade < 5; blade++) {
      const angle = blade * 2.39996
      const x = Math.cos(angle) * 0.12, z = Math.sin(angle) * 0.12
      const dx = Math.cos(angle + 0.8), dz = Math.sin(angle + 0.8)
      const height = 0.32 + (blade % 3) * 0.105, width = 0.032
      const a = [x - dx * width, 0, z - dz * width], b = [x + dx * width, 0, z + dz * width]
      const c = [x + dx * 0.02, height * 0.55, z + dz * 0.02]
      const d = [x + dx * 0.06, height * 0.55, z + dz * 0.06]
      const e = [x + dx * 0.14, height, z + dz * 0.14]
      pushTriangle(a, b, c, root, root, tip)
      pushTriangle(b, d, c, root, tip, tip)
      pushTriangle(c, d, e, tip)
    }
  } else {
    const green = new THREE.Color('#71945D'), petal = new THREE.Color('#FFF8E5'), heart = new THREE.Color('#E6B957')
    pushTriangle([-0.012, 0, 0], [0.012, 0, 0], [0.02, 0.4, 0], green)
    pushTriangle([0, 0, -0.012], [0, 0.4, 0.02], [0, 0, 0.012], green)
    pushTriangle([0, 0.15, 0], [-0.16, 0.24, 0.035], [-0.02, 0.26, 0.01], green)
    for (let lobe = 0; lobe < 5; lobe++) {
      const angle = lobe / 5 * Math.PI * 2
      const x = Math.cos(angle), z = Math.sin(angle)
      const a = [x * 0.028, 0.395, z * 0.028]
      const b = [x * 0.13 - z * 0.05, 0.41, z * 0.13 + x * 0.05]
      const c = [x * 0.19, 0.445, z * 0.19]
      const d = [x * 0.13 + z * 0.05, 0.41, z * 0.13 - x * 0.05]
      pushTriangle(a, b, c, petal)
      pushTriangle(a, c, d, petal)
      pushTriangle([0, 0.422, 0], [x * 0.046, 0.423, z * 0.046], [Math.cos(angle + 1.26) * 0.046, 0.423, Math.sin(angle + 1.26) * 0.046], heart)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  return geometry
}

function makeTentGeometry(): THREE.BufferGeometry {
  // Roof overlaps the canvas walls by 8 cm; every skirt ends on ground y=0.
  const p: number[] = [], c: number[] = []
  const triangle = (a: number[], b: number[], d: number[], hex: string): void => {
    p.push(...a, ...b, ...d)
    const color = tempColor.set(hex)
    for (let i = 0; i < 3; i++) c.push(color.r, color.g, color.b)
  }
  const a = [-4, 2.45, -3], b = [4, 2.45, -3], d = [4, 2.45, 3], e = [-4, 2.45, 3]
  const ridgeA = [0, 5.15, -3.2], ridgeB = [0, 5.15, 3.2]
  triangle(a, b, ridgeA, '#EEE4C7')
  triangle(a, ridgeA, ridgeB, '#FFF0D4')
  triangle(a, ridgeB, e, '#F5E9CE')
  triangle(b, d, ridgeB, '#D4B3B0')
  triangle(b, ridgeB, ridgeA, '#DDBFBC')
  triangle(e, ridgeB, d, '#F5E7C9')
  for (const x of [-3.85, 3.85]) {
    triangle([x, 0, -2.85], [x, 2.53, -2.85], [x, 2.53, 2.85], '#E7D8B8')
    triangle([x, 0, -2.85], [x, 2.53, 2.85], [x, 0, 2.85], '#DAC8A8')
  }
  triangle([-3.85, 0, -2.85], [3.85, 2.53, -2.85], [-3.85, 2.53, -2.85], '#E7D8B8')
  triangle([-3.85, 0, -2.85], [3.85, 0, -2.85], [3.85, 2.53, -2.85], '#E7D8B8')
  for (const side of [-1, 1]) {
    triangle([side * 3.85, 0, 2.85], [side * 3.85, 2.53, 2.85], [side * 0.45, 2.53, 2.85], '#D8B3AE')
    triangle([side * 3.85, 0, 2.85], [side * 0.45, 2.53, 2.85], [side * 1.1, 0, 2.85], '#E8C9BB')
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(c, 3))
  geometry.computeVertexNormals()
  return geometry
}

export class BattleEnvironment {
  private readonly uTime = { value: 0 }
  private readonly geometries: THREE.BufferGeometry[] = []
  private readonly materials: THREE.Material[] = []
  private readonly textures: THREE.Texture[] = []
  private readonly objects: THREE.Object3D[] = []
  private readonly skies: THREE.Mesh[] = []
  private readonly cloudAtlas = new THREE.TextureLoader().load(
    `${import.meta.env.BASE_URL}textures/sky/T_Cumulus_Atlas.png`,
    texture => {
      texture.colorSpace = THREE.SRGBColorSpace
      texture.wrapS = THREE.ClampToEdgeWrapping
      texture.wrapT = THREE.ClampToEdgeWrapping
      texture.minFilter = THREE.LinearFilter
      texture.magFilter = THREE.LinearFilter
      texture.generateMipmaps = false
      texture.needsUpdate = true
    },
  )
  private elapsed = 0

  constructor(private readonly world: THREE.Group, daySky: THREE.Group) {
    this.textures.push(this.cloudAtlas)
    this.addBackdrop(daySky, false)
    this.addGround()
    this.addPlants(false, 2000)
    this.addPlants(true, 400)
    this.addAirParticles()
    this.addDecorations()
    world.userData.environmentDrawCalls = 7
    world.userData.grassClumps = 2000
    world.userData.flowers = 400
    world.userData.airParticles = 120
  }

  private keep<T extends THREE.Object3D>(object: T, parent: THREE.Group): T {
    this.objects.push(object)
    parent.add(object)
    return object
  }

  addNightBackdrop(parent: THREE.Group): void { this.addBackdrop(parent, true) }

  private addBackdrop(parent: THREE.Group, night: boolean): void {
    const geometry = new THREE.SphereGeometry(330, 40, 24)
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
      uniforms: {
        uTime: this.uTime,
        uNight: { value: night ? 1 : 0 },
        uZenith: { value: new THREE.Color(night ? '#172950' : '#3688E6') },
        uMiddle: { value: new THREE.Color(night ? '#29466D' : '#8AD4FF') },
        uHorizon: { value: new THREE.Color(night ? '#687A9A' : '#FFF2D4') },
        uCloudAtlas: { value: this.cloudAtlas },
      },
      vertexShader: `varying vec3 vSkyDirection;
        void main() {
          vSkyDirection = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position.z = gl_Position.w;
        }`,
      fragmentShader: `uniform float uTime; uniform float uNight;
        uniform vec3 uZenith; uniform vec3 uMiddle; uniform vec3 uHorizon;
        uniform sampler2D uCloudAtlas;
        varying vec3 vSkyDirection;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
        }
        float fbm(vec2 p) {
          return noise(p)*0.54 + noise(p*2.03+7.1)*0.28 + noise(p*4.07+17.3)*0.13 + noise(p*8.1)*0.05;
        }
        void main() {
          vec3 dir = normalize(vSkyDirection);
          float height = max(0.0, dir.y);
          vec3 sky = mix(uHorizon, uMiddle, smoothstep(0.0, 0.25, height));
          sky = mix(sky, uZenith, smoothstep(0.18, 0.93, height));
          vec3 sunDir = normalize(vec3(-0.56,0.48,-0.68));
          float sunAngle = max(dot(dir,sunDir),0.0);
          float halo = pow(sunAngle,28.0)*0.14 + pow(sunAngle,170.0)*0.25;
          sky = mix(sky, vec3(1.0,0.92,0.71), halo*(1.0-uNight));
          sky = mix(sky, vec3(1.0,0.97,0.85), smoothstep(0.9975,0.9994,sunAngle)*(1.0-uNight)*0.95);
          vec2 cloudUv = dir.xz / max(0.16,dir.y+0.18) * 1.9 + vec2(uTime*0.003, uTime*0.001);
          float cloudNoise = fbm(cloudUv + noise(cloudUv*0.45)*0.65);
          float cumulus = smoothstep(0.53,0.73,cloudNoise);
          cumulus *= smoothstep(0.015,0.13,height)*(1.0-smoothstep(0.64,0.88,height));
          vec3 cloud = mix(vec3(0.69,0.80,0.88),vec3(1.0,0.98,0.91),smoothstep(0.53,0.82,cloudNoise));
          // The authored atlas supplies the cloud silhouette and soft cel shading.
          // Four horizontal banks are sampled around the horizon; alpha keeps the
          // painted sky visible between clusters, while a restrained noise fallback
          // avoids a blank frame before the image is decoded.
          float azimuth = atan(dir.z, dir.x) / 6.2831853 + 0.5;
          float atlasV = clamp((height - 0.02) / 0.62, 0.0, 1.0);
          float atlasX0 = fract(azimuth * 0.72 + uTime * 0.0022);
          float atlasX1 = fract(azimuth * 0.43 - uTime * 0.0014 + 0.37);
          float atlasX2 = fract(azimuth * 0.57 + uTime * 0.0011 + 0.63);
          float atlasX3 = fract(azimuth * 0.31 - uTime * 0.0018 + 0.19);
          vec4 atlas0 = texture2D(uCloudAtlas, vec2(atlasX0, 0.01 + atlasV * 0.23));
          vec4 atlas1 = texture2D(uCloudAtlas, vec2(atlasX1, 0.26 + atlasV * 0.23));
          vec4 atlas2 = texture2D(uCloudAtlas, vec2(atlasX2, 0.51 + atlasV * 0.23));
          vec4 atlas3 = texture2D(uCloudAtlas, vec2(atlasX3, 0.76 + atlasV * 0.23));
          float atlasAlpha = max(max(atlas0.a, atlas1.a * 0.76), max(atlas2.a * 0.58, atlas3.a * 0.42));
          vec3 atlasColor = atlas0.rgb * atlas0.a
            + atlas1.rgb * atlas1.a * 0.76
            + atlas2.rgb * atlas2.a * 0.58
            + atlas3.rgb * atlas3.a * 0.42;
          atlasColor /= max(atlasAlpha, 0.001);
          float belt = smoothstep(0.015,0.075,height) * (1.0-smoothstep(0.42,0.64,height));
          float authoredCloud = atlasAlpha * belt * (1.0-uNight);
          sky = mix(sky, atlasColor, authoredCloud * 0.82);
          sky = mix(sky,cloud,cumulus*0.16*(1.0-uNight));
          gl_FragColor = vec4(sky,1.0);
          #include <colorspace_fragment>
        }`,
    })
    const sky = this.keep(new THREE.Mesh(geometry, material), parent)
    sky.name = night ? 'Moonlit continuous sky' : 'Cobalt watercolor sky with soft sun and cumulus'
    sky.renderOrder = -10
    sky.frustumCulled = false
    this.skies.push(sky)
    this.geometries.push(geometry)
    this.materials.push(material)

    const positions: number[] = [], colors: number[] = [], indices: number[] = []
    const segments = 240
    for (let layer = 0; layer < 2; layer++) {
      const base = positions.length / 3
      const radius = layer === 0 ? 246 : 194
      const rock = new THREE.Color(night ? '#354660' : layer === 0 ? '#8BAFC0' : '#587F98')
      const foot = new THREE.Color(night ? '#536079' : layer === 0 ? '#C8D4C7' : '#9BB9B8')
      const snow = new THREE.Color(night ? '#A9B9CA' : '#EFF1E3')
      for (let i = 0; i <= segments; i++) {
        const angle = i / segments * Math.PI * 2
        const crest = 13 + Math.sin(angle * 5 + layer * 1.4) * 4.5
          + Math.abs(Math.sin(angle * 11 + layer * 0.7)) * 8
          + Math.sin(angle * 19 + 0.7) * 1.8
        const snowLine = crest - (crest > 19 ? 3.5 + Math.sin(angle * 37) * 1.3 : 0.2)
        for (let row = 0; row < 4; row++) {
          const y = row === 0 ? crest : row === 1 ? snowLine : row === 2 ? snowLine - 0.5 : -9
          const inset = row < 2 ? 0 : row === 2 ? -0.3 : -14
          positions.push(Math.cos(angle) * (radius + inset), y, Math.sin(angle) * (radius + inset))
          const color = row < 2 && crest > 19 ? snow : row === 3 ? foot : rock
          tempColor.copy(color).multiplyScalar(0.96 + Math.sin(angle * 13 + layer) * 0.04)
          colors.push(tempColor.r, tempColor.g, tempColor.b)
        }
      }
      for (let i = 0; i < segments; i++) for (let row = 0; row < 3; row++) {
        const a = base + i * 4 + row, b = a + 4
        indices.push(a, b, a + 1, b, b + 1, a + 1)
      }
    }
    const ridgeGeometry = new THREE.BufferGeometry()
    ridgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    ridgeGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    ridgeGeometry.setIndex(indices)
    ridgeGeometry.computeVertexNormals()
    const ridgeMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false, fog: false })
    const ridge = this.keep(new THREE.Mesh(ridgeGeometry, ridgeMaterial), parent)
    ridge.name = 'Two continuous indigo snow mountain silhouettes'
    ridge.frustumCulled = false
    this.geometries.push(ridgeGeometry)
    this.materials.push(ridgeMaterial)
  }

  private addGround(): void {
    const texture = createBattleSurfaceTexture('grass')
    texture.repeat.set(42, 42)
    this.textures.push(texture)
    const stoneTexture = createBattleSurfaceTexture('stone')
    this.textures.push(stoneTexture)
    const material = ownToonMaterial(false)
    material.side = THREE.FrontSide
    material.map = texture
    const baseCompile = material.onBeforeCompile
    material.onBeforeCompile = (shader, renderer) => {
      baseCompile(shader, renderer)
      shader.uniforms.uTime = this.uTime
      shader.uniforms.uStoneMap = { value: stoneTexture }
      shader.vertexShader = `varying vec3 vBattleGround;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>', `#include <begin_vertex>
          vBattleGround = (modelMatrix * vec4(transformed,1.0)).xyz;`,
      )
      shader.fragmentShader = `uniform float uTime; uniform sampler2D uStoneMap; varying vec3 vBattleGround;\n${shader.fragmentShader}`.replace('#include <map_fragment>', `#include <map_fragment>
          vec2 p = vBattleGround.xz;
          float windLight = sin(p.x*0.13+p.y*0.19-uTime*1.25)*sin(p.y*0.04-uTime*0.42);
          diffuseColor.rgb *= 1.0 + windLight*0.025;
          float center = 3.2*sin(p.y*0.032)+1.6*sin(p.y*0.075+0.8);
          float pathDistance = abs(p.x-center);
          float path = 1.0-smoothstep(3.0,5.2,pathDistance);
          vec2 stoneUv = vec2((p.x-center)*0.14,p.y*0.14);
          vec3 stonePaint = texture2D(uStoneMap, stoneUv).rgb * vec3(1.00,0.91,0.77);
          diffuseColor.rgb = mix(diffuseColor.rgb,stonePaint,path*0.94);
        `)
    }
    material.customProgramCacheKey = () => 'battle-v42-painted-ground-stone-road'
    material.needsUpdate = true
    const geometry = new THREE.PlaneGeometry(420, 420).rotateX(-Math.PI / 2)
    const ground = this.keep(new THREE.Mesh(geometry, material), this.world)
    ground.name = '1024 hand-painted meadow and tiled stone track'
    ground.position.y = -0.065
    ground.receiveShadow = true
    this.geometries.push(geometry)
    this.materials.push(material)
  }

  private plantMaterial(): WindMaterial {
    const material = ownToonMaterial()
    const baseCompile = material.onBeforeCompile
    material.onBeforeCompile = (shader, renderer) => {
      baseCompile(shader, renderer)
      shader.uniforms.uTime = this.uTime
      shader.vertexShader = `uniform float uTime;\n${shader.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
        float breezePhase = instanceMatrix[3].x*0.25 + instanceMatrix[3].z*0.17;
        float bend = transformed.y*transformed.y;
        transformed.x += (sin(breezePhase-uTime*1.8)*0.16+sin(breezePhase*0.31-uTime*0.7)*0.11)*bend;
        transformed.z += cos(breezePhase*0.72-uTime*1.25)*0.15*bend;`)
    }
    material.customProgramCacheKey = () => 'battle-v41-instanced-plant-wind'
    return material
  }

  private addPlants(flowers: boolean, count: number): void {
    const geometry = makePlantGeometry(flowers)
    const material = this.plantMaterial()
    const mesh = this.keep(new THREE.InstancedMesh(geometry, material, count), this.world)
    mesh.name = flowers ? '400 instanced meadow flowers with uTime wind' : '2000 instanced three dimensional grass clumps with uTime wind'
    mesh.frustumCulled = false
    const random = seededRandom(flowers ? 4871 : 4867)
    const palettes = flowers ? ['#FFF6DF', '#F3CBD7', '#FFF0B6', '#E5DFEA'] : ['#FFFFFF', '#D9E3B6', '#B5CC99', '#E4D99F']
    for (let i = 0; i < count; i++) {
      let x = 0, z = 0
      for (let attempt = 0; attempt < 40; attempt++) {
        const extent = i % 5 < 3 ? 53 : 79
        x = (random() - 0.5) * extent * 2
        z = (random() - 0.5) * extent * 2
        if (Math.abs(x - roadCenter(z)) > 5.1 + random() * 1.4) break
      }
      tempTransform.position.set(x, -0.045, z)
      tempTransform.rotation.set(0, random() * Math.PI * 2, 0)
      const scale = flowers ? 0.85 + random() * 0.8 : 0.8 + random() * 0.85
      tempTransform.scale.setScalar(scale)
      tempTransform.updateMatrix()
      mesh.setMatrixAt(i, tempTransform.matrix)
      mesh.setColorAt(i, tempColor.set(palettes[i % palettes.length]!))
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    this.geometries.push(geometry)
    this.materials.push(material)
  }

  private addAirParticles(): void {
    const count = 120, random = seededRandom(4807)
    const positions = new Float32Array(count * 3), seeds = new Float32Array(count), colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      positions.set([(random() - 0.5) * 152, 0.7 + random() * 8, (random() - 0.5) * 152], i * 3)
      seeds[i] = random() * 20
      tempColor.set(i % 3 === 0 ? '#F3C9D8' : i % 3 === 1 ? '#FFF1C2' : '#F7F9DC')
      colors.set([tempColor.r, tempColor.g, tempColor.b], i * 3)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    const material = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uTime }, transparent: true, depthWrite: false, vertexColors: true, toneMapped: false,
      vertexShader: `uniform float uTime; attribute float aSeed; varying vec3 vColor; varying float vSeed;
        void main() {
          vColor = color; vSeed = aSeed;
          vec3 p=position;
          p.x += sin(uTime*0.23+aSeed)*1.9 + sin(uTime*0.07+aSeed)*0.8;
          p.z += cos(uTime*0.16+aSeed)*1.5;
          p.y += sin(uTime*0.4+aSeed)*0.65;
          vec4 mvPosition=modelViewMatrix*vec4(p,1.0);
          gl_PointSize=clamp((9.0+sin(aSeed)*2.0)*65.0/max(1.0,-mvPosition.z),1.0,5.3);
          gl_Position=projectionMatrix*mvPosition;
        }`,
      fragmentShader: `varying vec3 vColor; varying float vSeed;
        void main() {
          vec2 p=gl_PointCoord-0.5;
          float shape=length(p*vec2(1.0,1.45+sin(vSeed)*0.4));
          float alpha=(1.0-smoothstep(0.16,0.5,shape))*0.62;
          if(alpha<0.025) discard;
          gl_FragColor=vec4(vColor,alpha);
          #include <colorspace_fragment>
        }`,
    })
    const particles = this.keep(new THREE.Points(geometry, material), this.world)
    particles.name = '120 drifting sun motes and watercolor petals'
    particles.frustumCulled = false
    this.geometries.push(geometry)
    this.materials.push(material)
  }

  private addDecorations(): void {
    const parts: DecorationPart[] = []
    const random = seededRandom(4951)
    const matrixAt = (x: number, y: number, z: number, scale: number, yaw = 0): THREE.Matrix4 =>
      new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(up, yaw), new THREE.Vector3(scale, scale, scale))
    const addNode = (asset: string, nodeName: string, matrix: THREE.Matrix4, breeze = 0, tint?: THREE.Color): void => {
      const node = getModularNode(asset, nodeName)
      if (!(node instanceof THREE.Mesh)) return
      node.updateMatrix()
      const transformed = new THREE.Matrix4().multiplyMatrices(matrix, node.matrix)
      parts.push({ geometry: node.geometry, matrix: transformed, breeze, tint })
    }
    for (let i = 0; i < 106; i++) {
      const angle = i / 106 * Math.PI * 2 + random() * 0.10
      const radius = 88 + random() * 20
      const kind = i % 7 < 3 ? 'round' : i % 7 < 5 ? 'cherry' : 'pine'
      const matrix = matrixAt(Math.cos(angle) * radius, -0.03, Math.sin(angle) * radius, 3.2 + random() * 2.0, random() * Math.PI * 2)
      addNode(`tree-${kind}`, `SM_tree_${kind}`, matrix, 0.025)
    }
    for (const [x, z, size] of [[-57, -83, 5.2], [76, -62, 5.8], [94, 29, 4.5]]) {
      const matrix = matrixAt(x!, -0.03, z!, size!)
      addNode('windmill-village', 'SM_windmill_village', matrix)
      const blades = getModularNode('windmill-village', 'Windmill_Blades')
      if (blades instanceof THREE.Mesh) {
        blades.updateMatrix()
        const transformed = new THREE.Matrix4().multiplyMatrices(matrix, blades.matrix)
        parts.push({ geometry: blades.geometry, matrix: transformed, rotor: new THREE.Vector3().setFromMatrixPosition(transformed) })
      }
    }
    const rock = new THREE.IcosahedronGeometry(1, 1)
    const rockPosition = rock.getAttribute('position')
    for (let i = 0; i < rockPosition.count; i++) {
      rockPosition.setXYZ(i, rockPosition.getX(i) * (0.85 + random() * 0.3), rockPosition.getY(i) * 0.55, rockPosition.getZ(i) * (0.75 + random() * 0.25))
    }
    rock.computeVertexNormals()
    for (let i = 0; i < 35; i++) {
      const angle = random() * Math.PI * 2, radius = 75 + random() * 37
      parts.push({ geometry: rock, matrix: matrixAt(Math.cos(angle) * radius, 0.3, Math.sin(angle) * radius, 1.4 + random() * 3.3, angle), tint: new THREE.Color(i % 3 ? '#AAB7A5' : '#B9B6A3') })
    }
    const tent = makeTentGeometry()
    const camp = matrixAt(-43, 0, 63, 1.25, Math.PI * 0.85)
    parts.push({ geometry: tent, matrix: camp })
    for (const [x, z, color] of [[-49, 58, '#C55960'], [-36, 66, '#C55960'], [67, -53, '#4C7C9F'], [-66, -64, '#4C7C9F']] as const) {
      const matrix = matrixAt(x, 0, z, 4.5)
      addNode('faction-banner', 'Banner_Staff', matrix)
      addNode('faction-banner', 'Banner_Flag', matrix, 0.18, new THREE.Color(color))
    }
    const transformedParts = parts.map((part, index) => {
      const clone = part.geometry.clone()
      const geometry = clone.index ? clone.toNonIndexed() : clone
      if (geometry !== clone) clone.dispose()
      geometry.applyMatrix4(part.matrix)
      for (const name of Object.keys(geometry.attributes)) {
        if (!['position', 'normal', 'color'].includes(name)) geometry.deleteAttribute(name)
      }
      const position = geometry.getAttribute('position')
      const sourceColor = geometry.getAttribute('color')
      const colors = new Float32Array(position.count * 3), breeze = new Float32Array(position.count * 2), rotor = new Float32Array(position.count * 4)
      for (let i = 0; i < position.count; i++) {
        tempColor.copy(white)
        if (sourceColor && !part.replaceColor) tempColor.setRGB(sourceColor.getX(i), sourceColor.getY(i), sourceColor.getZ(i))
        if (part.tint) tempColor.multiply(part.tint)
        colors.set([tempColor.r, tempColor.g, tempColor.b], i * 3)
        breeze.set([part.breeze ?? 0, index * 1.71], i * 2)
        if (part.rotor) rotor.set([part.rotor.x, part.rotor.y, part.rotor.z, 1], i * 4)
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      geometry.setAttribute('aBreeze', new THREE.BufferAttribute(breeze, 2))
      geometry.setAttribute('aRotor', new THREE.BufferAttribute(rotor, 4))
      return geometry
    })
    const geometry = mergeGeometries(transformedParts, false)
    for (const part of transformedParts) part.dispose()
    rock.dispose()
    tent.dispose()
    if (!geometry) return
    geometry.clearGroups()
    const material = ownToonMaterial()
    const baseCompile = material.onBeforeCompile
    material.onBeforeCompile = (shader, renderer) => {
      baseCompile(shader, renderer)
      shader.uniforms.uTime = this.uTime
      shader.vertexShader = `uniform float uTime; attribute vec2 aBreeze; attribute vec4 aRotor;\n${shader.vertexShader}`
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          if(aRotor.w>0.5) {
            float rotorAngle=uTime*0.34;
            vec2 rotorLocal=transformed.xy-aRotor.xy;
            transformed.xy=aRotor.xy+mat2(cos(rotorAngle),sin(rotorAngle),-sin(rotorAngle),cos(rotorAngle))*rotorLocal;
          }
          transformed.x += sin(uTime*1.6+aBreeze.y+transformed.y*0.8)*aBreeze.x;
          transformed.z += cos(uTime*1.2+aBreeze.y)*aBreeze.x*0.45;`)
    }
    material.customProgramCacheKey = () => 'battle-v41-merged-glb-dressing-windmill-flags'
    const decoration = this.keep(new THREE.Mesh(geometry, material), this.world)
    decoration.name = 'Batched Blender GLB trees windmills banners rocks and marshal tent'
    decoration.frustumCulled = false
    this.geometries.push(geometry)
    this.materials.push(material)
  }

  update(dt: number, camera: THREE.Camera): void {
    this.elapsed += dt
    this.uTime.value = this.elapsed
    // The sky follows translation only. Mountain silhouettes remain in world
    // space, retaining parallax when the player crosses the open battlefield.
    for (const sky of this.skies) sky.position.copy(camera.position)
  }

  dispose(): void {
    for (const object of this.objects) {
      if (object instanceof THREE.InstancedMesh) object.dispose()
      object.removeFromParent()
    }
    for (const geometry of this.geometries) geometry.dispose()
    for (const material of this.materials) material.dispose()
    for (const texture of this.textures) texture.dispose()
    this.objects.length = this.geometries.length = this.materials.length = this.textures.length = this.skies.length = 0
  }
}
