# 山海谷工作室 · 授权动作与能力复用

从 [World IR 声明](../../examples/habitat/seaside-atelier.world.json)打开 `/habitat.html#seaside-atelier`。两扇窗、赛璐璐设计搭档和大桌子沿用[第一周工作室](seaside-atelier.md)。这一轮验证如何把现场数据、计算和可撤销动作连起来。

![山海谷工作台上的两个参数化模型和设计搭档](component-programs/desk.webp)

## 试一次真实的设计取舍

1. 点「对话」。打开对话不会改太阳位置。把模拟时刻从 09:25 调到 **16:00**，选西窗。
2. 输入「西晒时自动调节格栅，从长凳看海，保留至少 80% 的视野」。核对读写范围，点「授权试算」。预览中能看见叶片变化，取消不留历史。采纳后，在本次会话里改变模拟时刻会重新计算。没有西晒时叶片回到默认角度。
3. 保留条件改成 90%。相同的规则在西窗没有解，在东窗能执行。可以选择东窗再试，现场事实和权限按实例重取。用「技能与规则」查看已保存的程序、算例数量、启停和卸载。停用或撤销不会给重做后的规则自动补发权限。
4. 在「部件透视」移动长凳或变更窗宽。相关程序暂停，旧结果不再自动写入。回到「对话」重新授权试算。一次撤销只还原一次编辑。
5. 导出单文件，断网打开。授权留在原会话。新用户可以在「对话」改阈值，预览原绑定的新结果，采纳、撤销、重做并重新导出。

![从对话预览西窗叶片转角与两项测量](component-programs/proposal.webp)

[管理两个独立绑定](component-programs/library.webp) · [接收改作的手机视口](component-programs/mobile-program.webp) · [桌面夜景](component-programs/night.webp)

## 从对话到世界

- [S0 接口](../../src/plugins/types.ts)和[注册表](../../src/plugins/registry.ts)登记部件动作、受限标量参数、观测依赖、事件和候选项。物件词汇以及长凳视点、格栅和太阳之间的关系在[窗墙插件](../../plugins/widget-facade/observations.ts)中定义。
- [统一对话入口](../../src/habitat/intent-panel.ts)通过[规划器](../../src/world-planner/components.ts)匹配已登记的实例和动词，调用 `offlinePlan`。当前支持一个动作和一个百分比下限。有歧义时要求选定对象。这里使用本地词汇与受限语法，不能处理任意自然语言任务。
- [按字段读取](../../src/world-query/read-access.ts)从世界快照取模型和长凳的位置、眼高与构件数据。换算到模型局部坐标后，[几何采样](../../plugins/widget-facade/shade.ts)使用与渲染相同的叶片布局、SDF 窗洞和 [R10 批量可见性](../../src/world-spatial/visibility.ts)。角度从 −70° 到 70°，每 5° 一档。挡光取格栅区域有效直射被挡比例。视野取长凳视点相对于没有格栅的整窗可见采样比例。按窗平面等权采样，未算反射、玻璃透射、窗外遮挡、真实地理日照或人眼像素权重。
- [通用选择程序](../../src/world-capabilities/ranked-choice.ts)由作者提供。给定一项最低要求，先使主评分最高，同分再取保留比例较高的候选。[能力包构建器](../../src/world-capabilities/parametric-package.ts)调用 Forma 编译器，运行四个公开算例并经过宿主复验。程序在 [Wasm Worker](../../src/world-capabilities/action-program.ts) 中只看到整数向量，仅返回建议值。其来源为 `human_supplied`，运行时为 `local_rule`。没有现场模型写代码或生成三维资产。
- [绑定器](../../src/world-capabilities/component-binding.ts)检查现场候选和下限，使用 `executeAction` 生成变化。真实 `StudioSession` 预览把目标参数、`CapabilityArchive` 和编译技能一起提交。世界时钟通过 `entity_state_changed` 触发，用户改动依赖则使旧授权失效。换代、重开、撤权后旧提议不能回写。当前自动化只接入模拟时钟与已登记的数值动作。
- [非建筑对照](../../tests/component-program.test.ts)在测试中用 S0 注册展台灯，沿用同一程序选择亮度并保留电量。它验证了跨类别的接口复用。真实外部作者试做、实体手机、Gmail 和照片重建仍待验证。

