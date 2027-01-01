# 十分钟添加一套社区造型

十分钟是上手目标。陌生作者与轻量模型独立盲测仍待测。
B1 对应 GNM Real 的礼服造型。现有角色档案和社区配方可以分开保存。

## 1. 新建目录

只新增 `public/plugins/aesthetic-packs/berry-dusk/recipe.json`。
目录名和 id 一致，使用小写英文短名。文件上限 8 KiB。

## 2. 写一份声明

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

至少填一项变化，省略的项目保持原样。不要加入脚本、网址或私有模型。

| 字段 | 允许值 |
| --- | --- |
| lipFinish | gloss 水光、satin 缎光、matte 柔雾 |
| tint | 六位十六进制唇色 |
| hosiery | sheer15、sheer20、silk40、opaque80 |
| lustre | natural、pearl |

厚度是外观预设，未按真实织物透射率校准。
插件经 S0 声明到 AI 工具目录，AI 只能提出预览。使用者确认一次才能落档。

## 3. 校验并试用

```sh
node --import tsx --test tests/aesthetic.test.ts
```

重新启动开发服务或重新构建。进入山海谷，选择写实伴侣和缎面礼服。
在「房间应用 → 更衣镜」试用「暮色莓果」。也可以向已启用的本机模型说“试用整套暮色莓果”。
选特写查看，再取消或采用。采用后可一次撤销整套变化。
导出的 HTML 用按钮离线试妆。停用插件会撤下该配方，已采用的材料状态按摘要恢复。
要卸载，删除自己的目录并重建。不要改角色、规划器或宿主。

如果没有看到配方，检查目录和 id、角色类型、礼服槽位及插件开关。
声明校验失败时检查枚举值和色号。不能用未注册的字段添加新几何。
