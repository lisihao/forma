# 十分钟添加一套社区造型

十分钟是上手目标。陌生真人与外部轻量模型的独立盲测仍待测。
Forma 自身采用 [MIT + NO CLAUDE License (MITNC-1.0)](../../LICENSE)（`LicenseRef-MITNC-1.0`）。第三方素材沿用[各自许可](../../public/NOTICES.txt)。
请先完成[环境准备](../community-quickstart.md)，在仓库根目录操作。

## 1. 建立文件夹

小写英文短名，文件上限 8 KiB。
```sh
mkdir -p public/plugins/aesthetic-packs/berry-dusk
```

## 2. 写声明

把下面的 JSON 保存为 `public/plugins/aesthetic-packs/berry-dusk/recipe.json`。目录名必须与 `id` 完全相同。

```json
{
  "format": "forma.aesthetic-recipe/1",
  "id": "berry-dusk",
  "title": "暮色莓果",
  "description": "莓果色缎光唇和柔和的 40D 黑丝。",
  "author": "你的名字",
  "changes": {
    "lipFinish": "satin",
    "tint": "#932f53",
    "hosiery": "silk40",
    "lustre": "natural"
  }
}
```

## 3. 校验、构建与试用

```sh
node tools/community/check-pack.mjs public/plugins/aesthetic-packs/berry-dusk
npx --no-install vite build
```

打开 [山海谷工作室](../community-quickstart.md#试玩)，选择「写实伴侣（GNM）」和礼服。
在「房间应用 → 更衣镜」点「暮色莓果」，查看唇部或鞋口，再点「采用造型」。可一次撤销。

在 `changes` 中至少填写一项，其余项目沿用当前值。厚度是视觉预设。
`lipFinish` 可选 `gloss`、`satin`、`matte`，`tint` 是六位十六进制色号。
`hosiery` 可选 `sheer15`、`sheer20`、`silk40`、`opaque80`，`lustre` 可选 `natural`、`pearl`。

删除自己新增的文件夹后重新构建并刷新网页即可卸载。已导出的离线文件保留当时的版本。
