# 林岚的试衣间

启动 `npm run dev`，打开 `/habitat.html#co-built-home`，点「伴侣」。选「半身」和「3/4 侧」，把「长风衣」换成「短外套」，再点「抬臂试穿」。衣摆升到腰带上方，袖口随手臂转动。头发上的星芒发夹可以单独摘下。

[![林岚穿上暖茶奶杏短外套，佩戴星芒发夹，右侧为衣橱和配色控件](actor-customize/studio.webp)](actor-customize/studio.webp)

## 留下两套造型

1. 保留长风衣，打开「造型」，输入「海岬长风衣」，点「保存造型」，再点「确认应用」。
2. 在「塑形」调整脸颊、下颌、眼形、肩宽和腰身。点每行右侧的数值可将那一项归零。在「衣橱」选择短外套和星芒发夹。「经典白」「暖茶奶杏」「午夜墨蓝」只改变衣料配色，两款外套都能用。
3. 点「对比原样」查看此前穿着，点「回到试穿」继续。点「取消」或按 Esc 放弃草稿。「试穿默认造型」可预览初始外观。
4. 将第二套存为「星屑短外套」。点「确认应用」留在试衣间，或点「应用并返回」回房间。选中已保存的名字可以再次试穿，删除名字会保留当前穿着。

拖动滑杆、点色块、使用选色器和换衣都在当前角色上预览。试穿时，工具栏的撤销与重做切换原样和草稿。确认一次只产生一条工作区记录，撤销一次即可还原整套。为兼容原有快捷操作，在没有草稿时直接输入完整的 `#RRGGBB` 色号会立即应用一次。试穿中输入色号则随草稿一起确认。

## 同光照、同配色的造型对照

左侧为初始角色，右侧同时调整五项参数、换短外套并佩戴发夹。两列都使用原色。点击图片可查看大图。

| 视角 | 长风衣 | 塑形后的短外套 |
| --- | --- | --- |
| 正面 | [![原始正脸](actor-customize/long-front.webp)](actor-customize/long-front.webp) | [![调整眼形和下颌后的正脸](actor-customize/short-front.webp)](actor-customize/short-front.webp) |
| 侧脸 | [![原始侧脸](actor-customize/long-profile.webp)](actor-customize/long-profile.webp) | [![侧面的眼线、下巴与弧面发夹](actor-customize/short-profile.webp)](actor-customize/short-profile.webp) |
| 3/4 侧 | [![长风衣的翻领与前襟](actor-customize/long-three-quarter.webp)](actor-customize/long-three-quarter.webp) | [![短外套的翻领与腰侧包边](actor-customize/short-three-quarter.webp)](actor-customize/short-three-quarter.webp) |
| 侧面 | [![长衣侧面](actor-customize/long-side.webp)](actor-customize/long-side.webp) | [![短衣侧面的衣摆与腰带](actor-customize/short-side.webp)](actor-customize/short-side.webp) |
| 背面 | [![原始风衣后摆](actor-customize/long-back.webp)](actor-customize/long-back.webp) | [![短外套露出后腰和腰带](actor-customize/short-back.webp)](actor-customize/short-back.webp) |
| 全身 | [![长风衣全身](actor-customize/long-full.webp)](actor-customize/long-full.webp) | [![短外套全身](actor-customize/short-full.webp)](actor-customize/short-full.webp) |
| 抬臂 | [![长风衣抬臂](actor-customize/long-raised.webp)](actor-customize/long-raised.webp) | [![短外套抬臂时的袖口、手套与衣领](actor-customize/short-raised.webp)](actor-customize/short-raised.webp) |

另做一次[原版长风衣](actor-customize/same-palette-long.webp)与[只换短外套](actor-customize/same-palette-cropped.webp)的对照。相机、人物、配色和配饰保持一致。下表来自同一构建的两次 Chrome 采样，文中配图取自第一次。画面均为 1,058 × 899 CSS 像素。

| 同色换衣 | 第一次 | 第二次 |
| --- | ---: | ---: |
| 至少一个颜色通道变化超过 12 的像素 | 29,967 | 29,968 |
| 在前景和背景之间切换的像素 | 21,156 | 21,155 |

轮廓按前景掩码独立比较。掩码以背景色为基准，任一通道偏差大于 18 即计为前景。

| 绑定姿态下的外套 | 顶点数 | 三角形数 | 中央衣摆最低点 |
| --- | ---: | ---: | ---: |
| `long-coat` | 35,732 | 60,192 | 0.3727 m |
| `cropped-jacket` | 27,359 | 43,438 | 1.0545 m |

中央衣摆只统计模型局部坐标 `|x| < 0.12 m` 的顶点，避开袖口。短款上移 **681.84 mm**。长款保留原有弹簧驱动的后摆。短款沿衣身裁面重新三角化，交界处按骨骼合并权重，保留原有翻领和袖片并加实体包边。发夹由金属边、珐琅和星芒组成，共 107 个顶点、156 个三角形，随头骨运动，独立于手枪开关。

