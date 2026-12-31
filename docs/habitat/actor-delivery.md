# 赛璐璐角色资源与按需配件

角色首次装载使用 `pilot.glb`、`coat.webp`、`legs.png` 和 `clear.png`。手枪处于关闭状态时不会发起配件请求。用户在造型面板打开「手枪配件」后才读取 `pistol.glb`，浏览器会复用已加载的配件。离线文件仍包含配件，接收者断网后可以改变造型。旧 PNG 保留，已有离线文件继续使用自己的运行时代码与资源。

配件沿用身体的 158 根骨骼。加载器检查骨骼名字、顺序、逆绑定矩阵和绑定变换。挂起加载期间关闭配件，结果仍保持隐藏。角色被移除后，迟到的几何会释放。资源损坏或缺失会报告错误，关闭配件后可以重试。所有资源通过原有 `readWorldResource` 加载，遵守同源和离线禁止联网的限制。

## 字节与画质

| 资源 | 原始字节 | gzip -9 字节 |
| --- | ---: | ---: |
| 旧版含配件的 `pilot.glb` | 3,665,952 | 2,502,924 |
| 首次拆分后的主体 `pilot.glb` | 3,558,072 | 2,451,993 |
| 联合压缩后的当前主体 `pilot.glb` | 2,954,248 | 1,793,475 |
| 按需配件 `pistol.glb` | 61,660 | 30,804 |
| 旧版 `coat.png` | 279,659 | 267,764 |
| 当前 `coat.webp` | 171,806 | 171,525 |

`legs.png` 保持 189,573 字节。gzip 数字是 Node zlib 的 level 9 结果，实际网络编码由服务器决定。离线作品仍包含整套资源，因此减量与网络首载不同。

主体沿用 `EXT_meshopt_compression`。此前拆分手枪时使用可逆重编码；当前主体又进行了下文所述的有损联合压缩。当时使用 Three.js 加载拆分前后文件的全部六个部件，3,499,580 个顶点属性分量、全部索引以及 Idle/Walk 动画采样逐项一致。当时 Chrome 在 1440×900 同机位比较原版与拆分版，1,296,000 个画面像素全部一致。骨架与全部手部接触、衣物和倒茶测试共 28 项通过。

`coat.webp` 使用无损且保留透明色的 `cwebp -lossless -exact`，Chrome 解码的 4,194,304 个 RGBA 像素与 `coat.png` 相同。试验中的 `legs.webp` 经 Pillow 解码与源相同，但 Chrome 的透明边缘有 48,931 个通道与 PNG 不同，最大差值 20/255。单个桌景截图未观察到像素差异，本版仍保留 PNG。

## 多属性联合压缩（当前版本）

对已拆分手枪的基线（SHA-256 `00f68b35f8a234f02ed34bb4139e3b4e11d176d79211f84fa0fe15ee1450535b`）重新编码位置、法线、UV、颜色和蒙皮权重；继续使用现有 `EXT_meshopt_compression` 的 `EXPONENTIAL` 过滤，不引入新解码依赖。手部所在 Torso 的位置与蒙皮权重、Hair 的所有属性、Face 的 UV/颜色/蒙皮均保持原样；原有索引、骨骼和动画轨迹未重排。当前文件 SHA-256 为 `abba9fac351767410a563b83bf2ed06bcbda8360cf106cbfa0e003e6f5711b87`。整体 gzip-9 降低 **658,518 B（26.86%）**，不是无损压缩。

与基线逐属性比较，最大分量误差：位置 **0.244 mm**、法线 **0.001953**、UV **0.000488**、颜色 **0.000244**、权重 **0.000977**；不同部件使用不同位宽，数字不能代替动态画面验证。原始关键手部和头发数据新增摘要回归测试；捏脸、换装、15 指、握壶、五次倒茶、撤销、骨架及资源生命周期共 **33/33** 通过。

