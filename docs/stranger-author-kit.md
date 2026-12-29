# 第一次给 Forma 做作品

任选一项，目标是 **10 分钟内独立完成**。三项互不依赖。你只需改一份资产描述、一个新控件，或浏览器里的世界蓝图。请把碰到的第一个障碍和实际耗时记进[试做表](q5-field-trials.md)的本地副本。

## 开始前

使用 Node.js 22.14 以上版本和 Chrome。在 Forma 项目根目录打开终端，先运行以下命令。安装和构建只需做一次。试做时把准备耗时单独记下来。

```sh
npm ci
npm run build
mkdir -p .local/q5
```

以下命令适用于 macOS 和 Linux。遇到非零退出码先看终端原文。校验成功会打印 `"ok":true`。离线 HTML 用 Chrome 的「打开文件」打开，地址应以 `file://` 开头。只运行你信任的插件和作品。三个练习都不需要账号、模型、密钥或原生建模器。

## 给共建家做一件窗边奖励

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

## 做一个会亮的 S0 控件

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

## 接过一个离线世界，改完再传给第三人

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

## 复核工具

```sh
node --import tsx --test tests/author-kit.test.ts
node tools/author-kit.mjs verify all
```

`verify html` 只读检查快照、蓝图、资源和卡带奖励。它不执行传入的 HTML，也不保证任意文件可信。

`verify all` 使用仓库样例和临时插件。它先自检新控件，在独立浏览器里通过公开的 `localStore().register()` 注册风铃，打开生产入口 `habitat.html#co-built-home` 并用「改造世界」确认新奖品。接着打包、断网接星、挂上风铃、改名，让另一接收者得分、再导出并重开。结果在 `test-results/author-kit/`，加 `--deliver` 可写到 `deliverables/Habitat-Q5-Prep/author-kit/`。这是桌面自动化，真实作者用时与成功率待测。