## 复现截图中的塑形

以下是私人存档中 `character.appearance` 的示例。省略本机造型编号即可按相同数值试穿。拍摄上面的对照组时未设置四个颜色字段，试衣间首图和倒茶镜头使用下列完整配色。

```json
{
  "version": 1,
  "morphs": {
    "cheekWidth": -0.72,
    "jawContour": -0.67,
    "eyeShape": 0.79,
    "shoulderWidth": 0.7,
    "waistCurve": -0.76
  },
  "garments": { "outerwear": "cropped-jacket", "accessory": "hair-clip" },
  "iris": "#227f88",
  "hair": "#563d59",
  "highlight": "#d6a77a",
  "outfit": "maple",
  "pistol": false
}
```

| 单项调整 | 试穿值 | 最大局部顶点位移 | 最大屏幕位移 |
| --- | ---: | ---: | ---: |
| 脸颊宽度 | −0.72 | 2.334 mm | 6.01 px |
| 下颌轮廓 | −0.67 | 2.680 mm | 7.15 px |
| 肩宽 | +0.70 | 22.874 mm | 24.13 px |
| 腰身 | −0.76 | 10.183 mm | 11.00 px |

每行都从原样单独调整。脸部用近颜镜头，身体用半身镜头，将原顶点和新顶点经相同骨骼和相机投影，取各自最大值。眼形单独调到 +0.79 时，近颜画面有 7,366 个像素的颜色变化超过上述阈值。眼形调整的是眼睑、眼线、眼尾、睫毛、褶线曲线和虹膜椭圆，眨眼、注视和笑容继续使用原表情时钟。

## 穿着短外套继续生活

[![同一次倾倒中，手臂、壶嘴、水流和小杯的位置](actor-customize/cropped-serving.webp)](actor-customize/cropped-serving.webp)

原版共建家没有这套可手持的茶具。验收脚本在 World IR 编辑器中为书房加上项目岛的茶壶、小杯、航标灯和一项任务。两次对照均采用看板的默认站位 `[2.52, 0, 2.05]`，游戏机放到桌子另一端 `[4.03, 1.28, 2.42]`。这些是验收场景输入，仓库原场景未变。保留书房原站位直接加壶时，原角色曾测得 14.02 mm 接触误差，超过 5 mm 上限。下表仅代表调整后两套衣服共用的同一份存档。

| Chrome 实点茶壶 | 长风衣 | 短外套 | 判定条件 |
| --- | ---: | ---: | --- |
| 采样数 | 266 | 295 | 覆盖触达、抓握、倾倒和释放 |
| 握持期间有水流的采样 | 55 | 57 | 至少一次 |
| 接触时掌心与握点的最大偏差 | < 0.001 mm | < 0.001 mm | ≤ 5 mm |
| 全程腕角峰值 | 27.97° | 28.19° | ≤ 32° |
| 持壶腕角峰值 | 23.49° | 23.49° | ≤ 24° |
| 前臂和掌骨长度波动 | < 0.001 mm | < 0.001 mm | ≤ 0.1 mm |
| 握点静止时根节点最大漂移 | 0 mm | 0 mm | < 0.01 mm |
| 采样回调间隔 P95 | 33.3 ms | 16.8 ms | 含截图开销，不能据此判定换装提高了帧率 |

[![从同一帧补拍袖口、手指和壶把](actor-customize/cropped-cuff.webp)](actor-customize/cropped-cuff.webp)

表格与配图同属第一次采样。第二次复验长、短款分别采集 295、294 个样本，全程腕角峰值分别为 27.96°、28.20°，持壶峰值均为 23.49°，接触偏差均小于 0.001 mm。两款都把任务完成数从 0 改为 1。再倒一次并在出现水流时撤销，动作和水流立即清空，站位与任务恢复。

上方全景和手部特写使用同一帧的附加相机，未改骨骼、光照和道具。两款衣服的右腕周围都测到 3,156 个袖部顶点，最近顶点距腕骨 30.95 mm。这个距离用于对比袖口随动，不能当作布料和皮肤的最小表面间隙。另有同输入的骨骼、手指包覆和手柄穿插单元测试。实拍检查只覆盖所列视角和动作，无法保证所有连续姿态都无穿插。

| 进入《星灯渡口》 | 回到共建家 |
| --- | --- |
| [![八盏星灯全部接住](actor-customize/ferry.webp)](actor-customize/ferry.webp) | [![返回后林岚穿着短外套，收藏增加星灯](actor-customize/return.webp)](actor-customize/return.webp) |

本次游戏通过真实控件接到 8/8 盏星灯，中途切换引导与玩家控制。回家后 `traveller` 重新掌控，`lan` 恢复同一造型，收藏保留星灯。此前绑定到 `desk_cup` 的 `lamp_remote` 仍可查询和调用，桌灯强度从 0.48 变为 0，撤销后恢复。离线文件也完成了同一动作。技能范围限于 `4383db3` 已提供的能力，未合入或代验并行世界分支。

