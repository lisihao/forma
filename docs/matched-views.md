# 同分辨率、同任务和能耗对照

以 Apple M4、macOS 27.2 和 Chrome 159.0.8154.113 运行。以下测量使用开发版本的客厅和真实生产构建。逐轮时间、抽样一致性、相机与动作记录见 [studio-metrics.json](studio-metrics.json)。背景任务和机器热状态没有强制固定。

## R09 固定 480 × 320 的几何探针

在常色背景上放两个互相遮挡、部件编号相同且所有者不同的简单物件。相同的六组相机与物件位置分别用两条渲染路径绘制。每轮交换先后次序，共三轮，设备像素比为 1。浏览器暴露四个硬件线程，CPU 使用三个工作线程。GPU 为 Apple M4 上的 ANGLE Metal。Wasm 的 SHA-256 为 `2e213399fd37f8dc893484c2fa9b374805f7746139f32a4be6feca5c7b714384`。

| 每条路径 18 帧 | 中间偏低的样本值 | P95 |
| --- | ---: | ---: |
| CPU / Wasm | 2.0 ms | 6.4 ms |
| WebGL 2 | 1.6 ms | 4.4 ms |

时间取渲染器报告值，含 GPU 读回，排除页面与浏览器启动。脚本逐帧检查内部尺寸。每帧 1,040 个采样点，共比较 18,720 对。两侧的部件、所有者与版本均一致。独立射线判定命中 1,578 次，其中 648 次前后遮挡，138 次命中可见后物。未发现独立物件错误或超过 2 cm 的深度错误。两侧命中深度最大差约 0.86 mm。每帧平均 RGB 绝对差在 0.957–0.994 之间，取值范围 0–255。六个空闲观察窗口均无重绘。

这组测试比较两种实现，不能当作复杂房间的显示帧率、专用 GPU 能耗或全量与优化开关的对照。

## R09 客厅里的真实操作

窗口 1440 × 900。默认房间、人物与商品。交替执行 GPU 和禁用 WebGL 的软件路径，各三轮，每轮使用新页面。下表为三轮中位值。首次观测房间或人物的轮询间隔是 50 ms。拖动脚本发出 24 次动作，持续约 1.2 秒，数字描述本段操作中的画布更新频率，不能推导峰值 FPS。

| 指标 | GPU 路径 | CPU 路径 |
| --- | ---: | ---: |
| 首次观测房间 | 135 ms | 255 ms |
| 首次观测人物 | 234 ms | 255 ms |
| 拖动镜头时的房间更新 | 19.6 次/秒 | 18.3 次/秒 |
| 拖动沙发时的房间更新 | 17.7 次/秒 | 16.2 次/秒 |
| 运动及停手时观测的两档内部尺寸 | 1440 × 633、2160 × 950 | 707 × 311、1440 × 633 |
| 拖沙发时监测进程的累计 CPU 时间 | 0.53 秒 | 1.91 秒 |
| 拖沙发时监测进程的归因能耗 | 0.521 J | 8.206 J |
| 约 4 秒空闲，房间和人物新增绘制次数 | 0 / 0 | 0 / 0 |

采样来源是 macOS 提供的进程计数器，包含观测开销。按浏览器、渲染、GPU 进程等类别求和，三轮都能在轮询点读取。短命进程仍可能漏采。GPU 进程的 CPU 计数不能代表 GPU 芯片耗电。两边的内部分辨率、合成和硬件路径也不同。**不能据此宣称整机省电倍数。** 软件路径的价值是兼容性，GPU 在这次试验中承担了更多绘制工作。

## R10 同一目标，三种视图

- 选取非默认商品并加入本地购物篮。列表、平面图和实景图各三轮，9 次都完成。单独比较三款商品价格时，列表三次均能直接找到最低价。
- 找出通道冲突并修复。平面图与实景图各三轮都完成，三次跨视图对照通过。列表需要切换视图，记录为“需切换”，没有当作修复成功。
- 再用三套**假设**宽深与路线、三种不同家具做六组配对，交替执行。12 次修复全部完成，同组的最后姿态及通道余量一致，差异在 1 mm 内。三套房间的最终余量分别约为 10.92、10.07 和 10.39 cm。

