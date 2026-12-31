# 山海谷工作室 · 把一半的设计交给下一个人

[回到首页](../../README.md) · [四周计划](../development-plan.md) · [测量记录](parametric-assembly/measurements.json)

临海宅邸搭到第六步时，楼上刚有了一块能站人的平台。此时导出文件，下一位设计者可以断网打开，沿着一楼玻璃幕墙检查进深，改好层高，再继续盖二楼。完成后撤销一次，桌上又只剩前六组构件。

![山海谷大桌上的临海宅邸和赛璐璐设计搭档](parametric-assembly/residence.webp)

## 亲手试一次

直接[打开临海宅邸](https://lisihao.github.io/forma/habitat.html#seaside-residence)，或在本机运行 `npm ci` 和 `npm run dev`，用终端打印的本地地址打开 `/habitat.html#seaside-residence`。

1. 点「逐步建造」。做完场地、露台和首层石墙后暂停，旋转镜头检查内部。也能直接选「空工作台」或指定步骤。
2. 点「对话」，输入「把宅邸宽度改成 15 米，首层层高改为 3.5 米，搭建到第 6 步」。在桌上看预览，先取消，再试一次并采纳。输入「宅邸宽度改为 3 米」会因超出声明的 12 到 16 米范围被拒绝。
3. 导出 HTML，关闭原页面。断网双击文件，确认停在「二层悬挑平台」。点「继续建造」，完工后撤销、重做，试试「夜景」、拖拽环绕和滚轮缩放。直接点模型可在「部件透视」中检查已构建的部分。
4. 再导出一次。新文件保留设计进度和尺寸，接收者要自行授予读取权限。文件不会自动续跑之前的计时器。

| 暂停在第三步 | 第六步的尺寸修改预览 |
| --- | --- |
| ![首层与石墙](parametric-assembly/skeleton.webp) | ![预览多项修改](parametric-assembly/revision.webp) |
| **接收者环绕检查** | **夜景检查** |
| ![离线环绕](parametric-assembly/orbit.webp) | ![夜间外观](parametric-assembly/evening.webp) |

## 换一个完全不同的物件

打开 `/habitat.html#seaside-speaker`。退到第二步，在同一对话框输入「箱体宽度改为 80 厘米，格栅数量改为 7 根」。采纳后完成装配，导出并断网重开。箱体和单元间距随宽度联动，格栅数量从 9 变为 7。这里只模拟产品外观，未实现音频播放。

![同一工作台上由五组构件搭成的桌面音箱](parametric-assembly/speaker.webp)

## 哪部分由 Forma 完成

| 层次 | 输入与职责 |
| --- | --- |
| 作者声明 | [宅邸](../../examples/habitat/seaside-residence.world.json)为 196 行、17,328 字节，含 4 个参数、10 个步骤及 100 条构件模板。[音箱](../../examples/habitat/seaside-speaker.world.json)为 75 行、4,483 字节，含 2 个参数、5 个步骤及 12 条模板。两份声明都提供形体、材质选择和步骤关系。 |
| 编译 | [装配编译器](../../src/composer/assembly.ts)校验依赖、数值、单位和数量上限，用现有表达式引擎展开尺寸及重复件。单件设计最多 20 个参数、28 步、512 条模板、1,536 个展开构件。 |
| 查询和执行 | [通用规划器](../../src/world-planner/assembly.ts)从所选对象读出参数标签和单位。对话与控件共用 `assemble` 和 `set_parameter`，经过世界快照、动作注册表及 `executeAction`。多项变化先在 [StudioSession](../../src/composer/habitat-session.ts) 预览，一次采纳。 |
| 场景与状态 | [S0 装配插件](../../plugins/widget-assembly/index.ts)只向世界发布已搭好的步骤部件。[渲染器](../../plugins/widget-assembly/render.ts)在现有桌面上用基础几何和 Matsynth 材质合批。未变化的构件保留，倒退时释放多出的几何。[建造控件](../../src/habitat/assembly-controls.ts)把一次连续建造归为一条撤销记录。 |

两份蓝图均为人工编写。对话采用本地受限语法，识别已声明的参数标签、目标值和步骤，支持米、厘米、毫米换算。两例应用内模型调用、输入与输出 Token 均为 0。赛璐璐搭档在场。Gmail 选信、照片理解、从未知物体自动生成蓝图、搭档连续操作电脑仍待开发。

## 浏览器实测

[源码提交](https://github.com/lisihao/forma/commit/6e8dcc29a071675f43c21d59c822901c3261b1d6)在干净工作树上使用 Apple M4、Chrome 159、WebGL2 与 AgX。桌面浏览器为 1440 × 900，初始画布为 1440 × 745。下表统计截图对应的整场绘制及模型自身规模。整场包含山谷、植被、人物和工作台，数值会随镜头变化。

| 画面 | 整场绘制调用 | 整场三角面 | 模型三角面 | 模型网格数 |
| --- | ---: | ---: | ---: | ---: |
| 宅邸，首层石墙 | 59 | 2,028,503 | 2,772 | 11 |
| 宅邸，六步预览 | 68 | 2,091,597 | 11,672 | 24 |
| 宅邸，初始完整模型 | 95 | 2,057,255 | 30,308 | 46 |
| 音箱，初始完整模型 | 61 | 2,035,935 | 8,988 | 12 |
| 音箱，修改后离线重开 | 61 | 2,034,759 | 7,812 | 12 |

- 初始住宅与音箱在插件内累计构建几何分别约 18.4 ms 和 6.1 ms，按浏览器主线程计时。GPU 帧时和整页加载耗时未测。
- 第六步文件重开时只创建 6 组。继续到第十步后累计创建 10 组，撤销恢复第六步的参数和进度。初次离线接收、二次导出重开、音箱重开均为 0 HTTP 请求、0 页面错误。
- 纯环视和缩放期间新增阴影更新为 0。暂停、接收、触控模拟和音箱重开的四段约 1.1 秒静止窗口均为 0 rAF 请求、0 GL 绘制、0 新帧。
- CLI 打包原版宅邸 15,080,965 字节、原版音箱 15,061,887 字节。浏览器导出第六步住宅 15,081,037 字节、接力完成版 15,080,653 字节、改作音箱 15,061,995 字节。完整文件均包含播放器和所需资产。

<img src="parametric-assembly/mobile.webp" width="300" alt="桌面 Chrome 模拟 390 × 844 触控屏打开二次导出的住宅">

上图为桌面 Chrome 的 390 × 844 触控模拟。实体手机和外部作者接力仍待验证。

## 复现

在已安装依赖且能运行 Chrome 的环境执行以下命令。浏览器脚本将实拍、两次导出文件和原始记录写入 `test-results/assembly/`。

```sh
npm run build
node tools/atelier-check.mjs --assembly
node tools/habitat.mjs pack examples/habitat/seaside-residence.world.json > Residence.html
node tools/habitat.mjs pack examples/habitat/seaside-speaker.world.json > Speaker.html
```

[浏览器操作脚本](../../tools/assembly-check.mjs)覆盖取消、越界、离线续建、撤销、射线选取、接收方授权隔离和第二份声明。[测量摘要](parametric-assembly/measurements.json)包含运行时摘要、分场景统计及文件校验值。
