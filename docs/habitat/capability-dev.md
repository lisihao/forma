# 在本机开发并复验一道新算法

这条路径交付一个待采纳的 `forma.capability-package/1`。开发进程没有 Studio 写入接口。房间可以继续响应，最终安装和撤销仍归宿主。示例给已存在的书添加「限额合计」，输入为限额和一列非负整数。它演示固定回放的修复过程，真实模型的在线质量待证。

## 独立运行

使用项目的 Node ≥ 22.14 和锁文件依赖。在仓库根目录运行下列命令，产物写到操作系统临时目录。CLI 的标准输出是能力包或校验结果，标准错误单列任务状态、工作区路径和计量。`--out` 只新建文件。

```sh
work=$(mktemp -d)
node --import tsx tools/capability-dev/cli.ts demo --out "$work/total.json"
node --import tsx tools/capability-dev/cli.ts verify "$work/total.json"
node tools/capability-dev-check.mjs
node tools/capability-dev-check.mjs --browser
```

`demo` 的初稿把 `[4,2,3]` 算成 5。验算器要求返回 `infeasible`。回放第二稿增加限额判断，另测限额内、刚好等于限额、负数、缺项和无数据。独立检查还会用未见过的 `[25,5,10,6]` 和 `[20,5,10,6]` 复验，前者应为 21，后者应无解。持续提供坏稿时，初稿加两次修复后停止，只返回失败原因。带 `--browser` 的命令需要本机 Chrome，会额外在同源测试页用真实 Web Worker 复验。

### 换成自己的算法

```sh
node --import tsx tools/capability-dev/cli.ts example projection > "$work/room.json"
node --import tsx tools/capability-dev/cli.ts example task > "$work/brief.json"
node --import tsx tools/capability-dev/cli.ts example source > "$work/run.json"
node --import tsx tools/capability-dev/cli.ts run "$work/room.json" \
  --task "$work/brief.json" --source "$work/run.json" --out "$work/supplied.json"
node --import tsx tools/capability-dev/cli.ts verify "$work/supplied.json" --task "$work/brief.json"
```

先由宿主确定需求和独立预期，再交给编写者实现。改题时同步修改投影的请求，以及宿主的 `brief.json` 和源码。测试向量必须可以公开，保留用例在生成阶段不可见，交付时会进入收据。宿主可以另外保有不随包分发的挑战用例，传给 `reverifyPackage`。原始业务行只在采纳后的本机运行环节提供。

- [契约](../../tools/capability-dev/contract.ts)导出 `worldProjectionSchema`、`capabilityPackageSchema`、`verificationReceiptSchema` 及对应类型。能力包和本机候选的 Zod 解析用 `await schema.parseAsync(raw)`，需要 Web Crypto 验证原始字节 SHA-256。
- `DevelopmentTask` 包含去掉 `digest` 的 `definition`、`cases` 和 `counterexample`。服务在初始化时复制任务。每个公开样例要有用例覆盖，至少一个正例有独立预期成本，另有一个非空输入的拒绝用例。请求只能引用已登记的公开样例，不能替换预期值。生成器只能返回程序。
- [编译器](../../tools/capability-dev/compiler.ts)接受 JSON 对象 `{locals, body}`，使用[编码器](../../plugins/compute-wasm-local/solvers/encoder.ts)的表达式和语句。表达式支持 `const/get/load/binary`，语句支持 `set/store/if/while/return`。参数固定为 `inPtr, inLen, outPtr`。完整操作集见 `sourceGrammar`。源码最多 48 KiB、64 个局部变量、2,048 个节点、嵌套深度 32。没有函数调用、动态 JS 或外部编译器。R7 的 clang、wat2wasm、ftlc 可在未来扩展独立构建步骤，本版不依赖它们。
- ABI 1 只有一页固定的 65,536 B 内存、零导入和两个导出 `memory`、`run(i32,i32,i32) -> i32`。地址按字节计，输入长度和返回长度按 i32 计。输出首字为效果，0 表示无效果，1 请求 `show-summary`。后续首个值是成本。标量规则检查包含成本的值数，三元组规则要求 `1 + 3 * input[countIndex]` 个值。输出预算包含效果字。返回 0、−1、−2 分别代表无解、输入错误、缺少数据。
- [验算器](../../tools/capability-dev/verifier.ts)检查摘要、签名、内存、导入导出、资源预算、输出规则，并调用[真实适配器](../../plugins/compute-wasm-local/worker.ts)的 `runWasm`。空输入在适配器内直接得到 `missing_data`，有效向量交给独立线程。超时终止 Worker。运行时绝不执行包内源码。
- 每轮在独立临时目录保存通过语法检查的 `attempt-N.source.json`、即时编译的 `attempt-N.wasm` 和 `attempt-N.tests.json`。非法源码仅记诊断。执行中取消或超时会清理未完成的工作区。完成后的记录留在本机临时目录供排查，使用完可删除。HTTP 响应不包含目录路径。