| 测试 | 宽 × 深 | 通道中心线两端距左墙 | 物件 |
| --- | --- | --- | --- |
| A | 5.6 × 3.4 m | 4.22 → 5.12 m | LANDSKRONA |
| B | 6.2 × 4.0 m | 4.30 → 5.30 m | VISKAFORS |
| C | 5.0 × 3.6 m | 3.60 → 4.60 m | KIVIK |

这些操作使用合成测量和相同的房间照片。脚本没有比较三户真实家庭、独立网站工具或人的判断时间。证据支持在同一状态上切换视图，尚不能证明用户普遍更快或更喜欢三维界面。

## 复现

从源码仓库完成构建并运行 `npm start`。固定分辨率测试另起临时本机服务。其他脚本以 `FORMA_URL` 为基址。

```sh
node tools/matched-views.mjs
node tools/matched-tasks.mjs
node tools/matched-tasks-rooms.mjs
npm run bench:home
```

原始帧写入忽略的 `.local/closure/matched/`，进程计数写入 `test-results/home/bench/benchmark.json`。公开摘要排除本地路径和进程标识。

## Local human-test protocol and blank record

This is a proposed protocol only: no participants were recruited and no human trials were run. Before a trial, freeze the app/build and fixture hashes, three task sheets and data sources, device, viewport, room measurements, timing method, scoring, stopping rules and question wording. Keep a record locally without identifying information; use random participant codes, do not store names, contact information, screen recordings or other sensitive data by default, and do not transmit results. Secure consent and any applicable approval separately before involving people. The protocol provides no authority to contact or recruit anyone.

1. Have an independent preparer make three comparable task packages with distinct room dimensions and route measurements, multiple products, expected correct prices and acceptable final placements. Reserve untouched packages for later validation. Record the provenance and cost of every photo, page capture, missing measurement, manual correction and calibration. Do not present generated assumptions as measurements.
2. Assign order in advance to balance plan and room conditions across participants and packages. Use equivalent but different problems for repeated conditions to reduce memorization. Include the ordinary website plus its actual 2D tool as a third condition only when it can be configured with the same data and measured fairly. Give equal instructions and practice opportunities; record prior experience and assistance without identifying the participant.
3. Start timing before acquisition and setup for the complete task, then separately mark page preparation, collection and measurement, calibration, creation or discovery of the obstruction, decision, preview, adoption, and verification of the correct local list. Keep setup and conflict creation in the total. A separate pure-price task should require the participant to find the same product prices and identify the cheapest without trial placement. Record every action and wrong answer, including failures, refusals, timeouts, corrections and use of another view.
4. Freeze scoring before collecting results: verify prices and list identity independently, check that the placement meets the specified clearance and other constraints, and report errors alongside time. Preserve first attempts separately from any retries. Report per-condition sample sizes and distributions; avoid claiming a winner when the sample or uncertainty cannot distinguish one.

Copy this empty record locally for each task; blank fields are unknown, not zero:

```text
Study version / frozen build and resource hashes:
Anonymous participant code / task code / assigned condition and order:
Device / viewport / input method / task sheet version:
Room, route, products and independent expected result:
Data source and preparation / measurement / calibration provenance:
Start and finish (local time and zone):
Collection ms / measurement ms / calibration ms / page setup ms:
Fixture or discovery ms / decision ms / preview and adoption ms / verification ms:
Total ms (including setup):
Actions and view switches / assistance:
Observed prices and selected cheapest, if price-only:
Observed final list / placement and clearance:
Independent correctness check / errors / first-attempt outcome:
Timeout, refusal, interruption, missing data or protocol deviation:
Retry identifier, kept separate from first attempt:
Notes with no identifying details:
```
