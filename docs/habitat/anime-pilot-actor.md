# 林岚的赛璐璐伴侣

打开 `/habitat.html#project-island`，点「伴侣」切换近颜、侧面和背面。瞳色、发色、挑染接受 `#RRGGBB`。经典白、暖茶奶杏、午夜墨蓝分别对应 `outfit` 的 `tide`、`maple`、`breeze`。手枪配件默认隐藏。以下是 World IR 的 `world.character` 片段，外观修改和撤销都随同一份世界记录保存。

```json
{
  "actor": "anime-code",
  "appearance": {
    "iris": "#8c9bcf",
    "hair": "#373f60",
    "highlight": "#3f62b6",
    "outfit": "tide",
    "pistol": false
  }
}
```

## 用代码塑形

[Andrew DiZenzo 的 Anime Pilot](https://github.com/andrewtdiz/anime-pilot/tree/acd77b1dc71295ae664a1c0c40779b85bf34cda2) 提供 MIT 代码、模型参数和材质图。完整许可见仓库的 `public/NOTICES.txt`。上游 `prompt/` 原画不在许可内，本项目未收录。下面沿用 [anime-character-in-code](https://github.com/andrewtdiz/anime-pilot/blob/acd77b1dc71295ae664a1c0c40779b85bf34cda2/.claude/skills/anime-character-in-code/SKILL.md) 的制作思路。

1. **测量四视图。** 为新角色准备自己有权使用的正面、侧面、背面和三分之四视图。统一身高和地平线，记录头顶、眼线、肩、胯、膝、鞋底的高度与轮廓宽深。分层记录发束起止点、衣片截面和骨骼位置。
2. **叠图校准。** 固定镜头朝向、距离和投影，把渲染轮廓与同视角底图半透明叠放。先校身体比例，再调侧脸鼻唇、睫毛和衣摆。逐个转角检查眼睛、发际和描边。当前移植从已测量的 MIT 参数出发，视觉对照使用上游公开的渲染图 [face.jpg](https://github.com/andrewtdiz/anime-pilot/blob/mainline/docs/face.jpg) 和 [pilot.jpg](https://github.com/andrewtdiz/anime-pilot/blob/mainline/docs/pilot.jpg)。
3. **接入 S0。** 在 `plugins/actor-anime-code/index.ts` 注册资源和挂载函数，由宿主提供时钟、相机、灯光和撤销记录。只有选用这个伴侣时才读取模型和三张 PNG。导出其他角色的离线作品不会附带这四个文件，离线面板会标出未打包的选项。

## 从固定版本离线烘焙

在仓库根目录运行 `npm ci`。仅首次准备输入需要联网。使用支持对象过滤的 Git 和 GitHub 端点，先禁止检出，再列出允许的路径。若服务端不支持过滤，请停止，避免下载未授权图片。

```sh
url=https://github.com/andrewtdiz/anime-pilot.git
rev=acd77b1dc71295ae664a1c0c40779b85bf34cda2
mkdir -p .local
git -c protocol.version=2 clone --branch mainline --depth=1 --single-branch --no-tags \
  --filter=blob:none --no-checkout "$url" .local/anime-pilot
(
  set -e
  cd .local/anime-pilot
  git sparse-checkout set --no-cone '/models/' '/src/player/' '/src/world/light.ts' \
    '/assets/textures/clear.png' '/assets/textures/coat.png' \
    '/assets/textures/legs.png' '/assets/textures/emblem.png' '/LICENSE*'
  git fetch --filter=blob:none --depth=1 origin "$rev"
  git checkout --detach "$rev"
)
node tools/bake-anime-pilot.mjs
node tools/bake-anime-pilot.mjs --check
```

烘焙器检查提交和输入改动，在 Node 中执行参数模型、接触阴影和动作生成器。Three.js 适配层只覆盖本角色所用建模原语。硬表面细节使用单段倒角和法线平滑，拓扑与 Clay 输出有差异。浏览器和 CI 均可直接使用提交的 GLB，无需安装 Clay 或访问上游。

`EXT_meshopt_compression` 压缩几何与骨骼动画。自定义 `_PAINT` 保留超出标准顶点色范围的发丝参数。烘焙后用实际加载器复核索引绕序、每个顶点属性、逆绑定矩阵和 Idle / Walk 采样。`--check` 还会逐字节比较四个产物。三张蒙版只重压 PNG 数据流，保留原像素。

## 动作、光照和退出

每帧依次采样动作，计算两段手臂、五指和头颈朝向，更新膝部、头发和风衣弹簧，最后刷新面部曲线和赛璐璐光照。说话由宿主的表演时钟驱动。手腕角取肘到腕和腕到食指、中指、无名指掌指关节均值的夹角。先调整站位、屈膝、肘向和前臂滚转，仍不可达时保留 48° 上限，允许握点误差。手势按示例物件的实际尺寸校准。新把手仍需核对手指净空。

项目岛和草坡采用 `mist-teapot@2` 和 `porcelain-cup@2`。小壶总宽约 240 mm，握点距壶身中轴 112 mm，直握段半径 8 mm，柄与壶身间约 39 mm。宿主由同一个物件变换求握点和出水口。伸手和收手时，衣袖从腰侧向外绕，接近把手前结束横移。五条倒茶路线按全程腕角不超过 32°、握持不超过 24° 验证。旧世界继续使用原有版本，工坊保留直径 170 mm 的杯子。

`node --import tsx tools/anime-pilot/teapot.mjs` 从两版网格估算力矩。使用同样的 350 mL 水、2.8 mm 等效薄壁和木柄，按各部件质量与水平液面计算重心，再乘以重力和重心到手腕的水平距离。平提时腕部重力矩估算从 5.25 降至 1.17 N·m，倾斜 42° 时从 4.26 降至 0.91 N·m。这里忽略水流出、加速度和晃动，结果只用于比较造型。若重做小壶，修改同目录的 `teapot.sculta`，装好 Sculta 0.5.1 后给命令加 `--bake`，并同步更新目录中的尺寸和锚点。

`ActorLighting` 控制环境染色和边缘反光，试衣间使用中性光。宿主只在动作和弹簧收敛期间申请帧。卸载时释放动画缓存、骨骼纹理、共用几何、描边和着色器。运行 `node tools/habitat.mjs check-plugin plugins/actor-anime-code` 检查插件，再构建并运行 `node tools/anime-pilot-check.mjs --deliver`。后者使用本机 Chrome，保存实际界面截图、同一场景的近景镜头、离线 HTML 和计数到 Git 忽略的 `deliverables/Habitat-Q4C-Anime/`。
