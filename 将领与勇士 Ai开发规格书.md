# 《将领与勇士》AI 全自主开发立项与工程规格书（PROJECT_SPEC）

> **致开发 Agent 的执行说明**：本文件是移动端游戏《将领与勇士》的唯一事实来源（Single Source of Truth）。请严格遵循本文档的**移动端触控规范、百人同屏 LOD 性能架构、无缝分块大地图架构、数值平衡公式、边界防卡死规则、数据模型与里程碑顺序**进行开发。**禁止跳过里程碑一次性堆砌所有功能**；每个里程碑完成后必须保证 `npm run typecheck` 与 `npm run build` 零报错，且在移动端触控与桌面端调试模式下均可正常运行。

## 1. 项目定位与核心设计目标

| 维度 | 规格定义 |
| :--- | :--- |
| **项目名称** | 将领与勇士（Generals & Warriors） |
| **目标平台** | 手机端横屏（Landscape，适配 16:9 ~ 20:9 及刘海屏/灵动岛/底部手势条安全区），竖屏弹出横屏引导遮罩；兼顾桌面浏览器键鼠调试；后期支持 Capacitor 封装 Android/iOS |
| **题材与美术风格** | **古代东方 + 二次元三渲二（Anime Cel-Shaded）**：国风青绿山水色调、赛璐璐阶梯光影 + 黑色描边、朱红/玄金/靛青阵营配色、卷轴风 UI |
| **核心参考与减法** | 参考《骑马与砍杀2：霸主》，保留“3D 立体微缩大地图行军养成 + 3D 亲自下场带兵百人厮杀 + 招兵晋升滚雪球”核心循环；砍掉复杂四向格挡、重度外交内政与超大开放世界 |
| **双视角定义（模式 C）** | 1）**战略层**：参考骑砍2的 **3D 无缝分块微缩沙盘大地图** + 2D 平面战略缩略图与城池/部队悬浮信息层；2）**战斗层**：**3D 第三人称动作视角** + 常驻 2D 战术小地图 + 一键切换 2D 高空俯视战局总览 |
| **战场规模底线** | **最低支持双方合计 100 人同屏战斗（默认 50v50）**，通过分级 LOD、视锥剔除与主角周边高模预算帽保障手机端流畅运行；超出上限采用分批援军刷出 |
| **地图可扩展架构** | **方案 A（无缝分块流式大地图）**：按 `100×100` 区块（`WorldChunk`）动态加载/卸载 + 两级分层寻路 + 生物群系数据驱动；一期装配 `2×2`（4 块、4 城），后期加新区块与新城池零代码重构 |
| **操作与指挥策略** | **一期（MVP）**：动作简化型（左手摇杆 + 右手轻击/重击/格挡/闪避/战意爆发技 + 软索敌 + 骑战/辅助瞄准弓箭），友军小兵自动智能接敌；**二期预留**：底层预埋完整兵团分组与军令状态机，后期直接接入指挥 HUD |
| **开发模式** | **100% AI 自主开发**：纯代码 + JSON 数据驱动，3D 模型与地形采用程序化低模 + Toon Shader 生成，零外部编辑器依赖，并预留 GLB/立绘热替换接口 |

## 2. 技术栈、移动端工程规范与百人性能架构

### 2.1 推荐技术栈与真机调试配置

- **核心语言与构建**：TypeScript 5.x + Vite 6.x（`vite.config.ts` 默认开启 `server: { host: true }`，便于手机直接通过局域网 IP 实机测试触控手感）
- **3D 渲染引擎**：Three.js（统一驱动 **3D 战略分块微缩大地图** 与 **3D 百人战场**，复用同一套三渲二材质管线与场景切换器）
- **UI 与状态管理**：Vue 3（`<script setup lang="ts">`）+ Pinia + Tailwind CSS
- **物理与碰撞**：轻量自研碰撞系统（2D 空间网格 Spatial Hash Grid + 圆柱体碰撞 + 射线检测），**严禁引入重型物理引擎（如 Ammo.js/Rapier）**
- **持久化存储**：`localStorage`（自动存档 + 3 个手动存档槽位 + 用户设置，支持 `mapVersion` 向前兼容合并）+ JSON 导出/导入备份
- **移动端封装（后期）**：Capacitor（纯静态产物 `dist/` 无 Node 运行时依赖，可直接打包）

### 2.2 手机端触控与浏览器适配硬性规范（必做，防手机端体验崩坏）

1. **禁止浏览器默认手势干扰**：
   - `index.html` 必须配置 `<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">`。
   - 全局根容器与 Canvas 强制设置 CSS：`touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; overscroll-behavior: none;`，彻底屏蔽双击缩放、长按弹出菜单、下拉刷新与侧滑误触。
2. **安全区与人机工学布局**：
   - 所有贴边 HUD 必须使用 `env(safe-area-inset-top/right/bottom/left)` 避开刘海屏、灵动岛与底部系统手势条。
   - 战场右手技能区采用**弧形拇指扇形布局**：右下角最大键为“轻击”（直径 `≥ 68px`），环绕排列重击、格挡、闪避、战意爆发技、武器/骑乘切换，所有可交互按钮热区 `≥ 48px × 48px`，按钮间距 `≥ 10px` 防误触。
