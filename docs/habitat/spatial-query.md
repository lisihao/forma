# 空间查询 · 从阅读椅到桌前

[共建家](../../habitat.html#co-built-home) 的书桌有一块空位，坐在阅读椅上看不到。站起来后只露出一部分，再走到桌角，整个物件的九个采样点都能看见。把上次的位置排除后，第二个位置要到桌前才能看全。

在仓库根目录运行 `node tools/world-spatial-check.mjs` 可复算下表。脚本用[示例房间](../../examples/habitat/co-built-home.world.json)和真实注册表执行入座、起身、移书与撤销。所有操作都在内存副本中，不加载渲染器、不请求模型、不写存档。脚本还从电视背面的平面方程独立复算命中点，比较两种房间风格及附加外观、皮肤、LOD、帧率元数据下的完整 JSON 字节。

| 默认摆设，目标宽高深为 0.30 × 0.50 × 0.30 米 | 坐姿中心射线首个命中 | 首次无遮挡的路线 | 地面距离 |
| --- | --- | --- | --- |
| `desk_right`，接触点 [4.2, 0.82, 3.1] | `home_console`，约 [2.398789, 1.224542, 2.258014]，`t ≈ 0.4670973854` | `seated → chair → desk_corner`，2 段 | 2.265657 米 |
| 排除上一槽后选出 `desk_front`，接触点 [3.58, 0.82, 3.05] | `home_console`，约 [2.182587, 1.216830, 2.275347]，`t ≈ 0.4936908814` | `seated → chair → desk_corner → desk`，3 段 | 4.605657 米 |

两处坐姿可见比例均为 0/9。首处在 `chair` 已有 4/9 可见，到 `desk_corner` 达到 9/9。第二处在 `chair` 为 3/9，在 `desk_corner` 为 7/9，到 `desk` 达到 9/9。这里的“发现”取第一次九条视线全通。玩家可能更早看见一部分。

## 调用方式

[入口](../../src/world-spatial/index.ts)只提供空间事实和放置建议。伴侣可以查询自己当前站点到物件的视线和路线。寻宝调用方另行确定观察者、起点、上次的槽位 ID 及获准使用的物件。以下示例假设传入最新的 `WorldSnapshot`，原挂件已经在场。

```ts
import type { WorldSnapshot } from '../../src/world-query'
import { createHomeScene, queryPlacement, queryReach, querySlotMatrix } from '../../src/world-spatial'

function preview(snapshot: WorldSnapshot, companionStation: string, lastSlot?: string) {
  const scene = createHomeScene(snapshot)
  const item = scene.obstacles.find(o => o.id === 'window_keepsake')
  if (!item) throw Error('当前快照里没有该挂件')
  const approach = queryReach(scene, { fromStation: companionStation }, item)
  const current = querySlotMatrix(scene, item.bounds)
  const placements = queryPlacement(scene, {
    itemId: item.id,
    itemBounds: item.bounds,
    hiddenFrom: 'seated',
    discoverableWithin: { fromStation: 'seated', maxSteps: 3 },
    excludeIds: lastSlot ? [lastSlot] : [],
    requireUnoccupied: true,
  })
  return { approach, current, placements }
}
```

- `hiddenFrom` 接受站点 ID 或世界坐标眼位。`fromStation` 必须是图上的站点。两者可以不同。伴侣和玩家的站点应分别传入。`itemId` 只在预演搬动原实例时传，移除它在原位置的占用与遮挡。试放新物件只给 `itemBounds`。
- `querySlotMatrix` 反映未挪走任何物件的现场。`queryOccupancy(obstacles, slot, itemBounds)` 单独返回支撑、净空、目标盒、占用者和固定阻挡。`on` 只占物件实际覆盖的区域，`hangingAt` 还会独占同一挂钩。相切允许，正体积交叠算冲突。物件的完整底面须在支撑面内，顶挂点须落在挂钩范围内。
- 每次现场变化都从最新快照重新调用 `createHomeScene`。移书到 `window_shelf` 后，`desk_book_slot` 释放，`shelf_right` 被原书占用。桌前看 `desk_middle` 从 7/9 变为 9/9，柜前看柜上槽从 9/9 变为 5/9，合法候选由 2 处变为 4 处。撤销同一笔动作后，原结果恢复。
- 候选按 `score = [需移开的件数, 段数, 米数]` 升序，再按槽位 ID 排序。`hidden` 保留原眼位的全部射线证据，`discoverableFrom` 保留首次无遮挡站点、路线、段数、长度与视线。`requireUnoccupied: false` 允许预演挪开占用者，`occupancy.occupiedBy` 列出要挪开的物件。预演会移除它们的遮挡并重新验算。固定障碍不能这样移除。通用投影按 `movable` 标签或 `move_to_surface` 能力识别可挪物件，共建家另声明原挂件可以预演取下。支撑关系本身不授予移动能力。
- 这个查询不提供放置动作、夹取能力或操作授权。调用方在采纳前还要核对实例、站位、手的可达距离、动作能力与最新占用。当前注册表的 `move_to_surface` 只会搬书或杯到预设槽。新桌面槽、纪念物落桌、寻宝对话、记分及记忆归上层玩法处理。

## 视线、三步与无解

[几何](../../src/world-spatial/geometry.ts)采用米制右手坐标，Y 向上。`bounds` 是完整的宽、高、深。AABB 和绕 Y 轴旋转的盒体共用局部坐标轴区间求交，水平重叠用分离轴检验。[可见性](../../src/world-spatial/visibility.ts)的 `ray` 是从眼位到目标的有限线段。`hitPoint = from + t × (to − from)`，`t` 是无量纲比例，`distanceMeters` 为眼位到目标中心的直线距离。射线从盒内出发可命中 `t = 0`，零长线段、仅起点或终点接触不遮挡。端点比例和盒体接触的浮点容差分别为 1e-10 和 1e-10 米。

`visibility(obstacles, eye, target, 'center')` 只测中心。默认 `'corners'` 加测八角。`target.id` 可排除目标自身。每条射线按 `t`、障碍 ID 排列全部命中，顶层 `ray`、`blockedBy` 对应中心，`samples` 保留逐条证据。`visible` 表示至少一点可见，`ratio` 是可见采样比例，`state` 取 `hidden`、`partial` 或 `visible`。藏点必须是 0/9，发现站必须是 9/9。采样比例不等于屏幕面积，也不证明采样点之间不存在缝隙。视线不使用朝向、视锥、屏幕像素或材质透明度。

[路径查询](../../src/world-spatial/reach.ts)返回 `stepRule: 'graph-hops'`。默认 `hops <= 3`，每条双向边算一段，含 `seated → chair` 起身。`position` 是走点，`eye` 是眼位。各段三维走点距离之和为 `pathLengthMeters`，共建家的走点取眼位 XZ 投影，Y 为 0。传入 `maxDistanceMeters` 后同时满足两项上限，边界值有效。零步只检查起点。

`reachable` 给出预算内每一站的最优路径，先比段数，再比米数，最后按路径 ID 序列打破平局。搜索保留“多一段但更短”的路径，避免漏掉距离预算内的解。`discoveryFrontier` 保存不受预算截断、在段数与米数上没有被其他发现路线同时压过的选项。缺图、空边集或悬空边返回 `missing-path-data`，未知起点返回 `unknown-station`，障碍清单未提供返回 `missing-geometry`。显式空清单表示已声明没有障碍。走遍连通站点仍看不全和超预算分别返回 `no-clear-sight` 和 `over-budget`。

[放置查询](../../src/world-spatial/placement.ts)逐槽列出 `rejected[].reasons`，包括排除、占用、固定阻挡、支撑缺失或越界、尺寸不符、原眼位可见、路径和预算问题。占用槽的视线是腾空后的预演，现场证据从矩阵取得。`reasonCounts` 按原因统计槽位数，一槽可有多条原因。两条路径各满足一项上限却不能同时满足时标记 `joint-budget`。

无合格槽时返回 `status: 'infeasible'`。`relaxations` 先最小化需要修改的条件数，再剔除同类调整中不必要的更大上限。可调整步数、米数、取消某个槽的排除或提议挪开列出的占用者。默认房间限 1 段时，7 槽全拒绝，其中 6 槽超步数、2 槽已占、2 槽原眼位可见。只需将上限调到 2 段。若固定几何、视线或缺项使这些调整都无效，返回空建议并保留具体原因。无槽时报告 `no-slots`。非正尺寸、非有限数字、负预算和重复身份等非法输入会报错。

## 共建家的米制依据

[房间适配器](../../src/world-spatial/home-layout.ts)只读取空间数据，不引用场景网格或实时渲染结果。[注册表](../../src/world-query/home-registry.ts)的 `position` 是交互锚点，不能一律当作盒心。[快照投影](../../src/world-spatial/occupancy.ts)对普通表面取顶面中心，`on` 物件取底面中心，`hangingAt` 物件取盒心。以下是默认现代书房的坐标核对和近似取舍，所有尺寸单位为米，角度为弧度。

| 部位 | 来源与换算 |
| --- | --- |
| 房间与墙角 | [房间定义](../../src/composer/habitat.ts#L427-L433)宽 6.4、深 6、高 3.45。[墙面](../../src/spatial/room-interior.ts#L573-L576)在 x=0、6.4 与 z=0、6。[现代窗洞](../../src/spatial/window-bay.ts#L18-L24)宽为房宽减 0.56，故窗侧各留 0.28。将两侧墙、前墙和窗侧墙角向外加厚 0.01，中心外移 0.005。窗洞不封死，未细分窗框。 |
| 窗帘 | [房间插件](../../plugins/world-co-built-home/room.ts#L138-L164)的厚帘宽 0.8，高为房高减 0.42，边距 0.55，向外鼓出至多 0.1。用宽 0.9、边距 0.5 的包络。Z 范围为 0.25 加减 0.035，另向内鼓出 0.025，故盒心 0.2625、深 0.095。不把薄纱层作为实心遮挡。 |
| 阅读椅 | [椅子](../../plugins/world-co-built-home/reading-chair.ts#L9-L11)放在 [0.82, 0, 1.45]，绕 Y 转 0.28。[座框和坐垫](../../plugins/world-co-built-home/reading-chair.ts#L119-L120)覆盖高 0.27 到 0.475，合成 [0.68, 0.205, 0.67] 的盒体，中心高 0.3725。[靠背](../../plugins/world-co-built-home/reading-chair.ts#L171-L174)局部中心 [0, 0.63, −0.285]，将 0.65 × 0.56 × 0.14 和 −0.17 的倾斜近似为 0.65 × 0.58 × 0.235。省略扶手和细杆。坐姿眼位取注册表的 `seated`。 |
| 书桌与笔筒 | [桌面原点](../../src/spatial/desk.ts) [3.2, 0.82, 2.62]。[桌板](../../src/spatial/desk-furnishings.ts#L84-L85) 3.28 × 0.085 × 1.55，中心比顶面低 0.0425，范围 x=[1.56, 4.84]、z=[1.845, 3.395]。[现代桌腿和笔筒](../../src/spatial/desk-furnishings.ts#L144-L199)分别取偏移 (±1.39, ±0.58)、尺寸 0.105 × 0.735 × 0.105，及偏移 (−1.42, −0.55)、半径 0.06、连笔约高 0.4。 |
| 电视与游戏机 | [配置](../../examples/habitat/co-built-home.world.json#L36)给出 [2.22, 1.28, 2.32]，按快照更新。[电视主体](../../plugins/world-co-built-home/console.ts#L64-L89) 1.23 × 0.73 × 0.095，按[挂载变换](../../plugins/world-co-built-home/console.ts#L225-L228)转 0.08。前框取局部 z=0.0475 至 0.075，宽高 1.185 × 0.685，y=0.005。立柱、底座直接取原盒的偏移和尺寸，底座底面正好为 0.82。[主机与手柄](../../plugins/world-co-built-home/console.ts#L91-L125)从局部 [0.3, −0.46, 0.3]、[−0.29, −0.46, 0.32] 起算，叠加 −0.11、0.18 的转角。按按钮和握把取近似包络 0.31 × 0.053 × 0.185、0.28 × 0.05 × 0.15，手柄盒心沿局部 z 偏 0.015。 |
| 书、杯与新增桌面物 | [注册表](../../src/world-query/home-registry.ts#L141-L169)给书堆 0.41 × 0.12 × 0.33，杯组 0.30 × 0.14 × 0.30。[实物](../../plugins/world-co-built-home/room-objects.ts#L72-L165)与[移动绑定](../../plugins/world-co-built-home/entity-sync.ts#L76-L119)共享底面原点。用快照尺寸近似，未单算小匙伸出和翻开书封的变化。其它放在桌上的实例直接取实时 `position` 和 `bounds`。 |
| 台灯与唱机 | [灯](../../plugins/world-co-built-home/room.ts#L200-L216)位于桌面偏移 (0.85, −0.48)，注册锚点高出桌面 0.5。底、杆、罩中心高出桌面 0.02、0.29、0.58，直径及高度分别为 0.28 × 0.035、0.024 × 0.52、0.38 × 0.19。[唱机](../../src/spatial/desk-furnishings.ts#L202-L220)偏移 (1.27, −0.49)，交互高度 0.916 比桌面高 0.096，按注册尺寸 0.34 × 0.13 × 0.28 落桌。 |
| 矮柜与花瓶 | [窗柜](../../src/spatial/window-bay.ts#L122-L138)顶面 [5.64, 0.89, 0.55]，板宽 1.12、厚 0.06、深 0.5。下部和藏书合并成顶板下的包络。[花瓶](../../src/spatial/window-bay.ts#L187-L188)底在 [5.49, 0.89, 0.56]。[目录半径和高度](../../src/catalogue/objects.ts#L129-L136)乘 1.54，得直径约 0.36366、高 0.62678。 |
| 绿植与枝叶 | [角落盆栽](../../plugins/world-co-built-home/room.ts#L178-L197)中心 x=1.05、z=0.54，按注册范围 0.58 × 1.49 × 0.54 落地。[另一盆枝叶](../../plugins/world-co-built-home/room-objects.ts#L166-L232)在 [4.66, 0, 0.74]，盆直径 0.38、高 0.34。按枝端半径最大 0.30、高 1.12 至 1.60 和叶片伸展，取中心高 1.38、尺寸 0.8 × 1.0 × 0.56 的粗略树冠。实心包络可能遮住叶间空隙。 |
| 挂钩与挂件 | [挂钩](../../plugins/world-co-built-home/room.ts#L263)默认 [3.78, 2.04, 0.32]，取注册范围 0.1 立方盒。原[挂件](../../src/world-query/home-registry.ts#L284-L303)中心低 0.25，高 0.5。顶挂体积向下延伸，挂钩只作为接触支撑。 |

[已有接触点](../../src/world-query/home-registry.ts#L70-L77)由 `homeSlot` 读取。书、杯、柜右槽分别为 [3.1, 0.82, 2.9]、[3.66, 0.82, 2.63]、[5.93, 0.89, 0.55]，挂槽取挂钩原点。另在真实桌面声明三块可试放的区域，`desk_middle`、`desk_front`、`desk_right` 相对桌心的 XZ 偏移为 (−0.10, −0.07)、(0.38, 0.43)、(1.00, 0.48)。每个槽的水平净空上限取到最近边界距离的两倍，竖直取到天花板或地面的距离，再逐物检查碰撞。例子里的候选顺序由现场计算。

### 路点和原型边界

[注册站位](../../src/world-query/home-registry.ts#L15-L24)的眼位依次为 `seated` [0.82, 1.36, 1.52]、`chair` [0.93, 1.48, 2.25]、`desk` [3.5, 1.42, 3.76]、`console` [2.24, 1.48, 1.55]、`plant` [1.47, 1.48, 0.85]、`window` [3.78, 1.48, 1.04]、`player` [4.42, 1.48, 1.53]、`shelf` [5.65, 1.48, 1.34]。`entry` 默认取示例化身原点 [3.05, 1.55, 1.5]。当前站以快照眼位为准。单测通过注册表的 `approach` 和 `sit` 核对这些站位。

图的边由本适配器声明。直接从 `chair` 到 `desk` 会穿桌，因此在桌左边界之外加 `desk_corner` [1.16, 1.48, 3.76]，与桌前站共用 z=3.76。另一侧经 `chair_side` [1.38, 1.48, 2.08] 和 `window_aisle` [1.38, 1.48, 1.50] 绕向窗边。这三个转折点采用附近站姿眼高 1.48。每次建图都把地面至两端较高眼位范围内的障碍投影到 XZ 平面，剔除穿过障碍的连线。起身边允许从自身坐垫离开。单测还改变入口眼位，核对穿过书桌的原边会失效。

图只证明声明的点和边可达。它没有按身形半径扫掠、连续步态、动态路障绕行、网格级遮挡或手部抓取求解。适配器针对默认现代书房，未覆盖[额外画板或关节工件引起的桌体平移](../../src/habitat/stage.ts#L596-L603)。换房间、移动大件或添加可走楼层时，应重建对应的支撑、盒体、站位和边。是否能从玩家实际机位看见，仍需由上层体验复核。
