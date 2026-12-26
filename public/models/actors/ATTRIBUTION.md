# 角色模型来源与署名

核验日期：2026-12-27。本文对应当前六套高细节角色 GLB、同源 LOD 和十张渲染肖像。原模型与纹理仍受各自来源条款约束；本项目没有把它们重新授权为 CC0 或 MIT。

## 发布变体与来源

| 发布角色 | 随附文件 | 原始模型 | 作者与版权记录 |
| --- | --- | --- | --- |
| `hero_ally`、`hero_enemy` | 各自的 `.glb` 与 `_lod.glb` | `VRM1_Constraint_Twist_Sample` v1.0.1 | pixiv Inc.；`(c) 2022 pixiv Inc.` |
| `troop_ally`、`troop_enemy` | 各自的 `.glb` 与 `_lod.glb` | `AvatarSample_C` | VRM0 元数据作者为 `VRoid`；适用 VRoid 官方样例模型条款 |
| `ranger_ally`、`ranger_enemy` | 各自的 `.glb` 与 `_lod.glb` | `AvatarSample_A` | VRM0 元数据作者为 `VRoid`；适用 VRoid 官方样例模型条款 |

`AvatarSample_A.vrm` 与 `AvatarSample_C.vrm` 在本地取自固定公共镜像 `madjin/vrm-samples` 的提交 `e16eb187100149a315ad92c3c9968f1d5baa6c7d`。该镜像不是官方 VRoid 仓库；相应官方模型页和官方使用条款见下文。A/C 的 VRM0 元数据没有 copyright 字段，故本记录不把 B 或 VRM1 的版权字符串移植到 A/C。

## 固定来源与许可依据

- **VRM1_Constraint_Twist_Sample**：`vrm-c/vrm-specification` 固定提交 [`94e82dd346fa6cf0337c4421728640e5252dd38e`](https://github.com/vrm-c/vrm-specification/tree/94e82dd346fa6cf0337c4421728640e5252dd38e)，模型文件位于 `samples/VRM1_Constraint_Twist_Sample/vrm/VRM1_Constraint_Twist_Sample.vrm`。模型 README 指明 VRM Public License 1.0，随附[许可全文](VRM_PUBLIC_LICENSE_1.0.html)。原始元数据中的 `allowRedistribution=true`、`modification=allowModificationRedistribution`、`commercialUsage=corporation` 与 `creditNotation=unnecessary` 均已逐项保留在 [`SOURCE_LICENSE_SETTINGS.json`](SOURCE_LICENSE_SETTINGS.json)。
- **AvatarSample_A**：固定镜像文件 [`vroid/stable/AvatarSample_A.vrm`](https://github.com/madjin/vrm-samples/blob/e16eb187100149a315ad92c3c9968f1d5baa6c7d/vroid/stable/AvatarSample_A.vrm)；官方 VRoid Hub 模型页：[AvatarSample_A](https://hub.vroid.com/en/characters/2843975675147313744/models/5644550979324015604)。
- **AvatarSample_C**：固定镜像文件 [`vroid/stable/AvatarSample_C.vrm`](https://github.com/madjin/vrm-samples/blob/e16eb187100149a315ad92c3c9968f1d5baa6c7d/vroid/stable/AvatarSample_C.vrm)；官方 VRoid Hub 模型页：[AvatarSample_C](https://hub.vroid.com/en/characters/1248981995540129234/models/8640547963669442173)。
- **A/C 适用条款**：VRoid 官方 [VRoidPreset_A–Z 样例模型条件](https://vroid.pixiv.help/hc/en-us/articles/4402394424089-VRoidPreset-A-Z)，以及官方 [样例模型条件说明](https://vroid.pixiv.help/hc/en-us/articles/4402614652569-Do-VRoid-Studio-s-sample-models-come-with-conditions-of-use)。这些页面说明样例不是 CC0，允许营利与非营利用途且不要求署名；列出编辑贴图/参数、制作原创角色、向 VRoid Hub 再分发修改模型及在 BOOTH 出售修改角色等例子，同时列出不得以 CC0 重新发布、不得收费再分发原始 `.vroid`/VRM 或其中图像数据等限制。完整、适用的官方条款优先于本摘要。

A/C 的 VRM0 元数据分别保留原始字段：`allowedUserName=Everyone`、`commercialUssageName=Allow`、暴力与性用途均为 `Allow`、`licenseName=Other`，而 `otherPermissionUrl` 和 `otherLicenseUrl` 为空。**这些文件没有 VRM1 的 `allowRedistribution`、`modification`、`creditNotation` 字段；本项目不声称这些字段存在，也不把 A/C 标为 VRM Public License 1.0。**其修改与使用依据是上述适用于 AvatarSample_A/B/C 的官方 VRoid 条款。A/C 的原文件路径、固定提交、字节数、SHA-256 与逐字段记录见随附的 [`SOURCE_LICENSE_SETTINGS.json`](SOURCE_LICENSE_SETTINGS.json)。

随发布资源保留的 [VRoid 完整条款快照](licenses/AvatarSample_A_B_C.official_terms.en-US.json) 包含已有官方文章记录的全部 `body_html`、来源 URL 与更新时间；另附[样例条件说明的来源与摘要记录](licenses/VRoid_sample_models_conditions.en-US.json)。这两份 JSON 从仓库原有记录逐字节复制，未删改原文或替代适用条款；第二份为说明摘要，不是另一份条款全文。快照反映保存时的页面，适用的官方条款仍优先。这些文件随静态站点发布，不依赖仓库的 `assets_src` 目录。

## 改编与署名

六个发布变体均是改编后的 GLB：重新整理或改造网格与材质，保留来源模型的 UV/图像数据，并从同源骨架烘焙项目动作。`public/art/portraits/` 的十张肖像由这些高细节 GLB 渲染，仍属于来源模型与贴图的衍生内容。镜头、灯光、背景和构图由本项目制作。原模型作者没有参与，也没有为本项目、改编模型或成品画面背书。

[主菜单插画](../../art/keyart/menu-keyart.png) 由独立绘制的 SVG 栅格化，未使用上述模型或贴图。插画、图标与音频来源见[美术资源说明](../../art/ASSET_LICENSES.md)。

A/C 官方条款说使用时无需署名；VRM1 的元数据将署名标记为非必要。本项目仍在这里主动列出来源。分发角色 GLB、LOD 或肖像时，应继续附上来源记录、原始许可设置和适用条款；项目代码或本地原创图标、音效的许可不能替代这些条件。

当前三个原始模型的文件记录与六套 GLB 的来源映射见 [`SOURCE_LICENSE_SETTINGS.json`](SOURCE_LICENSE_SETTINGS.json)；渲染输入和输出哈希见随附的 [`render-sources.json`](../../art/render-sources.json)。仓库中的详细生产流程位于 `assets_src/ASSET_SOURCES.md`，此路径是源代码仓库位置，不是静态站点资源链接。
