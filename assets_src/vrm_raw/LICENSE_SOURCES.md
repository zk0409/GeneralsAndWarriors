# 动漫角色原始资产与许可记录

核验日期：2026-12-26。当前 `assets_src/blender/auto_process_vrm.py` 使用以下两套真实 VRM 角色。
模型自身采用 **VRM Public License 1.0 及各自的许可设置**；AvatarSample_B 另附 VRoid 特别条件。
这些模型、内嵌贴图及其改编版本均不是 CC0 或 MIT。
本项目当前未设置统一 `LICENSE`；这不改变第三方模型自身的授权条件，
也不能将其改标为 CC0/MIT，或用项目其他代码的许可覆盖。

## 当前采用的模型

| 本地原文件 | 原作者与版权 | 版本 | 原始三角面 | 原文件大小 |
| --- | --- | --- | ---: | ---: |
| `VRM1_Constraint_Twist_Sample.vrm` | pixiv Inc. / (c) 2022 pixiv Inc. | v1.0.1 | 36,470 | 10,776,032 bytes |
| `avatars/AvatarSample_B.vrm` | VRoid Project / pixiv Inc. | 1.1 | 35,696 | 21,047,556 bytes |

| 发布变体及同源 LOD | 实际原模型 |
| --- | --- |
| `hero_ally.glb`、`hero_ally_lod.glb` | VRM1_Constraint_Twist_Sample |
| `hero_enemy.glb`、`hero_enemy_lod.glb` | VRM1_Constraint_Twist_Sample |
| `troop_ally.glb`、`troop_ally_lod.glb` | AvatarSample_B |
| `troop_enemy.glb`、`troop_enemy_lod.glb` | AvatarSample_B |

### VRM1_Constraint_Twist_Sample

固定来源：`vrm-c/vrm-specification@94e82dd346fa6cf0337c4421728640e5252dd38e`。

