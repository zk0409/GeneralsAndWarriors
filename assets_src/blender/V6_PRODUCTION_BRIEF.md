# 第六轮美术生产简报

目标：明亮二次元奇幻骑士团，移动端 glTF / Three.js。尺寸采用米，角色 1.80 m，地面原点，挂件握持或装配点为原点。

| 资产 | 预算 | 贴图 | 动画与枢轴 |
| --- | --- | --- | --- |
| 幻想战马（Quaternius 来源改编） | 4,000–8,000 三角面，单图单材质 | 1024² 手绘马具合图 | 保留源 Idle / Gallop，SaddleSeat |
| 将领、重步、游侠两阵营 | 每套 ≤10,000 三角面，2材质 | 保留原始脸部与发丝 UV，1024² 合图 | Idle / Run / Attack / Block / Death / RideIdle / RideRun |
| 武器七件 | 每件 800–1,800 三角面，共用材质 | 金属、宝石、皮革色阶 | 握点原点 |
| 将领半身立绘 | 10 张 1024² | PNG，真实模型打光渲染 | 清晰五官，独立构图与配色 |
| 菜单主视觉 | 2304×1296 | 原创 SVG 经本地栅格化生成 PNG | 右侧骑士半身像，远景城堡与山野 |

路由：blender-director → creature-artist / character-artist / hard-surface / prop-artist → retopology → uv-workflow → materials / texture-workflow → rigging / animation → asset-optimization / lod-pipeline → export-pipeline → qa-review。
配合 blender-assembly 校验连接、reference-image-match 比对剪影；环境使用 environment-artist / scene-assembly / set-dressing / vegetation-artist / procedural-modeling / geometry-nodes / blender-modeler。sculpting 仅用于肌肉体积修整原则，不堆砌微细节。

流程：先参考与预算 → 骨架和剪影 → 装备层次 → UV与材质 → 极限姿态 → 正/背/侧/四分之三视图 → 面数、边界、接缝和导出检查 → 游戏坐标、纹理与动画复核。

连接规划：胸甲覆盖内衬，肩甲包住上臂关节，裙甲连接腰带，靴甲沿原腿骨蒙皮；战马鞍垫接触背部，鞍座接鞍垫，镫带接鞍翼，缰绳接嚼口，马衣覆盖背部与两侧。接缝重叠至少 5 mm，分别验证边界与连接；非相连配件保留有意活动空间。

完整验收前不得提交。最终验收包括 844×390 / DPR 2 五场景 WebGL 截图、全部资源成功请求、typecheck/build 零错误及含阴影与后处理的实测 Draw Calls ≤115。