本机 Chrome 159 / Apple M4 / 1440×900，减少动态效果后对比正面近颜、全身、背面：原版重复截图逐像素相同；新旧分别有 **18,229 / 16,720 / 11,424** 个像素变化，近颜全屏 RGB 平均绝对差 **0.01886/255**，最大单通道差 **127/255**。肉眼复核上述视角未发现明显画质下降，但存在实测差异，不能称逐像素无损，也未覆盖所有姿态、显卡及实体手机。原图和对照保存在本地 `.local/actor-speed/`，未纳入发布。

另对照 balanced（1,879,589 B）和 small（1,519,661 B）：近颜全屏 RGB MAE 分别为 0.05346 和 0.20256/255，small 变化 50,490 像素；当前方案近颜 MAE 0.01886/255。另一种更激进的 1,793,913 B 候选在手指接触测试出现 3 项交叉错误，已弃用；单独无损重排只能从 2,451,993 B 缩至 2,418,718 B。离线应用是否同步缩小及完整世界启动收益要由最终打包和集成测量确认。

复现（`b60da45` 是拆分后、联合压缩前的提交）：

```sh
mkdir -p .local/actor-speed
git show b60da45:public/plugins/actor-anime-code/pilot.glb > .local/actor-speed/pilot-baseline.glb
node tools/pilot-compress.mjs .local/actor-speed/pilot-baseline.glb .local/actor-speed/pilot-new.glb
shasum -a 256 .local/actor-speed/pilot-new.glb
node --import tsx --test tests/pilot-compression.test.ts tests/actor-pilot-lazy.test.ts tests/pilot-resources.test.ts plugins/actor-anime-code/selftest.test.ts tests/actor-customize-wardrobe.test.ts tests/actor-customize-morph.test.ts tests/actor-customize-contact.test.ts tests/hands-on.test.ts tests/arm-ik.test.ts
```

## 历史 KHR 量化实验

独立生成器试验了 16 位归一化法线，加上 `KHR_mesh_quantization` 与 `EXT_meshopt_compression`。最大法线分量误差为 0.00001526，最大角度误差为 0.00129°。角色、衣装、抓握和倒茶的 23 项测试通过。同机位画面有 33 个像素变化，全画面 RGB 平均绝对差 0.000198/255、最大通道差 28。用 Node 默认 gzip，量化版本从 2,454,292 字节增至 2,521,483 字节。

因此当时采用可逆重编码，保留完整浮点精度；后续当前版本见上节。上述量化实验覆盖法线，不代表已经验证了位置量化或所有动作下的画面。截图使用 Apple M4 与 Chrome 159 桌面浏览器，非实体手机。

## 历史拆分实验复现

```sh
mkdir -p .local/startup/before/plugins/actor-anime-code .local/startup/actor
git show 9ceebfc:public/plugins/actor-anime-code/pilot.glb > .local/startup/before/plugins/actor-anime-code/pilot.glb
node tools/pilot-texture-check.mjs
node tools/pilot-quant-benchmark.mjs
FORMA_PILOT_OVERRIDE=.local/startup/actor/pilot-quant.glb node --import ./tools/pilot-quant-preload.mjs --import tsx --test tests/actor-customize-wardrobe.test.ts plugins/actor-anime-code/selftest.test.ts tests/hands-on.test.ts tests/arm-ik.test.ts
node --import tsx --test tests/actor-pilot-lazy.test.ts tests/pilot-resources.test.ts plugins/actor-anime-code/selftest.test.ts tests/actor-customize-wardrobe.test.ts tests/hands-on.test.ts tests/arm-ik.test.ts
```

另开终端运行 `npm run dev -- --host 127.0.0.1 --port 5538`，再运行 `node tools/pilot-visual-check.mjs`。截图和逐像素计数写到本机 `.local/startup/actor/`。截图比较使用相同场景、分辨率和浏览器，保留两次重复截图，避免把动作时间差当成质量变化。原始角色的生产烘焙需项目文档中锁定的外部源码和 `cwebp`。