3. **独立多点触控指针追踪（Multi-Touch）**：
   - 必须通过 `PointerEvent.pointerId` 独立维护 `joystickPointerId`、`cameraDragPointerId` 及各技能按钮的按下状态，确保**左手拉摇杆 + 右手连续轻击/格挡 + 滑动空白区转视角**互不抢占焦点。
   - **大地图手势防误触阈值**：单指按下移动距离 `< 10px` 且耗时 `< 250ms` 才判定为“点击行军/入城”；单指拖动 `≥ 10px` 为平移地图；双指捏合为缩放；双指旋转或屏幕角落旋转按钮为旋转镜头。
4. **生命周期与系统兜底**：
   - **横屏锁**：`window.innerHeight > window.innerWidth` 时弹出国风“请旋转至横屏游玩”遮罩并冻结主循环。
   - **切后台自动暂停**：监听 `document.visibilitychange` 与 `window.blur`，切微信、锁屏或来电时自动暂停战斗与大地图时间并显示暂停层。
   - **音频解锁与防熄屏**：首次 `pointerdown` 自动执行 `AudioContext.resume()`；提供全屏切换按钮，并尝试调用 `navigator.wakeLock.request('screen')`（带 `try/catch` 静默降级）。
5. **双端输入抽象**：所有触控交互必须同步映射桌面键鼠（WASD 移动、鼠标左键轻击、右键重击、Space 格挡、Shift 闪避、Q 战意技、R 切换武器/骑乘、Tab 切换 2D/3D 视角、滚轮缩放）。

### 2.3 百人战场（≥ 100 人）性能与分级渲染硬性规范

手机端要稳定支撑 **最低 100 人同屏（50v50）**，Agent 必须实现 `LODManager.ts`，严格执行以下四层优化策略：

1. **三级距离 LOD（以主角与主相机为中心）**：
   - **LOD 0（近景高精层，距主角 ≤ 18m 且在视锥内）**：完整三渲二多部件动画单位（躯干、四肢、武器/盾牌、战马独立动作 + 描边 + 受击闪白），每帧更新（60Hz）。
   - **LOD 1（中景合批层，距主角 18m ~ 40m 且在视锥内）**：使用 `InstancedMesh` 按兵种与阵营批量合批渲染简化低模，关闭描边与实时阴影，矩阵隔帧更新（30Hz）。
   - **LOD 2（远景极简层，> 40m 且在视锥内）**：使用极简 `InstancedMesh` 剪影或 2D 朝向公告板（Billboard Sprite）+ 阵营旗色点，矩阵降频更新（10~15Hz）。
2. **主角周边密集混战“高模预算帽（Crowd Budget Cap）”**：
   - 当 100 人全部聚拢在主角身边（极端贴身混战）时，**强制按距主角距离排序，仅取最近的 `K` 名单位分配 LOD 0**（随画质档位调整：高 `36` / 中 `24` / 低 `16`）；其余即使距离 `< 18m` 也自动降级为 LOD 1 `InstancedMesh` 合批渲染，杜绝近战扎堆导致 Draw Call 爆炸。
3. **视锥剔除 + 视野外降频仿真（Frustum Culling & Off-Screen Throttling）**：
   - 渲染层每帧用相机 `THREE.Frustum` 判定可见性：**超出视角范围的单位直接跳过网格矩阵写入、动画与粒子特效**。
   - 逻辑层对视野外单位降频至 `5~10Hz`（固定时间步长累加器），仅维持基础寻路、格挡/伤害概率结算与士气推进，保证战局真实演进同时省掉绝大部分 CPU 开销。
4. **零 GC 与 Draw Call 红线**：
   - 百人混战稳定控制在 **≤ 120 Draw Calls**；草木、箭矢、脚底光圈、受击血条与飘字统一使用 `InstancedMesh` 或对象池复用；**严禁在 `update(dt)` 主循环中频繁 `new THREE.Vector3()` / `new THREE.Matrix4()`**（全部预分配模块级临时变量）。
   - 场景切换（大地图 ↔ 战场）必须完整 `dispose` 无用的 Geometry/Material/Texture。
   - 画质档位（高 / 中 / 低）**绝不削减 100 人最低同屏底线**，仅调节 LOD 0 预算帽（`36 / 24 / 16`）、渲染分辨率倍率（DPR `1.5 / 1.25 / 1.0`）、描边开关与粒子密度。

### 2.4 全局状态机与内建调试验收面板

- **全局状态流转**：`MAIN_MENU` → `ORIGIN_SELECT` → `OVERWORLD` ↔ `TOWN_MODAL` / `PARTY_MODAL` / `ENCOUNTER_MODAL` → `BATTLE_LOADING`（清理大地图显存并构建战场）→ `BATTLE_ACTIVE` → `BATTLE_RESULT`（回写战损/经验/战利品/悬赏并自动存档）→ `OVERWORLD`。
- **内建性能调试浮层（URL 附加 `?debug=1` 开启）**：实时显示 `FPS`、`Draw Calls`、`Triangles`、`LOD0 / LOD1 / LOD2 / Culled 单位计数` 及大地图 `Active Chunks` 数量，并提供快捷按钮：`一键生成 50v50 混战`、`100 人聚拢主角压测`、`+1000 铜钱`、`一键满战意`，便于量化验收。

