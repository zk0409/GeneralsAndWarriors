/// <reference types="vite/client" />

// 为 Three.js 渲染所需的浏览器 Wake Lock API 补充类型。
interface WakeLockSentinel extends EventTarget {
  readonly released: boolean
  readonly type: 'screen' | 'system'
  release(): Promise<void>
  addEventListener(type: 'release', listener: EventListener): void
}

interface WakeLock {
  request(type: 'screen' | 'system'): Promise<WakeLockSentinel>
}

interface Navigator {
  readonly wakeLock?: WakeLock
}
