# 一句话建世界 · 潮汐咖啡馆

> 建一间深夜海边咖啡馆，用电影镜头拍下黄铜手冲壶、预算航标灯和专注表盘。原料支出达到 800 元就点亮灯罩，灵感卡积到两张时让壶升起倾斜。

![深夜暖灯工坊，黄铜手冲壶倾斜悬起，航标灯和专注表盘同屏](world-ir/night.webp)

按[装配手册](../agent-setup.md)准备 Sculta 0.5.1，运行 `npm run dev`，打开本机 `/habitat.html#world`。有模型时选择[提供方](../ai-providers.md)，点「海边咖啡馆」填入上面的意图，再点「生成并编译」。没有模型也能点「直接编译示例」，本机从[同一份可编辑蓝图](../../examples/habitat/midnight-cafe.world.json)生成几何，消耗 0 Token。

点「进入这座世界」。先点壶、灯和表盘中心，分别试试旋转、升降和切换时长。再点秤上的烟熏海盐，原料支出从 860 元降到 700 元，灯罩熄灭，天平回正，林岚换一句话。点一本灵感卡，手冲壶落回桌面。

## 改一句话，或改一行 JSON

![创世面板显示回环来源、两件 Sculta 水密编译结果、S0 表盘和可编辑 World IR](world-ir/blueprint.webp)

重新打开「改造世界」。可以追问「只把灯罩改成薄荷色」，也可把 `world.skin` 改成 `jiangnan-study`，把航标的 `rule.color` 改为 `mint`。点「重编译世界」再进入。已核验的几何按源码复用，重新核对部件材质和规则。一次撤销回到本次修改前的世界，重做恢复修改。带蓝图的单文件支持[断网改造和再次分享](q2-remix.md)。调用模型或编译全新几何需要本机服务。

![改成江南书房，铜色壶身落回桌面，薄荷色灯罩亮起，表盘保留 45 分钟](world-ir/recompiled.webp)

## 开发入口

- [IR 定义](../../src/world-ir/ir.ts)使用严格 Zod 对象。`world` 选择已注册的世界、角色与镜头，`modern-atelier` 和 `linlan` 映射到宿主的 `modern-studio` 和 `lin`。`domain` 可用人民币账本，或用 `measure` 定义工时、库存等单位和参照值。账目与任务合计最多 16 项。
- `laws` 与造物规则用 `metric`、`op`、`threshold` 和 `when` 表示单一比较。宿主[表达式编译器](../../src/engine/expression.ts)在阈值、相邻值和有效边界验算。通过表示公式和声明一致，仍需核对模型是否读懂原话。
- `objects` 至少 1 件，普通物件最多 4 件，加入 `ecs.container` 容器后总数最多 8 件。可选的 `ecs` 字段启用[跨物件传递](ecs-world.md)。[编译分派](../../src/world-ir/compiler.ts)把 `widget` 交给 S0 配置校验，把 `sculta` 交给原生严格编译、GLB 复核和 Matsynth 逐部件绑定。`asset` 通过[活体资产库](asset-hub.md)解析版本化 URI，复用预制几何与行为。三种物件共用 HabitatSpec、Workspace 和离线播放器。
- 本机 Vite 和 `tools/serve.mjs` 均提供 `GET /api/forma/world/providers`。向 `POST /api/forma/world/generate` 提交 `{provider, settings?, prompt, current?}`，追问时 `current` 为完整 IR。收到可修复的几何或绑定错误时只向模型补问该件的源码和材质，最多一次。向 `POST /api/forma/world/compile` 直接提交 IR 全文，不请求 AI。两条路径返回 `{ir, spec, assets, receipt}`，确认前不改当前空间。

```sh
npm run build
npm run world -- compile examples/habitat/midnight-cafe.world.json --out cafe.json
node tools/habitat.mjs pack cafe.json > cafe.html
```

## 这次验收测到了什么

2026-12-27，Apple M4，Chrome 159。运行 [`node tools/world-check.mjs`](../../tools/world-check.mjs) 需已构建的项目、本机 Sculta、Chrome 和 `cwebp`。**OpenAI 兼容回环端点用脚本模拟强模型返回完整蓝图，仅一次请求，没有真实模型推理或 Token 账单。** 在临时 HOME 读取 `~/.forma/models.json`，核对了四个预设、Codex CLI 探测及测试密钥隔离。未实调云端模型、Codex 登录会话或本地大模型。

| 本机真实 Sculta 0.5.1 | 水密部件 | 三角面 | 原生 eval | 浏览器绑定 |
| --- | ---: | ---: | ---: | --- |
| 黄铜手冲壶 | 11 | 2,312 | 8.18 ms | 11/11，拉丝金属和橡木 |
| 预算航标灯 | 18 | 4,172 | 18.07 ms | 18/18，仅 `lens` 发光 |

该次服务端生成与编译合计 233.41 ms，手改直编 45.02 ms，复用两件几何。以上是单次回环观测，不代表真实模型延迟。电影镜头自动曝光锁定，三件物体实际点击生效。手改版加载 2048 像素 Cycles 光照贴图，撤销、重做及断网重开均比对完整工作区与应用快照。

本机 `deliverables/Habitat-World-IR/` 中的 `Tide-Cafe.html` 是浏览器重做后导出的江南版（10,652,466 字节）。之后把原生耗时从便携几何移至编译回执，两次冷编译得到逐字节一致的应用声明。用该版本直编并打包了夜景版 `Midnight-Cafe.html`（10,652,423 字节）。两份均断网打开，0 HTTP、0 页面或控制台错误，均未入 Git。