## 后台任务与隐私

`node --import tsx tools/capability-dev/cli.ts serve --port 0` 只监听 127.0.0.1，打印本机地址。默认规则只认识示例中的限额合计请求，未知需求明确报告缺口。可在启动时用 `--task` 和 `--source` 指定独立题目与源码。浏览器使用[薄客户端](../../src/habitat/capability-dev-client.ts)访问同源相对路径。POST 必须携带与本机 Host 和端口匹配的 HTTP Origin，提交使用 `application/json`，最多 256 KiB。不同源的浏览器不能直接连接此端口。

| 请求 | 成功响应 |
| --- | --- |
| `POST /api/capability-dev/jobs` | 请求体直接是 `forma.world-projection/1`，202 返回含 `jobId` 的快照 |
| `GET /api/capability-dev/jobs/:id` | 当前状态、截止时间、计量，失败时包含 `gap` |
| `GET /api/capability-dev/jobs/:id/candidate` | 返回含原世界和目标身份的本地候选。仅 `candidate.package` 用于分享 |
| `POST /api/capability-dev/jobs/:id/cancel` | 取消在途任务或撤回已就绪候选，重复调用不会重启任务 |

提交后从 `queued` 进入 `running`，通过验算才进入 `ready`。未就绪取候选返回 409，取消和过期返回 410，未知任务返回 404。任务记录在进程内，最多保留 64 个，满额先回收已结束的记录，无可回收项时返回 429。投影预算的 `timeoutMs` 从服务接收时起计，也限定候选有效期。单次 Worker 超时另由定义的 `budget.timeoutMs` 控制。任务过期和算法返回 `timeout` 分开处理。

投影只带当前请求需要的公开实体与能力。实体状态限短字符串、数字和布尔值，关系为 `{kind,targetId}`。拒绝凭据字段、私人记忆、奖励、衣橱、实例状态、私有输入行、未知字段和明显的凭据赋值。不要把秘密写入自然语言或伪装成普通公开值，结构校验无法辨认所有自由文本中的隐私。工作区不保存原始投影。

| `provenance.source` | 何时使用 |
| --- | --- |
| `local_rule` | 默认示例规则，模型调用与 token 均为 0 |
| `human_supplied` | 本地直接提交源码，单稿独立验算 |
| `fixed_replay` | 固定草稿序列，用于可重复的失败和修复演示 |
| `real_model` | 宿主显式授权并指定已配置的 HTTP 提供方和模型，且投影的 `allowRealModel` 为真 |

只有获得模型调用与数据发送授权后，才能在 CLI 的 `run` 命令上同时提供 `--task`、`--provider`、`--model`、`--allow-real-model`。凭据只由 [ai-providers](../../tools/ai-providers.mjs) 在服务端解析。请求只发送公开需求和定义，修复另带上一次可编译的源码和诊断。模型无权选择题目、改测试、提交收据或自行通过。未收到明确响应时停止，避免重复调用。收据分列调用、token、未知用量次数、总耗时、模型、编译和验证耗时。缺失的 token 与未知的估价用 `null`。本轮未调用真实模型，回放的通过率和耗时仅描述本地管线。

## 主线串行接入

1. 在 `vite.config.ts` 的开发服务器 `connect` 分支创建一次 `capabilityDevMiddleware()` 并注册到 `server.middlewares`。保持回环和同源限制，不随静态页面提供服务。先与 P1-B 合并重复的版本化契约。
2. 在 `src/habitat/app.ts` 获取最新公开投影，提交后释放前台会话。取消时立即调用同一客户端的 `cancel`。收到候选后用 `client.evaluate(candidate, latestProjection)` 检查本地取消、截止时间和身份。无关物件移动可保留，目标消失、换代或更换 `instanceOf` 返回 `stale_target`。同 ID 和摘要已装返回 `already_installed`。
3. `eligible` 只代表可以继续检查。用 `await reverifyPackage(candidate.package, hostCases, signal)` 独立复验，按最新输入重新预演。复核任务状态、当前授权、适用标签、效果和版本冲突，再读一次目标并同步判断。只向 P1-B 的宿主安装入口提交已复核的新绑定，保留用户当前房间和一步撤销。不得用启动时的整份快照覆盖现状。
4. 在 `.github/workflows/ci.yml` 的 `verify` 作业加入 `node tools/capability-dev-check.mjs --browser`。现有 `npm test` 会收集 `tests/capability-dev*.test.ts`。单独的 HTTP、真实房间移动和 Chrome 验证脚本仍需该接线。
