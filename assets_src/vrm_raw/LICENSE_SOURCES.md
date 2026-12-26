# 角色原始模型与许可来源记录

核验日期：2026-12-27。本文件记录实际用于六套角色的三个原始 VRM、固定下载来源、SHA-256、内嵌许可字段和官方条款快照。`AvatarSample_B` 只保留在历史审计文件中，未用于当前发布变体。

## 当前使用的模型

| 当前角色变体 | 实际原模型 | 原文件字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `hero_ally`、`hero_enemy` | `VRM1_Constraint_Twist_Sample` v1.0.1 | 10,776,032 | `12c2b97e95e700783a6a550dc0eee2d7880aeedccef9ae67bc4c5a2f0f2631a2` |
| `troop_ally`、`troop_enemy` | `AvatarSample_C` | 13,132,268 | `395d5b04696e888f07bc856ae01bf72a974b7e773132c7443dc59d1688045b8a` |
| `ranger_ally`、`ranger_enemy` | `AvatarSample_A` | 15,096,320 | `b86b0b8a66d48911431d6f920a5211a974226f83aa672eca3f3dfade58ac346e` |

对应高细节 GLB 与 LOD 的文件名、许可标识、动作和来源映射见[模型清单](../../public/models/manifest.json)与[许可设置](../../public/models/actors/SOURCE_LICENSE_SETTINGS.json)。当前处理使用 A、C、VRM1；B 不是士兵来源。

## VRM1_Constraint_Twist_Sample

- 本地原文件：`assets_src/vrm_raw/VRM1_Constraint_Twist_Sample.vrm`
- 固定官方仓库：`vrm-c/vrm-specification`，提交 `94e82dd346fa6cf0337c4421728640e5252dd38e`
- 仓库路径：`samples/VRM1_Constraint_Twist_Sample/vrm/VRM1_Constraint_Twist_Sample.vrm`
- 模型说明：该提交内的 `samples/VRM1_Constraint_Twist_Sample/README.md`
- 作者与版权：`pixiv Inc.`；`(c) 2022 pixiv Inc.`
- 许可：VRM Public License 1.0；随包许可文本为 `public/models/actors/VRM_PUBLIC_LICENSE_1.0.html`
- 内嵌设置：`avatarPermission=everyone`、`commercialUsage=corporation`、`allowRedistribution=true`、`modification=allowModificationRedistribution`、`creditNotation=unnecessary`、`allowAntisocialOrHateUsage=false`
- 原始文件完整性：10,776,032 bytes；SHA-256 `12c2b97e95e700783a6a550dc0eee2d7880aeedccef9ae67bc4c5a2f0f2631a2`

## AvatarSample_A 与 AvatarSample_C

两份本地 VRM 均从固定公共镜像 `madjin/vrm-samples` 的提交 `e16eb187100149a315ad92c3c9968f1d5baa6c7d` 取得。该仓库是公共镜像，不是官方 VRoid 仓库。镜像文件路径分别为 `vroid/stable/AvatarSample_A.vrm` 和 `vroid/stable/AvatarSample_C.vrm`；其 SHA-256 已在上表记录。官方 VRoid Hub 模型页分别为：

