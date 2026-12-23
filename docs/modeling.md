# Forma A4 开发指南

试用[画廊](http://127.0.0.1:5350/lab.html)、[摆钟](http://127.0.0.1:5350/lab.html?scene=clock)或[步道](http://127.0.0.1:5350/lab.html?scene=trail)。启动方式见[首页](../README.md)。单独打开 `Forma-Lab.html` 也能试用全部三处空间、公式编辑和独立验算。Apple 本机模型需要运行本地服务。

**一次生成，持续验算。** 应用开发者声明目标、单位、输入域、可写状态和独立检查。模型交付可替换的数值关系及其假设。用户拖动物体时，运行时复用已编译的表达式并验证最新结果。公式卡没有文件、网络、设备或世界写入接口。

## 快速体验

| 在空间里操作 | 应当观察到什么 |
| --- | --- |
| 打开画廊，左画至少 300 lx，右画至少 260 lx | 展示的是预览。两灯约 54.5% 与 61.8%，总功率 11.49 W。点击应用灯光才改变现场设置。 |
| 上下拖动画作或其读数。试试“左画 500，右画 260” | 左灯到达上限，右灯 80%，功率 18.40 W。右画实际预测 360 lx，超过最低要求。 |
| 在“试一试”选择每幅多留 5 lx，按 1% 调光 | 先按档位求解，再复核。得到 56% 和 63%，共 11.76 W。直接四舍五入可能低于下限。 |
| 恢复开场并应用。把左灯拖到轨道尽头 | 原方案不再标为达标。先看原控制量在新位置产生的读数，再重新测量并采纳新方案。撤销恢复调光量，不会复活旧标定。 |
| 选择 521 lx、平方响应和两路互相影响 | 分别显示全开仍差 1 lx、半档偏差 100 lx、混合测点偏差 10 lx。后两项属于模型失效，不能推断无解。 |
| 进入建模台，展开“交给编程代理，或替换模型” | 导出任务供代理建模。粘贴候选 JSON 或载入错误示例。只有独立验算通过后才能采用。 |
| 在建模台选择“生成新指标” | 让本机模型生成电费公式，或直接改写表达式。修改灯光，观察读数复用。自定义试算若缺少独立参考，会标明“未核实”。 |
| 切到摆钟，设置 120 BPM、60° | 反求摆长约 21.576 cm。按“开始摆动”，拖动摆球或节拍读数。改变释放角时，用独立积分核对节拍。 |
| 切到步道，上下拖动日照或饮水。打开“试一试” | 展示整数圈数、余水、剩余时间。65.1 分钟的算例能重现浮点误差修复。路线为示意，输入的圈长、恒定配速和耗水率是演示假设。 |

画廊支持点击画作近看，拖动空白处环看，滚轮或双指缩放，点击标签精确修改。按方向键可以调整聚焦的标注。可在建模台切换后端。步道里还有[场值和实际距离的交互剖面](http://127.0.0.1:5350/lab.html?scene=trail&explain=field)。

## 给编程代理的入口

构建后，`dist/models.mjs` 是纯数值 SDK，`dist/fields.mjs` 提供着色、相机、实体和表面点工具，`dist/lab-tasks.mjs` 注册三个示例问题。ES 模块引用旁边的构建文件，分发时保留完整的 `dist` 目录。命令行不需要 Swift、浏览器和模型密钥。

```sh
node tools/model.mjs list
node tools/model.mjs describe gallery > request.json
node tools/model.mjs example gallery > card.json
node tools/model.mjs check gallery card.json
echo '[{"p":280,"q":240},{"p":501,"q":240}]' | node tools/model.mjs run gallery card.json -
```

第一份请求只含声明、语言及回复格式。实际建模时，将 `request.json` 交给代理，请它只返回填好的 `reply` 对象，保存为 `card.json`。上面的 `example` 命令用于无模型回放。失败时命令输出 JSON 错误和可用的反例，进程以非零状态退出。画廊的 `p`、`q` 是扣除背景并计入预留后的**净**照度。每次至多运行 1000 组输入。

### 注册一个完全不同的任务

下面的例子使用两组独立的测量单位。将代码存为项目根目录下的 `sample.mjs`，构建后运行 `node sample.mjs`。

```js
import { admit, describe, makeCard } from './dist/models.mjs'

const problem = {
  spec: {
    key: 'print.area@1',
    goal: '根据宽和高求相纸的面积。',
    assumptions: { shape: '矩形，未裁剪。' },
    inputs: {
      width: { label: '宽度', unit: 'cm', min: 1, max: 200 },
      height: { label: '高度', unit: 'mm', min: 1, max: 2000 },
    },
    outputs: { area: { label: '面积', unit: 'm²', min: 0, max: 4 } },
  },
  witnesses: [{ width: 30, height: 400 }, { width: 1, height: 1 }],
  verify({width, height}, result) {
    const expected = width * height / 100000
    return {
      ok: !!result && Math.abs(result.area - expected) < 1e-10,
      reason: '按平方毫米独立复算',
    }
  },
}
const request = describe(problem.spec)
const card = makeCard(problem.spec, {
  valid: '1',
  outputs: { area: '(width / 100) * (height / 1000)' },
}, '边长按米相乘', '30 cm × 400 mm 应得 0.12 m²')
const model = admit(problem, card)
console.log(request.key, model.run({width: 30, height: 400}).output)
```

接入自己的模型可以使用 `await authorModel(problem, async request => ({card, usage}))`。回调只拿到公开请求，在回调内调用自己的推理服务并返回实际数据。`usage` 为 `{input, output, cached}`，未知时给 `null`。宿主负责记录失败请求的回执和开销。编译与执行在本地。公开请求不会携带验证器或隐藏样本。示例及测试源码是公开的，复测结果只能算回放。

### 数值边界

- 程序只允许一个 `valid` 谓词及命名的标量输出。只读输入，不能引用其他输出，不能循环或执行生成的 JavaScript。每式限制 1024 字符、256 个节点、32 层嵌套。整卡程序上限 4096 字符。详见[契约](../src/modeling/contract.ts)和[表达式解析器](../src/engine/expression.ts)。
- 任务名带版本，输入和输出单位需逐字段匹配。数字按所列单位解释。单位声明的匹配不能证明公式中的换算正确，宿主须准备独立的反例及检查器。假设文字也不能自行证明真实世界满足它。
- `admit` 先编译并执行宿主的 1–256 个样本。每次 `run` 再检查具体输入。域外、非有限数、非法输出、验证器报错和反例分别阻断结果。候选返回 `valid=0` 时，必须由宿主独立确认不可行。缺少算法或超出预算不能当作无解。
- `chooseProbe` 只在宿主允许的有限观测集合中选择最能区分预测的点，考虑测量误差。没有可辨识差异时返回 `indistinguishable`。该建议本身不能授权测量。
- `observe`、`calibrate` 和 `solveCover` 处理两路非负叠加问题。建立基线并比较单路、中间和混合档。固定解析关系只在矩阵、成本和连续调光条件相同的情况下复用。变更后用顶点枚举或离散网格。连续解核对对偶下界，离散解用独立的逐列二分核对。采纳前再对虚拟测点检查候选。标定测试无法证明任意未知非线性都不存在。
- `solveMix` 使用浮点数，非零系数限于 1e-6 至 1e6，正成本，连续档或每路 1 至 256 个等间隔。近似平行且非平行的病态问题会被拒绝。可行性相对容差 1e-10，目标相对容差 1e-9。没有通用优化器的覆盖范围。
- `createReview` 区分提案和已采用的虚拟世界。用户操作、依赖变化及历史移动都会使旧回执过期。结构相同的拷贝也不能提交。撤销只恢复虚拟值，`evidence` 区分初始值、已复核和证据已过期。默认的命令历史要求在同一依赖版本下重新校验才允许重做。只读计算器通过 `historyMode: 'inputs'` 取回历史参数，移动前先用当前模型复算。历史只保留在内存中，不控制真实设备。
- `indicator` 支持只读新指标。电价模式提供独立样本和每次重算的参考值。普通自定义指标只检查语法、变量和数值，始终标为未核实，不会驱动调光或交易。

## 做到了多少自主建模

| 环节 | 实际来源 | 适用边界 |
| --- | --- | --- |
| 画廊 | 开发阶段由模型针对已形式化的双灯问题生成三条解析表达式。主场景使用 139 个字符的版本。 | 改目标复用。位置、成本、档位和响应改变时由宿主撤销旧证据或重新求解。 |
| 摆钟 | 开发时写入关于振幅的八阶近似式；用椭圆积分复核，RK4 计算动画。 | 60–200 BPM、1–60°，理想无阻尼，半周期一拍。[非线性单摆背景](https://sites.science.oregonstate.edu/~gibsonn/Teaching/MTH323-010W19/Supplements/nonlin-pendulum.pdf)。 |
| 步道 | 冻结表达式与入场接口后，由独立出题代理保留验证器，另一个隔离上下文的代理只看公开题面并输出 JSON。 | 这是一道新题的多次参数测试。后续加入了更严格的十进制验算，新场景的地形、绑定和相机仍由开发者实现。 |
| 现场运行 | 本地指令直接修改参数，兼容设备上的 Apple 模型可以生成照度草稿和新的只读计算式。 | 默认不请求推理。可通过建模台粘贴外部代理提出的新模型。没有在浏览器里自主生成任意求解器或任意前端代码。 |

### 为什么保留失败版本

[步道第一稿](../examples/trail/first.json)通过原有 8 个准入样本与 170 个未见输入。追加 100 米一圈、配速 3 分钟每公里、剩余 0.3 分钟的算例后，错误地给出零圈。原验证器阻止了它。[第二稿](../examples/trail/repaired.json)通过该反例，但在 65.1 分钟时和初代浮点验证器一起算出 216 圈。按十进制读数，正确答案为 217 圈。

[第三稿](../examples/trail/verified.json)在整数阈值旁加入小容差。[新版检查器](../examples/trail/check.ts)用十进制整数乘积分别验证本圈和下一圈，再检查剩余量。极接近阈值时，容差仍可能高估圈数，此时拒绝展示错误结果。检查器使用收到的数字所能打印的十进制值，无法恢复输入前已损失的精度。可用 [回归测试](../tests/model-challenge.test.ts)复现三次结果。

## 复现

```sh
npm run verify
npm run test:models
npm start
# 在另一个终端运行后续命令
npm run test:lab
npm run test:lab:local
npm run bench:lab
npm run check:webgpu
npm run bundle
npm run test:lab -- --file
npm run record:lab -- --device
```

浏览器测试需要 Chrome。可设置 `FORMA_URL` 指向本机服务。基础交互测试模拟一条过期的推理回复，单文件测试拒绝任何 HTTP 请求。`--require-gpu` 还要求默认浏览器能启动 WebGL2。真实本机模型测试和带 `--device` 的录屏需要兼容的 Apple Intelligence、本机模型及支持 macOS 27 FoundationModels 用量接口的 Swift 工具链。普通浏览和命令行检查没有这些依赖。录屏需要 FFmpeg，开发包使用 zip。

另见[数值与浏览器验收](verification.md)、[地形方案与 Mote 取舍](mote.md)和[素材出处](lab-assets.md)。
