# 十分钟给写实伴侣加一件礼服

十分钟是上手目标。陌生真人与外部轻量模型的独立盲测仍待测。
Forma 自身采用 [MIT + NO CLAUDE License (MITNC-1.0)](../../LICENSE)（`LicenseRef-MITNC-1.0`）。第三方素材沿用[各自许可](../../public/NOTICES.txt)。
请先完成[环境准备](../community-quickstart.md)，在仓库根目录操作。

## 1. 建立文件夹

参考[绯红夜曲](../../public/plugins/garment-packs/garnet/garment.json)。文件上限 4 KiB。
```sh
mkdir -p public/plugins/garment-packs/plum
```

## 2. 写声明

把下面的 JSON 保存为 `public/plugins/garment-packs/plum/garment.json`。目录名必须与 `id` 完全相同。

```json
{
  "format": "forma.garment-pack/1",
  "id": "plum",
  "title": "梅雨",
  "author": "Studio guest",
  "description": "换上梅子色礼服，窄摆与轻褶",
  "color": "#753652",
  "cut": { "lengthMm": 630, "flareMm": 95, "folds": 9, "depthMm": 12, "trainMm": 50 }
}
```

## 3. 校验、构建与试用

```sh
node tools/community/check-pack.mjs public/plugins/garment-packs/plum
npx --no-install vite build
```

打开 [山海谷工作室](../community-quickstart.md#试玩)，选「写实伴侣（GNM）」。
到「房间应用 → 更衣镜」试穿「梅雨」，采用后试试海风。也可在黄昏场景输入「换上梅雨」。

`lengthMm` 是腰线至下摆的长度（490–850），`flareMm` 是外扩量（30–190）。
`folds` 是褶数（6–20），`depthMm` 是褶深（4–24），`trainMm` 是后摆长度（0–125）。
长度单位为毫米。L1 实时拟合，无需烘焙。可选 `bakedMotion` 仅预留 L2 标识与摘要。

删除自己新增的文件夹后重新构建并刷新网页即可卸载。已导出的离线文件保留当时的版本。
