# Blender 模块化资产制作规格

日期：2026-12-26。目标：浏览器 Three.js 低模二次元奇幻策略游戏。

## 参考与风格

本次没有图片参考，依照用户第九章的文字要求建立造型基准，不声称达到任何图片的像素匹配。体块采用饱满弧面、收腰、层叠护甲与有厚度的布料；前后均有明确的结构和装饰。象牙白、浅银、浅金、湖蓝屋顶配合暖色皮革，布料留有阵营染色通道。游戏内继续采用统一赛璐珞材质。

## 坐标与枢轴

- 1 Blender Unit = 1 米；Blender X 右 / Z 上 / −Y 前，标准 glTF +Y Up 后为 Three.js X 右 / Y 上 / +Z 前。
- 单兵使用既有刚性动画节点：body=(0,.98,0)，head=(0,.63,0)，shoulder=(±.285,.36,0)，hip=(±.11,−.19,0)。骑乘 body.y=1.64、hip.x=±.20。
- 角色模块顶点围绕装配关节；武器握把、盾牌握持点、披风肩缝为原点。建筑、植被、整机底部中心为原点。
- 风车转子为独立 `Windmill_Blades` 子节点，轴为 glTF +Z。
- 陈列实例与导出源分开，导出源位置/旋转为零，缩放为一。

## 预算

| 类别 | LOD0 预算 | 材质与贴图 |
|---|---:|---|
| 单兵模块 | 每件 150–800 tris | 单一共享材质，顶点色，无外部贴图 |
| 战马全部部件 | 总计 ≤2,000 tris | 躯干、头、腿、尾保留独立枢轴 |
| 微缩建筑、攻城器械 | 每座 ≤2,500 tris | 单材质，运动件独立命名 |
| 树木 | 每棵 ≤800 tris | 不使用透明叶片 |

LOD1/LOD2 由现有单位 LOD 管线承接；静态建筑及树木提供简化副本，近中景保持剪影。

## 已读取并路由的技能

总控与门禁：blender-director、blender-assembly、qa-review、reference-image-match。

人物、装备与马匹：character-artist、creature-artist、sculpting、retopology、hard-surface、prop-artist、rigging。

建筑与自然：environment-artist、vegetation-artist、scene-assembly、set-dressing、procedural-modeling、geometry-nodes、blender-modeler。

交付：uv-workflow、materials、texture-workflow、asset-optimization、lod-pipeline、export-pipeline。

`sculpting` 明确禁止雕刻低模风格资产，因此本项目使用手工控制的截面拓扑塑形，不进行高频雕刻或虚构烘焙步骤。使用共享顶点色代替贴图采样，不需要外部纹理、Draco 或 WASM。

## 制作与审查顺序

1. 在 Blender MCP 中建立源资产、连接关系和一米比例参照。
2. 人物模块与装备：封闭后脑、发束、圆润胸甲、双层护肩、百褶战裙、翻边靴、双层燕尾披风、短斗篷与彩羽箭囊。
3. 带宝石双脊剑刃、弧形剑格、枪缨、复合弓、包边浮雕盾；弧形颈部、鬃毛、马尾、额甲、马衣战马。
4. 象牙白主城、要塞、风车村庄与阔叶/樱花/松树。
5. 城楼火盆、18°后倾带三角支撑掩体、兽首冲车、带护栏垂幔攻城塔、投石机与重弩。
6. 各阶段执行 verify_bounds、连接点 verify_overlap、法线、封闭拓扑、变换和预算审计。
7. 四视角截图后决定 SHIP / NO-SHIP；问题先修复再导出。
8. Blender MCP 导出 `public/models/{characters,equipment,overworld,siege}/`，源工程归档于本目录。
9. 资产导出后才修改 Three.js 接入：集中异步缓存、共享 BufferGeometry、现有刚性动画与 InstancedMesh、Vite BASE_URL。
10. 构建、浏览器场景回归、实际 GPU draw calls、HTTP 404、风车动画和异步失败回退验证。

## MCP 执行

只使用已连接的本地 Blender MCP 操作 Blender，不使用外部生成服务。先读取当前场景，保留原始场景，再按类别制作。源 Python 保留于本目录，实际构建和导出由 `execute_blender_code` 在 Blender 中执行。截图通过 Blender MCP `look` 完成。
