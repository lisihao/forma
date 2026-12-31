# 山海谷工作室首周原型

打开 `/habitat.html#seaside-atelier`，或从左上角「选择应用」进入「山海谷工作室」。从画面中点窗框、格栅或玻璃，打开「部件透视」。也可以点右上角「透视台」里的「查询物件与部件」。

![围桌，西窗橡木与东窗金属共用同一份参数化构件](seaside-atelier/desk.webp)

## 三分钟试做

1. 在「查找场景物件」输入「格栅」。两条结果分别属于西窗与东窗。选择 `west--screen`，允许本地读数工具读取列明的字段。
2. 将西窗净宽从 2,400 mm 改为 2,900 mm。最大间距为 160 mm 时，遮阳格栅从 6 片变为 7 片。东窗保持 1,700 mm 和 4 片。撤销后再重做，检查同一部件的新读数。
3. 展开「对照本地尺寸表」，选择带表头的 CSV 或 TSV。下例按毫米记录，选择 width 并单独授权此列。改窗宽后观察匹配的行数。撤销部件读取会移除匹配结果，撤销列读取会移除列统计。关闭面板清空临时表和授权。

```csv
width,label
2400,west
1700,east
```

4. 切到东窗，将圆角拉到零，换石材，关闭「精细材质」。两个实例仍然可以独立选中，西窗没有跟着改。导出 HTML，在断网环境重开，原来的部件编号、尺寸和材质仍在。重新授权后可以读取新的尺寸。
5. 试试「窗角」「坐席」「夜景」。窄屏打开面板时，所选模型移到面板上方的取景区域。坐席为窗前的低位观察机位，本周没有生成完整客厅。

| 窗角 | 坐席 |
| --- | --- |
| ![窗角，局部材质与结构](seaside-atelier/corner.webp) | ![窗前低位机位](seaside-atelier/lounge.webp) |
| **夜景** | **选中遮阳格栅** |
| ![山谷夜景](seaside-atelier/night.webp) | ![修改窗宽后授权读到七片格栅](seaside-atelier/selected.webp) |

[390 × 844 Chrome 触控模拟](seaside-atelier/mobile.webp)

## 从声明到可见结果

- [32 行 World IR](../../examples/habitat/seaside-atelier.world.json) 在已有临海山谷中声明两扇窗。通过 `assembleAssets`、`openHabitat` 和 S0 [窗墙插件](../../plugins/widget-facade/index.ts) 装配。两件共用同一生成器，使用不同的宽度、圆角、朝向与材质。无单独的 Three.js 应用或预渲染建造序列。
- [S0 接口](../../src/plugins/types.ts) 允许世界登记 inventory，控件通过 describe 发布语义参数、部件与操作，通过 parameters 提供有限的编辑项。[投影](../../src/world-query/components.ts) 在原有 queryWorld 上查询，使用物件 ID 加部件键和 partOf 关系。未声明部件的控件仅给出根身份，不把配置全文交给读取方。
- 两个窗墙各 7 个可点选部件。另有木桌、笔筒、唱机、伴侣、灯塔、临水亭与两艘帆船，均可查到[语义锚点](../../plugins/world-coastal-valley/inventory.ts)。地标使用代理位置与范围。山谷地标不会因此自动获得编辑器或物理动作。草叶、每个三角面、单片格栅没有独立身份。
- [授权接口](../../src/world-query/read-access.ts) 按读取方、实例、字段和单列授权。作用域仅限当前工作台的本地读数工具。读取前从当前投影重查，未授权、数据缺失、失效和非法数值分开处理。若两次观察之间删除并重新创建同 ID、同来源的物件，本接口无法单凭快照识别换代。这里没有给任意第三方代码或模型开放现场数据。
- [参数模型](../../plugins/widget-facade/model.ts) 按毫米编辑，计算使用米，桌面缩比 0.18。格栅占窗宽的 36%，片数按覆盖宽度除以最大间距后向上取整，下限为两片。一个参数编辑通过 editHabitat 产生单条事务。liveWorldIR 和离线导出都读同一版本。
- [SDF 原型](../../src/spatial/sdf-opening.ts) 通过有符号距离场表示墙体减圆角通孔，求开口零等值线、三角化并沿厚度挤出带法线和米制 UV 的网格。仅限贯穿式圆角矩形开洞。转换在 CPU 上完成，显示使用 WebGL 2。改间距只重建遮阳格栅，改宽度重建相关结构，换材质复用几何。
- [建筑材质](../../plugins/material-matsynth/architectural.ts) 含橡木、灰泥、石材、拉丝金属、玻璃、水面。前四种使用现有 Matsynth Wasm 贴图，后两种使用物理材质参数。橡木同时用在窗框、格栅与长凳上。玻璃和水面尚无独立折射、动态水模拟或专用反射管线。

## 画质与成本基线

[机器可读基线](seaside-atelier/baseline.json) 记录场景朝向、相机位置、光照时间、DPR、渲染指标与源图摘要。代码版本 `c671c37`，Apple M4，Chrome 159，ANGLE Metal，WebGL 2 与 AgX。桌面浏览器 1440 × 900，画布 1440 × 745，DPR 1。前三个机位在 09:25，夜景在 20:18。保留 2,400 mm 与 1,700 mm 的原始组合，避免用编辑后的模型冒充前后画质对照。

| 机位 | 场景绘制 | 场景三角面 | 该帧阴影绘制 | 该帧总绘制 |
| --- | ---: | ---: | ---: | ---: |
| 围桌 | 84 | 2,039,475 | 41 | 125 |
| 窗角 | 80 | 2,298,588 | 41 | 121 |
| 坐席 | 80 | 2,094,333 | 41 | 121 |
| 夜景 | 84 | 2,039,475 | 41 | 125 |

这些数包含山谷、角色和工作台。窗墙本身分别为 7,122 和 6,522 个三角面。改变太阳时刻会更新阴影。纯环视新增阴影更新 0。桌面、断网文件和触控模拟三个停稳后约 1.1 秒的观察窗口均无新增 rAF、GL 绘制或帧。单文件 15,012,680 字节。离线重开无 HTTP。应用内模型调用和输入输出 Token 均为 0，测试运行的是确定性生成与本地规则。没有测独立 GPU 帧时和手机温升。

参考目标分别来自 [Tykra](https://x.com/ty_kra_lab/status/2135005611016523997) 的室内细节与材质切换、[Solstice Metropolis](https://solstice-metropolis.pages.dev/) 公开的镜头和光线控制、[Niel](https://x.com/nieltenghu/status/2137926399197376645) 的体素与刚体交互。当前只建立 Forma 自身的基准。未验证参考项目的完整实现或等效画质。后续在同机位依次对比间接光、玻璃与水面、WebGPU。实际 Gmail、照片生成住宅、任意新程序驱动物件均未接入本原型。

## 复验

```sh
npm run build
node tools/habitat.mjs check-plugin plugins/widget-facade
node tools/atelier-check.mjs
```

[验收脚本](../../tools/atelier-check.mjs) 使用本机构建与 Chrome，通过真实点击、控件、下载和离线重开操作。输出写到 `test-results/atelier/`。其中 Atelier.html 是刻意改到 2,900 mm 之后导出的接收者版本。首次体验请从原声明打开。
