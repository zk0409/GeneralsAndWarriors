# 角色、盾牌与战马资产来源

核验日期：2026-12-27。本文记录当前六套角色高细节 GLB 与同源 LOD、角色肖像和主菜单 key art，以及 Sculta 鸢盾和基于 Quaternius 素材改编的战马。源模型或工具的许可证不会自动成为项目全部资产的许可证。

## 当前使用的角色与渲染图

| 发布变体 | 高细节 / LOD | 实际来源 | 来源作者记录 |
| --- | --- | --- | --- |
| `hero_ally`、`hero_enemy` | 两者各自的 `.glb` 与 `_lod.glb` | `VRM1_Constraint_Twist_Sample` v1.0.1 | pixiv Inc. / `(c) 2022 pixiv Inc.` |
| `troop_ally`、`troop_enemy` | 两者各自的 `.glb` 与 `_lod.glb` | `AvatarSample_C` | VRM0 内嵌作者 `VRoid`；适用 VRoid 官方样例条款 |
| `ranger_ally`、`ranger_enemy` | 两者各自的 `.glb` 与 `_lod.glb` | `AvatarSample_A` | VRM0 内嵌作者 `VRoid`；适用 VRoid 官方样例条款 |

`public/art/portraits/` 中的十张 1024×1024 肖像 PNG 由 `assets_src/blender/v6_render_art.py` 从上述六个高细节 GLB 渲染，使用了来源角色的几何、UV 和脸部图集，因此仍属于来源模型衍生内容。

主菜单的 [2304×1296 PNG](../public/art/keyart/menu-keyart.png) 来自独立绘制的[可编辑 SVG](art/menu-keyart.svg)。运行 `uv run scripts/build-menu-illustration.py` 在本地栅格化，附加 `--check` 可只读复核。插画未使用上述角色、贴图或场景模型。[美术来源清单](../public/art/render-sources.json) 中 `menu-keyart` 的唯一输入是 `menu-illustration`；城堡与剑 GLB 的记录仅供追溯旧版。

[音频清单](../public/audio/tracks.json)列出三首循环配乐和六个音效，均由项目[本地合成脚本](../scripts/build-original-audio.py)使用自编音符、谐波、包络与程序噪声生成，未使用外部录音。攻城场景复用战斗配乐。原创菜单、图标与音频没有单独授予开源许可。

模型、许可与动作对应关系已与 [`public/models/manifest.json`](../public/models/manifest.json)、[`SOURCE_LICENSE_SETTINGS.json`](../public/models/actors/SOURCE_LICENSE_SETTINGS.json)、六个 GLB 中的 `sourceModel`/`sourceAuthor`/`sourcePermission` 及实际源文件核对。三种来源并非共用同一份许可证：VRM1 模型使用 VRM Public License 1.0 与其嵌入设置；A/C 是 VRM0 样例，依据 VRoid 官方样例条款。完整来源、许可条件与原文件哈希见 [`角色原始来源与许可记录`](vrm_raw/LICENSE_SOURCES.md) 和 [`角色署名说明`](../public/models/actors/ATTRIBUTION.md)。

### VRM1_Constraint_Twist_Sample

- 本地输入：`assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.vrm`。
- 固定官方仓库：`vrm-c/vrm-specification`，提交 `94e82dd346fa6cf0337c4421728640e5252dd38e`。
- 固定路径：`samples/VRM1_Constraint_Twist_Sample/vrm/VRM1_Constraint_Twist_Sample.vrm`。
- 模型说明：同一提交的样例 README；许可为 VRM Public License 1.0，`(c) 2022 pixiv Inc.`。
- 原文件：10,776,032 bytes；SHA-256 `12c2b97e95e700783a6a550dc0eee2d7880aeedccef9ae67bc4c5a2f0f2631a2`。

### AvatarSample_A 与 AvatarSample_C