## S0 接口和隐私

- [角色声明](../../plugins/actor-anime-code/customize.ts)提供能力、分组、范围、步长、默认值、衣物槽、色板和动作。面板读取 `ActorExtension.customize`，按实例 `capabilities()` 收窄可用项。没有声明的旧角色仍可切换、导入和环视。实测换到内置 VRM 再切回，滑杆数量依次为 5、0、5，造型与身份保留。另一次有意提供损坏的 GLB，显示内置转盘并禁用试穿，恢复原模型后可以继续编辑。
- [塑形](../../plugins/actor-anime-code/morph.ts)从不可变初始坐标和法线计算，范围 `[-1, 1]`，步长 0.01。基础网格和描边共用几何与骨架，法线随位移场的逆转置变换。腰部影响在腰带上缘以上平滑起效。臂长、关节与握点保持原值。[衣橱](../../plugins/actor-anime-code/wardrobe.ts)复用原着色器、阴影和释放流程。
- [外观格式](../../src/composer/appearance.ts)仍接受没有版本号的 `preset`、`iris`、`hair`、`highlight`、`outfit`、`pistol`。新字段均可省略。其他适配器可在 `adapterData[actorId]` 保存自己的参数，无需共用骨骼编号。未知衣物引用会保留，面板提示并展示默认款。
- [试穿与造型库](../../src/habitat/companion-looks.ts)将 `previewAppearance(draft)` 限于原会话和修订，传 `undefined` 还原已提交的外观。实测打开、拖动、取消时修订均为 4，确认长款后为 5，试穿短款仍为 5，确认后为 6。一次撤销回到长款，一次重做恢复短款。
- 本机库按世界、身份、角色和适配器分开保存。当前界面编辑 `aiCompanion`，`userAvatar` 只预留数据结构。离线文件还按路径、存档和资源内容分开。浏览器清除站点数据后，本机造型会丢失。
- 共建家通过 `shareHome()` 重建公开存档。公开编辑器、复制、下载的 World IR 和离线 HTML 均移除私人外观，接收者从默认角色开始。其他作品继续沿用各自原有的外观导出规则。重开同一离线文件时，本浏览器会在原档上恢复私人选择，工作区初始修订仍为 0。

| 本机离线重开 | 公开文件 |
| --- | --- |
| [![原浏览器恢复本机造型](actor-customize/offline-restored.webp)](actor-customize/offline-restored.webp) | [![公开文件中默认长风衣，没有私人衣橱](actor-customize/public-default.webp)](actor-customize/public-default.webp) |

## 复验与成本

```sh
npm ci
npm run build
node --import tsx --test tests/actor-customize*.test.ts
node tools/actor-customize-check.mjs
node tools/mobile-probe-check.mjs
```

需安装 Chrome。D1 检查将原始 PNG、同档蓝图、接触采样、两份离线 HTML 和 `observations.json` 写入 Git 忽略的 `deliverables/Habitat-D1-ActorCustomize/`。CI 加 `--ci` 使用 SwiftShader 和较低的绘图分辨率，写入 `test-results/actor-customize/`。

本机实测为 2026-12-29（北京时间），Apple M4、Chrome 159.0.8154.113、ANGLE Metal、Node 24.13.0。与同一锁文件构建的 `4383db3` 相比，标准离线播放器从 1,458,493 增至 1,476,080 字节，增加 17,587 字节。带 Splat 支持的播放器从 2,806,513 增至 2,824,860 字节，增加 18,347 字节。原模型和三张材质图共 4,135,269 字节，增加 0 字节。完整公开 HTML 为 16,114,146 字节，离线再导出为 16,113,746 字节。离线路径实测 0 HTTP、0 模型调用、0 Token、0 页面错误。

八个停稳窗口分别观察至少一秒，均为 0 次新增 rAF 请求、0 次 GL 绘制、0 个新帧。转盘切到试穿后的角色再切回时，10 类 WebGL 句柄计数全部恢复基线，这项检查不测显存字节数。

最终的 390 × 844 [Chrome 触控模拟](actor-customize/phone-wardrobe.webp)会等到形象面板就绪，点开远程链接区，并填入一个不提交的示例地址来显示可选骨架输入框。逐个滚动并检查 72 个试衣间目标，最小 44 × 44 CSS 像素，无小目标和中心遮挡。

同尺寸下，移动探针还检查了四个场景的常驻控件。此结果来自触控模拟，没有在实体手机上验证，也没有训练或接入 4DGS。

| 场景 | 可触达 | 小于 44 × 44 | 中心遮挡 |
| --- | ---: | ---: | ---: |
| `co-built-home` | 21 | 0 | 0 |
| `project-island` | 23 | 0 | 0 |
| `golden-meadow` | 19 | 0 | 0 |
| `living-mechanics` | 30 | 0 | 0 |

角色沿用 [Anime Pilot 的 MIT 素材和既有移植](anime-pilot-actor.md)，完整许可见 [NOTICES](../../public/NOTICES.txt)。
