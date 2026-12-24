# 用几句话创建一个能带走的空间应用

启动 Forma 后打开 [空间创作台](http://127.0.0.1:5350/studio.html)。初始园区和数值是演示数据。兼容 Mac 的系统模型可用时，右下角显示“本机模型”。切换到“本地规则”可以断开推理。模型与规则都只能提交有界数据，整个场景在本地重新编译和试算。页面会显示预览，采用后仍可以撤销。

## 从用户需求开始

先试[文字生成三维房间](world-validation.md)。打开[回放](http://127.0.0.1:5350/studio.html?world&fresh)能直接操作一次已记录的结果。现场生成需要本机模型。在预览中核对数值、名称、方位与业务行为，可点「核对空间」修正物件、价格和约束，再重新预览。回放和本机改字段无需模型。

“本机模型”下的新请求会生成一份新草案。要按下文的规则修改已有数值应用，请先切换到“本地规则”。程序化编辑可使用 [CLI](create-cli.md) 或 SDK。房间中的「新工具」可以在原应用上增加经核验的读数。

输入以下任意一条，然后改掉名称、条件或数字。数字和单位属于你的输入。省略关键条件可能需要澄清。

- 做一个陶器选购台。青瓷 129、白釉 95、雾蓝 178 元。用陶瓶排成一排，点选合计，总价不能超过250元。
- 做一个春季植树计分台。云栖 18、白露 24、石涧 12 棵。用树林表示，网格排列，显示平均值，保留最近三次记录。
- 做一个图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。
- 纸箱和木箱各可选0到10个，纸箱每个装4件，成本3元，木箱每个装7件，成本6元。至少装23件，求最低成本。

四条明确指令均可使用本地规则。选择本机模型时，框架核对物件、原始读数和约束。模型给出的单位或引用互相矛盾时，可以选择单独用本地规则预演。两种来源分别记录。点“试用最优解”先看候选，再采用或取消。修改数量时检查每条约束。点左上角的读数，能看公式、单位、当前结果和应用声明。

在初始应用里可以继续输入以下变更。

- 把南园改成46，换成树林，显示平均值。
- 测量北岸和南园的中心距离，小于2.3米标红。
- 测量北岸和云港的直角距离，低于1.5米拒绝移动。
- 新增指标：用北岸的两倍加上南园的数值，其余项不参与计算，结果单位不变。假定线性。验算：0,0,0,0→0；1,0,0,0→2；0,1,0,0→1；0,0,1,0→0；0,0,0,1→0；2,3,4,5→7

最后一条把验算段留在页面里。只有写明线性假设，才可在候选失配时求解仿射系数，且保留至少一个没有用于拟合的输入。没有本机模型时可把正文替换成“新增指标：公式 2*a+b。”并保留验算段。详见 [多变量算例](formula-examples.md)。

## 让需求改变交互

生成记录保留不同来源和核对结果。以下是几组支持的表达，名称、数值、单位与摆法可以变化。初次提出新需求时先写应用名，列出物件，再单独说明计算和动作。尽量用标点将条件分开。

- **无价格的选择计数**　“做一个收藏台，放海螺、扇贝、蛤蜊三个物件，初始都不选，点选后显示选中了几件。” 每件固定贡献一件，取消选中会扣除。
- **有价格的提醒**　“做一个野餐选购空间。面包15元、果汁8元、奶酪22元，每样可选一份，预算40元，实时显示总价和是否超预算，初始未选。” 试选超过预算仍显示金额。调整到预算内，再输入“总价不能超过40元”，预览采用后会拒绝超支。更改上限时若现有选择不符合，旧应用保持不变。
- **多种单位**　“做一个费用台。场地费180元，每人材料费35元，人数可调，显示总费用，公式为180+35×人数；初始人数6人。” 明确列出所有字段和单位。数字能唯一对应已知字段时会成为可调输入，同值歧义须改用名称。金额、每人费率与人数分别校验，结果为 390 元。不要把混合单位直接相加。
- **流程看板**　“做一个木作流程台，分为待刻、打磨、入库。木尺和凿刀起初在待刻，油石起初在打磨；打磨最多放1件。” 可拖动或点名称后选分区。跨区容量由同一个工作区检查。
- **小型优化**　明确写出整数范围、每类的消耗与收益、所有限制和要最大化或最小化的量。网页上可从数量物件直接修改，再预览最优解。网格上限为 100,000 点。测量、经验假设和公式是否描述现实由应用作者负责。

目前没有通用自然语言到任意软件的编译器。没有实时感知或外部执行权限。物件几何取自程序化构件，给物件起名不会自动生成该商品的精确三维模型。需要具体外观可以单独到[资产装配](objects.md)试验 GLB。参见[失败题与回归](studio-validation.md)。

## 无需为新任务编写页面

解压体验包后直接使用 Node 22.14 及以上版本，或从仓库先执行 `npm ci && npm run build`。命令行读取文件，使用标准输出交付结果。下面的控制台命令会在当前目录创建你的文件。

```sh
node tools/create.mjs describe
node tools/create.mjs draft '北仓 45、南仓 12 箱，书堆排成一行，低于20的标红，显示合计' > proposal.json
node -p "JSON.stringify(require('./proposal.json').plan)" > blueprint.json
node tools/create.mjs compile blueprint.json > script.json
node tools/space.mjs check script.json
node tools/space.mjs replay script.json
node tools/pack-app.mjs blueprint.json > warehouse.html
node tools/pack-app.mjs examples/studio/packing.json > packing.html
node start.mjs --offline
```

`script.json` 是核心工作区的几何代理、业务规则和动作，开发台可加载并调试。完整应用保留外观、交互和生成的控件，可用蓝图、带 kind 的项目或存档打包。独立 HTML 包含运行时、字体、着色器、许可和所选项目数据，打开即可拖动、计算和撤销。文件不启动模型、读取用户原来的浏览器存储或请求远程内容。打开副本后如想保留新操作，在文件菜单导出 JSON，回到创作台打开。只分发应用时请检查你输入的数据。

## 公开编程接口

```js
import { authorProject, SpatialApplication, StudioSession } from './dist/composer.mjs'
const request = '创建一个盘点台。左区 8、右区 17 件。用网格排列，显示合计。'
const draft = authorProject(request)
const app = new SpatialApplication(draft.project)
console.log(app.reading) // 25
app.apply({ op: 'set', id: 'i2', fields: { amount: 30 } })
console.log(SpatialApplication.open(app.save()).reading) // 38
const studio = StudioSession.reopen(app.save())
const ticket = studio.begin()
const { approval } = studio.revise(ticket, '换成陶瓶，显示平均值')
console.log(studio.shown.reading, studio.current.reading) // 19, 38
studio.adopt(approval)
studio.undo()
```

`authorProject(text, draft?)` 接受模型返回的原始场景、分区数据或数理计划。接口不发请求。前端从同源本机服务取得数据，再调用这里的同一套编译器。编程代理也能直接交付下列三种公开项目数据。

| kind | plan 的内容 | 示例 |
| --- | --- | --- |
| scene | title、style、layout、metric、unit、items、readout、formula 以及可选 mode、countSelected、alert、summaryLimit、guard、link、memory、step、preventOverlap | [用电比较](../examples/studio/energy.json) |
| lanes | 应用名、分区名、带起始区号的物件以及可选容量 | [图书流转](../examples/studio/books.json) |
| experiment | title、labels 以及变量、常数、目标和约束组成的数理 plan。独立验算数据 examples 与外层 kind 并列 | [装箱核验](../examples/studio/packing.json) |

- 数值应用有 1 到 8 个物件，按出现顺序引用 a 至 h。所有数值属于同一类数量。amount 是可编辑量。measure 直接写读数，tally 用整数步进，pick 用 chosen 为 0 或 1 表示是否选中。未选物件的贡献按零计，预算限制独立计算已选总和。直接写公式时可用四则、abs、min、max、floor、ceil、round、hypot。读数保留输入量纲。五类可组合外观及其精度见 [微缩几何](miniatures.md)。
- link 用 from、to 两个物件名绑定中心。metric 选 straight 或 grid。alert 标记，block 拒绝提交，二者均用 op 和以厘米计量的 value。距离是场景模型的距离，未标定到真实建筑。拖动时反馈可见模型的临时位置，松手后以工作区提交结果为准。
- [分区应用](lanes.md)支持 2 到 4 区、1 到 6 件物品。可提交 `{op:'lane',id:'i1',lane:2}`，区号从零起。通过物件中心的真实坐标计算所属区。分区上限和不重叠约束对直接拖放与按钮共同生效。
- [数理计划](experiment-plan.md)支持 1 到 3 个变量、有限网格、命名常数和有量纲的非线性表达式。输入中文请求时，目前只自动解释[一类可核验的线性优化问题](experiment-intent.md)。编程代理可提供其他问题的显式公式与算例。用 `app.apply({op:'best'})` 采用已复核的网格最优候选。调整第一个决策变量使用 `{op:'set',id:'i1',fields:{a:2}}`，其他依次为 i2 / b 和 i3 / c。求解器不会控制真实设备。
- 完整存档格式为 `forma.app/1`。最多重放 256 步，创作台保存 64 次可撤销变化，并受累计字符预算限制。打开存档会重建模型和读数。界面中的预演、撤销或版本切换会作废过期回执。更改定义以后，新应用重新建立本地记忆，旧应用仍能通过撤销找回。
- 供开发者扩展的底层 [空间 SDK](spatial-sdk.md) 允许定义测量、字段、关系、装配、承托、购物篮与场景行为。另见 [原子批次](behavior-batches.md)、[命令行](create-cli.md) 与 [三维资产装配](objects.md)。新 IO、外部身份、尚未注册的执行动作、任意精度仿真和无界代码需要单独开发。

## 给模型结果配上可操作的仪表

[混水实验台](../examples/studio/mixing.json) 是一次独立试用以后扩充的声明。把这份 JSON 通过文件菜单导入，或从示例里直接打开。点热水或冷水可调输入量，拖动液面则直接试算。指针释放只提交一次，按 Esc 取消。第三个仪表以温度为尺度，只读并随输入变化。三维造型是仪表，未计算流体表面与容器动力学。

任意 experiment 项目都能把以下内容写入与 kind 同层的 instruments。没有这一层时仍会根据变量范围生成默认的交互界面。

- controls 用决策变量名作键，指定 style 和可选 RGB 整数 color。除了五类微缩物件，也可用 [gauge](level-gauge.md)。决策变量的 min、max、step 直接决定拖动范围及吸附间隔。
- outputs 是最多四个只读物件。各自声明 name、formula、unit、min、max、style 与可选 color。公式使用此计划的具名常数和变量，量纲必须一致。显示超量程时指针停在量程边缘，仍保留真实数值和警示。这些物件不影响目标函数或可行域。
- objectiveLabel 命名当前目标，editable 按输入名声明可调整的 min 与 max。切换参数会重新枚举网格，旧输入下的算例不会被当作新证据。独立给定的[改变初温版本](../examples/studio/mixing-revised.json)保留了它自己的验算样本。

在 `dist/composer.mjs` 中可使用 `reviseInput(project,key,value)` 构造新提案。运行时的 `app.outputs` 给出全部派生值。给 `packageApplication(app.save(), runtimeHtml)` 传入 SDK 自带的 `dist/forma-runtime.html`，返回可离线打开的应用 HTML。只使用随包提供或自己构建的运行时。


## 开发者复验

[版画活动题目](../examples/studio-trial/print-task.txt)由独立出题者提供。两份声明 [5 分](../examples/studio/print-5.json)和 [7 分](../examples/studio/print-7.json)分别有自己的样本。支持多个派生仪表。若仪表公式与约束一侧的表达式逐字相同（忽略空白），标签直接显示该项是否满足，次序可以不同。未关联的表达式不会推断一个限制。其余条件都可在“计算依据”中核对。输入标签中的量词只用于显示，模型内部仍按声明的单位验算。

```sh
node tools/pack-app.mjs examples/studio/print-5.json > print.html
node tools/pack-app.mjs examples/studio/mixing.json > mix.html
```

点击纸张与工时读数可查看推导。调整数量至小幅 15 份、双层 0 份时，时间够用，纸张不够。把两项数量改为 0 和 15，纸张够用，时间不够。采用候选后把双层每份积分调到 7，观察下一次最优组合是否改变。更改输入会清除旧样本，重新求解只验证当前网格与约束；若要核对新的独立样本，请打开对应版本的声明。
