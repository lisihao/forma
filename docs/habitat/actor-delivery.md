# 赛璐璐角色资源与按需配件

角色首次装载使用 `pilot.glb`、`coat.webp`、`legs.png` 和 `clear.png`。手枪处于关闭状态时不会发起配件请求。用户在造型面板打开「手枪配件」后才读取 `pistol.glb`，浏览器会复用已加载的配件。离线文件仍包含配件，接收者断网后可以改变造型。旧 PNG 保留，已有离线文件继续使用自己的运行时代码与资源。

配件沿用身体的 158 根骨骼。加载器检查骨骼名字、顺序、逆绑定矩阵和绑定变换。挂起加载期间关闭配件，结果仍保持隐藏。角色被移除后，迟到的几何会释放。资源损坏或缺失会报告错误，关闭配件后可以重试。所有资源通过原有 `readWorldResource` 加载，遵守同源和离线禁止联网的限制。

## 字节与画质

| 资源 | 原始字节 | gzip -9 字节 |
| --- | ---: | ---: |
| 旧版含配件的 `pilot.glb` | 3,665,952 | 2,502,924 |
| 新版主体 `pilot.glb` | 3,558,072 | 2,451,993 |
| 按需配件 `pistol.glb` | 61,660 | 30,804 |
| 旧版 `coat.png` | 279,659 | 267,764 |
| 当前 `coat.webp` | 171,806 | 171,525 |

`legs.png` 保持 189,573 字节。gzip 数字是 Node zlib 的 level 9 结果，实际网络编码由服务器决定。离线作品仍包含整套资源，因此减量与网络首载不同。

主体使用原有 `EXT_meshopt_compression`。编码器只接受能解回完全相同字节的压缩流，再把手枪单独装箱。使用 Three.js 加载新旧文件的全部六个部件，3,499,580 个顶点属性分量、全部索引以及 Idle/Walk 动画采样逐项一致。Chrome 在 1440×900 同机位比较原版与新版，1,296,000 个画面像素全部一致。骨架与全部手部接触、衣物和倒茶测试共 28 项通过。

`coat.webp` 使用无损且保留透明色的 `cwebp -lossless -exact`，Chrome 解码的 4,194,304 个 RGBA 像素与 `coat.png` 相同。试验中的 `legs.webp` 经 Pillow 解码与源相同，但 Chrome 的透明边缘有 48,931 个通道与 PNG 不同，最大差值 20/255。单个桌景截图未观察到像素差异，本版仍保留 PNG。

## KHR 量化实验

独立生成器试验了 16 位归一化法线，加上 `KHR_mesh_quantization` 与 `EXT_meshopt_compression`。最大法线分量误差为 0.00001526，最大角度误差为 0.00129°。角色、衣装、抓握和倒茶的 23 项测试通过。同机位画面有 33 个像素变化，全画面 RGB 平均绝对差 0.000198/255、最大通道差 28。用 Node 默认 gzip，量化版本从 2,454,292 字节增至 2,521,483 字节。

因此当前采用可逆重编码，保留完整浮点精度。上述量化实验覆盖法线，不代表已经验证了位置量化或所有动作下的画面。截图使用 Apple M4 与 Chrome 159 桌面浏览器，非实体手机。

## 本机复现

```sh
mkdir -p .local/startup/before/plugins/actor-anime-code .local/startup/actor
git show 9ceebfc:public/plugins/actor-anime-code/pilot.glb > .local/startup/before/plugins/actor-anime-code/pilot.glb
node tools/pilot-texture-check.mjs
node tools/pilot-quant-benchmark.mjs
FORMA_PILOT_OVERRIDE=.local/startup/actor/pilot-quant.glb node --import ./tools/pilot-quant-preload.mjs --import tsx --test tests/actor-customize-wardrobe.test.ts plugins/actor-anime-code/selftest.test.ts tests/hands-on.test.ts tests/arm-ik.test.ts
node --import tsx --test tests/actor-pilot-lazy.test.ts tests/pilot-resources.test.ts plugins/actor-anime-code/selftest.test.ts tests/actor-customize-wardrobe.test.ts tests/hands-on.test.ts tests/arm-ik.test.ts
```

另开终端运行 `npm run dev -- --host 127.0.0.1 --port 5538`，再运行 `node tools/pilot-visual-check.mjs`。截图和逐像素计数写到本机 `.local/startup/actor/`。截图比较使用相同场景、分辨率和浏览器，保留两次重复截图，避免把动作时间差当成质量变化。原始角色的生产烘焙需项目文档中锁定的外部源码和 `cwebp`。
