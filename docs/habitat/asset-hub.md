# 把咖啡馆的航标灯搬到山海茶会

运行 `npm run dev`，打开 `/habitat.html#world`，选 **茶席倒水 → 进入这座世界**。桌上有一把壶和五只空杯。右上角的 **资产库** 可搜索[公共目录](../../public/assets/hub/catalog.json)里的资产，包括[活体工坊](physics-articulation.md)的茶焙箱和账册柜，也能切到当前浏览器的本地库。要检索外部 OpenUSD 资产并用 CLI 按需拉取，见 [NVIDIA SimReady 索引](simready-assets.md)。

1. 搜索「航标灯」，选择潮汐咖啡馆的 **预算航标灯**。预览图展示模拟触发效果，图下方的验算结果取自当前世界。
2. 把触发条件从 `spent >= 800` 换成 `cup5_level >= 1`，动作选「亮灯」，点 **装进当前世界**。
3. 每次点一下壶，等它回位。前四杯灯灭，第五杯满时灯罩亮起。点 **撤销**，第五杯变空，灯熄灭，前四杯不变。

![搜索航标灯，预览独立发光的灯罩，用当前茶席第五杯的水位重绑](asset-hub/search.webp)

![同一机位实拍。上图四杯已满，右侧第五杯为空，灯灭。下图五杯已满，灯亮。](asset-hub/four-five.webp)

## 把改装物件带走

再次打开资产库，在「当前物件」选中这盏灯，点 **注册到我的本地资产库**。切到「我的本地库」即可搜到它，点 **导出资产包** 下载 `forma.asset.v1` JSON。包内保留几何、材质、点击动作、规则和署名，去掉造物请求和模型回执。分享前核对许可，给社区提 PR 时为作品分配公共 URI。

本地库使用同源的 `localStorage`，受浏览器存储配额限制。换到没有 `cup5` 的空间时，先重选条件。例如对象 `focus` 公开了表盘分钟数，就可以用 `focus_minutes >= 25`。没有声明的变量会被拒绝。

## 直接读写蓝图

选 **海岛航标** 可直接打开[完整示例](../../examples/habitat/island-beacon.world.json)。这份 25 行蓝图还用 `lampGlow` 控制了远处的灯塔。下图为在空茶席中手动装灯后，重新打开「改造世界 → 展开蓝图」看到的版本。

![手动装灯后的 World IR。五只杯子共享同一个 URI，各自保留位置与水位。](asset-hub/blueprint.webp)

- `kind: "asset"` 用 `asset`、`id`、`position` 放置物件，可按物件能力覆写 `title`、`materials`、`click`、`rule` 和 `ecs`。一份模型可有多份独立状态。纯资产蓝图在浏览器直接装配。命令行可运行 `npm run world -- compile examples/habitat/island-beacon.world.json --out island.json`。
- 物件与环境法则共用[表达式编译器](../../src/engine/expression.ts)。容器为 `<id>_level`，槽位从 0 编号，如 `tray_0_level`，S0 控件为 `<id>_<公开键>`。校验器检查声明、量纲、阈值两侧和有效边界，拒绝恒真、恒假或与 `when` 不一致的条件。被规则观察的杯子独立撤销，普通连续斟茶仍共用撤销点。
- [AssetStoreProvider](../../src/assets-hub/store.ts) 提供 `id`、`title`、`search`、`resolve`、`fetch` 和可选的 `register`。例如 `assets.use(httpStore('studio', '工作室', endpoint), 'forma')` 让工作室服务接管同一命名空间。HTTP 适配器使用 HTTPS 下的 `search?q=`、`resolve?uri=`、`fetch?uri=`，返回目录数组、单条描述或 null、含资源的条目。服务须满足宿主的连接策略。浏览器与本机编译器分别配置源，本机默认只读公共目录，不读取浏览器私有库。
- [世界规划提示词](../../tools/world-compiler.ts)会附上目录摘要，优先复用已有资产，缺少匹配物件时才设计 Sculta 源码。公共资产遵循[仓库许可](../../LICENSE)，Matsynth 来源和许可见[第三方说明](../../public/NOTICES.txt)。

## 实测记录

2026-12-27，Apple M4，Chrome 159。一次浏览器流程，预制茶具装配用时 73 ms，未请求生成模型，0 Token。支出和待办始终为 0。第五杯倒满前发光部件数为 0，满杯后 18 个部件中只有 `lens` 发光。撤销后在同源新页面检索到本地灯，导出的资产包为 370,052 字节。

从四杯已满的状态导出单文件 HTML，七个物件内嵌三份去重模型。断网用 `file://` 重开后续倒第五杯，灯罩再次点亮，0 次 HTTP 请求，0 个页面或控制台错误。本机文件 `deliverables/Habitat-Asset-Hub/Island-Beacon.html` 共 11,110,374 字节，和资产包一起留在 Git 之外。自定义源使用测试适配器核验，未连接商业服务。
