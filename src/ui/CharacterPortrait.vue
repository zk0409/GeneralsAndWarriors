<script setup lang="ts">
import { ref, watch } from 'vue'
import { assetRegistry, createFallbackPortraitUrl } from '../engine/AssetRegistry'
import GameIcon from './GameIcon.vue'

const props = withDefaults(defineProps<{ portraitId: string; alt?: string; compact?: boolean }>(), { alt: '', compact: false })
const source = ref(createFallbackPortraitUrl(props.portraitId))
const focalPoint = ref('50% 22%')
const sourceAlt = ref('')
const loading = ref(true)
let requestId = 0
watch(() => props.portraitId, async (id) => {
  const currentRequest = ++requestId
  source.value = createFallbackPortraitUrl(id)
  focalPoint.value = '50% 22%'
  sourceAlt.value = ''
  loading.value = true
  const { url, metadata } = await assetRegistry.getPortrait(id)
  if (currentRequest !== requestId) return
  source.value = url
  focalPoint.value = metadata?.focalPoint ?? '50% 22%'
  sourceAlt.value = metadata?.alt ?? ''
  loading.value = false
}, { immediate: true })
</script>

<template>
  <figure class="character-portrait" :class="{ compact }">
    <img :src="source" :alt="alt || sourceAlt" :style="{ objectPosition: focalPoint }" decoding="async" draggable="false" />
    <GameIcon v-if="loading" class="portrait-loading" name="crystal" :size="compact ? 13 : 22" />
  </figure>
</template>

<style scoped>
.character-portrait { position:relative; flex:0 0 auto; overflow:hidden; width:104px; height:136px; margin:0; border:1px solid #d5b875; border-radius:5px 16px; background:radial-gradient(ellipse at 55% 28%,#fffff9,#e2f0ec 62%,#d1e2df); box-shadow:inset 0 1px #fff,0 3px 10px #405e6a1c; }
.character-portrait img { width:100%; height:100%; object-fit:cover; }
.character-portrait::after { position:absolute; inset:3px; content:""; border:1px solid #fffbed88; border-radius:3px 12px; pointer-events:none; }
.character-portrait.compact { width:42px; height:52px; border-radius:5px 11px; }
.portrait-loading { position:absolute; left:50%; top:50%; translate:-50% -50%; opacity:.65; }
</style>
