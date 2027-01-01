# 用一个文件夹给山海谷加光绘技能

十分钟是上手目标。陌生真人与外部轻量模型的独立盲测仍待测。
Forma 自身采用 [MIT + NO CLAUDE License (MITNC-1.0)](../../LICENSE)（`LicenseRef-MITNC-1.0`）。第三方素材沿用[各自许可](../../public/NOTICES.txt)。
请先完成[环境准备](../community-quickstart.md)，在仓库根目录操作。

## 1. 建立文件夹

名称以小写字母开头，可含数字和短横线，最多 32 个字符。文件上限 4 KiB。
```sh
mkdir -p public/plugins/showcase-packs/rose-arc
```

## 2. 写声明

把下面的 JSON 保存为 `public/plugins/showcase-packs/rose-arc/skill.json`。目录名必须与 `id` 完全相同。

```json
{
  "format": "forma.showcase-skill/1",
  "id": "rose-arc",
  "title": "玫瑰星弧",
  "description": "在脚边展开六道玫瑰红色星芒。",
  "author": "你的名字",
  "effect": { "palette": "rose", "rays": 6, "twist": 0.8, "seed": 108 }
}
```

## 3. 校验、构建与试用

```sh
node tools/community/check-pack.mjs public/plugins/showcase-packs/rose-arc
npx --no-install vite build
```

打开[黄昏山海谷](../community-quickstart.md#试玩)，输入「施展玫瑰星弧」。
检查六道玫瑰色星芒。也可以点输入框左侧的「其他灵感」切换选项。已安装的标题可直接离线匹配。

`palette` 可选 `sunset`、`glacier`、`rose`。
`rays` 是 5–16 的整数，`twist` 在 −2 到 2 之间，`seed` 是 1–65535 的整数。

删除自己新增的文件夹后重新构建并刷新网页即可卸载。已导出的离线文件保留当时的版本。