## 3. 推荐目录结构

```text
generals-and-warriors/
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── main.ts
    ├── App.vue
    ├── config/                     # 数据驱动配置表（JSON）
    │   ├── origins.json            # 开局3选1二次元武将出身（属性、初始装备、立绘配色）
    │   ├── worldChunks.json        # 无缝分块大地图配置（区块坐标、生物群系、官道路网节点）
    │   ├── towns.json              # 据点坐标、所属区块、特色标签、可募兵种、特产基准价、货池
    │   ├── troops.json             # 3条兵种树（7个核心兵种）属性、克制系数、日薪与晋升阈值
    │   ├── items.json              # 武器（横刀/长枪/强弓）、护甲、坐骑、粮草与跑商特产
    │   ├── enemyParties.json       # 流寇、叛军偏师、敌国巡逻队生成模板
    │   ├── quests.json             # 新手轻主线引导（4步）与城镇循环悬赏任务模板
    │   └── balance.json            # 百人上限、LOD阈值、伤害公式系数、士气、破产兜底参数
    ├── types/                      # 全局 TypeScript 类型定义
    │   ├── game.ts                 # 存档、出身、任务、设置、队伍、状态机枚举
    │   ├── battle.ts               # 单位、战意技、伤害事件、LOD层级、AI状态、指挥枚举
    │   └── overworld.ts            # 分块区块、生物群系、两级寻路路网、据点、遭遇战评估
    ├── store/                      # Pinia 状态管理
    │   ├── useGameStore.ts         # 玩家属性、金钱、粮草、部队、背包、日期、任务进度
    │   ├── useWorldStore.ts        # 大地图分块索引、据点状态、特产行情、野外敌军实体
    │   ├── useSaveStore.ts         # localStorage 存档读写、mapVersion 向前兼容合并与导入导出
    │   └── useSettingsStore.ts     # 画质档位、静音、镜头灵敏度、摇杆固定/跟随模式
    ├── engine/                     # 共享 Three.js 渲染与工具层
    │   ├── RendererManager.ts      # 统一 WebGLRenderer、横屏锁、切后台暂停、全屏、主循环
    │   ├── ToonMaterialFactory.ts  # 二次元三渲二材质（3阶渐变图 + 黑色描边）
    │   ├── ProceduralModels.ts     # 程序化低模生成器（LOD0/LOD1/LOD2 单位、战马、城池、山川）
    │   ├── AssetRegistry.ts        # 外部 GLB/贴图/立绘热替换注册表（默认回退程序化资产）
    │   ├── InputManager.ts         # 多点触控（pointerId追踪）+ 摇杆固定/跟随 + 桌面键鼠抽象
    │   └── AudioSynth.ts           # Web Audio API 轻量程序化音效（含首次触控自动解锁）
    ├── overworld/                  # 3D 骑砍式无缝分块战略大地图系统
    │   ├── ChunkManager.ts         # 100x100 区块流式加载/卸载、全局连续高度场无缝拼接、生物群系
    │   ├── NavGrid.ts              # 两级分层寻路（宏观官道路网 + 块内32x32局部A* + 路径平滑）
    │   ├── OverworldScene.ts       # 3D 地形挂载、昼夜光照、河流桥梁、微缩城池与悬浮铭牌
    │   ├── OverworldCamera.ts      # 斜俯视相机（拖拽平移、缩放、旋转、动态世界边界钳制、一键回中）
    │   ├── PartyController.ts      # 玩家与 AI 部队 3D 棋子贴地移动、寻路与碰撞遇敌
    │   └── OverworldAI.ts          # 野外敌军巡逻/追击、视野外纯逻辑休眠推演与进视野实例化
    ├── battle/                     # 3D 百人战场与 2D 战术视角系统
    │   ├── BattleScene.ts          # 160x160 战场边界钳制、百人列阵与援军刷出、胜负结算
    │   ├── LODManager.ts           # 分距LOD0/1/2切换、主角周边高模预算帽、视锥剔除与降频调度
    │   ├── BattleCamera.ts         # 3D 动作视角（含镜头震动/拉弓微缩放）↔ 2D 高空俯视切换
    │   ├── CombatEngine.ts         # 连招、破防、弹反、骑战冲撞、辅助瞄准弓箭、战意技、顿帧
    │   ├── SpatialGrid.ts          # 2D 空间网格加速百人索敌与单位防重叠推挤
    │   ├── UnitAI.ts               # 兵团状态机（预留 FOLLOW/CHARGE/HOLD/RETREAT）与视野外降频
    │   └── BattleVFX.ts            # 刀光拖尾、受击闪白、伤害飘字、脚底阵营光圈、箭雨对象池
    └── ui/                         # Vue 3 二次元国风 HUD 与界面
        ├── MainMenu.vue            # 标题页（新游戏、继续、读档、设置）
        ├── OriginSelectModal.vue   # 开局 3 选 1 二次元武将出身选择页
        ├── OverworldHUD.vue        # 资源栏、轻主线目标条、时间倍速、一键回中、2D 战略缩略图
        ├── EncounterModal.vue      # 战前情报卡（含敌我战力对比条与胜率评估）
        ├── TownModal.vue           # 城镇交互（募兵、铁匠与特产市集、酒馆悬赏、客栈休整）
        ├── PartyModal.vue          # 部队管理（兵种树晋升、伤兵、主角加点与换装）
        ├── BattleHUD.vue           # 弧形触控键+战意大招键、受击红闪、倒地加速/结算、2D小地图
        ├── BattleResultModal.vue   # 战后结算（伤兵/阵亡、经验、铜钱、战利品拾取）
        ├── SettingsModal.vue       # 设置与暂停面板（画质档位、静音、灵敏度、摇杆模式、全屏）
        └── DebugOverlay.vue        # ?debug=1 性能监控、Chunk 监控与百人压测工具条
```

