# 第一次给 Forma 做作品

任选一项，目标是 **10 分钟内独立完成**。四个任务互不依赖。可以改资产、做控件、改世界蓝图，或写一条让茶杯关灯的规则。请把碰到的第一个障碍和实际耗时记进[试做表](q5-field-trials.md)的本地副本。

## 开始前

使用 Node.js 22.14 以上版本和 Chrome。在 Forma 项目根目录打开终端，先运行以下命令。安装和构建只需做一次。试做时把准备耗时单独记下来。

```sh
npm ci
npm run build
mkdir -p .local/q5
```

以下命令适用于 macOS 和 Linux。遇到非零退出码先看终端原文。校验成功会打印 `"ok":true`。离线 HTML 用 Chrome 的「打开文件」打开，地址应以 `file://` 开头。只运行你信任的插件和作品。四个练习都不需要账号、模型、密钥或原生建模器。

## 任务 1 · 给共建家做一件窗边奖励

**目标**　在「星灯渡口」获胜后拿到自己命名和配色的风铃，把它挂到窗边。把作品交给另一个浏览器，确认夜晚发光。

先复制[S8 资产包](../examples/author-kit/amber-chime.asset.json)。用文本编辑器把副本里的 `琥珀风铃` 改成自己的名字，再把 `metal` 改成六位色值，例如 `#307b76`。可把 `tubes` 改成 3 到 7 之间的整数。保留许可和署名。

```sh
cp examples/author-kit/amber-chime.asset.json .local/q5/my-chime.asset.json
```

[共建家蓝图](../examples/author-kit/amber-home.world.json)中，`world.id` 是 `co-built-home`。找到 `id` 为 `home_console` 的物件，它的 `config.cartridges[0].reward` 与资产 `entry.uri` 都是 `asset://local/amber-chime@1`。若另起一个 URI，同时改这两处并使用自己的蓝图副本。保留 `keepsake` 控件、`anchor: "loop"` 和 `glow` 动作。

```sh
node tools/author-kit.mjs verify asset .local/q5/my-chime.asset.json
node tools/author-kit.mjs verify world examples/author-kit/amber-home.world.json
node tools/author-kit.mjs pack examples/author-kit/amber-home.world.json .local/q5/my-chime.asset.json .local/q5/chime.html
node tools/author-kit.mjs verify html .local/q5/chime.html
```

打开 `.local/q5/chime.html` 后断网。

1. 点「星灯渡口」，确认说明里有你的奖品名。点「开始夜航」和「请林岚指路」，跟着提示点左、中、右。每轮只认第一次选择，八轮接住六颗就能「带回家」。
2. 点「共建窗灯」，用预填的句子点「预览」。核对挂件名和夜灯规则，再点「采纳」。切换白天和夜晚，检查挂件熄灭和点亮。这里使用本地离线提案器。
3. 点「导出」和「下载离线 HTML」。用另一个断网的 Chrome 访客窗口打开下载的文件。窗边仍有你的挂件，日夜切换有效，接收者自己的收藏应为空。

