# 山海谷工作室 · 从一张照片到可交付的住宅

[返回双线计划](../BACKLOG.md#当前双线计划) · [世界蓝图](world-ir.md) · [冷启动实测](world-startup.md)

## 工作室更新 · `a80bb6e`

在山海谷打开「照片造物」，选择本机房屋照片。可以先对照模型看见的部分，在采纳前修订体量、屋面、门廊、露台和材料，再进屋检查。选中装配后，在工作台可以把当前进度和参数导出为独立 GLB。可编辑参数与应用历史由作者版 HTML 保存。

- **照片与人工决定**　本次仍使用下方两张公开照片，在 Apple M4 上运行本机视觉模型。首次返回分别为砖墙、双坡顶、6 窗和白墙、四坡顶、8 窗，均为 2 层、单体、有门廊、无露台。耗时 6.224 和 5.637 秒，输入各 855 token，输出 119 和 145 token。两图属于回归样品，未用作新盲测。红砖住宅的前凸翼没有自动识别出来。另一次修订试验中，作者指定右侧翼、取消红砖房门廊，并为白房增加露台。宽度分别给定 11 和 12 米，进深同设为 8.65 米，未经实地测量。
- **结构与光照**　[通用装配推断](../../src/world-ir/design-inference.ts)按每层可用开间分配窗位，增加侧翼、分段屋顶、门廊和露台，参数随构件生成。室内使用地板、踢脚线、书桌、椅柜和吸顶条灯。窗洞采光与局部遮挡是几何近似。未还原照片背面的真实布局，也没有实测光度标定。
- **具身工作**　受理任务后走近工作台，等待视觉简报时观察，预览时指向装配构件，用户修订后重定向，结束或取消后归位。[Chrome 回归](../../tests/companion-design-browser.mjs)使用显式合成响应，实测位移约 0.665 米，核对改屋顶后的指向、取消、归位和空闲停帧。另在两次本机真实识图中量得 0.665 米，修订前后目标从室内陈设切换到围护结构，采纳后归位。尚未模拟敲键或任意物理抓握。
- **现场开发**　在对话中选物件、部件与已公开的单一标量，填写需求和合成正反例。宿主从声明获得单位、刻度和输入映射，生成后直接复验和试算。撤权丢弃预览，仅采纳时落盘。固定输入简报曾重复发送，窗宽增量试验两次被验算拒绝。去掉重复内容并明确实参数量后，本机 Apple 模型分别为窗宽和音箱宽度生成了不同的增量程序。各调用两次、输入 1,049、输出 36 token，模型耗时分别 1.739 和 3.279 秒，零修复。分别采纳 7.9 → 8.0 米和 0.92 → 0.96 米，撤权、撤销、重做通过。下方同一程序跨物件试验另计，仍由用户选择程序和映射。
- **第二种应用**　[装配审阅](../../tests/assembly-review-browser.mjs)与室内参观共用控制权。音箱可保存、重开并恢复到低音单元。住宅暂停审阅后可入室，参观期间禁止另一个应用抢占。独立 [GLB 回读](../../tests/assembly-glb-browser.mjs)覆盖住宅、音箱、门与窗修改、局部进度和查看版权限。

## 首轮实测与对照

**首轮验证**　`feat/world-design-studio@4cfdab4`，Apple M4，Chrome 159。工作室用 Forma 的同一份装配数据完成桌面搭建、局部修改、入室和交付。这里的住宅是可编辑的概念设计，单张立面照片无法给出准确的进深、背面和室内布局。

| 红砖住宅 | 白色住宅 |
| --- | --- |
| ![桌上红砖住宅的客户查看版](design-studio/Brick-House-Viewer.webp) | ![另一张照片生成的白色住宅](design-studio/Hillside-Home-Viewer.webp) |

## 先核对照片

在支持本机视觉推理的开发机运行 `npm run native` 和 `npm run dev`，打开 `/habitat.html#seaside-residence`。在「照片造物」里选择「房屋照片 · 生成可编辑模型」，选一张本机图片，填已知尺寸，授权本机处理。查看提案时，先核对楼层、屋顶和开窗，再修改尺寸、重建和采纳。可撤销回原房间。

两张公开图片都未放入资产匹配库。仅本机处理，没有读取私人邮件或向外发送附件。下表记录最终合流版的两次视觉请求，每张一次。模型估计和人给定的尺寸分开记录。

| 参考图和署名 | 模型的判断 | 演示输入和人工更正 | 本机耗时及 token |
| --- | --- | --- | --- |
| [Evelyn Simak，红砖住宅](https://commons.wikimedia.org/wiki/File:Attractive_red-brick_house_-_geograph.org.uk_-_868468.jpg) · [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/) | 红墙、双坡顶、6 窗、1 门，首稿误判为 3 层 | 给定宽 11 m，改回 2 层，进深 8.65 m | 4.262 s，输入 620，输出 79 |
| [Terence Ong，白色住宅](https://commons.wikimedia.org/wiki/File:JB_black_and_white_bungalow.JPG) · [CC BY 2.5](https://creativecommons.org/licenses/by/2.5/) | 白墙、四坡顶、8 窗、2 门，2 层 | 给定宽 12 m，确认 2 层，进深 8.65 m | 3.130 s，输入 620，输出 91 |

这些米制数值是验收时的设计要求，未经实地测量。红砖住宅第一次联验就误读了楼层，此后在同一组图片上复跑也有这项误读。更正后仅在本机重编，没有第二次模型调用。

[本机视觉规划器](../../native/DesignBriefPlanner.swift)读取图像，[设计推断](../../src/world-ir/design-inference.ts)校验结构化观测，生成参数化 World IR。屋顶、门窗洞口和墙体由 [S0 装配插件](../../plugins/widget-assembly/)建成几何。四坡顶目前采用锥顶近似，窗位和[内部陈设](../../src/world-ir/interior-layout.ts)根据尺寸生成，无法据此还原原屋。库内原件和主动选择的单图浮雕各走[单独验收](photo-design.md)。

## 走进同一栋房子

![红砖住宅从入口走向室内工作台](design-studio/Brick-House-Inside.webp)

「进入室内」将视点切到当前模型的入口，在首层用方向键或 WASD 移动，拖动环顾。可暂停、恢复和退出。模型缺少可进入的空间或门洞不通时会阻止进入。现阶段未实现从桌外连续跨越比例尺和上楼。

- **F1.2**　[住宅声明](../../examples/habitat/seaside-residence.world.json)中门、窗、沙发分属不同构件。[装配协议](../../src/composer/assembly.ts)定义身份与参数边界，[动作入口](../../src/world-planner/assembly.ts)只允许调整目标公开的参数。独立测试将门从 0° 打开至 90°、窗宽从 7.9 改为 6 m、沙发从 3.25 改为 4 m。关门拒绝进屋，开门后可入室。
- **C1**　[物件应用控制器](../../src/composer/object-app.ts)管理所有权、暂停、恢复、交还与可序列化存档。[室内参观](../../src/habitat/interior-visit-app.ts)是第一个适配器。作者可把视角存在本机，模型已改变时拒绝旧记录。客户版仅在本次会话内保留视角。
- **G2–G4**　增加墙洞、窗框、屋檐、地板、书桌、显示器和搁架。按装配阶段计算[顶点接触暗部](../../plugins/widget-assembly/contact-ambient.ts)，避免增加常驻绘制。近看仍能看到简化材质与家具，尚未测量实景光照误差。

## 同一程序，两种物件

| 授权住宅窗宽 | 重新授权音箱宽度 |
| --- | --- |
| ![住宅窗宽的独立绑定](design-studio/seaside-residence.webp) | ![同一程序绑定桌面音箱](design-studio/seaside-speaker.webp) |

**生成**　需求给定段数、每段长度和留量，要求相乘后加留量，负数拒绝。首次让 Apple FoundationModels 自动判断输入结构失败，12 次子调用、两次修复，耗时 24.656 秒。此前另一道简单加法也未通过。随后给开发面板加上可选的固定输入个数。明确三个标量后，本机模型两次子调用，输入 1,604、输出 62 token，含构建和验算总耗时 3.929 秒，零修复。编译得到 [314 B Wasm 能力包](../../examples/design/measure-allowance.capability.json)，通过 3 个公开算例及 4 个编写模型未见的算例。本次由项目方提供需求和算例，未作外部盲测。

**使用**　从「对话」导入同一份已生成程序，选择目标、字段、缩放倍数和输入映射。先撤销授权确认没有写入，再重新预览、采纳、撤销、重做。浏览器 Worker 复验后，[宿主](../../src/world-capabilities/authorized-binding.ts)按当前版本、目标与范围提交变更。Wasm 无权直接写世界。授权限定本次操作，在第二件物件上重新授予。两次使用都没有调用模型。

| 目标字段 | 倍数 | 输入映射 | 实际尺寸变化 |
| --- | ---: | --- | --- |
| `villa--window.window_width` | 10 | `1,value,6` | 7.90 → 8.50 m |
| `soundbox.cabinet_width` | 100 | `1,value,4` | 0.92 → 0.96 m |

另用[作者供稿](../../examples/design/snap-to-module.json)走同一入口，结果为 8.00 m、0.96 m。两组程序分开统计。本次实测覆盖生成和导入后的运行，两步之间需手动选择程序包。

## 查看版和作者版

点「导出」，选「下载客户查看版」或保留可编辑蓝图下载离线 HTML。前者[剥离私人资料](../../src/composer/customer-delivery.ts)，禁止通过应用改写和再导出，不提供防复制保护。发送前仍应核对名称、文字和模型。

| 作品 | 查看版大小 | 作者版大小 |
| --- | ---: | ---: |
| 红砖住宅 | 8,607,945 B | 8,607,898 B |
| 白色住宅 | 8,620,881 B | 8,620,834 B |

四个文件均在断网 Chrome 上通过 `file://` 打开，0 HTTP、0 页面错误。两份查看版均进屋移动后退出。两份作者版均更改装配进度再撤销。另用独立的[交付测试](../../tests/customer-delivery-browser.mjs)检查用户入口与存储边界。真人交付和实体手机待验证。

## 复核命令

在分支根目录运行。最后一行需要另外启动本机开发服务并提供两张获准使用的本机照片。未授权时跳过该项，不得以回放代替。

```sh
npm run check && npm run build
node --import tsx tools/design/verify-parameter-reuse.mjs --recorded
node --import tsx tools/design/verify-parameter-reuse.mjs
node tests/customer-delivery-browser.mjs
node tools/design/verify-architecture.mjs http://127.0.0.1:5173/ /path/to/photo-a.jpg /path/to/photo-b.jpg
```

[合流版视觉观测及离线检查摘要](design-studio/results.json)仅包含公开图片的推理和交付结果。上面的 `--recorded` 只重用已有程序。新增设计的验证与 `npm run accept` 分开，后者只认证登记原件的复用。
