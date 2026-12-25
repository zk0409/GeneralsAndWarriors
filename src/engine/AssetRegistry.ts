import * as THREE from 'three'
import { modelRegistry } from '../assets/ModelRegistry'

type ModelFallbackFactory = () => THREE.Object3D | Promise<THREE.Object3D>

interface PortraitPalette {
  cloth: string
  clothShadow: string
  armor: string
  armorShadow: string
  accent: string
  hair: string
  hairLight: string
  hairShadow: string
  eye: string
  background: string
}

const PORTRAIT_PALETTES: Record<'commander' | 'ranger' | 'noble' | 'enemy', PortraitPalette> = {
  commander: {
    cloth: '#ED8189',
    clothShadow: '#C65E79',
    armor: '#EDF6FF',
    armorShadow: '#B9CDE8',
    accent: '#E9BC67',
    hair: '#58749E',
    hairLight: '#93B3D6',
    hairShadow: '#3E557D',
    eye: '#5DAFE3',
    background: '#E5F3FF',
  },
  ranger: {
    cloth: '#74C4A5',
    clothShadow: '#459C8D',
    armor: '#F3F4DB',
    armorShadow: '#C3D9C0',
    accent: '#D9B565',
    hair: '#AC825C',
    hairLight: '#E3BD85',
    hairShadow: '#80604E',
    eye: '#58B99D',
    background: '#E9F7DF',
  },
  noble: {
    cloth: '#B09ADD',
    clothShadow: '#8C78BA',
    armor: '#F7F1FF',
    armorShadow: '#D6C9EA',
    accent: '#E8BE6B',
    hair: '#DFBA78',
    hairLight: '#FFE7B0',
    hairShadow: '#B48B59',
    eye: '#A18DDE',
    background: '#F3EAFF',
  },
  enemy: {
    cloth: '#929FD7',
    clothShadow: '#7579B5',
    armor: '#EAF2FF',
    armorShadow: '#B7C7E2',
    accent: '#D7B987',
    hair: '#CCDCEB',
    hairLight: '#F7F9FF',
    hairShadow: '#98B0CE',
    eye: '#C57B9F',
    background: '#E9EEFF',
  },
}

function getPortraitPalette(assetId: string): PortraitPalette {
  const normalizedId = assetId.toLowerCase()
  if (normalizedId.includes('commander')) return PORTRAIT_PALETTES.commander
  if (normalizedId.includes('ranger')) return PORTRAIT_PALETTES.ranger
  if (normalizedId.includes('noble')) return PORTRAIT_PALETTES.noble
  return PORTRAIT_PALETTES.enemy
}

