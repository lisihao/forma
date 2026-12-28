# 窗畔书房与游戏机

插件通过 S0 注册 `co-built-home` 世界和 `home-console` 控件。以
[可运行的 World IR](../../examples/habitat/co-built-home.world.json) 为起点。
控件实例名为 `home_console`，它的 `config` 由 [homeSchema](config.ts) 校验。

- `anchors` 给出游戏机、挂钩和渡口拾取点的世界坐标，单位为米。
  `userAvatar` 和 `aiCompanion` 各有独立的固定标识、能力与分场景投影。
- `time` 可选 `day`、`dusk`、`night`。控件的只读绑定 `night` 在夜晚为 1，
  桌灯和窗景按时段混光。窗边挂件由 World IR 的 `lampGlow` 规则驱动。
- `style` 可选 `anime`、`cinema`、`glamour`，只影响呈现。宿主把每次编辑的
  快照交给 `WorldInstance.sync`，显示过程不写入游戏分数、收藏或规则。
- `cartridges` 接受 1 至 8 张不同 ID 的卡带。当前只有 `star-ferry` 一种玩法。
  将 `reward` 改为 `asset://forma/moon-chime@1`，即可改领奖励。
  [挂件契约](../widget-keepsake/README.md)说明了如何使用公开的 S8 参数。

## 窗景来源

白天和黄昏的远景裁自仓库已有的
[Venice Sunset](../../docs/places/scenery.md)（Greg Zaal，Poly Haven，CC0）。
保留的角度适用于窗景，夜间由着色器合成星空和水面。可在仓库根目录重新生成。

```sh
cwebp -quiet -m 6 -q 90 -sharp_yuv -crop 2212 1064 4260 1802 -resize 2048 0 public/places/sunset.jpg -o public/plugins/world-co-built-home/lagoon.webp
node tools/habitat.mjs check-plugin plugins/world-co-built-home
```

项目源码与原创几何采用 MITNC-1.0。内置角色及既有资源沿用各自的[许可与署名](../../public/NOTICES.txt)。
