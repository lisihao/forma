# 黄金草坡与风暴海湾 · Q4B 验收

运行 `npm run dev`，打开 `/habitat.html#golden-meadow`。也可以直接用 Chrome 打开本机的 `deliverables/Habitat-Q4B-Meadow/Golden-Meadow.html`。首屏停在 19:32，太阳高度 15°，微风和闪电演示默认关闭。按 H 清屏，再按 H、Esc 或轻点画面恢复控件。

[![低机位穿过金色草尖看海湾、灯塔和茶亭](golden-meadow/golden-hour.png)](golden-meadow/golden-hour.png)

[野花与枯穗](golden-meadow/wildflowers.jpg) · [390 × 844 触屏布局](golden-meadow/mobile.png)

## 从木台走进草坡

选「步行」后拖动转向，用 WASD、点地或触屏摇杆行走。要从木台东侧出发，把地址末尾的片段换成 `#at=7,1.65,2.55,-1.5707963267948966,-0.286,1&sun=1172&by=walk`，点画面中央穿过栏杆缺口，再按 W 上坡。实测 x 从 7.00 m 到 12.54 m、14.85 m，眼睛始终在地表上方 1.65 m。起停使用临界阻尼弹簧。

| 同机位刚走过，70 个有效压痕采样 | 原地不动，最后一笔在 5.8 s 后恢复 |
| --- | --- |
| [![草叶沿行进方向向两侧分开](golden-meadow/trampled.png)](golden-meadow/trampled.png) | [![草叶回弹，压痕清零](golden-meadow/recovered.png)](golden-meadow/recovered.png) |

「无人机」可升空俯瞰，Q 降、E 升。「草尖机位」回到低处，「桌边」回到项目桌。链接按钮记录位置、朝向、缩放、太阳分钟和漫游模式。17:30 复制后重新载入，六个机位参数误差均小于 `1e-8`。飞行途中分享保存过渡终点。链接不携带项目数据，离线链接需在对应文件上打开。

| [正午 12:00](golden-meadow/drone-noon.jpg) | [黄金时刻 19:32](golden-meadow/drone-golden.jpg) | [蓝调黄昏 20:15](golden-meadow/drone-blue.jpg) |
| --- | --- | --- |
| ![短影](golden-meadow/drone-noon.jpg) | ![木台长影与海上金光](golden-meadow/drone-golden.jpg) | ![太阳落下，灯笼更醒目](golden-meadow/drone-blue.jpg) |

## 让项目改变天气

`#project-island` 保留[原示例](../../examples/habitat/project-island.world.json)的两个风险项目。黄金草坡从它的无风险副本开始，共用同一组法则。打开「项目 → 视觉标杆」，把「岛屿布光」改成「延期」。这次实拍中，闪电演示始终关闭，风险项目数从 0 变成 1，`weather` 从 1 变成 0。改回「正常」后放晴。另在风险为 0 时，通过透视台把计入量改为 13 项、上限保留 12 项，采纳后转阴，撤销后放晴。

| [风险触发闪电](golden-meadow/storm-risk-flash.png) | [闪光消退，风险还在](golden-meadow/storm-clouds.jpg) | [风险清零](golden-meadow/risk-cleared.jpg) |
| --- | --- | --- |
| ![红灯亮起，云腹与海面同步受光](golden-meadow/storm-risk-flash.png) | ![乌云压低，停止绘制](golden-meadow/storm-clouds.jpg) | ![原机位恢复夕阳](golden-meadow/risk-cleared.jpg) |

进入雷暴时有短暂闪光。打开「微风」可持续观察云、草与枝叶，雷暴中会间歇闪电。系统开启减少动态效果时抑制自动闪电。「风暴闪电」可单独预览，关闭后服从当前项目法则。

## 透视台与画质

[成片](golden-meadow/inspect-final.jpg) · [世界法线](golden-meadow/inspect-normal.jpg) · [对数深度](golden-meadow/inspect-depth.jpg) · [近似 AO](golden-meadow/inspect-ao.jpg) · [三角面线框](golden-meadow/inspect-wireframe.png)

