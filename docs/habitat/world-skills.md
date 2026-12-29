# 天黑时，用原来的茶杯关灯

打开[共建家](../../habitat.html#co-built-home)，点「房间指令」。默认的本地解析器就能完成下面的操作。保存后可以刷新页面，也可以把房间导出成一个 HTML 交给别人。

1. 在白天输入「天黑时用茶杯把桌灯关掉」，点「预览计划」。首次使用会列出茶杯要新增的遥控能力。点「存为事件规则」，灯仍然亮着。此时撤销一次会同时移除新能力和规则。
2. 点「返回指令」，输入「用茶杯把桌灯打开」，预览并采纳。把「执行条件」选为「桌灯熄灭」，点「存为技能」。即使本次灯已经亮着，也能保存这个动作。
3. 采纳「把茶杯搬到窗边矮柜」。切到暮色，灯保持亮着。再切到夜晚，灯熄灭。打开「技能与规则」可看到上次运行找到了窗边矮柜上的茶杯。
4. 点「运行」重新开灯。撤销一次回到关灯状态，再撤销一次回到暮色和亮灯状态。重做按历史恢复，无需再次执行规则。

| 保存前核对将要添加的能力 | 采纳多步指令后，还可以选择翻书时触发 |
| --- | --- |
| [![预览入夜规则，桌灯仍亮着](world-skills/rule-preview.webp)](world-skills/rule-preview.webp) | [![保存走近茶杯再开灯的指令，选择桌灯熄灭且书本翻开时执行](world-skills/save-actions.webp)](world-skills/save-actions.webp) |

## 换个位置再试

房间根据物件当前所在的表面确定「走近」的落脚点。只保存「用茶杯打开桌灯」时，人如果站在休闲椅旁，仍然能找到窗边的茶杯，但够不到它。可以先在「实体与查询」里选茶杯并走近，或采纳「走近茶杯，然后用茶杯把桌灯打开」并将两步一起保存。

| 找到原杯，距离 5.31 米，拒绝执行 | 走近后用同一只杯子开灯 |
| --- | --- |
| [![超出触达距离时提示未执行，灯保持熄灭](world-skills/refusal.webp)](world-skills/refusal.webp) | [![运行记录显示在窗边矮柜找到了茶杯，桌灯已亮](world-skills/manual-skill.webp)](world-skills/manual-skill.webp) |

在「技能与规则」中可以停用、启用、删除和撤销。时段规则旁的「切到夜晚」会真的改变房间时段，其他匹配的规则也会收到这个变化。实体规则可用「当书本翻开时，关掉桌灯」创建，再从「实体与查询」或普通指令翻开书本。手动运行只适用于手动技能。

## 声明与执行边界

[书房配置](../../plugins/world-co-built-home/config.ts) 在 `home_console.config` 中增加可选的 `skills` 字段。旧的 `forma.world.v1` 和 `forma.habitat/1` 存档可以原样打开。下面是验收房间的 `skills` 字段，压紧后的 UTF-8 JSON 为 408 B。遥控能力的授权已保存在同一配置原有的 `entities.remotes` 中。

```json
{
  "version": 1,
  "items": [
    {
      "id": "skill_15",
      "enabled": true,
      "trigger": { "type": "time_changed", "to": "night" },
      "guards": [],
      "steps": [
        { "op": "act", "target": "desk_cup", "action": "lamp_remote", "params": { "on": false } }
      ]
    },
    {
      "id": "skill_16",
      "enabled": true,
      "trigger": { "type": "skill_invoke" },
      "guards": [{ "id": "desk_lamp", "state": { "on": false } }],
      "steps": [
        { "op": "act", "target": "desk_cup", "action": "lamp_remote", "params": { "on": true } }
      ]
    }
  ]
}
```

- [编译器](../../src/world-skills/schema.ts) 复用 [Q4E-2 计划](world-planner.md)。版本 1 最多保存 16 条，每条有 1–12 个查询或动作、最多 4 个条件。参数只接受布尔值、有限数值和标识符形式的字符串。装配、创作、澄清和运行时授权不进入步骤。技能名称从已注册动作和物件生成，原始提示词、模型设置与执行记录不写入声明。
- **保存时**校验目标、注册能力和参数。自然语言条件只解析时间或物件状态前缀，后面的动作交给同一个规划器。首次挂载须出现在预览里。可以在书已经翻开时保存「当书本合上时，翻开书本」，到合上那一刻才检查动作能否执行。
- **触发时**从当前 Workspace 重建[房间注册表](../../src/habitat/home-room.ts)。每个条件都必须唯一匹配。每步用 [Q4E-1](world-query.md) 重新查询前一步的结果，检查当前授权、距离、参数和动作前提。除稳定实例 ID 外，还能按 `kind`、`capability`、`state`、`relation` 或相对另一实例的 `near` 选择。没有匹配或匹配多件都会拒绝。物件的坐标只用于现场判断和回读。
- **发生变化时**，`time_changed` 比较房间的 `day`、`dusk`、`night`，`entity_state_changed` 比较同一实例的同一字段，例如 `{"type":"entity_state_changed","target":"desk_book","field":"open","to":true}`。两者都可加 `from`。同值重设、载入、渲染、撤销、重做都不发事件。原有窗边纪念物继续由 `window-night` 环境规则控制。
- [执行器](../../src/world-skills/execution.ts) 按声明顺序处理同一变化匹配的规则，后续变化排到队尾。每次外部操作中每个 ID 最多尝试一次。单条规则的后续步骤失败会丢弃整条规则的草稿，包括站位。用户改动的时段、翻书等操作仍然有效，和成功的连带效果一起形成一次 [StudioSession](../../src/composer/studio.ts) 历史。手动执行失败或没有变化时不增加历史。最近一批回执只保留在本会话。
- **扩展**可以像[外部 S0 示例](../../tests/world-skills-extensions.test.ts)一样注册动词、参数、可挂载目标和同步效果。禁用插件后，存档保留声明，执行返回 `missing_capability`。启用后可再次使用。效果必须能通过现有书房状态编解码往返。分享文件不会携带外部插件代码，接收端需要有相应实现。

### 接入已有房间

从 [`src/world-skills`](../../src/world-skills/index.ts) 导入以下函数。对普通指令，`accepted` 是用户确认后 `planIntent` 预览的 `accept()` 回执。带时间或实体条件的预览已把规则编入待采纳的草稿，确认一次即可。

| 调用 | 作用 |
| --- | --- |
| `saveSkill(session, { steps: accepted.steps })` | 把本次采纳的动作存为手动技能，返回含 `id` 的声明。 |
| `saveSkill(session, plan, { trigger, guards })` | 用同一组动作建立条件规则。传入选择器时保留相对条件，运行时必须唯一匹配。 |
| `invokeSkill(session, id)` | 运行手动技能，返回命中的实例、所在表面、变更 ID 或拒绝原因。 |
| `toggleSkill(session, id)`、`deleteSkill(session, id)` | 切换启用状态或删除声明。每次修改都能独立撤销。 |
| `skillActivity(session)` | 读取本会话的尝试次数和最近一批回执。查看回执本身不会触发动作。 |

## 离线接力与验收

点击「导出」下载 HTML。在断网的浏览器中打开，切到夜晚、撤销、重做并运行技能。再把茶杯搬回书桌，运行技能并重新导出。另一个独立窗口打开第二份文件，入夜规则会找到书桌上的杯子。分享使用公开角色，保留可编辑的动作与能力绑定，剔除私人装扮、收藏、共同记忆、服务凭据和历史。

| 接收端入夜，在窗边找到茶杯 | 搬回书桌后，手动技能再次找到原杯 |
| --- | --- |
| [![离线切到夜晚，规则找到矮柜上的茶杯](world-skills/mobile-night.webp)](world-skills/mobile-night.webp) | [![在同一份离线房间中把杯子搬回书桌，再次开灯](world-skills/mobile-desk.webp)](world-skills/mobile-desk.webp) |

在仓库根目录完成 `npm ci` 和 `npm run build` 后，运行以下命令。浏览器检查使用本机 Chrome，CI 使用 `--ci` 和 SwiftShader。

```sh
node_modules/.bin/tsx --test tests/world-skills*.test.ts
node tools/world-skills-check.mjs
node tools/mobile-probe-check.mjs
```

[Chrome 检查](../../tools/world-skills-check.mjs) 的原始截图、两份 HTML、运行环境、回执和摘要在 Git 忽略的 `deliverables/Habitat-Q4E3-CompiledSkills/`。以下为 2026-12-29 在 Apple Silicon、Chrome 159.0.8154.113 的一次本地实测。

| 检查 | 结果 |
| --- | --- |
| 桌面 1440 × 900 | 先保存两条声明，再将 `desk_cup` 从书桌移到窗边。场景里始终只有一只杯子，移动与执行前后 Three.js UUID 一致。刷新后声明和实体状态仍在，未自动执行。 |
| 反例与循环 | 错误时段、重复时段、停用、撤销创建与删除均未触发。条件不满足和超距均拒绝，房间与历史未变。互相开灯和关灯的两条规则各运行一次，一次撤销恢复原状。 |
| 两代文件 | 首份 14,920,074 B，重导出 14,919,668 B。两份文件都沿用选择性 gzip 压缩，44 项资源中 26 项使用 gzip，逐字节核算差额均为 0 B。两个独立 `file://` 上下文全程各 0 HTTP、0 模型调用、0 输入和输出 token、0 页面错误。每次重新挂载生成新的 Three.js UUID，跨文件身份用 `desk_cup`。 |
| 运行成本 | 站点加载和下载资源单独计数。在站点执行区间，即使已配置模型地址，HTTP、模型调用、输入和输出 token 仍为 0。单次入夜规则草稿执行 2.8 ms，未计页面绘制。选择模型生成新计划可能发起请求，本次未调用真实模型。 |
| 窄屏与空闲 | 390 × 844 为 Chrome 触控模拟。管理页和保存页各 10 个控件，最小 44 × 44 CSS px，中心未遮挡。四场景探针在共建家、项目岛、草地和机械场景分别检查 21、23、19、30 个触控目标，过小和被遮挡的目标均为 0。技能检查的 5 个约 1.1 秒静止窗口均为 0 rAF 请求、0 GL 绘制、0 新帧。切回对照场景后 10/10 类 WebGL 句柄回到基线，未测显存字节数。 |
| 逻辑一致性 | [单测](../../tests/world-skills.test.ts)验证真实茶杯组及杯身网格身份、撤销授权后的拒绝和旧夜灯共存。形象 `anime-code`、`vrm`、`turntable`、`splat-gnm` 与三种风格的 12 个组合均得到相同的技能、规则、拒绝和撤销结果。未在 12 种组合上逐个渲染。 |
