# Q5 现场验收准备

这份记录以 `fb1da0c` 的共建家为基线，采集于 2026-12-29。首要瘦身候选是两份人物模型和一份转台图集。仅改变这三项的存储编码，试压后可少存 **3,045,128 字节**的载荷。完整播放器还未改动，不能据此推断手机上的加载时间或内存。

[作者上手包](../stranger-author-kit.md)可任选一项独立试做。[现场记录表](../q5-field-trials.md)留给真实参与者和设备。下面的 Chrome 记录均为自动化，**桌面 Chrome 触控模拟 ≠ 实体手机实测**。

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

Chrome 159.0.8154.113 在 macOS arm64 上使用 1440 × 900、DPR 1 的脚本缩放，以及 390 × 844、DPR 2 的桌面触控模拟。两组四个入口均无横向溢出，静止窗口均为 0 次请求、0 次回调、0 个新渲染帧。下表取自后者 03:13:32 UTC 的单次样例。触屏输入来自 Chrome 自动化，原始 UA 仍为桌面 HeadlessChrome。数字用于核对回执，不作为性能排名。CI 的探针使用 SwiftShader，保留相同 CSS 视口，DPR 分别为 0.375 和 0.75。其触控驱动在拖动至少两秒、采到足够的实际渲染帧后松手，并预留抬手时间。采样门槛与超时不变，软件渲染只做功能验证。

| 入口 | 内容宽度，CSS px | FPS p50 / p95 | 帧间隔 p50 / p95，ms | 小热区 / 可命中控件 |
| --- | ---: | ---: | ---: | ---: |
| `#co-built-home` | 390 | 60.00 / 60.00 | 16.67 / 16.70 | 12 / 19 |
| `#project-island` | 390 | 60.00 / 60.00 | 16.67 / 33.30 | 11 / 23 |
| `#golden-meadow` | 390 | 59.88 / 60.24 | 16.70 / 16.70 | 5 / 19 |
| `#living-mechanics` | 390 | 60.00 / 60.00 | 16.67 / 33.30 | 11 / 30 |

优先在两种手机上复查首页图标、时段按钮和其余场景的资产库、导出、音频及透视台入口。探针测试还会在独立的负例里触发上下文丢失、停止重跑和剪贴板不可用，不将这些操作写入正常样例。

局域网另做了同机验证。Node 在不信任临时根时拒绝连接，指定该根后核验了证书与地址，再经 Playwright 将 324 个 HTTPS 响应交给 Chrome。四个入口均完成触控模拟并导出回执。普通 HTTP 的反例明确记录四项失败。此检查未将根证书安装到系统，未验证手机浏览器的证书信任、扫码和跨设备连接。

静态站的独立 VRM 检查在软件渲染时曾整段跳过 224 ms 的眨眼。仅在此项表情检查期间，CI 把每次动画时间增量限制在 100 ms 以内，并在结果的 `poseClock` 中标明。它仍通过真实点击触发动作，读取实际绘制后的表情值。探针、导览和静止检测均沿用浏览器时钟。

作者自动化先在本地静态站打开生产入口，确认卡带能显示自定义风铃。另用三个隔离的断网浏览器上下文完成接星、采纳、蓝图修改、接收者得分、再次导出与重开。断网阶段未请求 HTTP 或模型。10 分钟是目标，真人用时未测。

## 离线包字节账

用生产构建和真实 Chrome 下载带有窗边奖励的作品。以下命令只读已导出的 HTML，不执行其中的脚本。

```sh
node tools/co-built-home-check.mjs
node tools/bundle-report.mjs test-results/co-built-home/CoBuilt-Home.html
node tools/bundle-report.mjs --json --gzip-trial test-results/co-built-home/CoBuilt-Home.html
```

本次样本 SHA-256 为 `33ca842da1e16998b325df9aabe7924a4937b68d022f26e7f2a63a2656c98256`。实测 **18,576,623 B**，即 18.58 MB 或 17.716 MiB。统计对象是这份 HTML 的 UTF-8 字节，不是整个站点的构建目录或网络传输压缩量。后续合入其他分支后应重新导出并按实际哈希复算。

