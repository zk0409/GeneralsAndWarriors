<script setup lang="ts">
withDefaults(defineProps<{ name: string; size?: number; label?: string }>(), { size: 22, label: '' })
const baseUrl = import.meta.env.BASE_URL
</script>

<template>
  <img
    class="game-icon"
    :src="`${baseUrl}art/icons/${name}.svg`"
    :width="size"
    :height="size"
    :style="{ width: `${size}px`, height: `${size}px` }"
    :alt="label"
    :aria-hidden="label ? undefined : true"
    draggable="false"
  />
</template>

<style scoped>
.game-icon { display: inline-block; flex: 0 0 auto; object-fit: contain; vertical-align: -.25em; pointer-events: none; }
</style>
