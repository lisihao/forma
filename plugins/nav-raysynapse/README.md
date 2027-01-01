# 甲板步行导航

打开 `/habitat.html#dusk-showcase`，等开场动作结束，点右上角座椅图标，再选「行走路线」。选观海椅后可以试三种操作。

- 先点「放花箱」，再点「走近落座」。俯视可看路径，落座后点「平视」看近景。
- 清空花箱后开始走，等她走出几步，再把滑杆拖到靠右的位置。旧路线被挡住时，青色点线标出从当前位置开始的新路线。
- 出发前放置隔断。通道封死时，宿主返回 `blocked / unreachable`，不执行落座。清空障碍后可停用「自动绕行」以复核直行回退。

导出前布置花箱，打开单文件后可直接输入「绕过花箱，去观海椅坐下」。本机开发态可以让已启用的 Apple 模型从 `aiManifest` 选择目标。离线版按座椅名匹配，自行计算路径。

## 接入其他世界

1. 在世界的 `navigation.pedestrian(view)` 声明 `provider: 'raysynapse'`、地面、人物半径与高度、固定家具。地面接受矩形界限或三角网格，单位为米，Y 轴向上。见 [纯数据契约](../../src/navigation/types.ts)。
2. 通过 `publishObstacles(scene, owner, boxes)` 更新一组有稳定 ID 的有向包围盒。卸载时传空数组。挂载的椅子从真实坐垫读取位置与朝向，目标椅允许进入落座区，椅背仍为障碍。
3. 通过现有 `motion.walk` 或 `motion.sit` 请求行动。只有 `MotionDirector` 推进角色根位置和步幅。导航插件只返回数据。障碍集变更后先检查剩余路线，仅在失效时重算。部分路径不算到达。

安装版本固定为 `raysynapse@0.1.0-alpha.14`。仅导入 `raysynapse/navigation`，第一次寻路加载独立的导航 Wasm。单文件提前收纳这些字节，使用时才初始化。渲染沿用 Three.js WebGL2。见 [第三方许可](NOTICE.txt)。

## 复核

构建后执行 `node tools/navigation/check.mjs`。设置 `FORMA_CI_SWIFTSHADER=1` 可走软件渲染。净距按水平圆盘扫过整段路径与花箱的有向矩形计算，衣料间隙和脚锁分别由服装与步态模块记录。该测量不覆盖衣料与所有家具的逐三角形碰撞。