## 4. 视觉管线与小屏辨识度规范（古代东方 + 二次元三渲二）

1. **三渲二着色器（`ToonMaterialFactory.ts`）**：
   - 使用 Three.js `MeshToonMaterial` + 代码生成的 3 阶硬边明暗 `DataTexture`（`NearestFilter`），呈现二次元赛璐璐光影。
   - 仅对主角、LOD 0 近景单位与大地图微缩城池开启黑色描边（低画质档位关闭描边以换取更高帧率）。
2. **古代东方配色、生物群系与昼夜氛围**：
   - **大地图生物群系（Biome）**：默认青绿山水风格（草地 `#7FA67C`、山峦青黛 `#3D5B6B`、雪峰 `#E8EEF2`、河流碧玉 `#4A90A4`、官道夯土 `#C9B28B`），并通过配置表支持 `plains`（中原青绿）、`watertown`（江南水乡）、`highland`（塞北高地/雪原）、`desert`（西域大漠）四套地貌色板与植被，方便后期扩图直接复用。
   - **昼夜氛围**：根据 `timeOfDay (0..24)` 轻量插值清晨/正午/黄昏/月夜方向光色调与城镇微缩灯火。
   - **阵营色**：玩家军（朱红 `#C83E37` + 玄金 `#D9A441`）、中立/商镇（青玉 `#3A8C7D`）、山贼流寇（玄灰 `#4A4E59`）、敌国叛军（深靛 `#2B4C7E`）。
   - **UI 风格**：宣纸米白底色（`#F5EFE2`）、墨黑文字（`#1F1E1C`）、朱红印章式主按钮、细金边框与二次元武将头像框（MVP 用 SVG 矢量国风立绘兜底）。
3. **小屏百人混战辨识度规范**：
   - **头顶血条按需显示**：满血士兵不显示血条，仅受伤单位或敌方将领显示极简血条，防止 100 条血条糊满屏幕。
   - **脚底光圈与背旗**：在屏单位脚底附带轻量阵营色圆环（`InstancedMesh` 合批），主角脚下为高亮**金色定位环**，确保玩家在百人乱军中一眼锁定自己与敌我阵线。
4. **资源热替换机制（`AssetRegistry.ts`）**：
   - 所有模型与立绘通过 `assetId` 加载；若 `public/assets/` 下存在 `.glb` 或 `.png` 则自动加载，否则无缝回退至 `ProceduralModels.ts` 或 SVG 占位立绘。

## 5. 核心系统、操作细节与数值平衡规格

### 5.1 开局体验与轻主线引导

- **开局 3 选 1 武将出身（`OriginSelectModal.vue`）**：
  1. **边军校尉**：武力 `6` / 统御 `5` / 体魄 `6`，初始铜钱 `400`，装备长枪 + 战马 + 轻甲，初始带 `6 名乡勇`，朱红玄甲配色。
  2. **游侠剑客**：武力 `8` / 统御 `4` / 体魄 `5`，初始铜钱 `350`，装备精钢横刀 + 猎弓 + 布衣，初始带 `4 名乡勇`，青衫墨剑配色。
  3. **名门少主**：武力 `4` / 统御 `8` / 体魄 `5`，初始铜钱 `800`，装备普通横刀 + 轻甲，初始带 `10 名乡勇`，玄金锦袍配色。
- **可折叠 4 步轻主线引导（左上角任务条）**：
  1. 前往 **云京城** 募兵，使部队总人数达到 `10` 人。
  2. 在城外寻找并击败 `1` 队弱小流寇（首次进战场弹出 3 秒半透明触控键位提示）。
  3. 打开部队界面，将任意乡勇晋升为 `2` 阶兵种。
  4. 积蓄实力，击败 **黑风寨** 外围的敌方首领偏师（完成后解锁完全自由沙盒提示）。

### 5.2 3D 骑砍式无缝分块大地图、两级寻路与轻经济循环

