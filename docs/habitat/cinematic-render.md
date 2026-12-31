# 山海谷设计工作室的两种出图方式

在 `/habitat.html#seaside-residence` 打开「设计委托」，从商城选用模板并采纳。已有作者改稿的作品可以在「说一句，改设计」中采纳改稿。随后打开「交付设计」。

- **客户轻览版**可在断网浏览器中转动模型。它和工作室共用 S0 装配、可调倒角、Matsynth 表面和摄影棚光照。
- **电影级路径追踪出图（本机 Lumen）**只出现在装好后端的本机开发面板。每次点击将当下的装配导出成自包含 GLB，在本机渲染一张 1800 × 1200 的 PNG。面板显示实际时间、采样数、反弹上限和降噪设备，关闭面板可以取消。静态站、客户文件与作者文件不包含这个后端。

## 实时画面

[摄影棚辐射场](../../src/spatial/studio-radiance.ts)以场景线性值描述天空、地面反射、侧逆光、窗格和柔光箱。实时端用 PMREM 按粗糙度预滤，渲染端采样同一函数写入 Radiance HDR。它是程序生成的环境，没有下载外部 HDRI 或烘焙特定模型。轻览器的相机使用 AgX，工作室保留原来的镜头选择和世界时钟。

[装配插件](../../plugins/widget-assembly/render.ts)保留原构件的包围尺寸和日照采样网格。盒状构件的 `bevel` 以米为单位，缺省按厚度缩放，设为 0 可以保留锐边。显式造型圆角 `radius` 优先。玻璃使用物理透射和介质反射。透射需要额外的场景采样，表面细分也会增加三角形。静止时仍按需停帧。

[Matsynth 二次处理](../../plugins/material-matsynth/surface-detail.ts)从原始纹理计算明暗、孔隙、纹理法线和粗糙度，按源图共享。近处遮蔽来自局部顶点接触、跨阶段顶棚遮蔽和镜头深度。轻览器另将实际网格的下表面投至[接地平面](../../src/spatial/studio-ground.ts)，不同高度获得不同的软影范围。这些实时近似不能代替离线光线传输。

## 可选本机后端

在 Apple Silicon Mac 上从仓库根目录运行。只需安装一次，目录已在 Git 忽略范围内。

```sh
mkdir -p .local/lumen/oidn
npm install --prefix .local/lumen --ignore-scripts --no-audit --no-fund --save-exact @lumiscia/lumen-cli@0.9.0
(
  cd .local/lumen &&
  curl -fL https://github.com/RenderKit/oidn/releases/download/v2.5.1/oidn-2.5.1.arm64.macos.tar.gz -o oidn.tgz &&
  echo '98e0aca8e7ab69e9f4f0191582a500fd8b0d9085d68662f18ab6469e934a6efd  oidn.tgz' | shasum -a 256 -c - &&
  tar xzf oidn.tgz -C oidn --strip-components=1
)
npm run dev
```

OIDN 是可选项。运行时关闭自动下载，只使用指定目录。后端通过本机同源 POST 接收 GLB，网页不能指定本地路径、命令、脚本或自定义渲染图。[桥接器](../../tools/render/lumen-bridge.ts)在临时目录里独立启动 CLI 并校验报告，遇到路径追踪回退会拒绝把光栅图当作成片。未检测到 OIDN 启用证据时会标明未降噪。

[Lumen 源码](https://github.com/lumiscia/lumen/tree/v0.9.0)采用 Apache-2.0。[macOS 预编译包](https://github.com/lumiscia/lumen/blob/v0.9.0/packages/lumen-cli-darwin-arm64/README.md)因包含 FFmpeg 等组件按 GPL-3.0-or-later 分发。仓库不附带该二进制、OIDN 动态库或外部实现。新增接口只传递 GLB、HDR、参数和结果。

**已知限制**　[Lumen 0.9 模型材质](https://github.com/lumiscia/lumen/blob/v0.9.0/docs/3d.md#model_3d)不支持 glTF 体积玻璃透射。第一张未转换试片出现实心窗。桥接器在临时副本中把透射比例换算成 BLEND 覆盖率，记录受影响的材质数及两个文件的 SHA-256。原始 GLB 保持不变。透过玻璃的细节、清漆、反射和实时画面可能不同。

## 命令行和对照方法

```sh
# 三维模型来自工作室「交付设计」中的 GLB。
node --import tsx tools/render/lumen.ts model.glb still.png
# 可选，回放两份可信的轻览 HTML，恢复旧文件机位并用相同相机出图。
node tools/render/compare.mjs before.html after.html pair 24 -21
node --import tsx tools/render/lumen.ts model.glb pair/traced.png pair/shot.json
# 在镜头 JSON 中增加 orbit 即可输出视频。
node --import tsx tools/render/lumen.ts model.glb spin.mp4 orbit.json
```

最小的 `orbit.json` 如下。还可设置 `camera` 的 `position`、`target` 和垂直 `fov`，以及 `sun`（指向光源）、`intensity`、`warmth`、`floor`、`environment`、`rotation`、`exposure`、`fStop` 和 `focus`。

```json
{
  "width": 1440, "height": 960, "samples": 72, "bounces": 5,
  "orbit": { "seconds": 6, "fps": 30, "arc": 360 }
}
```

每个结果附带 `.scene.json` 和 `.receipt.json`。命令会重新生成临时媒体，单独拷走节点图不会带上输入资产。报告中的 `elapsedMs` 计入临时文件生成、启动、追踪、降噪、编码及读取结果，`cliMs` 是 CLI 自报的总时长。

## 三件不同作品的本地复核

基线为 `fa96a97`。Chrome 159、Apple M4、1800 × 1200 画布。每件作品使用同一版设计、进度和参数，改稿作品保留遮阳廊及提手天线。两份实时文件均在断网环境运行，测试核对相机和设计本体。静置 1.1 秒无新增 rAF、绘制或渲染帧，关闭后所测 10 类 WebGL 句柄归零。

| 作品 | 旧轻览 HTML | 新轻览 HTML | 从旧版全景拖动的水平、垂直像素 |
|---|---:|---:|---:|
| 潮汐悬庭改稿 | 558,380 B | 564,404 B | 24, −21 |
| 雨庭茶寮 | 557,971 B | 563,995 B | 15, −14 |
| 潮声 FM 改稿 | 560,370 B | 566,394 B | 17, −27 |

`node tools/startup-benchmark.mjs --root dist --label photo` 以 65,000 B/s、200 ms 延迟、1440 × 900、禁用缓存测得住宅首帧 8.754 s，音箱首帧 8.699 s。上版对应为 8.588 s、8.412 s。两者首帧前各发起 15 个请求，角色和地形完全就绪分别为 56.920 s、56.692 s。以上为单轮桌面测量。