- [AvatarSample_A 官方模型页](https://hub.vroid.com/en/characters/2843975675147313744/models/5644550979324015604)
- [AvatarSample_C 官方模型页](https://hub.vroid.com/en/characters/1248981995540129234/models/8640547963669442173)

两份均为 VRM0.x，嵌入元数据的 `author` 是 `VRoid`，`licenseName` 是 `Other`，`otherPermissionUrl` 与 `otherLicenseUrl` 为空。两者都设有 `allowedUserName=Everyone`、`commercialUssageName=Allow`，并允许暴力和性用途。**VRM0 元数据没有 `allowRedistribution`、`modification` 或 `creditNotation` 字段**；本记录不把 AvatarSample_B 的 VRM1 元数据字段套用到 A/C，也不把 A/C 分类为 VRM Public License 1.0。

A/C 的使用依据是 VRoid 官方 [VRoidPreset_A–Z 样例模型条件](https://vroid.pixiv.help/hc/en-us/articles/4402394424089-VRoidPreset-A-Z)。该页面说明样例不是 CC0、版权未放弃；可以用于营利或非营利活动，使用时无需署名，并列出修改贴图和参数、制作原创 3D 角色、上传 VRoid Hub 再分发修改模型、在 BOOTH 出售修改角色等例子。条款同时禁止以 CC0 设置再发布样例/VRM、收费再分发样例 `.vroid`/VRM 或其内嵌图像数据，并列出其他受限行为。完整条款可能变化，使用时以官方页面为准。

官方条款 HTML 快照保存在 `AvatarSample_A_B_C.official_terms.en-US.json`；关于样例并非 CC0 的官方说明快照保存在 `VRoid_sample_models_conditions.en-US.json`。原始 VRM0 元数据和来源审计分别见 `avatars/AvatarSample_A.meta.json`、`avatars/AvatarSample_C.meta.json` 与 `source_licenses_avatars.json`。这些快照便于复核，不替代官方现行条款。

为避免重新发布原始 VRoid 样例或内嵌图像数据，Git 提交不包含原始 `.vrm`、含图像数据的 `.gltf.json`、预览图或插件 ZIP。`download_sources.py` 可在本地重新取得加工输入；公开仓库仅分发适用条款允许的改编 GLB/LOD 和来源/条款记录。

## 改编、商业使用与分发说明

本项目将三个来源的角色整理为六套改编 GLB，并生成同源 LOD、角色动画与十张渲染肖像。肖像使用对应 GLB 中的模型、UV 和贴图，因此仍受原模型条款约束。发布变体与肖像不能因经过格式转换、重网格、合图、重新配色或烘焙动画而脱离原有来源条件。主菜单的[原创 SVG 插画](../art/menu-keyart.svg)独立绘制，不含上述模型或贴图。

VRM1 的当前模型级设置明确允许企业商业使用、再分发和改编后再分发。A/C 的条款依据是官方 VRoid 样例条款，不是 VRM0 元数据中的三个缺失字段；官方例子明确包含修改模型的再分发和销售，但仍须遵守全部禁用行为。不得将原始模型、贴图或衍生内容声明为 CC0/MIT，不得暗示 VRoid/pixiv 为项目背书，也不得将收费再分发原始 A/C `.vroid`、VRM 或其内嵌图像数据。商业游戏的使用不等于可以把原始模型数据作为收费商品再分发。

原作作者未参与本项目，也未为改编角色、游戏或美术背书。项目自愿记录来源；A/C 官方条款与 VRM1 当前元数据均不要求署名。项目代码、原创图标、音频与其他原创资产应分别依据其自身许可处理。

## 未用于当前角色变体的历史样例

`AvatarSample_B.vrm` 仍记录在 `source_licenses_avatars.json` 和 `avatars/AvatarSample_B.meta.json` 中，便于复查早期审计；当前六套发布角色没有使用 B。不得将 B 的 VRM1 元数据许可字段当作 A/C 的授权依据。Seed-san、其他未获明确模型级授权的样例和工具包也没有作为当前角色来源。

## 可复核文件

- VRM1 原文件与审计：`VRM1_Constraint_Twist_Sample.vrm`、`VRM1_Constraint_Twist_Sample.meta.json`、`source_licenses.json`、`VRM_PUBLIC_LICENSE_1.0.html`
- AvatarSample A/C 原文件与审计：`avatars/AvatarSample_A.vrm`、`avatars/AvatarSample_A.meta.json`、`avatars/AvatarSample_C.vrm`、`avatars/AvatarSample_C.meta.json`、`source_licenses_avatars.json`
- 官方 VRoid 条款快照：`AvatarSample_A_B_C.official_terms.en-US.json`、`VRoid_sample_models_conditions.en-US.json`
- 发布归因和六变体设置：[角色署名](../../public/models/actors/ATTRIBUTION.md)、[许可设置](../../public/models/actors/SOURCE_LICENSE_SETTINGS.json)
- 角色、LOD、盾牌与战马的总来源记录：`../ASSET_SOURCES.md`