- **无缝分块流式架构（`ChunkManager.ts` + `worldChunks.json`）**：
  - **严禁硬编码地图尺寸或城池数量**：世界总边界、相机平移范围、缩略图比例均由 `worldChunks.json` 动态计算。
  - **区块规格**：每个 `WorldChunk` 固定为 `100 × 100` 世界单位（对应 `32 × 32` 局部导航格）。MVP 一期装配 `2×2 = 4` 个区块（`(0,0)`、`(1,0)`、`(0,1)`、`(1,1)`，总面积 `200×200`）。
  - **流式加载与无缝接缝**：运行时以相机焦点所在区块为中心，仅保持周边活跃区块（最多 `3×3 = 9` 块）的 3D 地形、松林与据点 Mesh 驻留显存，远端区块自动 `dispose` 卸载；所有区块采样同一全局连续高度函数 `getWorldHeight(worldX, worldZ)`，保证区块接缝处顶点高度完全一致、零裂缝。
  - **远端大地图 AI 休眠**：位于非活跃区块或距主角超过视野半径（如 `120` 单位）的野外敌军/商队不创建 3D 棋子 Mesh，仅在逻辑层以低频更新坐标；进入活跃范围后再自动挂载 3D 棋子。
- **两级分层寻路（`NavGrid.ts`）**：
  - **宏观层（`RoadGraph`）**：在 `worldChunks.json` 中定义据点、桥梁、关隘与区块边界通路点构成的官道路网，跨区块长距离行军先在宏观路网上执行轻量 Dijkstra/A\*。
  - **微观层（块内 `32×32` 局部 A\*）**：在起点区块、终点区块及相邻区块内执行局部 A\* + 路径平滑（String Pulling），自动绕山过河走桥，在官道上行军速度 `+25%`，确保后期扩展到 20+ 区块时寻路依然 `< 2ms`。
- **一期 4 座差异化 3D 微缩据点**（悬浮 2D 铭牌展示城名、归属与特色图标：募兵/特产/悬赏）：

| 据点名称 | 所属区块与地貌 | 特色兵种与装备 | 低价出产特产（买入基准） | 高价收购特产（卖出基准） |
| :--- | :--- | :--- | :--- | :--- |
| **云京城** | `(0,0)` 中原青绿（玩家主城） | 全兵种可募、高阶装备齐全、客栈回血快 | 精盐（40 铜） | 北地皮毛（110 铜） |
| **青溪镇** | `(1,1)` 江南水乡（商镇） | 粮草低价（8 铜/份）、乡勇与弓箭装备 | 青溪茗茶（35 铜） | 精盐（75 铜） |
| **雁门关** | `(1,0)` 塞北高地（边关要塞） | 轻骑、战马与重甲，周边刷敌国巡逻队 | 北地皮毛（55 铜） | 青溪茗茶（90 铜） |
| **黑风寨** | `(0,1)` 山地林莽（敌对山寨） | 周边刷出流寇与山贼头目（高额战利品） | 无商店（敌对） | 无商店（敌对） |

- **行军、时间与撤退保护**：
  - 主角静止时时间自动暂停；移动或点击“原地休整”时流动（`暂停 / 1x / 2x`），右下角提供 **“一键回中主角”** 按钮，右上角常驻根据当前世界边界自适应缩放的 **2D 战略缩略图**（支持点击定位相机）。
  - **遇敌与撤退防黏住**：接近敌军（距离 `< 3.5`）弹出 `EncounterModal`（显示敌我兵力与**战力对比条**：`大优 / 势均力敌 / 极度危险`）。若玩家选择撤退，给予玩家部队 **`3 秒遇敌免疫保护`** 并轻微推开敌军，防止退出弹窗后瞬间再次触发遇敌死循环。
- **城镇交互与防死档兜底（`TownModal.vue`）**：
  - 集成**募兵、铁匠与特产市集、酒馆悬赏（清剿流寇/运送军粮，赏金 250~500 铜钱）、客栈休整**。
  - **防死档兜底**：断粮仅使士气每日 `-12`（不直接饿死全军）；战败被俘在云京城苏醒时，保留主角核心装备，若铜钱 `< 100` 且健康兵力 `< 3`，自动触发“官府赈济”补发 `150` 铜钱与 `3` 名乡勇。

### 5.3 核心数值公式与兵种克制体系（`balance.json` & `troops.json`）

- **伤害公式**：
  - `最终伤害 = Math.max(1, (武器基础攻击 + 武力 * 2.5) * 招式倍率 * 兵种克制倍率 * 骑兵冲锋加成 - 目标护甲 * 0.6)`
  - 招式倍率：轻击 1/2/3 段为 `1.0 / 1.05 / 1.25`；重击为 `1.6`（破防）；战意爆发技为 `2.4`（半径 `4.5m` 范围击退）。
  - 格挡减伤 `70%`；受击前 `0.25s` 内按下格挡触发**精准弹反**（免伤 + 敌人 `1.2s` 硬直 + 主角战意 `+20`）。