打包命令调用公开的 `habitat.mjs pack`，将经 S8 和 S0 校验的描述写入新 HTML 的 `forma-asset-catalog` 数据块，不改脚本。它只支持播放器已有的控件。这样新设备也能解析奖励，不依赖你浏览器的本地库。[在线原作](../habitat.html#co-built-home)的共享目录保持原样。若看到 `EEXIST`，换一个新输出文件名。

## 任务 2 · 做一个会亮的 S0 控件

**目标**　自己创建一个方块，点亮时显示你选的颜色，通过控件自测。

```sh
node tools/habitat.mjs create-plugin widget author-light
```

打开新建的 `plugins/author-light/index.ts`，把点亮色 `0xe5a84b` 改为 `0x36bfa4`。在 `plugins/author-light/selftest.test.ts` 中把同一个预期色值改成 `0x36bfa4`。保留未点亮时的 `0x527a91`。

```sh
node tools/habitat.mjs check-plugin plugins/author-light
node tools/author-kit.mjs verify plugin plugins/author-light
```

检查输出中控件的 `port` 为 `widgets`，`selftest` 为 `true`。自测实际挂载方块、切换颜色、用射线拾取并卸载。第二条命令调用同一个检查器，额外确认控件类型。已有同名目录时换个名字，并同步替换路径。本任务到自检为止，不需要在内核注册插件。若要装配到自己的发行版，可另读[插件指南](plugins.md)。

## 任务 3 · 接过一个离线世界，改完再传给第三人

**目标**　让第三人能从改名后的卡带进入游戏、接到星星并再次导出。

从仓库里的原作独立生成起点。也可以使用别人给你的、附有 World IR 蓝图的共建家 HTML。

```sh
node tools/habitat.mjs pack examples/habitat/co-built-home.world.json > .local/q5/original.html
node tools/author-kit.mjs verify html .local/q5/original.html
```

1. 断网打开 `original.html`，点「改造世界」。在「World IR 蓝图」里，将 `world.title` 改成 `琥珀海湾`。在 `home_console` 的 `config.cartridges[0]` 里把 `title` 改成 `月湾夜航`。改引号里的文字，保留所有 ID、逗号和括号。
2. 点「重编译并应用」，确认游戏入口显示「月湾夜航」。可点「撤销」验证旧名称回来了，再「重做」。点「导出」和「下载离线 HTML」，将新文件保存为 `.local/q5/remix.html`。
3. 请第三人用另一台电脑或全新的访客窗口断网打开 `remix.html`，点「月湾夜航」并接住一颗星，退出游戏后再次导出。将这份新文件存为 `.local/q5/again.html`，重开「改造世界」，检查两个新名称。没有真人时可以自测，表中应标明模拟接收者。

```sh
node tools/author-kit.mjs verify html .local/q5/remix.html
node tools/author-kit.mjs verify html .local/q5/again.html
```

上述文件的校验输出应显示 `"title":"琥珀海湾"`。修改只会进入新下载的文件。离线重编译可复用内嵌物件，不能凭空取得未打包的几何。分享前确认蓝图、名称和资产署名都可公开，勿在其中填写个人信息。

## 任务 4 · 合书熄灯，让窗边的茶杯当遥控器

**目标**　夜里我合上书，林岚就走近窗边的茶杯，用它关掉桌灯。把这条规则交给别人，接收者断网把触发时段改成暮色，再传给第三人。只做过「开始前」的准备就能开始，下面的时间是试做预算，真人用时待测。

### 0–3 分钟 · 写一条便携规则

复制 [skills v1 样例](../examples/author-kit/last-page.skills.json)。在副本里给规则取一个新 `id`，例如 `end_of_story`。用小写字母开头，后面可用小写字母、数字、下划线或连字符。不要改物件 ID。

```sh
cp -n examples/author-kit/last-page.skills.json .local/q5/my-rule.skills.json
```

读一遍 `items[0]`，按下表写自己的条件和动作。第一次建议照表操作，便于核对结果。

| 想表达的意图 | 写入规则的内容 |
| --- | --- |
| 书从翻开变成合上 | `trigger.type` 用 `entity_state_changed`，`target` 用 `desk_book`，`field` 用 `open`，`from` 为 `true`，`to` 为 `false` |
| 必须是我合书 | `trigger.actor` 用 `userAvatar` |
| 夜里才执行，由林岚去做 | 在 `trigger` 外层写 `"timeGuard": "night"` 和 `"executor": "aiCompanion"`，保留 `"enabled": true` 和 `"guards": []` |
| 走近原杯，再用它关灯 | 两步 `act` 都指向 `desk_cup`。先 `approach`，再 `lamp_remote`，第二步的 `params.on` 为 `false` |

```sh
node tools/author-kit.mjs verify rule .local/q5/my-rule.skills.json
node tools/author-kit.mjs pack-rule .local/q5/my-rule.skills.json .local/q5/book.html
node tools/author-kit.mjs verify html .local/q5/book.html
```

`pack-rule` 从[公开共建家](../examples/habitat/co-built-home.world.json)开始。它让书摊开、灯亮着、原杯放在窗边矮柜，并在 `home_console.config.entities.remotes` 里给 `desk_cup` 授权。规则放在同一控件的 `config.skills`，使用播放器已有的动作。打包调用 `habitat.mjs pack -`，不改内核或插件，不读取浏览器私人存档。遇到 `EEXIST` 请换新文件名。

### 3–7 分钟 · 让接收者试出边界

把 `book.html` 交给接收者。**先断网，再用全新 Chrome 访客窗口打开文件**，确认是 `file://`。每次「我合书」都点「实体与查询」，搜 `desk_book`，点「合上书」并关闭面板。每行做完点一次「撤销」，应同时恢复书和灯。

| 按顺序操作 | 应看到什么 |
| --- | --- |
| 白天，我合书 | 书合上，桌灯仍亮 |
| 切到夜晚，点「自主整理」，等林岚自己合书 | 书合上，桌灯仍亮。换时段本身也不会关灯 |
| 仍在夜晚，我合书 | 灯熄灭。「房间指令」→「技能与规则」的「上次运行」显示窗边矮柜上的茶杯、桌灯和 `0 token` |
| 在「技能与规则」点「停用」，关闭面板，我再次合书 | 桌灯仍亮。撤销合书后回到同一面板点「启用」 |

### 7–10 分钟 · 改完再传

在夜晚、书摊开、灯亮、规则已启用时，点「改造世界」。在 World IR 蓝图里只把 `"timeGuard": "night"` 改为 `"timeGuard": "dusk"`，保留房间当前的 `"time": "night"`。点「重编译并应用」，再点「导出」→「下载离线 HTML」，把新文件存为 `.local/q5/book-remix.html`。

请第三人用另一个全新断网窗口打开第二代文件。夜晚合书应保持亮灯。撤销后切到「暮色」再合书，这次灯才熄灭。没找到真人时可用隔离窗口自测，记录为模拟接收者。最后检查输出中的规则 ID 和 `"timeGuard":"dusk"`。

```sh
node tools/author-kit.mjs verify html .local/q5/book-remix.html
```

两代都只用已打包的资源和本地事件执行器。验收要求 **0 HTTP、0 模型调用、0 Token**。可以在打开前用 Chrome 开发者工具的 Network 面板记录请求，查看是否出现 `http://` 或 `https://` 请求。即使请求失败也要记录。自动化还会核对玩家和房间指令的用量及每次命中的执行回执。

## 复核工具

```sh
node --import tsx --test tests/author-kit.test.ts
node tools/author-kit.mjs verify all
```

`verify rule` 用生产版 World IR 和控件校验器检查声明，任务 4 至少需要一条启用且明确指定触发者、时段和执行者的规则。`verify html` 只读检查快照、蓝图、资源和卡带奖励，有技能时还核对实际房间和蓝图配置。两者不执行传入的作品，也不保证任意文件可信。

`verify all` 使用仓库样例和临时插件。它先自检新控件，在独立浏览器里通过公开的 `localStore().register()` 注册风铃，打开生产入口 `habitat.html#co-built-home` 并用「改造世界」确认新奖品。接着打包、断网接星、挂上风铃、改名，让另一接收者得分、再导出并重开。任务 4 另用两个全新断网环境测试合书、撤销、停用和改作，重开第二代再次核对时段。四项汇总见 `test-results/author-kit/all.json`，其中 `rule` 记录六次合书与两代用量。`report.json` 只覆盖任务 1–3。加 `--deliver` 可写到 `deliverables/Habitat-Q5-Prep/author-kit/`。

## 把练习交给第三人

做完练习后，原作者把可分享的作品交给改作者。改作者在断网环境修改规则或蓝图，导出第二代文件。请第三人断网重开，先试一个不该生效的条件，再触发改动。例如任务 4 先在夜里合书，撤销后切到暮色再合书。只有暮色那次应该熄灯。

在[现场记录表](q5-field-trials.md#真人接力)的本地副本里填三个不同的匿名编号，记录两代文件、实际结果和第三人复核证据。试做者可以是原作者或改作者。单做控件自测、两人完成或换浏览器窗口自测都可以记录练习结果。缺少真实第三人时，作者总项保持 `pending`。

在项目根目录运行 `node tools/q5-field-check.mjs --json`，分别看练习结果、`relayStatus` 和平台状态。手机验收另按[操作人见证流程](q5-field-trials.md#给原始测量另存见证)把每份未改动的 `physicalDeviceVerified: false` 原件与独立见证配对。缺任一平台或真人接力返回 1。原件、实名见证和试做记录不入仓。

**桌面 Chrome 自动化校验 ≠ 陌生作者真人实测**。真人用时、独立完成率与现场接力结果待测。
