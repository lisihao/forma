# 客厅与导购素材

## 客厅和商品

空房底图 `public/home/sunroom.png` 是此前为客厅试摆生成的原创环境图，1672 × 941。图中没有沙发和人物。示例假定房间宽 5.6 米、深 3.4 米，墙脚线、左侧植物占地与通道由应用给出。换照片需要用户提供比例和墙脚线。离开照片视角时有投影误差，图中本来就有的家具、遮挡物及看不见的墙面不会自动重建。

[商品数据](../src/home/catalogue.json) 取自 2026 年 12 月 22 日的宜家中国大陆官网页面采样。价格为人民币，尺寸为米。仅列出当时页面披露的信息，实际库存、价格与可拆结构请向商家核对。示例与商家无合作关系。

| 商品 | 货号与页面 | 页面价格 | 宽 × 深 × 高 |
| --- | --- | ---: | --- |
| STOCKHOLM | [302.450.44](https://www.ikea.cn/cn/zh/p/30245044/) | ¥14,999 | 2.11 × 0.88 × 0.8 |
| VISKAFORS | [794.433.73](https://www.ikea.cn/cn/zh/p/79443373/) | ¥4,999 | 2.24 × 0.9 × 0.74 |
| LANDSKRONA | [496.402.52](https://www.ikea.cn/cn/zh/p/49640252/) | ¥4,099 | 2.04 × 0.89 × 0.78 |
| KIVIK | [194.430.50](https://www.ikea.cn/cn/zh/p/19443050/) | ¥2,499 | 2.28 × 0.95 × 0.83 |
| JÄTTEBO | [194.694.84](https://www.ikea.cn/cn/zh/p/19469484/) | ¥9,700 | 3.3 × 1.6 × 0.71 |
| GULLVALLA | [006.185.11](https://www.ikea.cn/cn/zh/p/00618511/) | ¥1,499 | 1.82 × 0.83 × 0.78 |
| VIMLE | [093.067.65](https://www.ikea.cn/cn/zh/p/09306765/) | ¥18,299 | 3.3 × 2.49 × 0.8 |
| MANNARP | [796.191.93](https://www.ikea.cn/cn/zh/p/79619193/) | ¥1,599 | 1.58 × 0.95 × 0.97 |
| IKEA PS 2026 | [906.203.50](https://www.ikea.cn/cn/zh/p/90620350/) | ¥3,499 | 2.04 × 1.02 × 0.82 |
| VIMLE | [594.773.78](https://www.ikea.cn/cn/zh/p/vimle-wei-mu-le-5-ren-zhuan-jiao-sha-fa-chuang-dai-gui-fei-yi-ge-lan-bang-si-ta-hei-se-s59477378/) | ¥22,199 | 3.49 × 2.49 × 0.83 |

应用根据尺寸、材质描述与可选的款式参数构造 SDF 部件。装饰缝线、垫子分段、软硬和遮挡面的外观是示意。商品图像地址仅作为来源记录。演示包内的 10 张缩略图由本地渲染器生成，共 51,296 字节。启动 5527 端口的 Vite 后可用 `node tools/bake-previews.mjs` 更新。WebGL 驱动和 WebP 编码器可能造成像素与摘要差异。

## 林岚的几何和动画

林岚是虚构的成年家居顾问。其几何取自 [Google GNM Body](https://google.github.io/GNM/body/index.html) 的 [v4.0 模型](https://huggingface.co/google/gnm-v4/blob/8d61589a34a9d2edbaf29a36bf280421f3aab632/v4_0/gnm_body.npz)，名称与来源见 [Google 源项目](https://github.com/google/GNM/tree/69a73d4e70c0daacdb2af9e71cc8e52260868781)。模型只在离线转换时使用。模型许可证、修改声明见 [LICENSE](../tools/gnm/LICENSE) 与 [NOTICES.txt](../public/NOTICES.txt)。

- 以同一形体的三维顶点、骨架与眼球枢轴为基础，在 352 维身份空间中拟合一位角色，对眼睑和领口做局部修形。在 383 维表情基上解稀疏目标，得到眨眼、微笑、开口、抬眉、忧虑、收唇六种形变方向。
- `public/guide/lin.fgm` 只保留着装所需的脸、颈、手、眼球及口腔等原始几何。服装、发髻、睫毛、首饰和鞋由参数曲面生成。共 60,829 个顶点，其中 21,943 个来自 GNM，116,101 个三角形，10,279 个顶点具有非零表情位移。64 个控制关节，每个顶点至多四个影响。资产 2,860,044 字节。
- 房间寻路、落脚和双连杆逆运动学、坐面接触、眼神和讲解时序都由 Forma 执行。没有随应用分发原始 78,725,750 字节的权重，也没有在浏览器逐帧运行 GNM 的完整校正模型。语音由用户开启，本机普通话不可用时保留字幕。语音事件只辅助嘴部动作，不能提供精确的音素级对口型。

从上面的固定权重文件复现，仅需要本机 Python 3.12、NumPy 2.5.5 与 SciPy 1.18.1。请将模型保存在版本库外，或放到被忽略的 .local 下。

```sh
python3.12 -m venv .local/gnm-env
.local/gnm-env/bin/python -m pip install numpy==2.5.5 scipy==1.18.1
.local/gnm-env/bin/python tools/gnm/bake.py .local/gnm_body.npz --out .local/check.fgm
cmp .local/check.fgm public/guide/lin.fgm
```

转换器先核对原文件的 SHA-256 `262c7a3ff1a3b28926b3b251324a58c465eace7a8d1950c9da28f41db3556353`。在同一台 M4 上，两次独立进程转出的字节相同，经过时间 1.36 和 0.97 秒，进程峰值内存约 584 MB。不同平台的浮点库或有差异。没有推理调用。此耗时不包含下载、准备贴图或编写转换程序。

## 图像来源与完整提示词

以下三张图使用内置图像生成工具。两张人物图是本次新增，第二张以前一张为身份参考。它们是纹理输入。摄像机旋转、骨骼变形、目光和遮挡在三维场景中计算。

### public/guide/lin.png

```text
Use case: photorealistic-natural
Asset type: neutral reference and skin color texture source for an original digital human, square studio casting photo.
Primary request: A stunningly beautiful, elegant 28-year-old Chinese woman. Very refined delicate features, expressive almond-shaped dark brown eyes, graceful brows, a small straight nose, soft rose lips, defined oval face with gently tapered chin. Slim adult face with charming, intelligent, approachable presence. Her dark espresso-black hair is neatly drawn back off her forehead in a low bun behind her head. Both ears are fully visible. She is wearing an opaque cream tailored high-neck knit top.
Composition: 1:1 square tight full-face portrait. Face exactly straight on, perfectly level, no tilt, center of nose on centerline, face filling most of the frame, top of head and whole chin in view, gaze directly into camera, neck and top of clothed shoulders at lower edge. Very long lens, almost orthographic, suitable for 3D texturing. Expression neutral serene with lips lightly touching, barely positive mouth corners, eyes naturally open. Even soft diffuse shadowless frontal studio lighting like a cross-polarized face scan. Light warm gray seamless background. Extremely lifelike with natural luminous skin texture, subtle peach undertones and natural rose cheek color, individual fine brow hairs and lashes, understated editorial makeup. No jewelry, no hair crossing face, no beauty-filter airbrushing, no deep shadows, no open mouth, no teeth, no text, no watermark. Original fictional person only.
```

### public/guide/wardrobe.png

```text
Use case: identity-preserve
Asset type: costume albedo reference for an articulated 3D character. The attached original fictional adult is the identity and wardrobe reference.
Make a single high-resolution portrait-format, 2:3 full-length front-facing studio costume reference photo of this same fictional 28-year-old Chinese interior designer. She is slender and elegant, with realistic adult anatomy and natural complexion. Maintain the same face, low chignon hairstyle and warm ivory knit mock neck. Entire frame is a single photo. Full body visible from crown to soles, filling the frame. Stand straight, knees straight, feet slightly apart, square shoulders, long arms slightly spread about 25 degrees from her sides in a neutral A pose with her hands fully clear of her waist and thighs, palms towards thighs. No crossed limbs. Neutral friendly expression, eyes directed straight at lens. Very long lens, almost orthographic, camera at waist height and perfectly level. Seamless pale warm stone gray background, soft daylight from front left with an even fill on right, no harsh cast shadows.
Her opaque long-sleeved warm ivory fine rib-knit mock turtleneck is lightly fitted, tucked into refined high-waisted espresso-brown straight leg full-length tailored wool trousers with a fine sharp crease on each leg and subtle double waist pleats, a thin brown leather belt with small brushed brass rectangular buckle, and low-heeled brown leather loafers. Authentic natural folds at the elbows and tucked waist, beautiful weave detail and rich tonal variation. Skin visible only on head, neck, and hands. The aesthetic is a sophisticated contemporary designer in a studio fashion editorial. No additional items, no jewelry or bag, no brand names, no lettering, no graphic overlays, no watermark.
```

### public/home/sunroom.png

```text
Use case: photorealistic-natural. One real-looking editorial interiors photograph, a standalone environment asset for a spatial interior-design app. Ultra wide landscape 16:9, ideally 2048x1152 or higher. A very distinctive, warm, elegant lived-in Scandinavian modernist living room in a Shanghai apartment on a sunny spring afternoon, BEFORE any seating has been brought in. The room is EMPTY in the center. Camera in front, looking almost dead straight at the long rear wall with level vertical lines, eye height 1.55 m, gentle downward shift, 26-28mm full-frame architecture lens, include substantial foreground floor, little ceiling. The rear wall stretches across the frame at about 55 percent of the way down from the top to the floor. The back wall is warm ivory mineral plaster with beautiful slight real-world texture. On it hangs one museum-worthy large framed abstract artwork of cut organic black, ochre, umber and off-white forms, horizontally oriented just left of center high on the rear wall, leaving lots of wall space below. Along the far left border a tall black slender-frame window with slightly open sheer, floor-length off-white linen curtains, glimpses of leafy mature trees and bright sky beyond. A slender airy indoor olive tree lit from behind in a natural clay planter stands in the far left corner. Sunlight enters from the left, dappling the pale wall and making broad warm patches of light on the floor. Right edge of rear wall: an OPEN, tall rectangular doorless passage to a wood-lined hallway at x=84% across the picture. At far right edge only, a narrow floor-to-ceiling designer walnut bookcase against the side wall, neatly curated books, a few small art objects, opal glass lighting detail. Keep a very clear path from the foreground along the right wall to that doorway. Beautiful light natural oak plank floor. A large simple pale ivory low-pile wool rug with a subtle woven edge lies on the floor in the center and left area: an empty rectangle parallel to the room walls. NO furniture on this rug. No coffee tables, absolutely NO chairs, NO benches, NO ottomans, NO sofas, NO couches, NO beds, NO pillows, NO people or animals. Keep the whole center, foreground and lower half totally free for adding actual real-time furniture later. No objects intruding into the center. Quiet, refined architectural photography, tactile natural materials, soft shadows, high dynamic range, proper perspective and realistic scale, authentic professionally shot premium Scandinavian design magazine. No overblown highlights, no typical synthetic 3D look, no yellow filter, no text, no logos, no watermark, no mockup, no illustration.
```

## 发布资产 SHA-256

```text
d5c22d2e0b2c890bc745b230acdf848b6a1349ee0aff4fd9e0c937bb75853bc0  public/home/sunroom.png
a0ea654a7f237f4c3d5d58b6386bee12accdbad3f24ba90c85c1857627b1ffd8  public/home/views/00618511.webp
70c88b0b4f1a0ba754393fb29e21108b601a08acedf79eac65eab7f3f8ff2a27  public/home/views/09306765.webp
dfe929515edae7d953865fc752639b40c5a22efc540182978f252545518e36eb  public/home/views/19443050.webp
c697472d53b5b91923eb65ac72dc74a3f72bdc1e5602d53c47f7195e58ac987a  public/home/views/19469484.webp
5409b62bd95585b177da6b804e74e9e1fcb1d0db7ab190cf78643deb78fe5996  public/home/views/30245044.webp
dd973e38858a1252a47530785fa2efa449e21997f3fa09d0c07417339297b837  public/home/views/49640252.webp
20f4a64581b09227d0cbd10dd023c8be9bd3e079e4922a18d0839b10ea445f49  public/home/views/59477378.webp
5dc4108610704efc357fc349bb6ef8f61e7259df4bcc66fe115fdd17ceea232e  public/home/views/79443373.webp
0fa7c5dd3b03a2b1a7e667c79f9d614b6ca76c59d7f0f2f8f085fbfb05889a56  public/home/views/79619193.webp
d6d96377e2ef84bbf183246e966c60c058a6f5932c9534f5a896041445646248  public/home/views/90620350.webp
54a1965e1ba4440fe48fdf239c681f899ae523159a2fbf2ad5a63b8f3c4e7683  public/guide/lin.fgm
0932af6c45ccbd5016250aa26391be00560763a6a55a0c2dda8eaf704c247f6f  public/guide/lin.png
ce1a353e36887c6cfb3e632de33ae20de7d995756f6c41d1b56b427f9cf79524  public/guide/wardrobe.png
```