| 互斥分项 | 存储字节 | 主要内容 |
| --- | ---: | --- |
| 角色和物件模型 | 7,725,688 | GLB、VRM、FGP，其中 `pilot.glb` 占 4,887,936 |
| 独立贴图与图像 | 6,462,508 | 两张 KTX2 占 2,385,048，另有 WebP、PNG、JPEG 和两份内联 SVG |
| 其他字典资源 | 2,067,996 | 转台和锻造 JSON、Matsynth 源码 ZIP |
| JavaScript | 1,105,866 | 一个 gzip 模块的 Base64 为 1,105,304，解包引导脚本为 562 |
| 音频 | 446,596 | 雨 216,680、鸟 143,116、风 86,800，均为 Opus |
| WASM | 444,176 | Basis gzip 326,072、Matsynth 118,104 |
| 元数据与快照 | 121,886 | 许可 95,690、资产目录 21,370、应用快照 4,822、远程伴侣空值 4 |
| 内联字体 | 101,896 | 五个 WOFF2 载荷 |
| 样式 | 81,387 | 扣除字体载荷后的 CSS |
| HTML 外壳 | 16,971 | 标签、属性、数据 URI 前缀和其余文本 |
| 资源字典开销 | 1,653 | 键名、引号和分隔符 |
| **合计** | **18,576,623** | 与文件长度相差 **0 B** |

