# 让林岚收书，也能随时叫她停下

打开[共建家](../../habitat.html#co-built-home)，在「实体与查询」里选书本，翻开它。如果距离太远，先点「走近」。回到全景，点一次「自主整理」。林岚会说明她为什么选这件事，先看向书，再抬手指向它。此时点「暂停 / 接管」，书会保持打开。

[![林岚指向摊开的书，底栏显示准备收书和暂停按钮](companion-living/book-gesture.webp)](companion-living/book-gesture.webp)

## 暂停后去渡口

1. 也可以在「房间指令」中输入「等一下」或「先别收」并回车。即使选了模型服务，这两句也在本地处理。暂停会清空当前目标和占用，只留下这次待办。
2. 趁暂停把书移到窗边矮柜。打开《星灯渡口》，点「请林岚指路出发」。林岚用光束标出落星的方向，由你操舟。点「交还给我」关闭引导，需要时可以再请她指路。
3. 离开渡口，控制权回到你手里。林岚重新查到书的位置，等你点「继续整理」才会去窗边合书。撤销一次，书在矮柜上重新翻开。重做一次，书再合上。
4. 再试一次，这次暂停后自己合上书。回家时林岚会说「书已经合上了，不用再收」，不会重新打开书，也不会改做其他事。

| 指路时仍由玩家操舟 | 回家后发现书已挪到窗边 |
| --- | --- |
| [![光束指向中间航道，底部可以交还操作](companion-living/ferry-guide.webp)](companion-living/ferry-guide.webp) | [![原书在窗边，待办保持暂停，等待继续整理](companion-living/live-return.webp)](companion-living/live-return.webp) |

每次「自主整理」只处理一件事。书还摊着就先合书。书已合上时，林岚会检查茶杯和矮柜，把桌上的茶杯移到空位。杯子已经收好就跳过，矮柜满了就停下。暂停后如果你自己移好了杯子，「继续整理」也会跳过这一步。单次启动让你可以安心读书，重开、撤销和重做都不会自动启动整理。

## 教她夜间开书才点灯

先在「实体与查询」里关掉桌灯。回到「房间指令」，选择本地离线解析器，输入「以后晚上我翻开书，就用这只杯子把灯点亮」。预览会区分保存时添加的能力和以后执行的动作。点「存为事件规则」，灯应保持关闭。

[![茶杯特写和预览，保存时添加遥控能力，夜晚翻书时才走近茶杯、打开桌灯](companion-living/night-plan.webp)](companion-living/night-plan.webp)

| 你的操作 | 应当看到的结果 |
| --- | --- |
| 白天或暮色翻开书 | 只有书发生变化。规则执行 0 次，增加 0 条额外历史。撤销一次就能回到开书前。 |
| 书合着或已经打开时，从白天切到夜晚 | 桌灯保持关闭。切换时段不会产生开书事件。 |
| 夜里由伴侣开书（如伴侣执行的事件规则） | 用「我翻开书」创建的规则（`trigger.actor: "userAvatar"`）不会误触发；省略「我」时保留泛匹配（省略 `actor`）。 |
| 夜里合书再翻开 | 原杯控制桌灯亮起一次。一次撤销同时恢复书和灯，重做不再派发事件。 |
| 夜间手动关灯，切换影调和本机装扮，把杯子移到窗边，再刷新或离线重开 | 灯仍然关闭。林岚不会补做上一次的点灯动作。 |
| 杯子留在窗边，自己回到书桌，夜里再次合书再翻开 | 林岚走近窗边的原杯，点亮桌灯。你的站位留在书桌前。「技能与规则」显示这次找到了哪只杯子。 |

[![离线改作重开后再次夜读，书在桌面打开，原杯在画面右侧的矮柜上](companion-living/night-reading.webp)](companion-living/night-reading.webp)

## 执行和存档

[技能声明](../../src/world-skills/schema.ts)继续使用 `skills.version = 1`。下面是验收文件里的规则，整个技能库压紧后为 374 B。`trigger.actor`（谁触发事件）与 `executor`（由谁执行后续动作）分开记录和校验：写明「我」/「伴侣」（`林岚`/`她`）时分别绑定 `userAvatar` / `aiCompanion`，省略主语或读取旧声明时省略 `actor` 并保留泛匹配；省略 `timeGuard` 和 `executor` 的旧声明仍按原来的用户站位执行。旧的「天黑时用茶杯把桌灯关掉」也仍然是进入夜晚的事件。手动保存时可以同时选择「执行条件」和「执行时间」，两项都满足才执行。

```json
{
  "version": 1,
  "items": [
    {
      "id": "skill_13",
      "enabled": true,
      "trigger": {
        "type": "entity_state_changed",
        "target": "desk_book",
        "field": "open",
        "to": true,
        "actor": "userAvatar"
      },
      "timeGuard": "night",
      "guards": [],
      "executor": "aiCompanion",
      "steps": [
        { "op": "act", "target": "desk_cup", "action": "approach", "params": {} },
        { "op": "act", "target": "desk_cup", "action": "lamp_remote", "params": { "on": true } }
      ]
    }
  ]
}
```

- [事件执行器](../../src/world-skills/execution.ts)比较提交前后的真实状态，再核对事件发起者（`userAvatar`、`aiCompanion` 或时段变更产生的 `environment`）与房间时段。自主整理提交传入 `aiCompanion`，级联触发沿用上一条规则的 `executor`（省略时视为 `userAvatar`）。技能草稿逐步重查原实例。授权已撤销、目标不唯一、缺失或超距时，丢弃该技能的草稿并留下本地原因。一次操作中每条规则至多尝试一次。
- [房间行动者](../../src/habitat/home-room.ts)共用注册动作和场景实体，各自有站位和可达距离。旧房间的伴侣初始交互点为 `[3.21, 1.48, 1.46]` 米，可以用 `aiCompanion.home.origin` 指定。书房示例的用户可达 1.6 米，伴侣可达 1.5 米。伴侣的站位由同一会话内的整理和委托技能共享，不能覆盖用户的 `entities.at`。
- [整理控制器](../../src/world-companion/index.ts)通过 `queryWorld` 选目标，用 `executeAction` 走近并执行动作。目标移动后重新选站点。移杯前通过可达检查才临时占用原杯。实际物件变化与派生规则通过 `adoptRoom` 一次写入 `StudioSession`。每个活动阶段只有一次性回调，暂停、离开房间、历史变化或预览竞争会使旧回调失效。
- 动作判定采用离散站点。画面使用现有 Anime Pilot 的视线和指向姿态，未实现连续寻路、指尖抓书或物理搬杯。文字接管使用房间指令输入框，未接入语音识别。外观、LOD 和渲染帧率不参与决策。
- 公开蓝图与 HTML 保留房间、技能和已采纳的原杯授权。伴侣待办、临时占用、私人站位、收藏、装扮、模型配置和凭据不进入分享。重新挂载后会生成新的 Three.js UUID，跨文件用实例 ID `desk_cup` 识别原杯。

## 离线复验

在仓库根目录执行 `npm ci`、`npm run build`，再运行以下命令。需要本机 Chrome。

```sh
node_modules/.bin/tsx --test tests/world-companion*.test.ts tests/world-skills*.test.ts
node tools/world-companion-check.mjs
node tools/mobile-probe-check.mjs
```

[浏览器验收](../../tools/world-companion-check.mjs)把两份 HTML、公开蓝图、原始截图和 `verified.json` 写入 Git 忽略的 `deliverables/Habitat-Q4E4-CompanionLiving/`。断网打开 `Companion-Living.html`，你会看到夜晚、书已翻开、灯已关、杯子在窗边。先合书再开书，查看运行记录。接收者可以继续整理、撤销、换影调、重导出。`Companion-Remix.html` 是第二次下载的成品。

| 接收者已经合上书 | 再开书时命中窗边原杯 |
| --- | --- |
| [![触控模拟中回家后跳过已完成的整理](companion-living/mobile-skip.webp)](companion-living/mobile-skip.webp) | [![触控模拟中显示夜间开书和窗边原杯的执行回执](companion-living/mobile-trace.webp)](companion-living/mobile-trace.webp) |

### 2026-12-29 本地实测

在 Apple M4、Chrome 159.0.8154.113 和 Node 24.13.0 上测得。本机通过鼠标点击「暂停 / 接管」。CI 使用 SwiftShader，捕捉到指向手势或占用茶杯时，先核对暂停按钮可用且中心可命中，再在同一次浏览器任务中调用该按钮的 `click()`。这样可避免等待绘制期间按钮已变回「自主整理」。两条路径都使用原始计时器。下表的移动端数据来自 Chrome 触控模拟，未测实体手机。

| 检查 | 观测 |
| --- | --- |
| 三维身份 | 在同一次挂载中，茶杯从 `[3.66, 0.82, 2.63]` 移到 `[5.93, 0.89, 0.55]` 米。移动和点灯前后 UUID 相同，场景中始终只有一只原杯。 |
| 下载文件 | 首份 14,907,357 B，改作 14,906,967 B。两份均经 `tools/bundle-report.mjs` 核算，差额各 0 B。 |
| 网络与隐私 | 两个独立 `file://` 环境从打开前就断网，各 0 HTTP、0 模型调用、0 输入与输出 Token、0 页面错误。网页版先加载页面，首次打开外观和游戏另载两个脚本与一份资产目录。断网后的整理、渡口、教学和触发均为 0 HTTP。下载与重载另计。检查了蓝图编辑框、剪贴板写入参数、下载 JSON 和 HTML 内的两份存档。 |
| 空闲与释放 | 站点待机、暂停、结束，离线待机、暂停、结束，以及第二代点灯后，共 7 段连续 1.102–1.108 秒，均新增 0 rAF 请求、0 GL 绘制、0 帧。切回对照场景，10/10 类 WebGL 句柄恢复到基线。未测显存字节数。 |
| 交互 | 桌面和离线触控均在指路与用户控制间切换，按可见航道接到一颗星后提前返家。分别验证了移书后续做和已合书时跳过。 |
| 390 × 844 | 离线包待机、暂停和行动中各检查 23 个控件（含禁用项），渡口 5 个，查询 20 个，指令 11 个，技能管理 6 个。可见控件最小 44 × 44 CSS px，中心均可命中。 |
| 四场景移动探针 | 390 × 844 下，共建家 22 个、项目岛 23 个、黄金草坡 19 个、生活机械 30 个可操作目标。每个场景均为 0 个过小、0 个被遮挡。 |
| 逻辑矩阵 | [12 个组合](../../tests/world-companion-matrix.test.ts)覆盖 `anime-code`、`vrm`、`turntable`、`splat-gnm` 各搭配 `anime`、`cinema`、`glamour`，夜读、反例、接管、返回与历史结果一致。没有逐一渲染全部组合。 |
