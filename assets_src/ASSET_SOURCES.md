# v5.1 角色、盾牌与战马资产来源

核验日期：2026-12-26。本记录对应当前本地角色、同源 LOD、Sculta 鸢盾和原创战马，
不以项目代码的许可证替代第三方模型或工具的许可证。
**两套原角色均非 CC0、非 MIT。Sculta 工具本身采用 GPL-3.0-or-later。**

## 当前使用的角色

| 当前发布文件 | 实际原模型 | 原作者与版权 |
| --- | --- | --- |
| `public/models/actors/hero_ally.glb`、`hero_ally_lod.glb` | VRM1_Constraint_Twist_Sample v1.0.1 | pixiv Inc. / (c) 2022 pixiv Inc. |
| `public/models/actors/hero_enemy.glb`、`hero_enemy_lod.glb` | VRM1_Constraint_Twist_Sample v1.0.1 | pixiv Inc. / (c) 2022 pixiv Inc. |
| `public/models/actors/troop_ally.glb`、`troop_ally_lod.glb` | AvatarSample_B 1.1 | VRoid Project / pixiv Inc. |
| `public/models/actors/troop_enemy.glb`、`troop_enemy_lod.glb` | AvatarSample_B 1.1 | VRoid Project / pixiv Inc. |

对应关系已与 [加工脚本](blender/auto_process_vrm.py)、
[manifest](../public/models/manifest.json)、
[发布许可设置](../public/models/actors/SOURCE_LICENSE_SETTINGS.json)
及八个 GLB 的 `sourceModel`、`sourceAuthor`、`sourcePermission` 核对。
GLB 中保留了原始 `VRMC_vrm.meta` 的完整许可设置；
不能只取 manifest 中简写的 `license` 字段作为全部许可条件。
面数、体积和动画的加工结果见 [角色审计](blender/v51_actor_audit.json)。

### VRM1_Constraint_Twist_Sample

- 本地输入：`assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.vrm`。
- 官方来源：`vrm-c/vrm-specification`，固定提交
  `94e82dd346fa6cf0337c4421728640e5252dd38e`。
