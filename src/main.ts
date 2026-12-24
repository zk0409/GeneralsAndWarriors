import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import './style.css'

// 注册 Pinia 后挂载游戏主界面。
createApp(App).use(createPinia()).mount('#app')
