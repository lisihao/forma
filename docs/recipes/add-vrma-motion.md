# 十分钟给 Forma 添加一段 VRMA 动作

十分钟是上手目标。陌生真人与外部轻量模型的独立盲测仍待测。
Forma 自身采用 [MIT + NO CLAUDE License (MITNC-1.0)](../../LICENSE)（`LicenseRef-MITNC-1.0`）。第三方素材沿用[各自许可](../../public/NOTICES.txt)。
请先完成[环境准备](../community-quickstart.md)，在仓库根目录操作。

## 1. 建立文件夹

先用仓内[原创 CC0 动作](../../public/plugins/motion-packs/horizon/NOTICE.txt)练习。复制动作时同时保留来源记录。
```sh
mkdir -p public/plugins/motion-packs/my-lookout
cp public/plugins/motion-packs/horizon/horizon.vrma public/plugins/motion-packs/my-lookout/clip.vrma
cp public/plugins/motion-packs/horizon/NOTICE.txt public/plugins/motion-packs/my-lookout/NOTICE.txt
```

## 2. 写声明

把下面的 JSON 保存为 `public/plugins/motion-packs/my-lookout/motion.json`。目录名必须与 `id` 完全相同。

```json
{
  "format": "forma.motion/1",
  "id": "my-lookout",
  "title": "举手望远",
  "description": "在站姿下抬手挡住阳光，转头看远处。",
  "phase": "standing",
  "mask": "torsoArms",
  "file": "clip.vrma",
  "seconds": 4.8,
  "credit": "Forma contributors · Horizon · CC0-1.0 · 仅改文件名与展示名称"
}
```

## 3. 校验、构建与试用

```sh
node tools/community/check-pack.mjs public/plugins/motion-packs/my-lookout
npx --no-install vite build
```

打开[山海谷工作室](../community-quickstart.md#试玩)，在「房间应用 → 仪态」点「举手望远」。
看角色是否在站立时抬手，动作结束后交还控制。新包复用的是示例动作，换成自有动作后需如实改署名与时长。

`phase` 可选 `standing`、`seated`、`both`。全身动作只能用 `standing`，坐着时请先起身。
文件必须是归一化 T 姿态的单动画 VRMA，不能包含几何或外链，最大 4 MiB。
时长为 0.6–20 秒，声明与文件的误差不超过 0.035 秒。骨区内至少要有一条有效旋转轨道。
`motion.json` 上限 8 KiB，`NOTICE.txt` 上限 64 KiB。

删除自己新增的文件夹后重新构建并刷新网页即可卸载。已导出的离线文件保留当时的版本。

## 选择骨区和位移

| `mask` | 可写骨区 |
| --- | --- |
| `neckHead` | 头、颈 |
| `torsoHead` | 再加脊柱，保留双臂 |
| `torsoArms` | 再加肩、臂、腕，保留手指。旧版 Horizon 沿用这一项 |
| `upperBody` | 再加双手 30 根指骨。未提供的轨道保留演员本身的姿态 |
| `fullBody` | 再加骨盆、双腿、脚和脚趾。至少提供骨盆与双侧大腿、小腿、足部旋转 |

可选的 `rootMotion` 缺省为 `none`。只有全身动作允许读取骨盆位移，其他骨骼禁止写平移。

| `rootMotion` | 运行结果 |
| --- | --- |
| `none` | 不读取骨盆平移轨道。全身动作仍使用骨盆旋转 |
| `inPlace` | 保留局部重心偏移与起伏，剔除首尾水平净位移 |
| `vertical` | 只保留上下位移，适合起跳和落地 |
| `planar` | 将水平位移投到角色起始朝向，同时保留局部上下起伏 |

后三项需要 `hips.translation`。MotionDirector 独占世界位置与朝向，结束后交回控制，保留转身结果。交接时只淡出局部姿态。当前支持双足、规范化 T 姿态、平地上的站立片段。支撑由足底高度估计，未实现台阶、障碍规避或任意地形适配。

## 把 Ajian Motion 的原始 JSON 转为 VRMA

只下载你要转换的[独立动作 JSON](https://github.com/Ajian-Motion/ajian-motion/blob/v6.5.0/docs/FORMAT.md)，源文件留在仓外。下面以保存到下载目录的 [Spring.json](https://github.com/Ajian-Motion/ajian-motion/blob/v6.5.0/Motions/JSON/jump/Spring.json) 为例。命令把输入摘要、骨数、时长、输出字节和 SHA-256 写入仓外清单。

```sh
node tools/motion/ajian-to-vrma.mjs "$HOME/Downloads/Spring.json" "$HOME/Downloads/spring.vrma" > "$HOME/Downloads/spring-check.json"
```

每帧由米制骨盆坐标和 51 组 XYZW 局部四元数组成。v6.5.0 稠密文件按 `duration × 帧序号 / (帧数 − 1)` 恢复等距时间，含首尾。转换器反射 X 轴，分别变换父骨和子骨的静息基底，归一化四元数并保持相邻帧同半球。输出保留全部旋转和骨盆平移。播放时才应用掩码。

- [挥手问候](../../public/plugins/motion-packs/ajian-wave/) 用 `upperBody`，51 条旋转中采用 42 条，含 30 条指轨。
- [原地转身](../../public/plugins/motion-packs/ajian-turn/) 用 `fullBody` 与 `inPlace`，双脚交替支撑。
- [原地跳跃](../../public/plugins/motion-packs/ajian-jump/) 用 `fullBody` 与 `vertical`。打开[黄昏山海谷](../community-quickstart.md#试玩)，等开场动作结束，输入「原地跳跃」即可复演。

三条动作来自 [Ajian Motion v6.5.0](https://github.com/Ajian-Motion/ajian-motion/tree/v6.5.0)，动作数据沿用[上游 MIT 许可](https://github.com/Ajian-Motion/ajian-motion/blob/v6.5.0/LICENSE)。每个包的 `NOTICE.txt` 都有原文件名、固定提交、双摘要、转换说明和完整署名。未使用 Ajian 角色、预览器或道具。Forma 自身仍采用 [MIT + NO CLAUDE License (MITNC-1.0)](../../LICENSE)（`LicenseRef-MITNC-1.0`）。