- **兵种克制三角**：
  - `长枪 / 玄甲重步` 对 `骑兵` 伤害 `+35%`，并可打断骑兵冲锋速度加成。
  - `骑兵（轻骑 / 铁骑骁卫）` 对 `弓手 / 神臂劲弩` 伤害 `+35%`。
  - `弓手 / 神臂劲弩` 对无盾单位伤害 `+20%`；攻击持盾 `刀盾卒` 正面时伤害 `-40%`。
- **战损、伤兵、经验与每日维持**：
  - **伤兵转化**：我方士兵 HP 归 0 时默认 `70%` 转为伤兵、`30%` 阵亡（主角每 1 点统御额外 `+1%` 存活率，最高 `85%`）。
  - **兵种晋升阈值**：1 阶 → 2 阶需 `100 经验 + 30 铜钱/人`；2 阶 → 3 阶需 `260 经验 + 80 铜钱/人`。
  - **主角升级**：`升级所需经验 = Math.floor(100 * Math.pow(level, 1.4))`，每级获得 `2` 点自由属性点；带兵上限 `= 20 + leadership * 5`。
  - **每日消耗**：`每日粮草 = Math.ceil(总人数 * 0.2)`；`每日军饷 = 1阶*1 + 2阶*3 + 3阶*6 铜钱`。士气 `< 20` 时战场士兵概率触发 `RETREAT` 溃逃。

| 兵种 ID | 名称 | 阶级 | 定位 | 晋升分支 |
| :--- | :--- | :--- | :--- | :--- |
| `militia` | 乡勇 | 1 阶 | 基础步兵 | 可晋升为 `shieldman` / `archer` / `light_cav` |
| `shieldman` | 刀盾卒 | 2 阶 | 前排持盾抗线，正面减箭伤 | 可晋升为 `heavy_inf` |
| `heavy_inf` | 玄甲重步 | 3 阶 | 高甲重步兵，克制骑兵冲锋 | 满阶 |
| `archer` | 弓手 | 2 阶 | 中远程齐射 | 可晋升为 `crossbow` |
| `crossbow` | 神臂劲弩 | 3 阶 | 高破甲远程输出 | 满阶 |
| `light_cav` | 轻骑 | 2 阶 | 高机动侧翼包抄，克制弓弩 | 可晋升为 `heavy_cav` |
| `heavy_cav` | 铁骑骁卫 | 3 阶 | 高冲锋伤害重骑，克制远程 | 满阶 |

### 5.4 3D 百人战场、骑战/弓箭手感与倒地体验优化

- **战场边界与防卡死**：战场可玩区为 `160m × 160m`，边缘以木栅栏/山坡作视觉围挡，物理层强制钳制所有单位坐标在安全区内，杜绝士兵被击退到空气墙外导致战斗无法结束。
- **移动端动作简化与骑战/弓箭专项手感**：
  - **步战**：左手摇杆 + 右手轻击（3 段连招 + 4m/75° 软索敌微调）、重击（破防）、格挡（弹反）、闪避（`0.3s` 无敌帧）、战意爆发技（满 `100` 战意释放大范围击退并短暂提升周边友军士气与攻速）。
  - **骑战防卡死手感**：骑乘采用**惯性加速 + 合理转向角速度（`2.4 rad/s`）**；高速冲锋（速度 `> 60%` 上限）撞击敌方步兵附带冲撞击退与额外伤害；被敌兵围堵时按闪避键（策马突围）赋予 `0.4s` 穿人冲撞无敌帧，彻底解决骑马卡在人堆里的痛点。
  - **手机端半自动辅助瞄准弓箭**：切换弓箭后按住轻击键拉弓蓄力，镜头微幅拉近并自动辅助吸附视野中心最近敌方目标（含轻微移动提前量，准星变红提示已锁敌），松手放箭，解决手机拇指瞄准困难。
  - **打击感三件套（强制实现）**：主角命中顿帧（Hitstop `40~60ms`）、轻微镜头震动、受击模型闪白与击退位移、主角受击时屏幕边缘方向性红闪。
- **主角倒地后的防垃圾时间机制**：
  - 主角 HP 归 0 后自动切换至自由/高空观战视角，屏幕中央立即弹出 **“3x 加速观战”** 与 **“直接模拟结算剩余战局”** 两个按钮，避免玩家干等小兵互啄。
- **双视角切换与二期指挥预留**：
  - 右上角常驻 **2D 实时战术小地图**，点击小地图或“战局总览”按钮平滑切换 **3D 动作视角 ↔ 2D 高空正交俯视战局视角**。
  - 士兵归属 `SquadType` 并持有 `CommandState`（`FOLLOW` / `CHARGE` / `HOLD` / `RETREAT`），一期自动执行智能接敌，二期直接开放指挥 HUD 即可驱动。

### 5.5 轻量设置面板（`SettingsModal.vue`）

- **画质档位**：高 / 中 / 低（均保持 **≥ 100 人同屏**，仅动态调节 LOD 0 高模预算帽 `36 / 24 / 16`、DPR 分辨率倍率 `1.5 / 1.25 / 1.0` 与描边/粒子开关）。
- **音频与显示**：一键静音开关、音量滑块、一键全屏切换按钮。
- **操作定制**：摇杆模式（固定 / 跟随）、右半屏视角旋转灵敏度滑块。