- [官方模型文件](https://github.com/vrm-c/vrm-specification/blob/94e82dd346fa6cf0337c4421728640e5252dd38e/samples/VRM1_Constraint_Twist_Sample/vrm/VRM1_Constraint_Twist_Sample.vrm)
- [固定版本下载](https://raw.githubusercontent.com/vrm-c/vrm-specification/94e82dd346fa6cf0337c4421728640e5252dd38e/samples/VRM1_Constraint_Twist_Sample/vrm/VRM1_Constraint_Twist_Sample.vrm)
- [官方模型级许可说明](https://github.com/vrm-c/vrm-specification/blob/94e82dd346fa6cf0337c4421728640e5252dd38e/samples/VRM1_Constraint_Twist_Sample/README.md)

模型级说明明确标注 VRM Public License 1.0 与 `(c) 2022 pixiv Inc.`。

### AvatarSample_B

固定来源：`pixiv/ChatVRM@b542aa00e19dccf9fc48ba340cf7eee011d2329a`。

- [官方仓库模型文件](https://github.com/pixiv/ChatVRM/blob/b542aa00e19dccf9fc48ba340cf7eee011d2329a/public/AvatarSample_B.vrm)
- [固定版本下载](https://raw.githubusercontent.com/pixiv/ChatVRM/b542aa00e19dccf9fc48ba340cf7eee011d2329a/public/AvatarSample_B.vrm)
- [官方 VRoid Hub 模型页](https://hub.vroid.com/en/characters/7939147878897061040/models/2292219474373673889)
- [模型元数据指定的附加条款](https://vroid.pixiv.help/hc/ja/articles/4402394424089-AvatarSample-A-B-C)
- [同一文章的官方英文条款：VRoidPreset_A - Z](https://vroid.pixiv.help/hc/en-us/articles/4402394424089-VRoidPreset-A-Z)
- [官方样例许可分类说明](https://vroid.pixiv.help/hc/en-us/articles/4402614652569-Do-VRoid-Studio-s-sample-models-come-with-conditions-of-use)

不能把其他 VRoid CC0 样例的授权套用到 AvatarSample_B。
该文件的 `VRMC_vrm.meta.otherLicenseUrl` 明确指向上述特别条件。
核验时官方英文条款正文标注更新于 2024-12-26；官方 API 的文章更新时间为
`2026-12-25T15:36:14Z`。核验原文保存在 `AvatarSample_A_B_C.official_terms.en-US.json`。

## 商业使用、改编与本次公开推送

已核验两套原文件内的完整 `VRMC_vrm.meta`，共同的关键设置如下：

- `avatarPermission = everyone`：任何人可使用。
- `commercialUsage = corporation`：允许企业商业使用，仍受其他适用条件约束。
- `allowRedistribution = true`：允许再分发。
- `modification = allowModificationRedistribution`：允许修改并再分发改编版本。
- `creditNotation = unnecessary`：两套均不强制署名，本项目仍保留原作者和版权信息。
- `allowAntisocialOrHateUsage = false`：禁止相应反社会或仇恨用途。
- 暴力、性、政治或宗教表达字段均为 `true`；AvatarSample_B 同时受其附加条款的具体禁止行为限制。

据此，**本项目将改编 GLB 随免费公开 Git 仓库推送的分发方式符合所核验的再分发授权**，
须同时保留对应许可、原始设置、附加条件、作者版权、来源及改编声明。
商业游戏使用也在授权范围内；这不等于所有后续收费资产分发方式均获准。

AvatarSample_B 官方特别条件允许营利或非营利使用、修改贴图与参数、创作原创角色并再分发，
还明确列举修改后的原创角色在 BOOTH 销售的例子。
其禁止行为包括：

- 将样例或 VRM 改标为 CC0 分发。
- 将样例 `.vroid`、VRM 或其中图像数据作为收费再分发对象。
- 将样例数据用于开发角色创作服务，或导入既有角色创作服务。
- 暗示 pixiv 对产品或活动的支持、推荐。
- 欺诈犯罪、违法侵权、违反公序良俗、鼓吹歧视或极端及反社会行为。
- 鼓吹邪教式宗教活动、过度政治活动及官方条款规定的其他不当行为。

上述摘要不能替代链接中的完整特别条件；条款可能调整。
免费公开本次改编游戏资产与出售原始样例或拆出的贴图是不同的分发情形。

## 许可保留与改编声明

[VRM Public License 1.0 全文](https://vrm.dev/en/licenses/1.0/) 同时保存为
本目录和 `public/models/actors/` 下的 `VRM_PUBLIC_LICENSE_1.0.html`。
其第 2(a)(7) 项允许格式转换及必要技术修改；转换为 GLB 不会消除许可条件。
第 3(b) 项规定改编作品的许可保留要求。发布模型继续适用原模型的对应设置，
AvatarSample_B 还继续适用其附加条件。

《将领与勇士》改编内容包括贴图配色重映射、合图、移动端减面、服饰附件、
人形战斗动画及 GLB/LOD 导出。原作者未参与或背书本项目。
原模型与改编版本按适用许可提供，不附加超出原许可的保证；
完整免责声明及责任限制见许可全文。
发布目录的作者与来源对应关系保存在 `ATTRIBUTION.md` 和 `SOURCE_LICENSE_SETTINGS.json`。

## 原文件完整性

两套模型均已从上述固定提交的官方原文件复核：非空，具有 `glTF` magic，
GLB 版本为 2，头部长度与实际长度相符，JSON chunk 可解析，
具有 UV、贴图、蒙皮和 54 个标准 VRM 人形骨骼映射。
前者原始材质 13 个，后者 18 个；两者均含 3 个网格和 3 个蒙皮。

| 原文件 | SHA-256 |
| --- | --- |
| `VRM1_Constraint_Twist_Sample.vrm` | `12c2b97e95e700783a6a550dc0eee2d7880aeedccef9ae67bc4c5a2f0f2631a2` |
| `avatars/AvatarSample_B.vrm` | `ffbd8c92a9e67c0a948f69c7a2eec91e5c282c9ae70e9184309fc164d74cbc27` |

原始审计分别见 `source_licenses.json` 与 `source_licenses_avatars.json`。
发布目录中的 `SOURCE_LICENSE_SETTINGS.json` 仅映射当前使用的两套来源。

## 未用于当前发布变体的评估样例

Seed-san 是此前下载与评估的样例，现已不用于上述四个变体；
其独立许可和署名要求仍记录于原始审计，不应套到 AvatarSample_B 上。
AvatarSample_A/C 的历史评估下载也不在当前发布映射中。
`madjin/vrm-samples` 的 `fem_vroid.vrm`、`masc_vroid.vrm` 未取得明确可用的模型级许可，
没有作为发布角色来源。公开可下载不代表 CC0 或 MIT 授权。

## 提交与复现范围

当前加工输入仅为上述两套 VRM；源文件、对应元数据、官方条款和随包许可应一起保留。
Seed-san、AvatarSample_A/C 的历史评估下载不属于当前发布角色，
原始审计 JSON 中保留这些条目不表示交付时要附带这些模型。
精确的文件清单及 Sculta 盾牌、原创 Blender 战马的独立来源见
[资产来源与提交范围](../ASSET_SOURCES.md)。
