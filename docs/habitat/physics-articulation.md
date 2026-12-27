# 活体工坊 · 开门暖杯，拉开抽屉收纳

运行 `npm run dev`，打开 `/habitat.html#living-mechanics`。也可从首页 Play 或顶部空间菜单选择「活体工坊」。[这份蓝图](../../examples/habitat/living-mechanics.world.json)放了四件物品，白瓷杯和墨瓷杯共享一份几何。

## 亲手试一次

1. **先点桌上的白瓷杯。** 关门时会提示「请先打开箱门」，杯子留在桌上，也不会多出一步撤销。点门，再点杯子。门开到 60° 才允许放取，完全打开为 105°。
2. **点铜拉手，再点墨瓷杯。** 抽屉拉出 0.15 m 后允许放取，最大行程 0.26 m。再点拉手推回抽屉，杯子跟着移动，收纳数保持为 1。

![箱门敞开，白瓷杯在烤盘上，墨瓷杯在拉出的抽屉内。面板同时显示两个槽已占用。](physics-articulation/open.webp)

3. **关上装有白瓷杯的箱门。** `oven_slot_closed == 1` 触发暖杯灯、管家提示和「暖杯中」状态。此时取杯会被拦下。开门熄灯，空箱关门也不会亮。

![关门后的暖光透过视窗照在杯口，烤盘显示锁定，底栏提示开门即可停止。](physics-articulation/warming.webp)

4. **拉开抽屉，把 L1 切到 L2，再撤销一次。** 抽屉合上，灯仍亮着，驱动仍为 L2。重做恢复抽屉位置。切换只影响当前会话，关节与占用随快照保留，蓝图不变。还可用右下角「拆件」查看连杆和部件，合拢后继续操作。

![L2 动力学已选中，旋钮 105°，抽屉 0.260 m。顶部回执显示已生成 living-mechanics.urdf。](physics-articulation/dynamics.webp)

## 把机构带到外部工具

在「物理与关节」点 **导出 URDF**。Chrome 下载的 `living-mechanics.urdf` 共 9,397 字节，含 9 个连杆、5 个固定关节、2 个旋转关节、1 个滑动关节和 24 个碰撞盒。两处旋转上限均为 1.832596 rad（约 105°），滑轨上限为 0.26 m。浏览器与 SDK 输出逐字节相同，文件通过 `xmllint` 对 [urdfdom 的 URDF 1.0 提案 XSD](https://github.com/ros/urdfdom/blob/master/xsd/urdf.xsd) 的校验。

URDF 描述零位结构。视觉和碰撞几何取自盒体，惯量由包围盒估算，`effort` 和 `velocity` 暂填 1，实际使用前需标定。当前姿态、槽内占用和业务规则随 Forma 存档保存。参见[导出器与 OpenUSD 语义说明](../architecture.md#机器人描述和场景语义)。

## 实测记录

2026-12-27，Apple M4，macOS，Node 24.13.0，Chrome 159.0.8154.113，WebGL 2。以下为同一蓝图的结果。动作耗时是按 10 ms 步长累计的仿真时间，静止采样使用浏览器时钟。

| 检查 | 结果 |
| --- | --- |
| L1 内置运动学 | 开门、拉抽屉各 300 ms，平滑到限位。AABB/OBB 检查占用与放置。 |
| L2 动力学插件 | 开门 580 ms、拉抽屉 490 ms，均有止挡回弹，支持重力落槽。只求解约束运动，未加载 Rapier。 |
| L3 仿真桥接 | [内存 JSON-RPC 服务](../../tests/physics-bridge.test.ts)以 L1 为对端，验证 L1 → L2 → L3 → L1、运动中交接、动作、重置、快照恢复及回执丢失。未连接真实 MuJoCo、PhysX、Isaac Sim 或 Genesis 进程。 |
| Chrome 静止采样 | L1 1,104.4 ms、撤销后 1,105.1 ms、L2 1,104.8 ms、窄屏重开后 1,104.6 ms。各窗口均为 0 次 rAF 请求、0 帧、0 次 WebGL 绘制。 |
| 本地静态站 | 工坊在 `/forma/` 下访问 81 条不同路径，[全站巡检](../../tools/pages-check.mjs)覆盖 183 条路径，两次均为 0 个 404。桌面 1440 × 900 与触控模拟 390 × 844 均无横向溢出。 |
| 断网单文件 | 10,618,650 字节。以 `file://` 打开，放取、切换、撤销、重做、拆件、再次导出和重开均通过。0 次 HTTP(S) 请求、0 个页面或控制台错误。预制场景未调用模型，0 Token。 |

<img src="physics-articulation/phone.webp" width="390" alt="Chrome 390 × 844 触控模拟。离线重开并关门后两只杯子仍在各自槽内，物理面板显示烤盘锁定与抽屉行程。">

两件新资产在本机用 Sculta 0.5.1 生成，均通过水密与严格检查。茶焙箱有 23 个部件、3,500 个三角形，账册柜有 9 个部件、832 个三角形。两份[预编译模型](../../public/assets/hub/mechanics-models.json)共 226,162 字节。玩家无需安装 Sculta。用相同依赖和打包工具从 `ccf4b3c` 重建对照，Habitat 离线播放器模板从 1,162,262 增至 1,187,537 字节，增加 25,275 字节，不含场景资源。

## 复现

安装仓库依赖和 Chrome，运行 `npm run check && npm test && npm run build`。本次启用了 [CI 中的 Chrome 测试开关和本地预览服务](../../.github/workflows/ci.yml)，827 项测试通过，0 跳过。干净检出时先构建一次，补齐 CLI 测试使用的 `dist` 文件。

再执行 [`node tools/physics-check.mjs`](../../tools/physics-check.mjs)，脚本从本地静态站下载 HTML，在断网浏览器上下文中回放并输出测量结果。加 `--deliver` 需要本机 `cwebp`，会更新上面四张实拍图，并将 `Living-Mechanics.html` 和 `living-mechanics.urdf` 保存在 Git 忽略的 `deliverables/Habitat-Q3.5-Physics/`。窄屏图来自 Chrome 触控模拟，实体手机尚未测试。