- [固定版本模型](https://github.com/vrm-c/vrm-specification/blob/94e82dd346fa6cf0337c4421728640e5252dd38e/samples/VRM1_Constraint_Twist_Sample/vrm/VRM1_Constraint_Twist_Sample.vrm)。
- [模型级许可说明](https://github.com/vrm-c/vrm-specification/blob/94e82dd346fa6cf0337c4421728640e5252dd38e/samples/VRM1_Constraint_Twist_Sample/README.md)：
  VRM Public License 1.0，`(c) 2022 pixiv Inc.`。
- 原文件大小：10,776,032 bytes。
- SHA-256：`12c2b97e95e700783a6a550dc0eee2d7880aeedccef9ae67bc4c5a2f0f2631a2`。

### AvatarSample_B

- 本地输入：`assets_src/vrm_raw/avatars/AvatarSample_B.vrm`。
- 官方来源：`pixiv/ChatVRM`，固定提交
  `b542aa00e19dccf9fc48ba340cf7eee011d2329a`。
- [固定版本模型](https://github.com/pixiv/ChatVRM/blob/b542aa00e19dccf9fc48ba340cf7eee011d2329a/public/AvatarSample_B.vrm)；
  [官方模型页](https://hub.vroid.com/en/characters/7939147878897061040/models/2292219474373673889)。
- 原文件大小：21,047,556 bytes。
- SHA-256：`ffbd8c92a9e67c0a948f69c7a2eec91e5c282c9ae70e9184309fc164d74cbc27`。
- 许可：VRM Public License 1.0，加上元数据 `otherLicenseUrl` 指定的
  [VRoid 特别条件](https://vroid.pixiv.help/hc/ja/articles/4402394424089-AvatarSample-A-B-C)；
  [官方英文版本](https://vroid.pixiv.help/hc/en-us/articles/4402394424089-VRoidPreset-A-Z)。

### 角色使用与再分发的边界

两套文件均明确设置 `avatarPermission=everyone`、
`commercialUsage=corporation`、`allowRedistribution=true`、
`modification=allowModificationRedistribution`，
且均设置 `allowAntisocialOrHateUsage=false`。
两者的 `creditNotation` 均为 `unnecessary`，本项目仍保留作者及版权信息。

这些设置支持当前将改编 GLB 随免费公开代码库分发的用途，
分发时继续保留相应许可、原始设置、作者版权、来源和改编声明。
允许企业商业使用不意味着可以无条件改变授权或出售所有原始素材。
格式转换、合图、减面、重新配色及烘焙动画不会移除原授权条件。

AvatarSample_B 特别条件允许营利及非营利使用、修改贴图与参数、
再分发修改后的原创角色，并列举修改后角色出售的例子；
同时禁止将原样例 `.vroid`、VRM 或其内含图像数据收费再分发，
禁止改标为 CC0、用于角色创作服务、暗示 pixiv 背书等行为。
完整禁止行为及其适用范围以官方条款全文为准。
官方原文的本地记录为
[AvatarSample_A_B_C.official_terms.en-US.json](vrm_raw/AvatarSample_A_B_C.official_terms.en-US.json)。

完整来源与使用条件还见
[原始来源记录](vrm_raw/LICENSE_SOURCES.md)、
[发布署名说明](../public/models/actors/ATTRIBUTION.md)、
[发布许可设置](../public/models/actors/SOURCE_LICENSE_SETTINGS.json) 和
[随包 VRM Public License 1.0 全文](../public/models/actors/VRM_PUBLIC_LICENSE_1.0.html)。
原作者未参与或背书本项目及其改编配色。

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

## 原创战马的独立 Blender 管线

战马是本项目的原创 Blender 模型，采用连续椭圆截面放样构造马身、颈部、头部与四肢，
再利用侧面、背面毛色图进行双投影，并将混合后的颜色写入顶点色。
其参考图与毛色图由本项目的
[draw_horse_reference.py](blender/draw_horse_reference.py) 绘制，
不是下载的第三方战马或 Sculta 样例。

- 造型与导出脚本：[build_fantasy_horse.py](blender/build_fantasy_horse.py)。
- 侧面造型参考：[horse-side-reference.png](references/horse/horse-side-reference.png)。
- 侧面毛色投影：[horse-coat-side.png](references/horse/horse-coat-side.png)。
- 背面毛色投影：[horse-coat-back.png](references/horse/horse-coat-back.png)。
- Blender 导出：[fantasy-horse.glb](../public/models/horses/fantasy-horse.glb)。
- 导出诊断：[fantasy-horse-audit.json](blender/fantasy-horse-audit.json)。

**Sculta 实际负责本轮鸢盾，当前战马未由 Sculta 生成或导出。**
战马的尺寸、面数及多视角检查应依据最新 Blender 工程与导出诊断，
本来源记录不将原始脚本执行成功视为最终视觉验收通过。
本说明同样不替原创战马或参考图另行设定开源许可证。

## 原始文件与发布文件的提交范围

以下为当前本地文件的建议提交范围，不代表已完成 Git 提交。
不要直接将整个 `vrm_raw` 目录无差别加入版本控制。

当前角色输入与许可资料应提交：

```text
assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.vrm
assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.meta.json
assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.README.md
assets_src/vrm_raw/avatars/AvatarSample_B.vrm
assets_src/vrm_raw/avatars/AvatarSample_B.meta.json
assets_src/vrm_raw/source_licenses.json
assets_src/vrm_raw/source_licenses_avatars.json
assets_src/vrm_raw/LICENSE_SOURCES.md
assets_src/vrm_raw/VRM_PUBLIC_LICENSE_1.0.html
assets_src/vrm_raw/AvatarSample_A_B_C.official_terms.en-US.json
assets_src/vrm_raw/VRoid_sample_models_conditions.en-US.json
```

完整发布角色与随包许可应一起提交：

```text
public/models/actors/hero_ally.glb
public/models/actors/hero_ally_lod.glb
public/models/actors/hero_enemy.glb
public/models/actors/hero_enemy_lod.glb
public/models/actors/troop_ally.glb
public/models/actors/troop_ally_lod.glb
public/models/actors/troop_enemy.glb
public/models/actors/troop_enemy_lod.glb
public/models/actors/ATTRIBUTION.md
public/models/actors/SOURCE_LICENSE_SETTINGS.json
public/models/actors/VRM_PUBLIC_LICENSE_1.0.html
```

角色加工脚本为 [`auto_process_vrm.py`](blender/auto_process_vrm.py)，
它从上述已记录授权的 VRM 输入生成四套角色与同源 LOD。
交付工程 [`v51_actor_exports.blend`](blender/v51_actor_exports.blend)
包含八个导出角色集合；四个近景角色保留人形骨架与五条 NLA 动画，
四个 LOD 集合保留 Idle/Run 两种姿势网格。
此文件由已验收 GLB 重建为轻量检查工程，便于打开审阅；
角色贴图变体、减面与动画的可重复加工入口仍是 `auto_process_vrm.py`。

以下是当前来源的可读审计、作者预览或工具下载记录，可作为复查资料保留；
其中 `download_sources.py` 是初始评估下载器，仍包含 Seed-san，
并不能单独重建当前两套实际输入：

```text
assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.gltf.json
assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.preview.png
assets_src/vrm_raw/avatars/AvatarSample_B.gltf.json
assets_src/vrm_raw/avatars/AvatarSample_B.preview.png
assets_src/vrm_raw/download_sources.py
assets_src/vrm_raw/tools/.gitignore
assets_src/vrm_raw/tools/vrm_addon_download.json
```

以下文件属于未采用的模型评估或本地插件安装包，应排除于本次资产交付：

```text
assets_src/vrm_raw/Seed-san.vrm
assets_src/vrm_raw/Seed-san.gltf.json
assets_src/vrm_raw/Seed-san.meta.json
assets_src/vrm_raw/Seed-san.preview.png
assets_src/vrm_raw/Seed-san.README.md
assets_src/vrm_raw/avatars/AvatarSample_A.vrm
assets_src/vrm_raw/avatars/AvatarSample_A.gltf.json
assets_src/vrm_raw/avatars/AvatarSample_A.meta.json
assets_src/vrm_raw/avatars/AvatarSample_A.preview.png
assets_src/vrm_raw/avatars/AvatarSample_C.vrm
assets_src/vrm_raw/avatars/AvatarSample_C.gltf.json
assets_src/vrm_raw/avatars/AvatarSample_C.meta.json
assets_src/vrm_raw/avatars/AvatarSample_C.preview.png
assets_src/vrm_raw/tools/VRM_Addon_for_Blender-4_10_8.zip
```

`source_licenses.json` 和 `source_licenses_avatars.json` 中保留历史评估条目，
而当前加工脚本也读取这两份 JSON；保留审计记录不表示采用其中所有模型。
Seed-san 的独立署名条件不应套到当前 AvatarSample_B 士兵变体上。

除上述角色资料外，复现本次盾牌和战马需要保留对应源文件、参考图、审计和最终导出：

```text
assets_src/ASSET_SOURCES.md
assets_src/sculta/README.md
assets_src/sculta/knight_kite.sculta
assets_src/sculta/prepare_shield_blender.py
assets_src/sculta/generated/sculta-audit.json
assets_src/sculta/generated/blender-audit.json
scripts/build-sculta-equipment.mjs
public/models/equipment/sculta_kite_shield.glb
assets_src/blender/draw_horse_reference.py
assets_src/blender/build_fantasy_horse.py
assets_src/blender/fantasy-horse-audit.json
assets_src/references/horse/horse-side-reference.png
assets_src/references/horse/horse-coat-side.png
assets_src/references/horse/horse-coat-back.png
public/models/horses/fantasy-horse.glb
package.json
package-lock.json
public/models/manifest.json
```

角色加工脚本、轻量 Blender 检查工程、角色审计和引擎接入代码也应随对应改动提交。
`assets_src/sculta/generated/knight_kite.raw.glb` 和 `knight_kite.quad.png`
可作为复现或回归对照保留，但它们不能替代 `public/` 下的 Blender 成品。
`node_modules/`、下载缓存、插件 ZIP、`__pycache__/`、`.pyc`、
本地执行日志及临时导出文件不作为交付资产提交。
保留版本锁、原创建模脚本、加工记录和最终模型即可追溯本次工具用途。