[Linux CI 的导出](https://github.com/lisihao/forma/actions/runs/52433187863/job/162197625868)各项长度相同，整包 SHA-256 为 `f3e956cd9e9e61f74722c1941c07951f325b521a2384abad85a6e9790972f3fb`。可用 [gzip 头的 OS 字段](https://www.rfc-editor.org/rfc/rfc1952.html#section-2.3.1)解释差异。只在内存副本中把 JS 模块的该字段从 19 换成 3，正好对应 [zlib 的 Apple 和 Unix 标记](https://github.com/madler/zlib/blob/develop/zutil.h)。重新编码后仅一处 HTML 字节不同，得到 CI 的整包摘要，解压后的 JS 逐字节相同。原始下载没有改动。

[导出工具](../../tools/player.ts)将 JS 合为单一模块。解码后 gzip 为 828,976 B，展开后 2,670,154 B。原始各模块压缩后共享字典，无法把这份 gzip 唯一地分摊回站点 chunks。用相同 esbuild 配置额外输出 metafile，展开源码与本次 HTML 中的模块逐字节相同。未压缩输出贡献较大的有 Three.js 两个文件（358,644 和 282,480 B）、three-vrm（155,286 B）、截图样例（116,179 B）与 SimReady 索引（112,342 B）。这些数字不参与上表相加。

[打包器](../../src/composer/portable.ts)写入 44 项资源，原始内容共 12,859,687 B，Base64 共 17,146,316 B。原始数据、内嵌子项和存储字节不能重复计入。`pilot.glb` 原始 3,665,952 B，未含内嵌图像。衣服和腿部贴图分别占 372,880 和 252,764 个存储字节。转台 `companion.json` 用了 1,705,252 个存储字节，内部的 WebP 解码后另看为 954,398 B，已经包含在 JSON 项内。

### 优先级与停止条件

**先试无损存储编码。** 用 Node 24.13.0 对每项原始资源独立 gzip（level 9），逐项解压并比对，候选存储量按 `4 × ceil(gzip 字节 / 3)` 计算。`--gzip-trial` 把差额放在各资源的 `gzipTrial.deltaBytes` 中，负数表示更小。试压只在内存里进行。

| 候选 | 现有 Base64 字节 | 试压后 Base64 字节 | 可减少字节 |
| --- | ---: | ---: | ---: |
| `actor-anime-code/pilot.glb` | 4,887,936 | 3,337,232 | 1,550,704 |
| `actor-vrm/atelier.vrm` | 1,284,496 | 232,240 | 1,052,256 |
| `actor-turntable/companion.json` | 1,705,252 | 1,263,084 | 442,168 |
| **三项合计** | **7,877,684** | **4,832,556** | **3,045,128** |

这相当于原 HTML 的 16.39%，尚未扣除编码标记、解码器和回退逻辑。下一版可复用现有 JS 解包所用的 gzip 流，按需解压，限制解压长度，保留旧包读取、默认 VRM 恢复、隐私剥离、估算字节与实际下载长度一致的约束。两张 KTX2 再压合计只少 2,608 B，三段 Opus 合计只少 3,120 B。多张 WebP 反而变大，避免一律重压。

**再按可编辑能力选择资源。** [资源表](../../src/composer/world-resources.ts)还承担换装、换景和再导出。可先评估只包含当前世界及其编辑依赖的可选导出模式，列明不再可用的换景能力。不能直接删除尚会在[舞台初始化](../../src/habitat/stage.ts)中读取的资源、授权说明或离线备用模型。裁剪与压缩同一资源的收益不得相加。

**最后评估有损方案。** 若仍需减小几何或纹理，使用相同视角对照角色近脸、衣料、细风管和夜景，验证压缩纹理扩展可用及不可用时的回退。两台实体手机分别记录冷启动、峰值内存或系统重载、交互帧间隔、上下文丢失、断网编辑和二次导出。出现崩溃、白屏、明显画质退化、脱网请求或重开失败就停止推广。当前未交付瘦身播放器，也无实机收益结论。

## 三项高危告警的只读核对

```sh
npm audit --json
npm audit --omit=dev --json
npm ls --omit=dev --all linkedom htmlparser2 domutils
npm view linkedom version dependencies
npm view htmlparser2 version dependencies
npm view domutils version dependencies
```

2026-12-29 用 npm 11.6.2 检查当前锁文件。两次审计均以状态码 1 报告 high 3、critical 0。移除开发依赖后告警仍在。[npm 会把风险沿依赖关系传递给上层包](https://docs.npmjs.com/cli/v11/commands/npm-audit/#calculating-meta-vulnerabilities-and-remediations)，所以这里是同一条生产依赖链上的三个包名。

| 锁定版本 | 归属与原因 | 处置 |
| --- | --- | --- |
| `linkedom@0.18.15` | 根项目直接生产依赖，依赖 `htmlparser2@^10.1.0`。也用于 Node 测试 | 跟进能接纳修复后解析链并重建 worker 的兼容版本 |
| `htmlparser2@10.1.0` | 间接生产依赖，限定 `domutils@^3.2.2` | 评估上游支持的新版，跨主版本后回归导入和选择器 |
| `domutils@3.2.2` | 实际命中的是 `node_modules/htmlparser2/node_modules/domutils`。另一条 `css-select@7.0.0` 使用 `domutils@4.1.2` | 核对旧实例消失，修复下限 4.1.0，优先兼容的 4.1.2 或更新修复版本 |

本次 JSON 在 `domutils` 下列出 2 个高危与 4 个中危公告。高危分别是[节点集合处理耗用过多 CPU](https://github.com/advisories/GHSA-42h4-gpjh-8xhf)和[订阅源处理放大内存用量](https://github.com/advisories/GHSA-67qx-9g9r-35qr)，公告均列 4.1.0 为修复版。

**暴露面。** [家具解析器](../../src/spatial/furniture-page.ts)使用 `linkedom/worker`，由[客厅导入](../../src/home/imports.ts)和[创作台商品面板](../../src/studio/catalogue-panel.ts)处理粘贴的 HTML，或处理[本机服务读取的页面](../../src/spatial/furniture-source.ts)。worker 是独立预打包文件，不能仅凭锁文件推断内嵌工具版本。当前调用使用 HTML 解析和选择器，未看到业务直接调用订阅源解析。这里没有做利用测试。相同构建配置的依赖图中，Home 与 Studio 均有 worker 代码贡献，与本次共建家离线 JS 字节一致的 Habitat 构建未包含这些解析模块。这一结论不覆盖其他播放器版本。

**升级路径。** 当天注册表的 `linkedom@latest` 仍为 0.18.15，`htmlparser2@12.0.0` 可解析到 `domutils@4.1.2`，但不在前者声明的范围内。不要采用审计给出的 `linkedom@0.0.2` 破坏性降级，也别跨主版本强塞旧解析器不支持的依赖。单开升级分支跟进兼容发行版，必要时替换受影响的解析适配层。升级前限制不受信任 HTML 的大小、处理时间和来源。升级后重查生产树、worker 实际构建、两次 audit、家具导入和离线回放。这里未运行修复命令，未改变依赖或锁文件。
