# 用同一个空间运行时做第二个应用

需要用代理生成业务公式、进行数学建模或把数值求解绑定到三维场景时，参见[空间建模 SDK](modeling.md)。本页介绍物件、区域与交易的 SDK。

从 [发货台示例](../examples/scale.mjs) 开始。它只引入两个浏览器模块，声明桌子、茶样、样册和一个称重区域。放置、拒绝、读数、历史、镜头与拾取均由 SDK 提供。可以把整段示例拷到本地服务的 `dist/scale.mjs`，刷新 `/scale.html` 就能调整应用。

## 第一次修改

1. 在仓库根目录执行 `npm ci`、`npm run build`、`npm start`。用已构建的开发包时，在包内执行 `node start.mjs` 即可。
2. 打开 [发货台](http://127.0.0.1:5350/scale.html)，拖动杯身进入绿色区域。读数应为 380 克。再拖入样册，合计会超过 1,000 克。应用保留 380 克，候选样册显示为红色。按 Esc 放弃。
3. 将示例中 `budget: 1000` 改为 `budget: 1200`。源码开发时改 `examples/scale.mjs`，重建或用 `npm run dev`。解压体验包时直接改 `dist/scale.mjs`。刷新后再放入这两件物品，应显示 1,140 克。

## 无界面也能试算

在开发包的 `dist/` 中添加一个空页面和同目录的模块脚本，或者在 [发货台](http://127.0.0.1:5350/scale.html) 的浏览器控制台执行下列代码。这里的 `demo` 独立于当前页面，所以试算不会改动可见的发货台。

```js
const { createForma } = await import('./forma.mjs')
const { zoneCapability, zonesEntry } = await import('./zones.mjs')
const kit = createForma({ capabilities: [zoneCapability({ mass: 'gram' })] })
const spec = kit.define({
  title: '试寄',
  room: {
    width: 6, depth: 6,
    stations: [{ key: 'desk', label: '台面', at: [0, 0.8, 0], size: [3, 1] }],
  },
  items: [
    { id: 'tea', kind: 'cup', name: '茶样', surface: 'desk', x: 0.5, z: 0, fields: { mass: 380 } },
  ],
  extensions: [zonesEntry({
    unit: 'gram',
    zones: [{ key: 'scale', surface: 'desk', label: '称重区',
      rect: [-0.75, 0, 1.5, 1], value: 'mass', budget: 1000 }],
  })],
})
const demo = kit.create(spec)
const move = [['put', 'tea', 'desk', -0.5, 0, 0]]
const candidate = demo.check(move)
const read = facts => facts.find(f => f.key === 'zones.scale').value
console.log(read(demo.facts), read(candidate.facts)) // 0, 380
demo.transact(move, '放上去')
console.log(demo.revision, read(demo.facts)) // 1, 380
demo.undo()
console.log(demo.revision, read(demo.facts)) // 2, 0
```

## 应用如何接入

| 接口 | 使用约定 |
| --- | --- |
| `createForma({ capabilities, assets })` | 每个实例独立冻结能力和外观尺寸目录。开发者提供可信的 JavaScript 实现，模型只提交数据。 |
| `kit.define(spec)`、`kit.compile(raw)` | 前者校验并保留声明，后者校验并补齐世界。复制、恢复以及预演应使用相同的实例。 |
| `kit.create(spec)` | 无 DOM 的世界与事务对象。`current` 只读，`snapshot()` 可供序列化和独立修改。 |
| `kit.mount(element, spec, options)` | 选择自带交互的 Places 外壳。容器需要非零尺寸。等待 `app.ready`，卸载时调用 `app.destroy()`。 |
| `app.patch(ops)`、`app.load(spec)` | 通过宿主发起修改，统一准备资源、保存、通知和绘制。不能直接改已挂载应用内部的 `app.place` 来绕过宿主。 |
| `demo.check(ops)`、`demo.transact(ops)` | 前者只返回候选快照和读数。后者重新校验后提交一条历史。无效批次会抛错并保留原状态。 |
| `demo.configure(entry, revision)` | 在无界面模型或自有外壳中替换指定扩展的声明。过期返回 `false`。已有物件状态与其他扩展保留。 |
| `demo.peek('undo')`、`undo()`、`redo()` | 自有外壳先预读历史目标并准备资源，再核对目标和请求身份。成功移动历史会增加修订号。 |
| `defineCapability` | 定义具名、有版本的只读计算。`decode` 校验参数，`project` 生成读数，`transition` 可拒绝一批操作。主动行为走既有命令。 |

挂载后通过宿主元素上的 `forma:change` 或 `options.onChange` 接收变更。监听者可在下一条修改中使用事件携带的修订号。若在回调内再发起修改，必须使用回调参数对应的快照来解释该事件。

## 把位置和业务联系起来

`zoneCapability({ price: 'cent', mass: 'gram' })` 声明输入字段的单位。区域的 `rect` 依次为承托面坐标中的中心 x、中心 z、宽度、深度，单位为米。下界包含、上界不包含。物件中心决定归属。借出或收起的物件不计入读数。物理占地和业务归属分别判断。

- `value` 在每件参与物品上求值。以分或克为单位，每件四舍五入后求和。`limit` 限件数，`budget` 限合计。
- 可以声明至多八个具名空间事实。`count` 计算同区件数，`same` 计算同标签的其他物品数。`near` 还要求中心距离不超过 `within`，可用 `tag` 限定类别。
- 例如 `facts: { pair: { kind: 'near', within: 0.32, tag: 'metal' } }` 配合 `value: 'price * (100 - 20 * (pair > 0)) / 100'`，每件有近邻的金属物件都只打一次八折。
- 开发台可以直接试验 `mass + max(27,ceil(mass*0.06))`。原重 395 克的物品加 27 克包装，得到 422 克。`mass + 27 * size` 会把重量与无量纲计数混合，校验拒绝。
- 限制可暴露旧清单中已超额的区域。继续加重会被拒绝。取回物件时即使另一件因此失去折扣，仍允许移出。

## 可替换与暂不可替换的部分

发货台使用现成的 Places 外壳。旧物店在同一世界模型、表达式、区域能力和 CPU 后端之上，另写了面向近景的交互与陈列外壳。两者没有共用全部界面代码。注册 `assets` 只声明外观包络，不能自动为自有资产生成贴图或网格。旧物店的目录解码、布光和场景输入见 `src/catalogue` 与 `src/table`。

本机适配器只提取目录项、场地、布局或简单计价字段。程序保留结构校验、业务约束和最后一次确认。用户可以在开发台查看原始草案、修正记录、耗时及可用的 token 计数。没有模型时，示例文字和开发台仍可使用。运行时不执行模型生成的脚本。

更完整的宿主行为见 `examples/places` 下的陶坊、阅读、展廊与习惯示例。浏览器回归见 `tools/sdk-check.mjs` 和 `tools/scale-check.mjs`，协议测试见 `tests/zone-contract.test.ts`。
