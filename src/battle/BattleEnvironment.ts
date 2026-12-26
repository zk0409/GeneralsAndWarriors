import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { getModularNode } from '../engine/ModularAssetRegistry'
import { getToonMaterial } from '../engine/ToonMaterialFactory'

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

// Every surface is a repeatable 512² painting. Warm seams, grain and iron nails
// live in the texture rather than becoming extra draw calls or geometry.
export function createBattleSurfaceTexture(kind: SurfaceKind): THREE.Texture {
  const canvas = typeof document === 'undefined' ? undefined : document.createElement('canvas')
  if (!canvas) {
    const fallback = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
    fallback.needsUpdate = true
    return fallback
  }
  canvas.width = canvas.height = 512
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    const fallback = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
    fallback.needsUpdate = true
    return fallback
  }
  const random = seededRandom(kind === 'grass' ? 4103 : kind === 'stone' ? 4199 : 4211)
  ctx.fillStyle = kind === 'grass' ? '#A5CA7A' : kind === 'stone' ? '#A8A082' : '#B9905D'
  ctx.fillRect(0, 0, 512, 512)
  if (kind === 'grass') {
    const washes = ['126,173,95', '204,214,137', '96,153,92', '169,192,110', '226,220,158']
    for (let i = 0; i < 1150; i++) {
      const x = random() * 512, y = random() * 512
      const radius = 9 + random() * 54
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius)
      gradient.addColorStop(0, `rgba(${washes[i % washes.length]},0.14)`)
      gradient.addColorStop(1, `rgba(${washes[i % washes.length]},0)`)
      ctx.fillStyle = gradient
      // Paint wrapped copies so the watercolor has no dark tile border.
      for (const dx of [-512, 0, 512]) for (const dy of [-512, 0, 512]) {
        ctx.save()
        ctx.translate(dx, dy)
        ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
        ctx.restore()
      }
    }
    for (let i = 0; i < 4400; i++) {
      const x = random() * 512, y = random() * 512
      ctx.strokeStyle = i % 3 ? 'rgba(255,250,193,0.13)' : 'rgba(74,126,74,0.12)'
      ctx.lineWidth = 0.45 + random() * 0.75
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + random() * 2.6 - 1.3, y - 1.2 - random() * 3.6)
      ctx.stroke()
    }
  } else if (kind === 'stone') {
    for (let row = 0; row < 8; row++) for (let column = -1; column < 4; column++) {
      const x = column * 128 + (row % 2) * 64, y = row * 64
      ctx.fillStyle = ['#EDE1C8', '#E4D8BD', '#F2E8D0', '#DCD1B8'][Math.floor(random() * 4)]!
      ctx.beginPath()
      ctx.roundRect(x + 2.5, y + 2.5, 123, 59, 4)
      ctx.fill()
      ctx.strokeStyle = 'rgba(255,250,226,0.78)'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(x + 7, y + 5)
      ctx.lineTo(x + 119, y + 5)
      ctx.stroke()
      ctx.strokeStyle = 'rgba(128,116,87,0.24)'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(x + 7, y + 59)
      ctx.lineTo(x + 121, y + 59)
      ctx.stroke()
      for (let chip = 0; chip < 17; chip++) {
        ctx.fillStyle = chip % 3 ? 'rgba(255,252,226,0.18)' : 'rgba(144,132,100,0.17)'
        ctx.fillRect(x + 5 + random() * 116, y + 7 + random() * 48, 1 + random() * 6, 0.5 + random() * 2)
      }
      // Moss follows selected mortar joints instead of covering the ivory.
      if ((row + column) % 3 === 0) for (let moss = 0; moss < 11; moss++) {
        ctx.fillStyle = moss % 2 ? 'rgba(112,139,77,0.51)' : 'rgba(146,158,89,0.45)'
        ctx.beginPath()
        ctx.ellipse(x + 8 + random() * 114, y + 61 + random() * 3, 2 + random() * 7, 1 + random() * 3.2, 0, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  } else {
    for (let plank = 0; plank < 8; plank++) {
      const x = plank * 64
      ctx.fillStyle = ['#C5A16A', '#B98E58', '#D1AC76', '#BE975F'][plank % 4]!
      ctx.fillRect(x + 2, 0, 60, 512)
      ctx.fillStyle = '#846544'
      ctx.fillRect(x, 0, 2, 512)
      ctx.fillStyle = 'rgba(247,218,165,0.57)'
      ctx.fillRect(x + 3, 0, 2, 512)
      for (let grain = 0; grain < 22; grain++) {
        const gx = x + 6 + random() * 51
        ctx.strokeStyle = grain % 3 ? 'rgba(100,68,38,0.20)' : 'rgba(246,215,159,0.30)'
        ctx.lineWidth = 0.5 + random()
        ctx.beginPath()
        ctx.moveTo(gx, 0)
        ctx.bezierCurveTo(gx + 10, 150, gx - 9, 350, gx, 512)
        ctx.stroke()
      }
      for (const y of [20, 234, 490]) for (const dx of [11, 51]) {
        ctx.fillStyle = '#655C50'
        ctx.beginPath()
        ctx.arc(x + dx, y, 3.2, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#E0C79A'
        ctx.fillRect(x + dx - 1.4, y - 1.6, 1.5, 1.2)
      }
      const knotY = 60 + random() * 360
      ctx.strokeStyle = 'rgba(105,70,39,0.32)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.ellipse(x + 30, knotY, 5, 15, 0.1, 0, Math.PI * 2)
      ctx.stroke()
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.name = `Battle v4.1 ${kind} watercolor 512`
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = 4
  return texture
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
  private elapsed = 0

  constructor(private readonly world: THREE.Group, daySky: THREE.Group) {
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
      },
      vertexShader: `varying vec3 vSkyDirection;
        void main() {
          vSkyDirection = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position.z = gl_Position.w;
        }`,
      fragmentShader: `uniform float uTime; uniform float uNight;
        uniform vec3 uZenith; uniform vec3 uMiddle; uniform vec3 uHorizon;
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
          sky = mix(sky,cloud,cumulus*0.90*(1.0-uNight));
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
        const crest = 23 + Math.sin(angle * 5 + layer * 1.4) * 8
          + Math.abs(Math.sin(angle * 11 + layer * 0.7)) * 15
          + Math.sin(angle * 19 + 0.7) * 3.2
        const snowLine = crest - (crest > 32 ? 5 + Math.sin(angle * 37) * 2.4 : 0.2)
        for (let row = 0; row < 4; row++) {
          const y = row === 0 ? crest : row === 1 ? snowLine : row === 2 ? snowLine - 0.5 : -9
          const inset = row < 2 ? 0 : row === 2 ? -0.3 : -14
          positions.push(Math.cos(angle) * (radius + inset), y, Math.sin(angle) * (radius + inset))
          const color = row < 2 && crest > 32 ? snow : row === 3 ? foot : rock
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
    const material = ownToonMaterial(false)
    material.side = THREE.FrontSide
    material.map = texture
    const baseCompile = material.onBeforeCompile
    material.onBeforeCompile = (shader, renderer) => {
      baseCompile(shader, renderer)
      shader.uniforms.uTime = this.uTime
      shader.vertexShader = `varying vec3 vBattleGround;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>', `#include <begin_vertex>
          vBattleGround = (modelMatrix * vec4(transformed,1.0)).xyz;`,
      )
      shader.fragmentShader = `uniform float uTime; varying vec3 vBattleGround;
        float battleGroundHash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
        float battleGroundNoise(vec2 p) {
          vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(battleGroundHash(i),battleGroundHash(i+vec2(1,0)),f.x),
            mix(battleGroundHash(i+vec2(0,1)),battleGroundHash(i+vec2(1,1)),f.x),f.y);
        }\n${shader.fragmentShader}`.replace('#include <map_fragment>', `#include <map_fragment>
          vec2 p = vBattleGround.xz;
          float patches = battleGroundNoise(p*0.075)*0.65 + battleGroundNoise(p*0.24)*0.35;
          diffuseColor.rgb *= mix(vec3(0.72,0.84,0.60),vec3(1.06,1.04,0.87),smoothstep(0.2,0.8,patches));
          float windLight = sin(p.x*0.13+p.y*0.19-uTime*1.25)*sin(p.y*0.04-uTime*0.42);
          diffuseColor.rgb *= 1.0 + windLight*0.025;
          float center = 3.2*sin(p.y*0.032)+1.6*sin(p.y*0.075+0.8);
          float pathDistance = abs(p.x-center);
          float path = 1.0-smoothstep(3.0,5.2+patches*0.7,pathDistance);
          vec2 stoneUv = vec2((p.x-center)*0.88,p.y*0.65);
          float stoneRow = floor(stoneUv.y);
          vec2 stoneCell = fract(stoneUv+vec2(mod(stoneRow,2.0)*0.5,0.0));
          vec2 stoneEdge = abs(stoneCell-0.5);
          float stone = 1.0-smoothstep(0.37,0.47,max(stoneEdge.x,stoneEdge.y));
          float variation = battleGroundHash(floor(stoneUv+vec2(mod(stoneRow,2.0)*0.5,0.0)));
          vec3 pathColor = mix(vec3(0.40,0.35,0.25),vec3(0.69,0.63,0.47),stone);
          pathColor *= 0.93+variation*0.13;
          float wornCenter = 0.78+0.22*battleGroundNoise(p*0.48);
          diffuseColor.rgb = mix(diffuseColor.rgb,pathColor,path*wornCenter);
        `)
    }
    material.customProgramCacheKey = () => 'battle-v41-watercolor-ground-road'
    material.needsUpdate = true
    const geometry = new THREE.PlaneGeometry(420, 420).rotateX(-Math.PI / 2)
    const ground = this.keep(new THREE.Mesh(geometry, material), this.world)
    ground.name = '512 watercolor meadow and softly winding stone track'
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
