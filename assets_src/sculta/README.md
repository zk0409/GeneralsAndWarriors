# Sculta 鸢盾离线加工

本目录保存本项目原创鸢盾的参数化源文件。
工具为官方 [wrong-nebula/sculta](https://github.com/wrong-nebula/sculta)
的 [v0.5.1](https://github.com/wrong-nebula/sculta/releases/tag/v0.5.1)，
npm 包为 [sculta-3d@0.5.1](https://registry.npmjs.org/sculta-3d/0.5.1)。
`package.json`、锁文件与本地安装均锁定为 0.5.1，不在复现时自动升级。

本管线分为两个阶段：
**`assets:sculta` 生成源 GLB；Blender MCP 后处理才生成游戏使用的最终 GLB。**
Sculta 不负责本项目 VRM 角色或当前战马的生成。当前战马基于 Quaternius 的马体、骨架与动作，在 Blender 管线中改编；本项目新增马具和图集，不将整个战马称为从零原创。

## 第一阶段：生成源 GLB

在仓库根目录安装锁定的开发依赖并运行：

```powershell
npm ci --include=dev
npm run assets:sculta
```

对应入口为
[scripts/build-sculta-equipment.mjs](../../scripts/build-sculta-equipment.mjs)。
它检查本地工具版本，再以独立子进程调用 `node_modules/sculta-3d/bin/sculta.mjs`，
使用 `--strict`、米制单位和视觉诊断，
读取 [knight_kite.sculta](knight_kite.sculta)，产生：

| 文件 | 用途 |
| --- | --- |
| `generated/knight_kite.raw.glb` | Sculta 源模型，保留独立造型零件 |
| `generated/knight_kite.quad.png` | 1024×1024 四视图预览 |
| `generated/sculta-audit.json` | 源文件哈希、零件拓扑、面数、字节数和接触诊断 |

入口检查每个零件闭合、法线方向一致、无非流形边或顶点、无边界边、
无退化面和 NaN 顶点，并检查源 GLB 容器及预览 PNG。
这些检查不等于最终装配或视觉验收通过；
零件之间的接触或交叠记录仍保存在 `lint` 中，不能因命令返回成功而丢弃。

**此命令不会执行 Blender，也不会更新
`public/models/equipment/sculta_kite_shield.glb`。**
已有游戏成品与刚生成的源 GLB 可能处于不同版本，必须继续执行第二阶段。

## 第二阶段：通过 Blender MCP 后处理

在已连接的 Blender 内，通过 `execute_blender_code` 执行
[prepare_shield_blender.py](prepare_shield_blender.py)。
不能将此文件交给普通系统 Python 运行，因为它依赖 Blender 的 `bpy`。
当前检出路径下的执行代码为：

```python
from pathlib import Path

shield_pipeline_path = Path(
    r"C:\Users\19506\orca\workspaces\GeneralsAndWarriors\melusine"
) / "assets_src" / "sculta" / "prepare_shield_blender.py"
exec(
    compile(
        shield_pipeline_path.read_text(encoding="utf-8"),
        str(shield_pipeline_path),
        "exec",
    ),
    {"__name__": "__main__"},
)
```

当前后处理脚本的 `ROOT` 使用该检出目录；如果自动化工作区移动，
执行方应先同步根路径，避免读写另一份检出。
脚本导入 `knight_kite.raw.glb`，将零件颜色写入 `Color` 顶点色，
重算法线、统一握持枢轴，并在隔离的临时场景中导出：

| 文件 | 用途 |
| --- | --- |
| `public/models/equipment/sculta_kite_shield.glb` | 供游戏加载的最终盾牌 |
| `assets_src/sculta/generated/blender-audit.json` | 最终边界、节点、面数、材质和字节数 |

导出使用 glTF `+Y Up`，输出应为一个网格和一个共享材质，
仅包含下列约定节点：

```text
ASSET_sculta-kite-shield-v51
SM_sculta_kite_shield-v51
```

脚本先导出临时文件，检查 GLB、节点和材质数量后再替换最终文件。
完成后还需要通过 Blender MCP 查看正面、背面、侧面及 3/4 视角，
核对金边、纹章、握把、装配间隙和握持朝向。
审计报告中的几何数据或 `multiview` 字段不能替代实际截图检查；
若仍标记为待检查，不应报告为视觉验收已通过。
模型版本、面数与字节数以此次后处理后的文件和审计为准。

## 来源、许可与提交

Sculta 软件本身的
[官方许可证](https://github.com/wrong-nebula/sculta/blob/v0.5.1/LICENSE)
为 GPL-3.0-or-later。
工具用于离线生成模型，未导入游戏前端运行时。
GPL 第 2 条依输出内容判断输出是否属于受许可作品，
不能仅因模型经过工具便断言所有 GLB 自动适用 GPL，
也不能据此忽略输入素材本来的授权条件。
如果分发工具程序、WASM、修改版本或相关组合作品，仍需遵守对应 GPL 条件。

盾牌源造型由本项目制作；本说明不另行授予其 CC0、MIT
或其他未由项目权利人设定的许可证。
当前角色中的 `VRM1_Constraint_Twist_Sample` 适用 VRM Public License 1.0 及其内嵌设置；
`AvatarSample_A`、`AvatarSample_C` 适用 VRoid 官方样例条款，不标为 VRM Public License 1.0。
`AvatarSample_B` 只属于历史审计记录，没有用于当前六套角色。
随发布资源附带的[角色许可设置](../../public/models/actors/SOURCE_LICENSE_SETTINGS.json)、
[完整 VRoid 条款快照](../../public/models/actors/licenses/AvatarSample_A_B_C.official_terms.en-US.json)
与[角色归因](../../public/models/actors/ATTRIBUTION.md) 应与衍生模型和渲染图一起保留。
完整来源与文件提交范围见 [ASSET_SOURCES.md](../ASSET_SOURCES.md)。

应保留参数化源、构建入口、Blender 后处理脚本、两阶段审计及最终 GLB。
源 GLB 与预览可作为回归资料保留；插件 ZIP、`node_modules`、
`__pycache__`、临时导出和本地执行日志不作为发布资产提交。