## 6. 核心数据模型（TypeScript Schema）

Agent 在 `src/types/` 中需严格对齐以下核心结构：

```ts
export type AppSceneState =
  | 'MAIN_MENU'
  | 'ORIGIN_SELECT'
  | 'OVERWORLD'
  | 'BATTLE_LOADING'
  | 'BATTLE_ACTIVE'
  | 'BATTLE_RESULT';

export type WeaponType = 'dao' | 'spear' | 'bow';
export type SquadType = 'infantry' | 'archer' | 'cavalry';
export type CommandState = 'FOLLOW' | 'CHARGE' | 'HOLD' | 'RETREAT';
export type HeroOriginId = 'commander' | 'ranger' | 'noble';
export type QualityLevel = 'low' | 'medium' | 'high';
export type BiomeType = 'plains' | 'watertown' | 'highland' | 'desert';

export interface WorldChunkConfig {
  id: string;             // 如 "chunk_0_0"
  cx: number;             // 区块整数坐标 X
  cz: number;             // 区块整数坐标 Z
  biome: BiomeType;       // 生物群系（决定色板与植被）
  townIds: string[];      // 该区块内挂载的据点 ID
  spawnZoneIds: string[]; // 该区块内的野外刷怪区 ID
}

export interface RoadNode {
  id: string;
  x: number;
  z: number;
  neighbors: string[];    // 连通的宏观官道节点 ID（用于跨区块分层寻路）
}

export interface TroopStack {
  troopId: string;        // 对应 troops.json 中的 ID
  count: number;          // 健康可战人数
  wounded: number;        // 伤兵人数（休整后恢复）
  xpPool: number;         // 累计经验，满足阈值可晋升
}

export interface HeroState {
  name: string;
  originId: HeroOriginId;
  level: number;
  xp: number;
  statPoints: number;
  stats: {
    might: number;        // 武力：近战/远程伤害加成
    leadership: number;   // 统御：带兵上限 = 20 + leadership * 5
    vitality: number;     // 体魄：最大生命值与体力
  };
  hp: number;
  maxHp: number;
  equipment: {
    mainWeaponId: string | null;
    rangedWeaponId: string | null;
    armorId: string | null;
    horseId: string | null;
  };
}

export interface QuestProgress {
  tutorialStep: number;   // 0..4，4 表示已完成轻主线引导
  activeBounty: {
    id: string;
    townId: string;
    type: 'hunt' | 'deliver';
    targetId: string;
    current: number;
    required: number;
    rewardGold: number;
  } | null;
}

export interface UserSettings {
  quality: QualityLevel;  // 仅影响 LOD0 预算帽、DPR 与描边，不降低 100 人同屏底线
  muted: boolean;
  volume: number;         // 0..1
  cameraSensitivity: number;
  joystickMode: 'fixed' | 'floating';
}

export interface SaveData {
  version: string;
  mapVersion: string;     // 地图版本，后期扩充区块/城池时用于老存档自动向前兼容合并
  timestamp: number;
  day: number;
  timeOfDay: number;      // 0..24
  gold: number;
  food: number;
  morale: number;         // 0..100
  hero: HeroState;
  party: TroopStack[];
  inventory: { itemId: string; quantity: number }[];
  quests: QuestProgress;
  playerMapPos: { x: number; z: number };
  townStates: Record<string, { lastRefreshDay: number; availableRecruits: string[] }>;
  worldEnemies: {
    id: string;
    templateId: string;
    x: number;
    z: number;
    troops: TroopStack[];
  }[];
}
```

## 7. 分阶段开发里程碑与验收标准（Agent 执行路线图）

请 Agent 严格按 **M1 → M2 → M3 → M4** 顺序推进，每完成一个里程碑向用户汇报并等待确认后再进入下一阶段：

### M1：工程骨架、移动端触控基座与 3D 动作打击感原型
- **任务**：
  1. 初始化 Vite（`host: true`）+ TypeScript + Three.js + Vue 3 + Pinia + Tailwind 项目与完整目录结构；落地 `viewport` / `touch-action: none` / 安全区适配、横屏引导遮罩、`visibilitychange` 自动暂停、`SettingsModal` 与 `?debug=1` 性能浮层。
  2. 实现 `ToonMaterialFactory`、`ProceduralModels`（LOD0/LOD1/LOD2 三级低模）与 `AssetRegistry` 兜底机制。
  3. 实现 `InputManager`（基于 `pointerId` 的多点触控弧形按钮布局 + 固定/跟随摇杆 + 桌面键鼠映射）、`BattleScene`（含 `160x160` 边界钳制）、`BattleCamera`（含镜头震动与拉弓缩放）与 `CombatEngine`（轻击 3 连、重击破防、格挡弹反、闪避/策马突围、辅助瞄准弓箭、战意爆发技、软索敌、Hitstop 顿帧、受击闪白与屏幕红闪）。
