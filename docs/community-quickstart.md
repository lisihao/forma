# 十分钟给山海谷加一项新能力

在甲板上试试自己配色的光绘，或让伴侣换上你剪裁的礼服。选一条路线即可。四类包都由构建器扫描，声明里只写数据，无需改宿主、登记插件或配置外部模型。

Forma 自身采用 [MIT + NO CLAUDE License (MITNC-1.0)](../LICENSE)（`LicenseRef-MITNC-1.0`），含排除条款。第三方组件与资产沿用[各自许可](../public/NOTICES.txt)。

## 环境准备

使用本分支源码、Node.js 22.14 以上和支持 WebGL 2 的浏览器。第一次安装依赖可能需要联网。已有工作副本时可跳过克隆，直接在项目根目录安装依赖。

```sh
git clone --branch feat/b4-community-launch-pack --single-branch https://github.com/lisihao/forma.git
cd forma
npm ci
```

## 选择一个文件夹

| 想做什么 | 照着做 | 构建后在哪里看 |
| --- | --- | --- |
| 配一套唇妆和黑丝 | [暮色莓果 · 13 行 JSON](recipes/add-aesthetic-recipe.md) | 工作室 → 写实伴侣 → 房间应用 → 更衣镜 |
| 改裙长、裙摆和褶数 | [梅雨 · 9 行 JSON](recipes/add-garment-pack.md) | 更衣镜试穿，或在黄昏场景输入「换上梅雨」 |
| 画出六道玫瑰色星芒 | [玫瑰星弧 · 8 行 JSON](recipes/add-showcase-skill.md) | 黄昏场景输入「施展玫瑰星弧」 |
| 给伴侣加一段抬手动作 | [举手望远 · 11 行 JSON 和两个文件](recipes/add-vrma-motion.md) | 工作室 → 房间应用 → 仪态 |

每篇教程都包括建目录、可直接保存的声明和两条命令。`id` 与目录名相同，标题请取一个独特的新名字。示例「举手望远」复用仓内 [CC0 原创动作](../public/plugins/motion-packs/horizon/NOTICE.txt)，演示另一个独立动作包的注册与加载。

## 试玩

完成教程第 3 步后，在项目根目录启动静态预览。保持此终端运行。

```sh
npx --no-install vite preview --host 127.0.0.1 --port 4173 --strictPort
```

- [黄昏山海谷](http://127.0.0.1:4173/habitat.html#dusk-showcase) 打开即用。点左侧圆环翻看其他灵感，顶部的风和座椅按钮控制海风与坐姿。画完圆可点「把这个技能教给她」，再点右上方「分享离线作品」。下载的 HTML 可以断网打开，输入「再放一次星潮」。
- [山海谷工作室](http://127.0.0.1:4173/habitat.html#seaside-residence) 可在伴侣面板选「写实伴侣（GNM）」，再从「房间应用」进入更衣镜。动作教程也可以用默认的 Pilot 直接试。
- 修改、增加或移出文件夹后，在另一个终端重新运行 `npx --no-install vite build`，刷新预览。静态预览和已下载的离线文件都不会自动跟随源码更新。分享新版前请重新导出。

## 定位报错

校验一个包时传入**目录**，不要传 JSON 文件。可传多个目录，不带参数则检查四类已安装的包。只要有一项失败，命令就会返回非零退出码。

```sh
node tools/community/check-pack.mjs public/plugins/showcase-packs/moon-tide
```

| 提示 | 下一步 |
| --- | --- |
| `id` 与目录不符 | 两处都改为同一个小写短名，检查是否与现有包重名 |
| `effect.rays` 或 `cut.lengthMm` | 按对应教程给的范围调整数值，数字不要加引号 |
| `seconds` 与文件时长不符 | 对照命令打印的实测时长修改声明，检查所选骨区是否有旋转轨道 |
| 校验通过却没看到入口 | 确认构建目录与预览目录一致，重新构建、刷新，再核对场景、角色和菜单 |

## 验证边界

自动化净室验证 4/4 通过；陌生人类开发者真人盲测与外部轻量模型（Flash 等）盲测仍待测。

在临时副本中，脚本按教程新建文件夹，校验、重建、在 Chrome 里实际采用或播放，再移除、重建并在新会话复查原包。四次卸载均恢复到同一构建摘要。十分钟是给新人的设计目标，自动执行用时不代表人的阅读和创作耗时。

## 分享前

请保留 Forma [许可全文](../LICENSE)与第三方署名。Three.js、NixieFX 使用 MIT，Google GNM Body 使用 Apache-2.0。ACCAD 动作沿用 CC BY 3.0，Mesh2Motion 动作沿用 CC0，详见[动作来源](../public/plugins/motion-poise/NOTICE.txt)。自带素材请单独核对分发权限。参见[贡献指南](../CONTRIBUTING.md)。
