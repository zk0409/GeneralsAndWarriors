# 战马来源与改编说明

核验日期：2026-12-27。适用文件：`fantasy-horse.glb`。

马体、骨架、蒙皮权重与 Idle/Gallop 动作来自 **Quaternius** 的
**Ultimate Animated Animal Pack**。该资产是项目改编版本。

- [Quaternius 官方素材包页面](https://quaternius.com/packs/ultimateanimatedanimals.html) 将该包标为 CC0，并链接到 [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/)。
- [Quaternius 官方 FAQ](https://quaternius.com/faq.html) 说明无需署名，欢迎自愿致谢；本文件保留来源以便追溯。
- 本地输入：`assets_src/horse_raw/Quaternius_Horse.glb`；现存获取记录指向第三方镜像 `trebeljahr/quaternius-showcase` 的 `public/glb/animals_pack/Horse.glb`，并非 Quaternius 官方仓库。
- 完整来源、镜像 URL 与加工元数据：[source.json](../../../assets_src/horse_raw/source.json)；整体来源说明：[ASSET_SOURCES.md](../../../assets_src/ASSET_SOURCES.md)。

项目通过 [build_fantasy_horse.py](../../../assets_src/blender/build_fantasy_horse.py)
与 [v6_asset_utils.py](../../../assets_src/blender/v6_asset_utils.py) 导入源模型，
统一缩放资产根、合并重合顶点、平滑法线并重新安排 UV；
新增马鞍、马披、缰具、镫带、装饰及 `SaddleSeat` / `Stirrup_L` / `Stirrup_R` 挂点，
制作 1024 × 1024 atlas 并替换源材质。源模型的 13 条动作中只保留
`AnimalArmature|Idle` 与 `AnimalArmature|Gallop`，发布名为 `Idle` / `Gallop`。
早期原创截面放样战马不属于当前发布模型的加工输入。

当前文件实测值：

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `assets_src/horse_raw/Quaternius_Horse.glb` | 682,356 | `fbddb2c97179eca896ec69c985cd9cc74540484510776c400df64e088e9f2414` |
| `public/models/horses/fantasy-horse.glb` | 461,100 | `d99d5497b1a1b9c7ae247dc7a24e7bec8362cf9ee2800ee94fa51f0d5a2aaefc` |
| `public/textures/horse/T_RoyalHorse_BaseColor.png` | 64,360 | `43451f17bacf725db280f1c4ea9101387f6aa83041b0c1f1498a05711a9cfdf2` |

发布 GLB 共 7,230 tris：马体 2,182、项目新增马具 5,048；使用 1 个材质，
并嵌入上述 atlas。统计依据为
[fantasy-horse-audit.json](../../../assets_src/blender/fantasy-horse-audit.json)、
[manifest.json](../manifest.json) 与发布文件。

CC0 1.0 适用于 Quaternius 源素材。本项目新增马具、atlas 和加工脚本的授权由项目权利人决定，
本记录不为这些新增内容另行授予 CC0、MIT 或其他许可证。
镜像 URL 使用可变的 `main` 分支，复现时应保留本地输入并核对哈希；
本次未重新下载素材包或逐字节比对官方分发文件与镜像文件。
