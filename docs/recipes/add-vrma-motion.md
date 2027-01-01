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

`phase` 可选 `standing`、`seated`、`both`，`mask` 可选 `neckHead`、`torsoHead`、`torsoArms`。
文件必须是归一化 T 姿态的单动画 VRMA，不能包含几何或外链，最大 4 MiB。
时长为 0.6–15 秒，声明与文件的误差不超过 0.035 秒。骨区内至少要有一条有效旋转轨道。
`motion.json` 上限 8 KiB，`NOTICE.txt` 上限 64 KiB。

删除自己新增的文件夹后重新构建并刷新网页即可卸载。已导出的离线文件保留当时的版本。