检查模式保留实例变形，法线从深度邻域重建，AO 在屏幕空间估算。线框实测 5,754,606 条线段。切回成片后画布截图逐字节相同，监测的 10 类 WebGL 活跃句柄计数全部回到切换前，含 33 个纹理、482 个缓冲和 34 个程序。这项检查覆盖本次切换，无法据此推算驱动显存。Cinema、Film、Natural 和关闭滤镜均已断网切换，关闭后沿用标准 AgX 路径。

- 桌面生成 450,294 片草、8,487 根枯穗和 2,425 朵四种野花。首屏视锥及距离筛选后提交 105,449 片草。移动档生成 265,370 片，首屏提交 53,945 片。草块在 22 m 内保留四段弯曲，随后减段、减密，65 m 外停止提交并保留实例数据。192 个轨迹槽驱动 192 × 192 的跟随纹理，压弯半径 1.02 m。
- 地面用[三组 CC0 扫描材质](../../public/plugins/world-coastal-valley/README.md)，4 × 4 随机偏移和旋转去重复，按坡度和海拔混合，位移图扰动法线。天空盒贴图 0 B。程序化三维噪声体积云用 18 步积分，移动档 8 步，软件渲染档 5 步。太阳与闪电保留输出分辨率。
- 逐张检查了 16 张 Chrome 直出图。11 张非透视台截图按 sRGB 像素算 HSV 饱和度中位数，范围 15.7%–23.9%，黄金主图 17.1%。带透视台的成片整屏为 13.9%，其中画布区域为 16.2%。密草仍有细线闪烁，近看树冠能辨出叶片平面，移动档云边较软。太阳按场景时钟模拟，雷电照明和水面反射采用实时近似。

## 本机复验

2026-12-28，Apple M4，Chrome 159.0.8154.113，ANGLE Metal，Three.js r187 / WebGL 2。下表为断网开启微风后的中位数 / P95，单位 ms。帧间隔取相邻绘制回调的时间戳，CPU 取回调内耗时，另用 `EXT_disjoint_timer_query_webgl2` 测整帧 GPU 时间。

| 视图 | 绘制帧数 | 帧间隔 | CPU | GPU，另采 105 帧 |
| --- | ---: | ---: | ---: | ---: |
| 1920 × 1080 清屏 | 200 | 16.7 / 16.7 | 2.5 / 3.0 | 7.53 / 12.61 |
| 390 × 844 触屏模拟，画布 780 × 1582 | 199 | 16.7 / 16.7 | 1.9 / 2.2 | 6.52 / 7.43 |

触屏摇杆实测 z 方向移动 1.14 m，产生 16 个压痕采样。移动档运行在同一台 Mac，实体手机帧率尚未验证。

- 默认、关风、雷暴结算、踏草回弹、触屏停步各静置至少 1.1 s，均为 **0 rAF 请求、0 GL 绘制、0 新帧**。无诊断参数直接打开最终文件，另测 1.30 s 仍静止。断网全程 0 HTTP、0 模型调用、0 Token、0 浏览器报错。
- 同一项目岛、相同可编辑导出选项，`624f64b` 的 12,921,066 B 增至 13,815,022 B，**增加 893,956 B**。黄金草坡单文件 13,814,941 B，仅保留本机。模拟 Pages 子路径 `/forma/` 覆盖 84 个静态路径，0 个 404。
- 使用仓库 [CI 的 Chrome 测试开关](../../.github/workflows/ci.yml)，Vite 监听 5527，执行 `npm run check && npm test && npm run build`，865 项通过、0 跳过。[源码 CI](https://github.com/lisihao/forma/actions/runs/52215162539) 通过。构建后运行 `node tools/golden-meadow-check.mjs` 复验，加 `--deliver` 更新本机 HTML 和实拍图。验收记录在本机交付目录的 `.checks/evidence.json`。

视觉和交互参考 [VeriStreet Field](https://veristreet.com/field/)、[RaySynapse](https://github.com/georgevibing/raysynapse) 和[《江南老家》](https://github.com/garycaogan/gary-hometown-3d)。本次没有做跨引擎同机位盲评。
