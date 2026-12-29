# Q5 现场验收准备

2026-12-29，Q5-Hardening 使用 `923aebf` 和本分支的生产构建分别导出同一份共建家。**离线 HTML 从 18,585,155 B 降到 14,869,478 B，减少 3,715,677 B（19.99%）**。44 项资源还原后逐字节一致。390 × 844 触控模拟中，四个入口的 91 个可命中控件全部保留，小于 44 CSS px 的从 39 个降到 0 个。

[作者上手包](../stranger-author-kit.md)可任选一项独立试做。[现场记录表](../q5-field-trials.md)留给真实参与者和设备。下面的 Chrome 记录均为自动化，**桌面 Chrome 触控模拟 ≠ 实体手机实测**。

## 现场采集和快速核验

**当前待测**　实体 iOS Safari、实体 Android Chrome、陌生作者真人试做均无现场通过记录。作者包新增第四项「合书熄灯」，可独立试做。桌面 Chrome 自动化校验 ≠ 陌生作者真人实测。

1. 按[手机操作说明](#手机操作说明)准备构建和证书。用两台实体手机分别在 iOS Safari、Android Chrome 中选择实际来源和「手动拖动」。每个方向保存一份未经编辑的 `forma.mobile-probe/1` 原件到 `.local/q5/`，另记构建 SHA、网络、方向与操作过程。
2. 在场操作人按[见证命令与字段说明](../q5-field-trials.md#给原始测量另存见证)运行 `witness`，填写机型、系统与浏览器版本、实名、观察时间和本地证据引用。原件与新建的 `forma.field-witness/1` 各留一份。用 `verify` 复核一对，目录核验再检查覆盖和重复。
3. 每次陌生作者试做都复制一份[现场记录表](../q5-field-trials.md)，按匿名编号区分独立与提示后完成。记录原作者、改作者和第三人的断网接力。隔离窗口和单独控件自测不满足真人接力。下例中的 `trial-01.md` 是第一次试做的空表，后续另取文件名。

```sh
mkdir -p .local/q5
cp -n docs/q5-field-trials.md .local/q5/trial-01.md
# 保存原件和见证、填好表后核验
node tools/q5-field-check.mjs
node tools/q5-field-check.mjs --dir .local/q5 --json
```

[校验器](../../tools/q5-field-check.mjs)逐份复查版本、来源、UA、平台、自动化标记和触控样本。每个平台要求同一份回执覆盖 4/4 个不同场景，均无横向溢出、WebGL 上下文丢失、过小或被遮挡的控件，且静止为 0 rAF。单份不合格列为 `incomplete`。任一平台缺少唯一配对的合格回执，或没有完成真人接力的外部首次作者时，对应项为 `pending`，命令返回 1。三项齐备才返回 0。CI 只运行自动化和合成夹具。

**设备身份限制**　[当前探针](../../src/mobile-probe/receipt.ts)固定写入 `physicalDeviceVerified: false`，必须原样保留。签发和核验都拒绝手改为 `true`、模拟、自动化和不合格测量。SHA-256 只把原始字节与操作人实名见证关联起来，不提供硬件远程证明，也不能核实姓名或防止成对重写。请人工复核，原件、见证和真人记录仅保存在本地。

## 手机操作说明

电脑与手机连接同一可信 Wi-Fi。在仓库根目录使用 Node.js 22.14 以上版本。生产页要用 [Web Crypto](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/subtle) 校验模型与光照资源。在本机可以用 localhost，局域网必须用手机信任的 HTTPS。普通局域网 HTTP 实测四个入口都无法加载。

```sh
npm ci
npm run build
```

**已有测试证书时优先使用它。** 证书需含所选局域网 IPv4 的 IP SAN，手机已信任其签发者。下面的路径替换为电脑上专用的 PEM 证书链和服务器私钥路径。不要使用生产私钥，证书和私钥都要放在仓库外，不能放进 `dist/` 或 `public/`。

```sh
FORMA_PROBE_CERT=/path/to/test-cert.pem FORMA_PROBE_KEY=/path/to/test-key.pem \
  node tools/mobile-probe-check.mjs --lan
```

**获准的专用测试机可使用临时证书。** 下方命令使用本机 OpenSSL，生成有效期一天的临时证书。工具在监听前删除签发私钥和服务器私钥文件，服务器私钥仅在进程内使用。终端显示测试根证书的公共文件路径和 SHA-256 指纹，不会替你安装证书、修改系统信任或通过网站分发证书。

```sh
node tools/mobile-probe-check.mjs --lan
```

信任根证书会改变设备的信任范围。只在有权限的测试机上，按设备管理流程传输公开的 `Forma-Temporary.cer`，核对终端指纹并完成信任设置。[iOS 手动安装证书后还需明确启用信任](https://support.apple.com/en-us/102390)。用完移除该测试信任和证书。每次启动证书不同。**出现证书警告请停止。** 不在陌生作者的私人手机上安装根证书。不能改变信任设置时，请使用已有受信任的测试证书，或在已获准的 HTTPS 站点上打开相同构建。

1. 用 iOS Safari 或 Android Chrome 打开终端打印的 `https://电脑地址:端口/mobile-probe.html`。有本地二维码工具时可直接扫码。多网卡时，用 `node tools/mobile-probe-check.mjs --lan 192.168.1.23` 指定终端列出的本机 Wi-Fi 地址，示例地址需替换。端口自动分配。若手机连不上，检查访客网络的设备隔离或系统防火墙。结束后按 Ctrl+C。服务仅绑定选中的 IPv4 地址，限制同子网访问，只提供 `dist/` 静态文件。
2. 在「设备来源」里选实际环境。**真机试做选「手动拖动」**，点「检测全部场景」。每次提示后在画面空白处持续拖动约两秒并松手，随后静置。可按行重测。自动缩放由脚本滚轮事件驱动，适合初筛，不能代替手指交互。横竖屏分别测，先保存当前方向回执再旋转。
3. 展开单项详情看 WebGL2 扩展、帧数和小热区。点「复制 JSON」或「复制 Markdown」。若浏览器限制[异步剪贴板写入](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText)，页面会尝试本机复制并保留可手动选取的文本。回执不自动上传，含原始 UA、平台、屏幕与触控信息。复核后与机型、系统版本、提交号一同保存，勿将私人回执提交到仓库。

每个场景使用独立的同源、全视口 `habitat.html?diagnostics#…`，用世界 ID、首帧和场景就绪状态交叉核对，逐个销毁。它复用生产页逻辑，可能读取该站点已有存档。需要干净基线时用新的浏览器配置。嵌入页内的测量不能覆盖顶层独立打开时的系统栏、文件管理器或浏览器下载行为，这几项需另做实机操作。

| 项目 | 口径与复查方法 |
| --- | --- |
| 视口 | 记录外层和场景 `innerWidth`、`innerHeight`、可用时的 Visual Viewport、设备 DPR 和渲染 DPR。根元素与 body 取最大 `scrollWidth`，大于 `innerWidth` 即报横向溢出。 |
| WebGL2 | 从场景自己的画布读取支持的扩展，找到画布后监听 [webglcontextlost](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/webglcontextlost_event) 和恢复事件。已丢失、加载失败和无法获得数据分别记录，不把未知当正常。 |
| 交互 | 只观察场景窗口已有的 rAF。按时间戳去重，取相邻正间隔的最近秩 p50 / p95，同时对每个间隔的 `1000 / ms` 单独求 FPS 分位数。慢帧看间隔 p95。报告输入类型、样本数和渲染器帧数增量，少于 5 个间隔或 6 个渲染帧提示样本不足。输入频率也影响按需渲染的帧率，不能等同 GPU 耗时。 |
| 静止 | 等待动画和队列稳定，超时保留不稳定标记。约 1.1 秒内只用外层计时器，记录场景 rAF 请求、实际回调和渲染帧增量，前后稳定且三者均为零才判为 0 rAF。切到后台会中止，避免[隐藏页暂停回调](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame)产生假通过。 |
| 触控 | 以视口内可点击控件的可见矩形和中心命中筛查。任一边小于 44 CSS px 即列尺寸，中心被遮挡的另记。44 是现场复查阈值，不作为无障碍合规结论。未展开的面板、三维物件和真实误触需要人工验证。 |
| 来源 | 保留设备自报、原始 UA、浏览器自动化标记和实际输入类型。程序不认证物理设备身份，`physicalDeviceVerified` 始终为 `false`。未测场景、失败、停止及已测项分开；重跑全部时不沿用旧结果。 |

### 可复现的桌面检查

```sh
node tools/mobile-probe-check.mjs --deliver
node tools/author-kit.mjs verify all --deliver
```

两次都在 macOS arm64 的 Chrome 159.0.8154.113 中运行生产构建。桌面组为 1440 × 900、DPR 1，使用脚本滚轮。下表是 390 × 844、DPR 2 组的两次回执，分别导出于 03:50:18 和 04:07:09 UTC。该组通过 Chrome 自动化发送触控拖动，原始 UA 仍为桌面 HeadlessChrome。两组四个场景均无横向溢出，静止窗口均为 0 次 rAF 请求、0 次回调、0 个新渲染帧。

| 生产入口与截图 | 小热区 / 可命中，修复前 | 修复后 | 内容宽度，CSS px | 修复后 FPS p50 / p95 | 帧间隔 p50 / p95，ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| [`#co-built-home`](q5-hardening/co-built-home.png) | 12 / 19 | **0 / 19** | 390 | 60.00 / 60.00 | 16.67 / 16.68 |
| [`#project-island`](q5-hardening/project-island.png) | 11 / 23 | **0 / 23** | 390 | 60.00 / 60.00 | 16.67 / 16.73 |
| [`#golden-meadow`](q5-hardening/golden-meadow.png) | 5 / 19 | **0 / 19** | 390 | 59.88 / 60.24 | 16.70 / 16.70 |
| [`#living-mechanics`](q5-hardening/living-mechanics.png) | 11 / 30 | **0 / 30** | 390 | 60.00 / 60.00 | 16.67 / 33.30 |

四个场景均未发现中心点被遮挡的控件。390 px 宽时顶栏保留一行、总高 53 px，长场景名可在按钮内折行。扩大了首页图标、资产库、音频、导出、透视台、时段、机位、影调、视角、拆件与对话等控件的实际矩形。小于 375 px 时，非共建家入口的工具栏可单独换行。截图来自独立打开的同一生产构建，表中尺寸取自探针。探针的本机回执与总览图在 `deliverables/Habitat-Q5-Prep/emulated.json` 和 `emulated-full.png`，不随仓库分发。

[自动化检查](../../tools/mobile-probe-check.mjs)对触控组断言无小热区、无遮挡，且各场景可命中数量不低于原基线。CI 使用 SwiftShader，保留相同 CSS 视口，DPR 分别为 0.375 和 0.75。拖动至少两秒并采到足够的实际渲染帧后松手。软件渲染只验证功能。上下文丢失、停止重跑和剪贴板不可用在独立负例中验证。表里的帧率仅供核对单次回执，真机仍需检查手指误触、展开面板和横竖屏切换。

Q5-Prep 还在同一台电脑上验证过局域网入口。Node 在不信任临时根时拒绝连接，指定该根后核验了证书与地址，再经 Playwright 将 324 个 HTTPS 响应交给 Chrome。四个入口均完成触控模拟并导出回执。普通 HTTP 的反例明确记录四项失败。此检查未将根证书安装到系统，未验证手机浏览器的证书信任、扫码和跨设备连接。

静态站的独立 VRM 检查在软件渲染时曾整段跳过 224 ms 的眨眼。仅在此项表情检查期间，CI 把每次动画时间增量限制在 100 ms 以内，并在结果的 `poseClock` 中标明。它仍通过真实点击触发动作，读取实际绘制后的表情值。探针、导览和静止检测均沿用浏览器时钟。

任务 1–3 的作者自动化先在本地静态站打开生产入口，确认卡带能显示自定义风铃。另用三个隔离的断网浏览器上下文完成接星、采纳、蓝图修改、接收者得分、再次导出与重开。断网阶段未请求 HTTP 或模型。10 分钟是目标，真人用时未测。

**任务 4 的桌面复验**　2026-12-29，基于 `55f0e2a` 的本分支在 macOS arm64、Chrome 159.0.8154.113 中运行 `node tools/author-kit.mjs verify all`。另外两个隔离的 `file://` 上下文从打开前就断网。第一代 `last-page.html` 为 14,924,880 B，接收者在蓝图中把 `timeGuard` 从 `night` 改为 `dusk` 后下载的 `last-page-remix.html` 为 14,924,482 B。两代各 0 HTTP、0 模型调用、0 Token、0 报错。打开文件本身不触发规则。

| 文件 | 按顺序合书，每次之后撤销 | 实际执行次数 |
| --- | --- | --- |
| 第一代 | 白天我合书、夜晚林岚自主合书、夜晚我合书、停用后夜晚我合书 | 0、0、1、0 |
| 第二代 | 夜晚我合书、暮色我合书 | 0、1 |

两次命中都由林岚走近窗边矮柜上的 `desk_cup`，再由原杯执行 `lamp_remote` 关掉桌灯。一次撤销即恢复书和灯。四项自动化的汇总见 `test-results/author-kit/all.json`，另用 `node tools/q5-field-check.mjs` 查看现场记录。

## 离线包字节账

第一条命令在本地生产站完成接星、采纳、换装、下载与断网重开。后两条只读取下载的 HTML，不执行其中的脚本。

```sh
node tools/co-built-home-check.mjs
node tools/bundle-report.mjs test-results/co-built-home/CoBuilt-Home.html
node tools/bundle-report.mjs --json --gzip-trial test-results/co-built-home/CoBuilt-Home.html
```

统计对象是带窗边星灯的 `CoBuilt-Home.html` 的 UTF-8 文件长度。对照组和本分支使用相同的 Node.js 24.13.0、Chrome、场景和操作。两份下载的快照、资产目录、署名和空的远程伴侣槽逐项相同。HTML 的 SHA-256 如下。

| 本机下载 | 文件长度 | SHA-256 |
| --- | ---: | --- |
| `923aebf` | 18,585,155 B | `c5b66369bc2f9fa57d58e3267967a0e9f5e0a69e326ad384ee793bd2d109068c` |
| Q5-Hardening | 14,869,478 B | `8a8082ebf1163418dfdaa0abf99a5614da33ff6971562a4766622f8fa9ac6361` |

[Q5-Prep 原记录](https://github.com/lisihao/forma/blob/923aebfb56aa542094feb62d20247a9d329f8f81/docs/habitat/q5-readiness.md)中，`fb1da0c` 的下载为 18,576,623 B，较这次对照组少 8,532 B。与该历史样本相比，新文件少 3,707,145 B。历史记录还保留了 Linux 与 macOS 的 gzip 头差异及模块拆账。合入其他改动后应重新导出，按实际文件和哈希复算。

| 互斥分项 | 修复前，B | 修复后，B | 变化，B |
| --- | ---: | ---: | ---: |
| 角色和物件模型 | 7,725,688 | 4,819,896 | −2,905,792 |
| 独立贴图与图像 | 6,462,508 | 6,214,968 | −247,540 |
| 其他字典资源 | 2,067,996 | 1,579,816 | −488,180 |
| JavaScript | 1,113,110 | 1,118,750 | +5,640 |
| 音频 | 446,596 | 443,828 | −2,768 |
| WASM | 444,176 | 366,792 | −77,384 |
| 元数据与快照 | 121,886 | 121,886 | 0 |
| 内联字体 | 101,896 | 101,896 | 0 |
| 样式，不含字体载荷 | 82,583 | 82,573 | −10 |
| HTML 外壳 | 17,063 | 17,114 | +51 |
| 资源字典开销 | 1,653 | 1,959 | +306 |
| **合计** | **18,585,155** | **14,869,478** | **−3,715,677** |
| **与文件长度的差额** | **0** | **0** | **0** |

[打包器](../../src/composer/portable.ts)保留了全部 44 项，原始内容共 12,859,687 B。26 项使用 gzip，18 项保留原 Base64。Base64 载荷从 17,146,316 B 降到 13,424,652 B，扣除 306 B 编码标记，字典净省 3,721,358 B。播放器、样式与外壳合计增加 5,681 B。新版 JavaScript 由 1,118,188 B 的 Base64 模块与 562 B 的引导脚本组成。模块解码为 838,641 B gzip，展开为 2,692,789 B。展开内容和内嵌图像只用于分析，不能再加回账内。

### 逐项选择与兼容性

[编码器](../../src/composer/resource-encoding.ts)使用项目已有的 Three.js 附带的 fflate，gzip level 6、固定时间戳。构建、CLI 与浏览器共用相同算法。仅在 `gzip:<原始字节数>:<Base64>` 整串严格短于原始 Base64 时才替换，比较时计入填充与标记。扩展名不决定取舍。两张 KTX2 和三段 Opus 含标记后分别净省 2,227 B 和 2,733 B。`bark.webp`、`lagoon.webp` 和 `clear.png` 等保留原编码。

| 主要资源 | 原 Base64，B | 新 Base64，B | 标记，B | 净省，B |
| --- | ---: | ---: | ---: | ---: |
| `actor-anime-code/pilot.glb` | 4,887,936 | 3,345,504 | 13 | 1,542,419 |
| `actor-vrm/atelier.vrm` | 1,284,496 | 201,888 | 12 | 1,082,596 |
| `actor-turntable/companion.json` | 1,705,252 | 1,297,284 | 13 | 407,955 |
| **三项合计** | **7,877,684** | **4,844,676** | **38** | **3,032,970** |

`--gzip-trial` 仍对还原后的原件做 Node zlib level 9 内存试压。`gzipTrial.deltaBytes` 相对原始 Base64 只比较载荷，`totalDeltaBytes` 另计标记。Q5-Prep 的三项试压收益 3,045,128 B 使用了这个试验口径。上表来自实际下载。

只有 [Habitat 模板](../../tools/player.ts)在头部声明支持 gzip 时才会写入标记。旧模板仍写普通 Base64。[读取器](../../src/composer/world-resources.ts)按请求解码，使用原生 `DecompressionStream('gzip')`，每项最多展开 18,000,000 B。声明长度也作为流式上限，超出即取消，结束后必须精确相等。格式错误或资源缺失不会触发联网回退。保留既有的大型本地角色原始 Base64 通道，固定哈希的 SimReady 条目仍按原字节数同步读取。

### 离线验收与实机边界

- [共建家检查](../../tools/co-built-home-check.mjs)比较了每一项与公开原件的字节。即使发送者换过本地 VRM，分享包仍只有内置形象，不带私人模型、模型配置或收藏记录。5 个断网 `file://` 上下文合计 0 HTTP、0 模型调用、0 Token、0 报错。
- 窗边夜景的 1440 × 900 桌面截图逐字节相同。390 × 844 截图中，从左上角 (0, 190) 起的 390 × 420 画面区域差异为 0 像素。窄屏按钮尺寸已改变，整张手机模拟截图不相同。
- 单独将旧下载的模块替换为新版读取器，保留旧模板与原字典，断网重开后再导出。估算和实收均为 18,590,395 B，44 项保持原 Base64。新版下载重开再导出，两者均为 14,869,078 B，26 项保持 gzip。两次再导出的 44 项还原后均与对照组相同。再导出使用浏览器重建的模板，文件长度与首次下载分开记录。
- 另测自带本地 VRM 的可编辑作品。接收者重开时先恢复内置备用模型，再校验选择的本地文件。换成其他角色后重新导出，字典恢复为内置 VRM，备用槽和上一个人的模型都不再随包传递。

这些结果只说明存储量、还原内容和桌面浏览器行为。**实体手机的加载时间、峰值内存、温升与续航均未测量。**

### 后续评估与停止条件

**按可编辑能力选择资源。** [资源表](../../src/composer/world-resources.ts)还承担换装、换景和再导出。可先评估只包含当前世界及其编辑依赖的可选导出模式，列明不再可用的换景能力。不能直接删除尚会在[舞台初始化](../../src/habitat/stage.ts)中读取的资源、授权说明或离线备用模型。裁剪与压缩同一资源的收益不得相加。

**最后评估有损方案。** 若仍需减小几何或纹理，使用相同视角对照角色近脸、衣料、细风管和夜景，验证压缩纹理扩展可用及不可用时的回退。两台实体手机分别记录冷启动、峰值内存或系统重载、交互帧间隔、上下文丢失、断网编辑和二次导出。出现崩溃、白屏、明显画质退化、脱网请求或重开失败就停止推广。

## Q5-Sec 家具解析依赖与审计

2026-12-29 在 macOS arm64 上用 Node.js 24.13.0、npm 11.6.2 和同一 npm 注册表核对。基线为 `e5fd703`。换掉 `linkedom/worker` 后，**生产与完整审计均从 3 项高危降至 0 项漏洞**。没有执行审计建议的强制降级，也没有设置依赖覆盖或忽略规则。

| 命令 | 基线退出码 | 基线 high / critical | Q5-Sec 退出码 | Q5-Sec low / moderate / high / critical |
| --- | ---: | ---: | ---: | ---: |
| `npm audit --omit=dev` | 1 | 3 / 0 | 0 | 0 / 0 / 0 / 0 |
| `npm audit` | 1 | 3 / 0 | 0 | 0 / 0 / 0 / 0 |

基线的 `npm audit --json` 在 `domutils` 下列出六份公告，含两份高危和四份中危。两份高危涉及[节点集合处理](https://github.com/advisories/GHSA-42h4-gpjh-8xhf)和[订阅源处理](https://github.com/advisories/GHSA-67qx-9g9r-35qr)，修复版本为 [4.1.0](https://github.com/fb55/domutils/releases/tag/v4.1.0)。[npm 将风险沿依赖关系传递](https://docs.npmjs.com/cli/v11/commands/npm-audit/#calculating-meta-vulnerabilities-and-remediations)，汇总的三个高危包正好对应 `linkedom@0.18.15 → htmlparser2@10.1.0 → domutils@3.2.2`。

<details>
<summary>审计原始输出（两条命令在同一阶段的输出逐字节相同）</summary>

修复前，分别运行 `npm audit --omit=dev` 和 `npm audit` 均得到以下完整输出。末尾的修复建议是 npm 打印的原文。

```text
# npm audit report

domutils  <=4.0.2
Severity: high
domutils: Many nodes from deeply nested or wide documents cause excessive CPU use in removeSubsets() - https://github.com/advisories/GHSA-42h4-gpjh-8xhf
domutils: Deeply nested documents make find() and findAll() take quadratic time - https://github.com/advisories/GHSA-qx47-vpjg-465w
domutils: Deeply nested documents overflow the call stack during text extraction - https://github.com/advisories/GHSA-f3vc-4w2g-4762
domutils: Deeply nested documents overflow the call stack in findOne(), existsOne() and getElementById() - https://github.com/advisories/GHSA-5pwf-qwq7-cwxj
domutils: Comparing the positions of deeply nested nodes takes quadratic time - https://github.com/advisories/GHSA-pvqx-4ghw-x6gp
domutils: Nested feed items multiply media objects in getFeed() - https://github.com/advisories/GHSA-67qx-9g9r-35qr
fix available via `npm audit fix --force`
Will install linkedom@0.0.2, which is a breaking change
node_modules/htmlparser2/node_modules/domutils
  htmlparser2  3.4.0 - 10.1.0
  Depends on vulnerable versions of domutils
  node_modules/htmlparser2
    linkedom  >=0.1.0
    Depends on vulnerable versions of htmlparser2
    node_modules/linkedom

3 high severity vulnerabilities

To address all issues (including breaking changes), run:
  npm audit fix --force
```

修复后，分别运行 `npm audit --omit=dev` 和 `npm audit` 均得到以下完整输出。

```text
found 0 vulnerabilities
```

</details>

### 依赖与许可证

[家具解析器](../../src/spatial/furniture-page.ts)处理[客厅](../../src/home/imports.ts)和[创作台](../../src/studio/catalogue-panel.ts)导入的页面。HTML 解析、CSS 选择和文本读取都不需要浏览器全局对象。`npm ls --omit=dev --all linkedom htmlparser2 css-select domutils` 显示两条解析路径共用唯一的 `domutils@4.1.2`，锁文件和安装树均无 `linkedom`。

| 包 | 锁定版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| `htmlparser2` | 12.0.0 | MIT | 直接依赖，解析 HTML，URDF 测试使用 XML 模式 |
| `css-select` | 7.0.0 | BSD-2-Clause | 直接依赖，编译选择器 |
| `domutils` | 4.1.2 | BSD-2-Clause | 直接依赖，按匹配数量上限遍历节点并提取文本 |
| `domhandler` | 6.0.1 | BSD-2-Clause | 节点树和类型 |
| `domelementtype` | 3.0.0 | BSD-2-Clause | 节点类别 |
| `dom-serializer` | 3.2.0 | MIT | 节点序列化 |
| `entities` | 8.1.0、9.0.0 | BSD-2-Clause | 分别供 HTML 解析和序列化使用 |
| `boolbase` | 2.0.0 | ISC | 选择器谓词 |
| `css-what` | 8.1.0 | BSD-2-Clause | 选择器语法解析 |
| `nth-check` | 3.0.1 | BSD-2-Clause | 位置选择器 |
| `happy-dom` | 21.0.4 | MIT | 仅供 Node 交互测试，不随运行时分发 |

`node tools/notices.mjs` 从锁文件追踪运行时依赖，按实际安装路径去重。[NOTICES.txt](../../public/NOTICES.txt) 中上述 11 份运行时版本的许可证各有一份，包含两版 `entities`。原有 SimReady 声明和从 GNM 开始的全部附录与基线逐字节一致，保留 Poly Haven、IKEA、Met、Basis、VRM、Matsynth、Spark 和 Anime Pilot 的署名及许可证。重新生成结果一致，`tests/fable-audit-closure.test.ts` 和 `node tools/verify-matsynth.mjs` 均通过。

[家具页面回归测试](../../tests/furniture-page-security.test.ts)核对 JSON-LD、宜家中国商品卡和详情页，包括单位、转角边长、材质、贵妃椅朝向、链接清理和计数。深度为 15,000 的嵌套和含 40,000 个同级链接的样例分别在独立 Node 进程中执行。父进程设置 10 秒超时，并核对实际提取结果。这个时限只用于回归测试。生产入口沿用 4,000,000 个 UTF-16 码元的输入上限。宜家计数逻辑遇到没有根元素的输入时仍抛出 `TypeError`，错误消息明确指出缺少 HTML 根元素。其他站点的空输入仍返回空结果。

### 生产分块和独立播放器

两次 `npm run build` 均使用 Vite 8.4.5。下表照录 `vite build` 报告的十进制大小。同名前缀有两个文件，小文件只转发 `loadFurniture`。

| 构建 | 文件 | 大小 | gzip |
| --- | --- | ---: | ---: |
| `e5fd703` | `dist/assets/furniture-source-DvSfe2mV.js` | 358.21 kB | 108.44 kB |
| Q5-Sec | `dist/assets/furniture-source-B3Gv5egj.js` | 127.56 kB | 56.54 kB |
| **主分块减少** | | **230.65 kB（64.39%）** | **51.90 kB（47.86%）** |
| `e5fd703` | `dist/assets/furniture-source-sht5eK0P.js` | 0.06 kB | 0.07 kB |
| Q5-Sec | `dist/assets/furniture-source-D03DzqgS.js` | 0.06 kB | 0.07 kB |

磁盘上的主分块从 358,218 B 降至 127,564 B。新版还引用共享的 `rolldown-runtime-P3Pd_6ND.js`（0.22 kB，gzip 0.19 kB）。上表只比较指定分块。原有 `site-url` 分块未变。

从基线生产分块保存 7 组输入的 JSON 输出，含仓库的 `examples/products.html`、三组完整提取样例及三组计数边界。在 Node 中分别用新源码与构建出的 `dist/spatial.mjs` 解析，再通过本机静态站加载生产分块，在 Chrome 159.0.8154.113 主线程和独立模块 Web Worker 中解析，各处结果均与基线一致。通过转发入口离线读取示例目录得到 3 件商品、0 次商品请求。

另用 `node tools/co-built-home-check.mjs --ci` 分别从两版生产站下载带窗边星灯的共建家并断网回放，再执行 `node tools/bundle-report.mjs test-results/co-built-home/CoBuilt-Home.html`。这次基线是 `e5fd703`，与上文 Q5-Hardening 的历史样本分开计算。

| 构建 | HTML 实收 / 已归账 | 差额 | `#credits` | SHA-256 |
| --- | ---: | ---: | ---: | --- |
| `e5fd703` | 14,887,293 / 14,887,293 B | 0 B | 95,690 B | `19a3618f6c43a688275f284e38ec1354c206d63cae8bca79caca705fc4aeeeec` |
| Q5-Sec | 14,866,492 / 14,866,492 B | 0 B | 74,889 B | `8d9dba4d65fec4185c515337771d83414afae4c699930dcc9e9dd646d6ba2423` |

**独立 HTML 减少 20,801 B，全部来自内嵌的许可证文本。** 把旧文件中序列化的通知替换成新版，两个文件就逐字节相同。44 项资源的字典及 1,132,678 B 的 JavaScript 均未变化。家具主分块的节省只计入加载该分块的网页。