- 本地输入：`assets_src/vrm_raw/avatars/AvatarSample_A.vrm` 与 `AvatarSample_C.vrm`。
- 固定公共镜像：`madjin/vrm-samples`，提交 `e16eb187100149a315ad92c3c9968f1d5baa6c7d`；它不是官方 VRoid 仓库。
- 镜像路径：`vroid/stable/AvatarSample_A.vrm` 与 `vroid/stable/AvatarSample_C.vrm`。
- 官方 VRoid Hub 页面：[AvatarSample_A](https://hub.vroid.com/en/characters/2843975675147313744/models/5644550979324015604)、[AvatarSample_C](https://hub.vroid.com/en/characters/1248981995540129234/models/8640547963669442173)。
- A：15,096,320 bytes；SHA-256 `b86b0b8a66d48911431d6f920a5211a974226f83aa672eca3f3dfade58ac346e`。
- C：13,132,268 bytes；SHA-256 `395d5b04696e888f07bc856ae01bf72a974b7e773132c7443dc59d1688045b8a`。

A/C 的 VRM0 元数据包含 `author=VRoid`、`licenseName=Other`、`commercialUssageName=Allow`，但不含 `allowRedistribution`、`modification` 或 `creditNotation` 字段。因此，不应把 AvatarSample_B 或 VRM1 的许可字段复制给 A/C，也不应称 A/C 使用 VRM Public License 1.0。它们适用官方 [VRoidPreset_A–Z 样例模型使用条件](https://vroid.pixiv.help/hc/en-us/articles/4402394424089-VRoidPreset-A-Z)：样例并非 CC0；官方条款允许营利与非营利用途且无需署名，列出编辑贴图/参数、制作原创角色、向 VRoid Hub 再分发修改模型和在 BOOTH 出售修改角色等例子；同时禁止 CC0 重新发布，并禁止收费再分发原始样例 `.vroid`/VRM 或其中图像数据等行为。完整约束以官方条款为准。网页快照位于 `assets_src/vrm_raw/AvatarSample_A_B_C.official_terms.en-US.json`。

Git 发布内容不包含任何原始 `.vrm`、含源图像数据的 `.gltf.json`、来源预览图或插件 ZIP。`download_sources.py` 可在本地重新取得加工输入；发布内容只保留按各自条件制作的 GLB/LOD、渲染肖像、来源记录与适用条款快照。

静态发布包同时附带[完整条款快照](../public/models/actors/licenses/AvatarSample_A_B_C.official_terms.en-US.json) 和[样例条件说明的来源与摘要记录](../public/models/actors/licenses/VRoid_sample_models_conditions.en-US.json)，两者均为仓库已有 JSON 的逐字节副本；前者保留完整已保存的 `body_html`，后者是说明摘要，不应称为另一份全文。公开 [`ATTRIBUTION.md`](../public/models/actors/ATTRIBUTION.md) 和 [`SOURCE_LICENSE_SETTINGS.json`](../public/models/actors/SOURCE_LICENSE_SETTINGS.json) 使用随发布包存在的链接与路径。复制快照不修改原条款，也不为角色、贴图或其他资产另行授予许可证。

### 角色改编与再分发范围

六套 GLB、同源 LOD、其贴图与肖像都是基于上述来源制作的改编资产。VRM1 当前元数据明确设为 `avatarPermission=everyone`、`commercialUsage=corporation`、`allowRedistribution=true`、`modification=allowModificationRedistribution`、`creditNotation=unnecessary`，并禁止反社会或仇恨用途。A/C 的原始元数据没有同名字段；A/C 的依据是 VRoid 官方样例条款，不能把页面中的示例误写为 VRM0 元数据字段。

无论来源是模型级 VRM Public License 还是 VRoid 样例条款，都不能把源模型、其图像数据或衍生资产改标成 CC0/MIT，也不能暗示作者或 pixiv/VRoid 背书。A/C 条款明确禁止收费再分发样例原始 `.vroid`/VRM 和内嵌图像数据。发布角色文件和肖像时，继续附带每个来源的归因、许可设置及完整适用条件。原作者没有参与项目或为项目背书。

角色加工具体流程仍见 [`auto_process_vrm.py`](blender/auto_process_vrm.py)。早期的 `v51_actor_exports.blend` 是历史检查工程，不代表本轮六套变体或七条动作的全部当前状态。
## Sculta 0.5.1 与原创鸢盾

工具来源为 [wrong-nebula/sculta](https://github.com/wrong-nebula/sculta)，
使用固定 [v0.5.1 Release](https://github.com/wrong-nebula/sculta/releases/tag/v0.5.1)，
npm 包为 [sculta-3d@0.5.1](https://registry.npmjs.org/sculta-3d/0.5.1)。
本地 `package.json`、`package-lock.json` 和已安装包的版本均为 **0.5.1**，
作为开发依赖精确锁定，未改用其他版本。
[官方 package.json](https://github.com/wrong-nebula/sculta/blob/v0.5.1/package.json)
和 [Cargo.toml](https://github.com/wrong-nebula/sculta/blob/v0.5.1/Cargo.toml)
声明 **GPL-3.0-or-later**；
[该版本的 LICENSE](https://github.com/wrong-nebula/sculta/blob/v0.5.1/LICENSE)
提供 GPL v3 全文。

当前实际加工链为：

1. 本项目的 [knight_kite.sculta](sculta/knight_kite.sculta) 定义盾体、金边、
   纹章、宝石及握持结构；该文件标明为本项目原创造型，未载入外部模型。
2. [build-sculta-equipment.mjs](../scripts/build-sculta-equipment.mjs)
   是离线 CLI 加工入口，运行 `npm run assets:sculta`，
   生成中间 `knight_kite.raw.glb`、预览及
   [Sculta 审计](sculta/generated/sculta-audit.json)。
   此命令不生成或更新 `public/` 下的后处理成品。
3. [Blender 后处理](sculta/prepare_shield_blender.py) 统一几何、顶点色与握持枢轴，
   输出 [sculta_kite_shield.glb](../public/models/equipment/sculta_kite_shield.glb)；
   记录见 [Blender 审计](sculta/generated/blender-audit.json)。
   此步骤须在连接中的 Blender 内通过 MCP 执行，再完成多视角视觉检查。

完整的两阶段复现步骤和产物区别见 [Sculta 加工说明](sculta/README.md)。

Sculta 0.5.1 锁定为离线 CLI 工具用途；当前前端 `src` 未导入 Sculta。
工具生成的静态资产与工具的软件代码应分别看待。
GPL 第 2 条规定：工具输出是否适用 GPL，取决于输出内容本身是否构成受许可作品，
不会仅因经过该工具便自动获得或自动免除 GPL 条件。
离线使用或列为开发依赖，也不自动消除构建辅助脚本与 GPL 库组合分发时可能产生的义务。
分发 Sculta 程序、WASM、修改版本或相关组合作品时，应按适用 GPL 条件保留许可、
版权及对应源代码等要求。

该鸢盾是本项目的原创建模输出。本说明不替用户原创素材另行设定许可证，
也不从 Sculta 的工具许可证推导出原创模型的授权。
项目当前未提供统一 `LICENSE`，不能据此把原创资产宣称为 CC0、MIT
或其他已授予的开源授权。
GLB 的生成工具信息不等同于 wrong-nebula 对本项目或该盾牌的背书。

## 当前战马：Quaternius 来源与 Blender 改编管线

当前发布的 [fantasy-horse.glb](../public/models/horses/fantasy-horse.glb) 基于
**Quaternius** 的 **Ultimate Animated Animal Pack** 中的马模型改编，
马体、骨架、蒙皮权重以及保留的 Idle/Gallop 动作来自源模型，不能将整个战马称为本项目从零原创。
[官方素材包页面](https://quaternius.com/packs/ultimateanimatedanimals.html) 标明 **CC0**，
并链接至 [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/)；
[官方 FAQ](https://quaternius.com/faq.html) 说明无需署名，作者欢迎自愿致谢。

本地输入为 [Quaternius_Horse.glb](horse_raw/Quaternius_Horse.glb)，来源记录见
[horse_raw/source.json](horse_raw/source.json)。现存记录指向
`trebeljahr/quaternius-showcase` 的 `public/glb/animals_pack/Horse.glb`；
这是第三方镜像，并非 Quaternius 官方仓库。记录中的镜像 URL 使用可变的 `main` 分支，
因此复现时应保留本地输入并核对 SHA-256。本次核验了官方包名与许可网页及本地文件哈希，
没有重新下载素材包，也未逐字节比对官方分发文件与镜像文件。

当前加工入口为 [build_fantasy_horse.py](blender/build_fantasy_horse.py)，
并依赖 [v6_asset_utils.py](blender/v6_asset_utils.py)：

1. 导入上述源 GLB 的马体与骨架，合并重合的分裂顶点、平滑法线，并通过统一资产根缩放调整尺寸。
2. 重新安排马体 UV，绘制项目自己的 1024 × 1024 atlas，替换源材质；
   新增马鞍、马披、缰具、镫带及装饰，并绑定到源骨架，添加 `SaddleSeat` 挂点。
3. 从源模型的 13 条动作中保留 `AnimalArmature|Idle` 与 `AnimalArmature|Gallop`，
   以 `Idle` / `Gallop` 导出；其余源动作不进入当前发布文件。

当前 [导出审计](blender/fantasy-horse-audit.json) 与
[manifest](../public/models/manifest.json) 记录总计 **7,230 tris**，
其中马体 **2,182 tris**、项目新增马具 **5,048 tris**；发布 GLB 使用 **1 个材质**。
atlas 为 [T_RoyalHorse_BaseColor.png](../public/textures/horse/T_RoyalHorse_BaseColor.png)，
脚本将其嵌入 GLB。以下数值来自本地文件实测：

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `assets_src/horse_raw/Quaternius_Horse.glb` | 682,356 | `fbddb2c97179eca896ec69c985cd9cc74540484510776c400df64e088e9f2414` |
| `public/models/horses/fantasy-horse.glb` | 461,100 | `d99d5497b1a1b9c7ae247dc7a24e7bec8362cf9ee2800ee94fa51f0d5a2aaefc` |
| `public/textures/horse/T_RoyalHorse_BaseColor.png` | 64,360 | `43451f17bacf725db280f1c4ea9101387f6aa83041b0c1f1498a05711a9cfdf2` |

CC0 1.0 适用于上述 Quaternius 源素材；本项目新增马具、atlas 和加工脚本的授权由项目权利人决定，
本记录不为这些新增内容另行授予 CC0、MIT 或其他许可证。随发布文件保留的来源说明见
[战马 ATTRIBUTION.md](../public/models/horses/ATTRIBUTION.md)。
Sculta 负责本轮鸢盾，当前战马由 Blender 管线改编和导出。
本来源记录不将脚本执行成功或面数统计视为最终视觉验收通过。

### 历史方案：原创截面放样战马

早期方案曾采用连续椭圆截面放样构造马身、颈部、头部与四肢，
并利用本项目 [draw_horse_reference.py](blender/draw_horse_reference.py) 绘制的侧面、背面毛色图
进行双投影，将混合后的颜色写入顶点色。相关历史资料包括：

- [horse-side-reference.png](references/horse/horse-side-reference.png)。
- [horse-coat-side.png](references/horse/horse-coat-side.png)。
- [horse-coat-back.png](references/horse/horse-coat-back.png)。

这些图是早期方案的项目绘制资料；当前 `build_fantasy_horse.py` 已采用上述 Quaternius 输入，
不读取这些图。旧的“原创战马”说明仅用于解释历史记录，不代表当前发布模型的来源。
这些历史参考图的许可同样不由本说明另行设定。

## 原始文件与发布文件的提交范围

以下是资产追溯与复现所需的建议文件清单，不表示已完成 Git 提交。应按实际来源有选择地保留文件，不要把整个 `vrm_raw` 目录无差别纳入发布。

当前使用的 VRM 输入、元数据和条款快照：

```text
assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.vrm
assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.meta.json
assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.README.md
assets_src/vrm_raw/avatars/AvatarSample_A.vrm
assets_src/vrm_raw/avatars/AvatarSample_A.meta.json
assets_src/vrm_raw/avatars/AvatarSample_A.gltf.json
assets_src/vrm_raw/avatars/AvatarSample_C.vrm
assets_src/vrm_raw/avatars/AvatarSample_C.meta.json
assets_src/vrm_raw/avatars/AvatarSample_C.gltf.json
assets_src/vrm_raw/source_licenses.json
assets_src/vrm_raw/source_licenses_avatars.json
assets_src/vrm_raw/LICENSE_SOURCES.md
assets_src/vrm_raw/VRM_PUBLIC_LICENSE_1.0.html
assets_src/vrm_raw/AvatarSample_A_B_C.official_terms.en-US.json
assets_src/vrm_raw/VRoid_sample_models_conditions.en-US.json
```

历史审计中的 AvatarSample_B 文件可保留用于解释旧记录，但 B 不属于当前发布角色来源。Seed-san、未采用的样例预览图与本地 VRM 插件安装包不在本次角色资产输入清单中。

角色、LOD、许可与美术输出建议一起跟踪：

```text
public/models/actors/hero_ally.glb
public/models/actors/hero_ally_lod.glb
public/models/actors/hero_enemy.glb
public/models/actors/hero_enemy_lod.glb
public/models/actors/troop_ally.glb
public/models/actors/troop_ally_lod.glb
public/models/actors/troop_enemy.glb
public/models/actors/troop_enemy_lod.glb
public/models/actors/ranger_ally.glb
public/models/actors/ranger_ally_lod.glb
public/models/actors/ranger_enemy.glb
public/models/actors/ranger_enemy_lod.glb
public/models/actors/ATTRIBUTION.md
public/models/actors/SOURCE_LICENSE_SETTINGS.json
public/models/actors/VRM_PUBLIC_LICENSE_1.0.html
public/models/actors/licenses/AvatarSample_A_B_C.official_terms.en-US.json
public/models/actors/licenses/VRoid_sample_models_conditions.en-US.json
assets_src/blender/v6_render_art.py
assets_src/art/menu-keyart.svg
scripts/build-menu-illustration.py
scripts/build-original-audio.py
public/audio/tracks.json
public/audio/bgm_*.wav
public/audio/sfx_*.wav
public/art/portraits/manifest.json
public/art/keyart/manifest.json
public/art/render-sources.json
public/art/ASSET_LICENSES.md
```

渲染结果生成后，还应将十张肖像 PNG 和 `public/art/keyart/menu-keyart.png` 与对应 manifest 一同记录。临时 `.blend`、渲染日志和校验进度文件属于本地工作数据，除非为了复现或审阅而明确选择，不作为成品美术资产。

角色加工入口是 [`auto_process_vrm.py`](blender/auto_process_vrm.py)。加工记录、引擎接入和模型 manifest 也应随对应变更一起维护。`source_licenses.json` 与 `source_licenses_avatars.json` 保留历史记录，保留 B 或其他历史审计条目不代表当前采用这些来源。

除角色以外，复现盾牌与战马需保留本文件、对应源文件、参考图、审计和最终导出：

```text
assets_src/ASSET_SOURCES.md
assets_src/sculta/README.md
assets_src/sculta/knight_kite.sculta
assets_src/sculta/prepare_shield_blender.py
assets_src/sculta/generated/sculta-audit.json
assets_src/sculta/generated/blender-audit.json
scripts/build-sculta-equipment.mjs
public/models/equipment/sculta_kite_shield.glb
assets_src/horse_raw/Quaternius_Horse.glb
assets_src/horse_raw/source.json
assets_src/blender/build_fantasy_horse.py
assets_src/blender/v6_asset_utils.py
assets_src/blender/fantasy-horse-audit.json
public/textures/horse/T_RoyalHorse_BaseColor.png
public/models/horses/fantasy-horse.glb
public/models/horses/ATTRIBUTION.md
package.json
package-lock.json
public/models/manifest.json
```

`assets_src/blender/draw_horse_reference.py` 与 `assets_src/references/horse/` 下的三张图可按需保留为早期方案资料，不属于当前战马加工输入。

角色加工脚本、轻量 Blender 检查工程、角色审计与引擎接入代码应随对应改动提交。`assets_src/sculta/generated/knight_kite.raw.glb` 与 `knight_kite.quad.png` 可作为复现或回归对照，但不能替代 `public/` 下的 Blender 成品。`node_modules/`、下载缓存、插件 ZIP、`__pycache__/`、`.pyc`、本地执行日志及临时导出不作为交付资产。