// 明亮赛璐璐半身立绘：分层发束、虹膜高光与各职业的披风铠甲均为内置矢量。
export function createFallbackPortraitUrl(assetId: string): string {
  const palette = getPortraitPalette(assetId)
  const normalizedId = assetId.toLowerCase()
  const headpiece = normalizedId.includes('commander')
    ? `<path d="M157 66Q166 24 198 18Q197 51 171 72Z" fill="#FFF6E7" stroke="${palette.accent}" stroke-width="2"/>
       <path d="M167 65 190 28M174 53l15-3m-11-6 10-2" fill="none" stroke="${palette.cloth}" stroke-width="2" stroke-linecap="round"/>
       <path d="M85 86Q128 67 171 86L168 94Q128 80 88 95Z" fill="${palette.accent}" stroke="#8E7B63" stroke-width="1.5"/>
       <path d="m128 77 9 10-9 12-9-12Z" fill="${palette.eye}" stroke="#FFF4CC" stroke-width="2"/>`
    : normalizedId.includes('ranger')
      ? `<path d="M159 72Q176 26 201 36Q196 66 167 84Z" fill="${palette.cloth}" stroke="${palette.clothShadow}" stroke-width="2"/>
         <path d="m168 75 23-30m-15 17 12-2m-7-8 9-2" fill="none" stroke="#E3F8C7" stroke-width="2" stroke-linecap="round"/>
         <path d="M88 87Q126 75 164 85" fill="none" stroke="${palette.accent}" stroke-width="4" stroke-linecap="round"/>
         <path d="m163 78 7 9-9 10-6-10Z" fill="#F4F7CA" stroke="${palette.accent}" stroke-width="2"/>`
      : normalizedId.includes('noble')
        ? `<path d="m88 87 1-17 19 9 20-23 20 23 19-9 1 17Q128 74 88 87Z" fill="#FFF1BF" stroke="${palette.accent}" stroke-width="2"/>
           <path d="m128 65 6 10-6 9-6-9Z" fill="${palette.eye}" stroke="#FFFFFF" stroke-width="1.5"/>
           <circle cx="92" cy="72" r="3" fill="#FFFFFF"/><circle cx="164" cy="72" r="3" fill="#FFFFFF"/>`
        : `<path d="m85 85-12-17 20 7m78 10 12-17-20 7" fill="${palette.armor}" stroke="${palette.armorShadow}" stroke-width="2"/>
           <path d="M91 88Q128 77 165 88" fill="none" stroke="${palette.accent}" stroke-width="4" stroke-linecap="round"/>
           <path d="m128 77 7 9-7 10-7-10Z" fill="${palette.eye}" stroke="#FFF4DC" stroke-width="2"/>`
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="256" height="320" viewBox="0 0 256 320" role="img" aria-label="Fantasy hero portrait">
      <defs>
        <linearGradient id="paper" x2=".8" y2="1">
          <stop stop-color="${palette.background}"/>
          <stop offset="1" stop-color="#FFFAE9"/>
        </linearGradient>
        <linearGradient id="iris" x2="0" y2="1">
          <stop stop-color="#425875"/>
          <stop offset=".48" stop-color="${palette.eye}"/>
          <stop offset="1" stop-color="#D2F5EF"/>
        </linearGradient>
        <clipPath id="portrait-clip"><rect width="256" height="320" rx="22"/></clipPath>
      </defs>
      <g clip-path="url(#portrait-clip)">
        <rect width="256" height="320" fill="url(#paper)"/>
        <circle cx="128" cy="124" r="93" fill="#FFFFFF" opacity=".7"/>
        <circle cx="128" cy="124" r="104" fill="none" stroke="${palette.accent}" stroke-width="1" opacity=".45"/>
        <path d="M4 227Q37 194 71 214T136 205T208 214T269 189V320H0Z" fill="${palette.background}" opacity=".8"/>
        <path d="m36 74 3 8 8 3-8 3-3 8-3-8-8-3 8-3Zm177 75 3 7 7 3-7 3-3 7-3-7-7-3 7-3Z" fill="#FFFFFF"/>
        <circle cx="47" cy="157" r="3" fill="${palette.accent}" opacity=".5"/>
        <circle cx="210" cy="59" r="2.5" fill="#FFFFFF"/>
        <g stroke="#53627D" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">
          <path d="M80 114Q60 75 84 54Q98 35 128 43Q165 30 180 65Q199 92 179 142L185 202Q161 193 153 177H97Q84 200 65 205Q77 165 80 114Z" fill="${palette.hairShadow}"/>
          <path d="M73 109Q68 67 98 52Q80 82 91 137L79 185 70 194Z" fill="${palette.hair}"/>
          <path d="M164 60Q189 85 176 129L184 187 173 176 163 133Z" fill="${palette.hair}"/>
          <path d="M90 204Q61 206 42 229Q24 251 12 320H244Q231 252 214 229Q192 206 166 204Z" fill="${palette.cloth}"/>
          <path d="M48 229Q45 265 29 320H70L89 216Z" fill="${palette.clothShadow}" stroke="none"/>
          <path d="M192 218Q204 247 218 320H244Q231 252 214 229Z" fill="${palette.clothShadow}" stroke="none"/>
          <path d="M29 301Q38 252 52 235M206 234Q221 258 230 302" fill="none" stroke="${palette.accent}" stroke-width="3"/>
          <path d="m101 178-5 36 32 26 32-26-5-36Z" fill="#FFDCC8"/>
          <path d="m103 185 24 14 29-14 1 16-30 15-26-14Z" fill="#EFB7AC" stroke="none"/>
          <path d="M85 218Q64 226 64 257L72 320H184L192 257Q190 228 169 218L128 238Z" fill="${palette.armor}"/>
          <path d="m128 238 13 29 4 53h39l8-63q-2-29-23-39Z" fill="${palette.armorShadow}" stroke="none"/>
          <path d="m92 210 36 28-23 20-22-35Z" fill="#FFFDF4"/>
          <path d="m164 210-36 28 23 20 22-35Z" fill="#FFFDF4"/>
          <path d="m92 210 36 28 36-28M105 258l23-20 23 20" fill="none" stroke="${palette.accent}" stroke-width="2.5"/>
          <path d="M49 226Q65 212 87 221L82 249Q64 258 42 246Z" fill="${palette.armor}"/>
          <path d="M207 226Q191 212 169 221L174 249Q192 258 214 246Z" fill="${palette.armor}"/>
          <path d="M44 241Q62 251 83 240M173 240Q194 251 212 241" fill="none" stroke="${palette.accent}" stroke-width="3"/>
          <path d="M52 226q16-7 27 0m100 0q13-7 25 0" fill="none" stroke="#FFFFFF" stroke-width="3"/>
          <path d="m128 258 13 16-13 25-13-25Z" fill="${palette.accent}" stroke="#FFF7D7" stroke-width="2"/>
          <path d="m128 264 7 10-7 16-7-16Z" fill="${palette.eye}" stroke="none"/>
          <path d="m128 264 7 10h-14Z" fill="#DBFBFF" stroke="none"/>
          <path d="M84 278q14 6 26 23m62-23q-14 6-26 23M80 310h28m40 0h28" fill="none" stroke="${palette.accent}" stroke-width="2"/>
          <path d="M88 126Q74 120 79 141Q81 151 92 151m76-25q14-6 9 15-2 10-13 10" fill="#FFDCC8"/>
          <path d="M87 102Q128 76 169 102L166 151Q161 181 128 197Q95 181 90 151Z" fill="#FFE5D1"/>
          <path d="M155 103L165 107 163 151Q158 176 128 193Q149 173 151 151Z" fill="#F4C4B4" stroke="none"/>
          <path d="M91 109Q128 85 166 109L164 119Q127 105 93 121Z" fill="#F4C4B4" opacity=".55" stroke="none"/>
          <path d="M95 126Q107 117 118 125M138 125Q149 117 161 126" fill="none" stroke="${palette.hairShadow}" stroke-width="2.5"/>
          <path d="M94 137Q104 126 119 136L117 149Q105 156 96 148Z" fill="#FFFFFF"/>
          <path d="M137 136Q151 126 162 137L160 148Q150 156 139 149Z" fill="#FFFFFF"/>
          <ellipse cx="108" cy="141" rx="7.5" ry="11" fill="url(#iris)" stroke="none"/>
          <ellipse cx="149" cy="141" rx="7.5" ry="11" fill="url(#iris)" stroke="none"/>
          <ellipse cx="108" cy="139" rx="3.3" ry="6.5" fill="#3E506B" stroke="none"/>
          <ellipse cx="149" cy="139" rx="3.3" ry="6.5" fill="#3E506B" stroke="none"/>
          <path d="M93 135Q106 127 119 135m18 0q13-8 26 0" fill="none" stroke="#46516D" stroke-width="3"/>
          <path d="m94 135-3-2m71 2 3-2" fill="none" stroke="#46516D" stroke-width="2"/>
          <g fill="#FFFFFF" stroke="none">
            <ellipse cx="105.5" cy="135.5" rx="3" ry="3.8"/><ellipse cx="146.5" cy="135.5" rx="3" ry="3.8"/>
            <circle cx="111" cy="146" r="1.7"/><circle cx="152" cy="146" r="1.7"/>
          </g>
          <ellipse cx="99" cy="158" rx="8" ry="3" fill="#F2B1AC" opacity=".65" stroke="none"/>
          <ellipse cx="157" cy="158" rx="8" ry="3" fill="#F2B1AC" opacity=".65" stroke="none"/>
          <path d="m128 147-2 10 4 1" fill="none" stroke="#D39D96" stroke-width="1.3"/>
          <path d="M119 171q9 5 18-1" fill="none" stroke="#B77A80" stroke-width="1.7"/>
          <path d="M124 177h8" fill="none" stroke="#FFFFFF" stroke-width="1.5" opacity=".8"/>
          <path d="M78 107Q68 76 95 56Q116 40 136 49Q162 39 176 65Q188 83 175 114L164 130 158 97Q146 116 135 121L137 95Q121 117 109 121L114 94Q97 111 86 119L88 98Z" fill="${palette.hair}"/>
          <path d="M87 83Q102 51 127 56Q105 65 95 91L86 109Z" fill="${palette.hairLight}" stroke="none"/>
          <path d="M119 76Q130 53 150 56L135 75 119 94Z" fill="${palette.hairLight}" stroke="none"/>
          <path d="M153 61Q171 65 172 88L162 103 160 84Z" fill="${palette.hairLight}" stroke="none"/>
          <path d="m114 94-5 27q10-4 18-14m10-12-2 26q14-9 23-24" fill="none" stroke="${palette.hairShadow}" stroke-width="1.5"/>
          <path d="M84 111Q77 134 87 166L97 178Q87 147 94 121" fill="${palette.hair}"/>
          <path d="M172 111Q180 140 169 171L159 183Q169 147 163 128" fill="${palette.hair}"/>
          <path d="M86 126q-2 15 3 28m81-29q3 15-3 29" fill="none" stroke="${palette.hairLight}" stroke-width="2"/>
          ${headpiece}
          <path d="m171 175 4 7-4 8-4-8Z" fill="${palette.accent}" stroke="#FFF4DA" stroke-width="1"/>
        </g>
        <path d="M10 55V26Q10 10 26 10h28m148 0h28q16 0 16 16v29M10 265v29q0 16 16 16h28m148 0h28q16 0 16-16v-29" fill="none" stroke="#FFFFFF" stroke-width="2.5" opacity=".8"/>
        <rect x="4" y="4" width="248" height="312" rx="19" fill="none" stroke="${palette.accent}" stroke-width="1.4" opacity=".7"/>
      </g>
    </svg>`
  return 'data:' + 'image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}

// 按需缓存 GLB 模型与 PNG 立绘，并在加载失败时静默回退。
export class AssetRegistry {
  private readonly portraitCache = new Map<string, Promise<string>>()
  private readonly portraitObjectUrls = new Set<string>()
  private portraitManifestPromise: Promise<Set<string>> | null = null
  private cacheVersion = 0

  async loadModelOrFallback(
    assetId: string,
    fallbackFactory: ModelFallbackFactory,
  ): Promise<THREE.Object3D> {
    return modelRegistry.loadOrFallback(assetId, fallbackFactory)
  }

  async getPortraitUrl(assetId: string): Promise<string> {
    let portraitPromise = this.portraitCache.get(assetId)
    if (!portraitPromise) {
      portraitPromise = this.loadPortraitOrFallback(assetId)
      this.portraitCache.set(assetId, portraitPromise)
    }
    return portraitPromise
  }

  // 清空模型与立绘缓存，并释放已创建的临时图片 URL。
  clearCache(): void {
    this.cacheVersion += 1
    modelRegistry.clearCache()
    this.portraitCache.clear()
    this.portraitManifestPromise = null
    for (const objectUrl of this.portraitObjectUrls) URL.revokeObjectURL(objectUrl)
    this.portraitObjectUrls.clear()
  }

  private async loadPortraitOrFallback(assetId: string): Promise<string> {
    const fallbackUrl = createFallbackPortraitUrl(assetId)
    if (typeof fetch !== 'function' || typeof URL.createObjectURL !== 'function') return fallbackUrl

    this.portraitManifestPromise ??= fetch('/art/portraits/manifest.json')
      .then(async (response) => {
        if (!response.ok) return new Set<string>()
        const manifest = await response.json() as { portraits?: unknown }
        return new Set(Array.isArray(manifest.portraits)
          ? manifest.portraits.filter((id): id is string => typeof id === 'string' && id.length > 0)
          : [])
      })
      .catch(() => new Set<string>())
    if (!(await this.portraitManifestPromise).has(assetId)) return fallbackUrl

    const cacheVersion = this.cacheVersion
    try {
      const response = await fetch(`/art/portraits/${encodeURIComponent(assetId)}.png`)
      if (!response.ok) return fallbackUrl
      const blob = await response.blob()
      if (!blob.type.startsWith('image/')) return fallbackUrl
      const objectUrl = URL.createObjectURL(blob)
      if (cacheVersion !== this.cacheVersion) {
        URL.revokeObjectURL(objectUrl)
        return fallbackUrl
      }
      this.portraitObjectUrls.add(objectUrl)
      return objectUrl
    } catch {
      // 缺失或不可访问的 PNG 使用内置 SVG 立绘。
      return fallbackUrl
    }
  }
}

// 默认注册表可直接供场景与角色界面共享使用。
export const assetRegistry = new AssetRegistry()