- **验收标准**：进入测试战场，手机端多点触控（边走边砍/转视角）无页面缩放或手势冲突，骑战突围与弓箭辅助瞄准顺手，战意爆发技与打击感反馈清晰，切后台自动暂停，构建通过。

### M2：百人同屏（≥ 100 人）LOD 引擎、兵团 AI 与双视角切换
- **任务**：
  1. 编写 `troops.json` 与 `balance.json`（落实伤害公式、兵种克制三角、同屏底线 ≥ 100 人），实现 3 条兵种树的程序化外观、脚底阵营光圈（`InstancedMesh`）与按需受伤血条。
  2. 实现 `LODManager`（分距 LOD0/1/2、主角周边高模预算帽 `36/24/16`、视锥剔除）与 `SpatialGrid` + `UnitAI`（视野外低频逻辑仿真 + 士气溃逃 + `SquadType`/`CommandState` 扩展接口）。
  3. 实现 `BattleHUD` 右上角 **2D 实时战术小地图**、**3D 动作视角 ↔ 2D 高空俯视战局视角** 平滑切换、主角倒地后的 **3x 加速观战 / 一键模拟结算** 以及 `BattleResultModal`。
- **验收标准**：在 `?debug=1` 开启 **50v50（100 人）同屏测试** 与 **100 人聚拢主角压测** 时，Draw Call 稳定 ≤ 120、无明显 GC 掉帧，双视角切换与主角倒地快进结算均正常。

### M3：3D 无缝分块战略大地图、两级寻路、特产跑商与悬赏系统
- **任务**：
  1. 编写 `origins.json`、`worldChunks.json`（一期 `2×2` 区块与宏观官道路网）、`towns.json`、`items.json`、`enemyParties.json`、`quests.json`。
  2. 实现 `ChunkManager`（`100×100` 区块流式加载/卸载、全局连续高度场无缝接缝、生物群系配色）与 `NavGrid`（宏观官道图 + 块内 `32×32` 局部 A\* + 路径平滑 + 官道加速）。
  3. 实现 `OverworldScene`（昼夜光影、河流桥梁、微缩城池与特色图标铭牌）、`OverworldCamera`（防误触手势阈值、动态边界钳制、一键回中主角）、`PartyController`、`OverworldAI`（含远端纯逻辑休眠）与 `EncounterModal`（战力对比条与撤退 3 秒遇敌免疫）。
  4. 实现 `OverworldHUD`（轻主线目标条、自适应边界 2D 战略缩略图）及 `TownModal`（募兵、铁匠与特产跑商市集、酒馆悬赏、客栈休整）。
- **验收标准**：`2×2` 区块拼接无裂缝，在 `worldChunks.json` 中临时追加第 5 块区块无需改代码即可正常渲染与寻路；大地图跨河/绕山寻路无卡死，单指拖拽与点击行军互不误触，4 城募兵/跑商/悬赏流畅，撤退不会再次黏住遇敌。

### M4：完整玩法闭环、开局出身、养成与持久化存档
- **任务**：
  1. 实现 `OriginSelectModal`（开局 3 选 1 出身）与 4 步轻主线引导全链路串联。
  2. 打通 **3D 分块大地图遇敌 → 百人 3D 战场 → 战后结算（伤兵/阵亡/经验/战利品/悬赏回写 + 自动存档）→ 返回 3D 大地图** 的状态切换与显存释放，并实现断粮降士气与战败“官府赈济”防死档兜底。
  3. 实现 `PartyModal`（主角加点、换装实时反映在 3D 模型上、兵种树一键晋升）、`MainMenu`、`useSaveStore`（自动/手动存档、`mapVersion` 向前兼容合并与 JSON 导入导出）及 `AudioSynth`（含移动端首次触控解锁）。
  4. 执行全链路回归测试（选出身开档 → 走完 4 步轻主线 → 跑商/悬赏 → 打赢 50v50 百人战斗 → 晋升兵种 → 刷新页面读档恢复）。
- **验收标准**：完整可玩闭环零报错，刷新浏览器读档状态完全一致，`npm run typecheck && npm run build` 一次性通过。

## 8. 后期扩展预留（二期范围，MVP 阶段不实现）

- **二期-1（战场指挥系统）**：在 2D 俯视视角与 3D 界面激活 `CommandState` 军令面板（分兵种下达坚守、冲锋、跟随、散开、阵型切换及划线布阵）。
- **二期-2（攻城战与领地占领）**：开放攻打黑风寨及城镇攻防战场景、据点税赋与驻军。
- **二期-3（美术资产升级）**：通过 `AssetRegistry` 接入 AI 生成的二次元武将立绘、兵种卡片与自定义 GLB 角色模型。
- **二期-4（九州大陆无缝扩图）**：直接在 `worldChunks.json` 与 `towns.json` 中向外拼接新区块（雪原、大漠、江南等生物群系）、新据点与多方割据势力，依靠 `ChunkManager` 流式加载、`RoadGraph` 两级寻路与 `SaveData.mapVersion` 实现老存档无缝扩展。