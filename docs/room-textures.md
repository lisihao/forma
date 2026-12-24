# 可复用的房间贴图

这三张 WebP 基于仓库已有的 CC0 图片制作，分别对应日光房间的地板、窗外景色和墙上画作。尺寸与创作台原有的 1,536、3,072、1,024 像素宽采样上限一致，不放大源图。生成器保留原始图片，默认在新目录 `public/room-textures/` 创建结果。此文件只记录资源准备，接入和最终浏览器画质应分别验收。

## 来源与文件

| 输出 | 输入 | 源图尺寸 | 输出尺寸 | 源图字节 | 输出字节 |
| --- | --- | ---: | ---: | ---: | ---: |
| `public/room-textures/oak.webp` | `public/places/wood.jpg` | 2048 × 2048 | 1536 × 1536 | 2,993,766 | 918,582 |
| `public/room-textures/view.webp` | `public/places/grove.jpg` | 8192 × 4096 | 3072 × 1536 | 12,335,521 | 4,401,578 |
| `public/room-textures/art.webp` | `public/lab/wheat.jpg` | 1600 × 1273 | 1024 × 815 | 1,116,873 | 457,284 |

三张 JPEG 共 **16,446,160 字节**，派生 WebP 共 **5,777,444 字节**，少 10,668,716 字节，约 64.9%。这个差额同时包含降低图像尺寸与编码格式变化。旧版浏览器在运行时把原图缩到上述目标宽度，因此不能将其解释为 GPU 纹理尺寸或显存减少了 64.9%。

- `wood.jpg` 是 Poly Haven 的 Coated Pine，由 Charlotte Baglioni 扫描、Rico Cilliers 处理，按 [CC0 1.0](https://polyhaven.com/license) 提供。文件名 `oak.webp` 沿用应用中地板纹理的字段名，源材质为松木。详见 [来源记录](places/wood.md)。
- `grove.jpg` 是 Poly Haven 的 Epping Forest 01 全景图，作者 Andreas Mischok，按 [CC0 1.0](https://polyhaven.com/license) 提供。详见 [来源记录](places/scenery.md)。
- `wheat.jpg` 是文森特·梵高《麦田与柏树》（1889），来自大都会艺术博物馆，按 [Open Access / CC0](https://www.metmuseum.org/about-the-met/policies-and-documents/open-access) 提供。详见 [来源记录](lab-assets.md)。

项目另在 [NOTICES.txt](../public/NOTICES.txt) 保存上述源图的权利与来源说明。

| 路径 | SHA-256 |
| --- | --- |
| `public/places/wood.jpg` | `377fa07523a1d2a52fb4a3b099eba0e81a6167038210cdd9791c07a0f1d39497` |
| `public/places/grove.jpg` | `96c641a18238c06c5e2fce19f8ec976c65304cd13368015b6c0b8ebab78c703a` |
| `public/lab/wheat.jpg` | `e1efd8d461fc08d8937945ddfabd9a51e8e0bdc60b101bb2552db620f092d580` |
| `public/room-textures/oak.webp` | `fb067e8ce1d3f86827684090a22c752a10d08eeed18ee1f5540e878c6d46f55b` |
| `public/room-textures/view.webp` | `0c839eabff758aa3f8e8ad246ded29b0b009a00f0000b6634b21ebe0a405bc3b` |
| `public/room-textures/art.webp` | `62ee5cbda385dedcc1de0f76b53fe3b4cce78ac5543fbf56869b0fc0d94be1e2` |

## 同尺寸画质与体积

2026 年 12 月 24 日在 Apple M4 上测试。ImageMagick 7.1.2-13 先从每张原图生成同一张目标尺寸的 8 位 sRGB PNG，使用 Lanczos 缩放并移除元数据。所有比较均以这张 PNG 为参照。下表的 JPEG 以质量 95、4:4:4 采样编码，WebP 由 libwebp 1.6.0 编码。PSNR 越高代表相同尺寸下的像素误差越小，不等于感知质量或实际渲染评测。

| 图像 | 选定的 WebP | WebP 字节 | WebP PSNR | WebP 平均绝对误差 | 同尺寸 JPEG 字节 | JPEG PSNR |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 地板 | 有损 q97、sharp YUV | 918,582 | 43.73 dB | 1.25 / 255 | 1,029,097 | 42.40 dB |
| 窗外 | near-lossless 50 | 4,401,578 | 40.96 dB | 1.91 / 255 | 4,303,937 | 38.44 dB |
| 画作 | 有损 q97、sharp YUV | 457,284 | 41.97 dB | 1.45 / 255 | 550,949 | 40.59 dB |

平均绝对误差为 ImageMagick `compare -metric MAE` 的归一化 RGB 值乘 255。三张同尺寸 JPEG 共 5,883,983 字节，选定的 WebP 小 106,539 字节，约 1.8%。窗外 WebP 比该 JPEG 单独大 97,641 字节，但在这次像素对照中 PSNR 高约 2.52 dB。窗口图采用 near-lossless 预处理，虽然容器为 VP8L，该处理会改变部分像素，不能称为无损。

其他候选也在同一参照下测试。窗外普通有损 WebP q97 为 3,192,856 字节、32.36 dB，near-lossless 90 为 7,131,828 字节、51.23 dB，near-lossless 70 为 5,671,914 字节、46.49 dB。最终选 near-lossless 50 兼顾体积与约 41 dB 的像素质量。地板与画作的有损 q94 分别为 42.52 和 40.52 dB，q97 分别为 43.73 和 41.97 dB。

这些差异只基于缩放后的整图像素。它们没有比较高动态范围、摄影原始信息、浏览器和 ImageMagick 的具体缩放核、画作局部细节或真实房间中的主观观感。接入后需要以同一相机、曝光、浏览器与目标分辨率观察。

## 复现

源码仓库提供生成器，需安装 ImageMagick 7 的 `magick` 和 libwebp 的 `cwebp`。从仓库根目录执行，`--out` 必须指向尚不存在的目录。脚本在生成前核对三个源文件的 SHA-256，使用临时目录处理，并拒绝覆盖已有输出。

```sh
node tools/prepare-room-textures.mjs --out /path/to/new-room-textures
node --import tsx --test tests/room-textures.test.ts
```

不带参数时，生成器写入尚不存在的 `public/room-textures/`。测试只使用 Node.js 与仓库文件，不调用 `magick` 或 `cwebp`，因此没有安装图像编码器的 CI 也能验证文件类型、像素尺寸、字节数、源图及输出摘要。不同编码器或 ImageMagick 版本可能输出不同字节或像素，不能仅凭同一参数宣称字节一致。

生成器使用的核心转换如下，每张图的像素上限见上表。

```sh
magick input.jpg -colorspace sRGB -filter Lanczos -resize 'WIDTHx>' -strip -depth 8 PNG24:reference.png
cwebp -q 97 -m 6 -sharp_yuv reference.png -o lossy.webp
cwebp -near_lossless 50 -q 90 -m 6 reference.png -o near.webp
magick reference.png -sampling-factor 4:4:4 -quality 95 reference.jpg
magick compare -metric PSNR reference.png near.webp null:
magick compare -metric MAE reference.png near.webp null:
```

WebP 主要减少下载、读取及离线打包字节。这里没有使用 KTX2、Basis 或 ASTC，没有测量纹理解码时的峰值内存与时间，也没有证明 GPU 显存或整机能耗降低。
