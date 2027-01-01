# 用一个文件夹给山海谷加光绘技能

只需一个 JSON 文件。现有 S0 插件负责注册、渲染、AI 工具发现和离线分享。

1. 在 `public/plugins/showcase-packs/` 新建一个目录，例如 `rose-arc`。
   名称以小写字母开头，可含数字和短横线，最多 32 个字符。
2. 在目录里放一份 `skill.json`，让 `id` 与目录名相同。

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

   `palette` 可选 `sunset`、`glacier`、`rose`。星芒数为 5–16 的整数，
   旋转量为 −2 至 2，种子为 1–65535 的整数。只接受声明数据，文件不超过 4096 字节。
3. 在仓库根目录执行 `npm run build && node tools/showcase/check.mjs`。
   检查会核对离线工具目录与每个文件夹，并播放按 ID 排序的首个社区效果。
   运行 `npm run dev`，打开 `/showcase.html`，点输入框左边的轨道图标，
   或输入「施展玫瑰星弧」。本机模型可从工具目录选择它，离线时直接按名称匹配。

示例 `moon-tide` 随仓库提供。删除某个技能的文件夹后重新构建即可从新版本中移除。
此前导出的独立网页保留了导出时的配方，可以断网重放。