## 实测

Apple M4，Chrome 159。以下为一次本地验收，[原始数值摘要](component-programs/measurements.json)保留测试版本、计时、文件摘要和各自的测量范围。应用使用 `2e6b703` 的代码。渲染对照在 `3ab3c80` 上运行，两次间只修正对话按钮文案及其断言。

| 请求 | 叶片转角 | 格栅挡光 | 坐席视野 |
| --- | ---: | ---: | ---: |
| 西窗 16:00，保留 80% | −65° | 90% | 85% |
| 西窗 16:00，保留 90% | 无解，保持原状 | — | — |
| 东窗 16:00，保留 90% | −65° | 86% | 90% |
| 接收者断网改西窗，17:00 保留 87% | −60° | 87% | 88% |

场景沿用 32 行声明，本次只改了其中的引导语，没有增加场景模型或图片。窗墙插件新增 58 行观测声明与适配、145 行叶片布局与采样。框架负责读写范围、候选选择、能力包与事件、历史和重开。两窗复用同一份 511 字节 Wasm，首次构建 1.0 ms、验算 43.4 ms。应用内模型调用、输入与输出 token 均为 0。该计时不含制作、光照采样及浏览器渲染。

围桌机位 1440 × 745，场景 100 次绘制、2,043,531 个三角形，另有更新阴影时的 49 次绘制。纯环视没有新增阴影更新。桌面、离线、触控模拟共六个约 1.1 秒的停稳窗口，新增动画帧请求、绘制和应用帧均为 0。两个含绑定的交付文件为 15,054,551 和 15,054,162 字节。两次断网重开均无 HTTP 请求。第二次是 Chrome 390 × 844 触控模拟，没有测实体手机。

### 材质和渲染后端

G4 复用 Matsynth 的材质生命周期，玻璃和水面用物理材质，水纹使用静态可平铺纹理。檐底和长凳增加局部光影。水面光斑是近似效果，未模拟真实焦散或实时镜面反射。

| WebGL 2 | WebGPU |
| --- | --- |
| ![WebGL 2 受控桌面](component-programs/webgl2.webp) | ![WebGPU 受控桌面](component-programs/webgpu.webp) |

G5 只比较两扇窗和桌子，1280 × 800，DPR 1。分别使用 WebGL 计时扩展和 WebGPU 时间戳，取 12 个 GPU 样本。

| 后端 | 绘制 / 三角形 | GPU P50 / P95 | 停稳 1.1 秒的 rAF / 新帧 |
| --- | ---: | ---: | ---: |
| WebGL 2 | 94 / 39,080 | 0.97 / 1.69 ms | 0 / 0 |
| WebGPU | 95 / 39,081 | 2.85 / 3.24 ms | 66 / 0 |

WebGPU 未新增 GPU 提交，公开接口清空动画回调后仍有内部 rAF。两后端的渲染步骤不同，WebGL 的材质着色器钩子调用 4 次，WebGPU 为 0。窗墙区域 RGB 平均绝对差约 8.07/255。当前保留 WebGL 2 主舞台，WebGPU 仅供比较。实测不代表其他设备、整座山谷或后端的普遍性能。

## 复验

```sh
npm run build
node tools/atelier-check.mjs
```

[浏览器验收](../../tools/atelier-check.mjs)覆盖部件、真实预览、拒绝、撤权、两次导出和离线重开。加 `--programs` 可单独核查动作流程。运行 `npm run dev -- --host 127.0.0.1 --port 5527` 后，另开终端执行 `node tools/atelier-backends.mjs` 对照硬件后端。基准通过 Forma 的 `assembleAssets`、`StudioSession` 和 `widgetSurface.sync` 装配真实插件。受控桌面统一相机与灯光，不包含完整山谷环境。
