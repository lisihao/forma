# 从桌面到窗边，同一个茶杯

打开 [共建家](../../habitat.html#co-built-home)，点击底部的「实体与查询」。选「移动」能找到茶杯和书本。把茶杯移到窗边矮柜，再用「杯子」或 `mug` 搜索。切换「书桌上」和「窗边矮柜上」，前者应返回 0 件，后者应返回同一个 `desk_cup`。

| 在书桌上查询 | 移动后按位置重查 |
| --- | --- |
| [![按能力筛出可移动的书本和茶杯](world-query/movable.webp)](world-query/movable.webp) | [![窗边矮柜上的茶杯及其原始实例 ID](world-query/shelf.webp)](world-query/shelf.webp) |

试试把茶杯「用作桌灯遥控器」。留在矮柜旁时，手够不到书桌上的灯，茶杯却在手边。点击「遥控桌灯」会改动桌灯的开关。撤销一次恢复灯光，再撤销一次解除遥控绑定。重做依次恢复。绑定或移动都不会增加模型、网格或 World IR 的物件条目。

| 给原物件附加能力 | 走近桌灯后直接操作 |
| --- | --- |
| [![遥控桌灯后，杯子依然在矮柜上](world-query/remote.webp)](world-query/remote.webp) | [![桌灯亮起，面板显示当前状态和距离](world-query/lamp-on.webp)](world-query/lamp-on.webp) |

## 场景事实与资产定义

在 [书房注册表](../../src/world-query/home-registry.ts) 里，`id` 指向现场实例，`instanceOf` 指向带版本的资产定义。内置摆设的 `asset://co-built-home/…@1` 是这个插件本地定义的标识，未在公共 Asset Hub 上架。已安装的窗边挂件使用实际奖励的仓库 URI。内核只操作已在场的实例，不在查询或失败时自动下载、生成或复制物件。

| 实例 | 可观察行为 |
| --- | --- |
| `desk_book`、`desk_cup` | 可在 `study_desk` 和 `window_shelf` 间移动，能绑定 `lamp_remote`。书本还可翻开、合上。 |
| `desk_lamp` | 开关改变台灯点光源、灯罩和灯泡。房间时段控制点亮时的亮度。 |
| `reading_chair` | 走近后坐下，第一人称机位与可达原点随坐姿改变。起身后解除占用。 |
| `turntable_player` | 可从抽屉或直接点击唱机操作。距离过远时只定位，走近后点击才切换唱臂和指示灯。没有接入音源或持续转动的动画。 |
| `home_console`、`window_hook` | 可检查卡带数与挂钩占用。原有游戏、获奖、挂灯审批和夜间规则仍走各自入口。 |
| `corner_plant` | 可定位、检查米制位置和附近物件。 |
| `window_keepsake` | 安装后才出现，按 `hangingAt → window_hook` 查到，并回读实际发光状态。 |

空间主键是实例 ID。三维位置以米计，表示交互锚点。尺寸按宽、高、深给出，是交互用的近似范围。书本代表原有的两本叠书及纸笔，茶杯包含杯垫与小匙。矮柜的花瓶旁只保留一个空位。移动会先检查拿取距离，再按书房声明的落脚点检查放置距离，一次提交位置、`on`、双向 `near` 和人物站位。走近与搬运切换预设站位，未做连续寻路、避障或刚体模拟。坐下改变用户视角，不会驱动伴侣骨骼。

## 给下一步规划器的接口

[查询](../../src/world-query/query.ts) 接受严格校验的快照和筛选条件。结果是脱离原对象的事实副本，每行只含 `id`、`instanceOf`、`kind`、`labels`、`position`、`relations`、`state` 和 `capabilities`。参数约束从注册表的 `get(action)?.params` 获取。场景源码、角色外观、镜头、LOD、渲染时钟和插件函数均不进入切片。

```ts
import { queryWorld, verifyAction } from '../../src/world-query'
import { readHabitat } from '../../src/composer/habitat'
import { roomRegistry, runHomeAction, applyHomePatch } from '../../src/habitat/home-runtime'

// session 为已经打开的共建家 StudioSession。先读现场，执行后再读当前版本。
const registry = roomRegistry(readHabitat(session.current))
const cups = queryWorld(registry.snapshot(), {
  alias: 'mug',
  capability: 'move_to_surface',
  relation: { kind: 'on', targetId: 'study_desk' },
  limit: 2,
})
const request = {
  target: { alias: 'mug' },
  action: 'move_to_surface',
  params: { surfaceId: 'window_shelf' },
}
if (cups.length === 1 && verifyAction(registry, request).status === 'ok') {
  const result = runHomeAction(session, request)
  if (result.status === 'ok') {
    const found = queryWorld(roomRegistry(readHabitat(session.current)).snapshot(), {
      id: result.entity.id,
      relation: { kind: 'on', targetId: 'window_shelf' },
    })
    if (found.length !== 1) throw Error('移动后未找到唯一的原实例')
    const redo = applyHomePatch(session, result.inverse)
    applyHomePatch(session, redo)
  }
}
```

- `id`、`kind`、`capability` 精确匹配。`alias` 对中英文别名做 NFKC 归一化和大小写无关的等值匹配。`text` 还在名称、ID、种类、标签和能力中做子串搜索。
- 条件之间取交集。`tags` 要求全部命中，`state` 匹配给定的键值，`relation` 可按关系种类、目标或两者查询。
- `near: { id, radius }` 排除锚点本身，`near: { position, radius }` 以坐标为球心。两者按三维距离升序，同距按 ID 排序。书房的显式 `near` 边采用 0.75 米阈值。查询半径可单独指定。
- `limit` 默认 8，范围 1–32。动作选择器不接受 `limit`，不能通过截断把歧义变成唯一命中。

[执行器](../../src/world-query/executor.ts) 在独立副本上校验目标、参数、可达距离、状态前提与全部效果。一行出错，整次不发布。验证只给出计划，执行回读目标与改动项。

| 返回值 | 调用方可采取的下一步 |
| --- | --- |
| `ok` | 使用回读的 `entity`、`changed` 和逆补丁 `inverse`。只读检查不会产生历史记录。 |
| `ambiguous` | 让用户从候选 ID 中选择，最多返回 8 个。 |
| `not_found` | 检查现场条件和目标表面。资产检索和造物留给后续规划层。 |
| `unreachable` | 先检查当前站位与以米计的 `reach`，必要时走近。 |
| `missing_capability` | 查询现有能力或由受信插件补充绑定。 |
| `precondition_failed` | 修正参数或解除占用等前置条件，再基于最新快照验证。 |

独立内核使用 `executeAction(registry, request)` 和 `registry.applyPatch(inverse)`。书房把可变事实与逻辑修订号保存在 `home_console.config.entities`，旧存档缺省时使用原始摆设。程序调用 `applyHomePatch` 会校验当前修订并返回反向补丁。界面复用 Workspace 的撤销与重做历史，绑定、移动或开关各占一步。离线分享只携带当前的公开结果，历史、私有收藏、模型设置和个人形象不随文件转移。

## 扩展能力

受信任的 S0 插件可用 `host.affordances.register({ id, title, world, install })` 声明作用域。每次从当前世界建立注册表时，启用的匹配插件可直接附加类型化动作。以下片段放在插件的 `register(host)` 中，`z` 从 `zod` 导入。

```ts
host.affordances.register({
  id: 'reading-tools',
  title: '阅读工具',
  world: 'co-built-home',
  install(registry) {
    registry.attachAffordance('desk_book', {
      id: 'set_open',
      title: '指定翻开状态',
      params: z.strictObject({ open: z.boolean() }),
      reach: true,
      effect: ({ target }, { open }) => ({
        changes: [{ id: target.id, state: { ...target.state, open } }],
      }),
    })
  },
})
```

也可以先 `registry.register(affordance)`，再用 `registry.attachAffordance(entityId, affordance.id)` 绑定多个实例。动作实现是随程序交付的同步代码。JSON 无法安装代码。书房持久化只接受已声明的状态和绑定，扩展新的持久字段需同步扩展编解码与投影。抽屉提供无参数动作和表面选择，任意参数表单与自然语言意图规划留给后续阶段。

## Chrome 实测与复现

2026-12-29 在 macOS arm64、Apple M4、Chrome 159.0.8154.113（ANGLE Metal）和 Node 24.13.0 上验证代码提交 `be1e86a`。桌面视口为 1440 × 900，窄屏为 Chrome 390 × 844 触控模拟。没有进行 iOS 或 Android 真机测试。

[![打开抽屉选中原来的茶杯，查看十件物品、位置和可执行动作](world-query/entities.webp)](world-query/entities.webp)

- **同一实例**。茶杯锚点从 `[3.66, 0.82, 2.63]` 移到 `[5.93, 0.89, 0.55]` 米。查询原表面得到 0 件，查询新表面得到 1 件。Three.js 场景观察器确认茶杯组、叠书组、合批唱机和两批叶片的 UUID 在交互前后一致。全景的场景绘制调用前后均为 131。
- **紧凑切片**。给茶杯绑定遥控后，同一修订下单杯查询的紧凑 JSON 为 **338 B**，公开 World IR 为 **1,590 B**。以 UTF-8 字节计。这里没有调用语言模型，不能据此推出实际 Token 成本或规划时延。
- **断网接力**。浏览器从静态站点下载 `World-Query.html`（18,592,193 B）。在断网触控上下文中，粘贴以制表符分隔的 `Tea` 和 `cup` 只查到原来的茶杯。用杯子关灯、把杯子搬回桌面、撤销并重做，再移书到矮柜、绑定遥控并翻开书。重新导出 `World-Query-Remix.html`（18,591,812 B），另一个断网桌面上下文确认书本仍在矮柜上且翻开，随后用书重新点灯。两次 `file://` 各为 **0 HTTP、0 模型调用、0 输入和输出 Token、0 报错**。首次静态站点加载及操作计 126 个同源 HTTP 请求。这次静态站点运行在本机。
- **共建流程的挂件**。另用 [共建家回归](../../tools/co-built-home-check.mjs) 实际赢取并挂好拾星灯的离线文件，切换夜晚、白天、夜晚。`window_keepsake` 的 `glowing` 与场景挂件的 `lit` 同步得到 `true → false → true`，三个时段都只查到一个挂件，且 `hangingAt` 指向 `window_hook`。同一文件还验证了鼠标点选唱片机及撤销。该次补充记录保存在本地 `integration.json`。
- **按需渲染**。矮柜旁、唱机启动、关闭抽屉、断网接收端、二次导出重开共 5 个静止窗口，每个 1,101.7–1,102.4 ms。每个窗口都测到 **0 次 requestAnimationFrame 请求、0 次 GL 绘制、0 个新增渲染帧**。采样期间无截图或 DOM 轮询。
- **表现独立**。[矩阵测试](../../tests/home-world-query.test.ts) 对 `anime-code`、`vrm`、`turntable`、`splat-gnm` 与 `anime`、`cinema`、`glamour` 的 12 种组合比较动作、拒绝、回读、逆补丁和最终快照。该矩阵检查业务结果，未对 12 种组合逐一做像素对比。[内核测试](../../tests/world-query.test.ts) 还覆盖渲染字段拒绝、歧义、非法参数、过期补丁和多对象原子回滚。

| 唱片机仍为一个网格 | 断网接收端把书放到矮柜并翻开 |
| --- | --- |
| [![唱臂落在唱片上，指示灯亮起](world-query/player.webp)](world-query/player.webp) | [![触控模拟下的书本显示新位置和遥控能力](world-query/offline-book.webp)](world-query/offline-book.webp) |

### 资源生命周期

[视觉投影](../../plugins/world-co-built-home/entity-sync.ts) 给原有节点设置枢轴，移动接触阴影，在合批缓冲内仅更新唱臂和指示灯所在的顶点范围。灯光沿用原房间的时段采样。没有新增动画循环。计数来自 WebGL2 的创建和删除调用，不代表显存字节数。

同场景比较前先用原有时段按钮触发一次阴影更新，VertexArray 从 253 到 312。首次坐下时能看到右墙画，首次提交该平面后，Texture、Buffer、VertexArray、Program 分别再增加 1、4、1、1。撤销坐下和走近后记录书房预热基线。另以进入书房前的个人书房作为卸载对照。两组比较的 10 类句柄均回到各自基线。

| WebGL 句柄 | 书房预热 | 交互后关闭抽屉 | 个人书房对照 | 卸载共建家后 |
| --- | ---: | ---: | ---: | ---: |
| Texture | 28 | 28 | 29 | 29 |
| Buffer | 517 | 517 | 106 | 106 |
| Framebuffer | 44 | 44 | 44 | 44 |
| Renderbuffer | 2 | 2 | 2 | 2 |
| VertexArray | 313 | 313 | 36 | 36 |
| Program | 33 | 33 | 24 | 24 |
| Shader | 0 | 0 | 0 | 0 |
| Sampler | 0 | 0 | 0 | 0 |
| Query | 0 | 0 | 0 | 0 |
| TransformFeedback | 0 | 0 | 0 | 0 |

### 在本地重放

使用项目锁定的依赖和已安装的 Google Chrome。先构建，再运行[浏览器验收脚本](../../tools/world-query-check.mjs)。默认写入 `test-results/world-query/`。`--deliver` 还需要 `cwebp`，会将 15 张原始 PNG、2 份下载的 HTML 和 `verified.json` 留在 Git 忽略的 `deliverables/Habitat-Q4E1-WorldQuery/`，仅将本文引用的 7 张 WebP 写入文档目录。

```sh
npm ci
npm run build
node --import tsx --test tests/affordance-port.test.ts tests/world-query.test.ts tests/home-world-query.test.ts
node tools/world-query-check.mjs --deliver
```

脚本在实际点击后检查查询结果、灯光、合批几何、文件内的公开配置与离线回放。断网时的网络请求、模型用量、页面错误、静止绘制或句柄漂移都会令检查失败。CI 使用 Chrome SwiftShader 检查同样的行为，具体资源计数以本机记录为准。

独立的[静态站点检查](../../tools/pages-check.mjs)还会点选 VRM 人物。SwiftShader 可能一帧跨过整次眨眼，因此 `--ci` 仅在这项表情检查中把每帧动画步长限制为最多 100 ms，逐帧读取眨眼、嘴部和呼吸变化。随后恢复原始帧时钟，再测资源回收与静止绘制。上述书房专项实测采用原始时钟。
