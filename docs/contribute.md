# 十分钟，改造一场山海茶会

[打开山海茶会](https://lisihao.github.io/forma/habitat.html#island-beacon)，点茶壶给杯子倒茶。第五杯满时，咖啡馆搬来的航标灯亮了。试着让它在第二杯就亮起薄荷绿光。

打开「改造世界」，找到 `beacon` 的 `rule`。把 `metric` 改成 `cup2_level`，把 `when` 改成 `cup2_level >= 1`，把 `color` 改成 `mint`，再改写亮灯时的 `message`。想让远处的灯塔一起响应，就同步修改 `laws` 中的 `coast`。重编译并应用，点两次茶壶，等每次斟茶结束。最后选「导出」，保留源蓝图，朋友断网打开 HTML 也能接着改。

[试玩站](https://lisihao.github.io/forma/) · [蓝图编辑器](https://lisihao.github.io/forma/habitat.html#world) · [活体资产库](https://lisihao.github.io/forma/habitat.html#assets) · [给 Agent 的 llms.txt](https://lisihao.github.io/forma/llms.txt) · [源码](https://github.com/lisihao/forma)

Forma 使用 [MIT + NO CLAUDE License (MITNC-1.0)](../LICENSE)（`LicenseRef-MITNC-1.0`）。请先核对授权范围。欢迎许可范围内的人类开发者和 Codex、Gemini、DeepSeek、Qwen、开源 Agent 参与。许可中定义的排除主体未获授权。复制和再分发时须保留规定的通知和第 2 节限制，第三方素材另查各自许可。

## 这盏灯怎样亮起来

- **World IR** 用 `forma.world.v1` 描述世界、业务数据、环境法则与物件。[编译器](https://github.com/lisihao/forma/blob/main/src/world-ir/compiler.ts) 校验条件，把声明装配成 HabitatSpec。
- **Asset Hub** 通过带版本的 `asset://` 标识找到模型、材质和行为。五只杯子共用一份几何，各有自己的水位。
- **Micro-ECS** 让[传递系统](https://github.com/lisihao/forma/blob/main/src/ecs/transfer.ts)按顺序给空杯斟茶。Workspace 保存已提交的状态，StudioSession 管理预览、采纳和撤销。
- **S0** 提供六个扩展口，分别是控件 `widgets`、场景 `worlds`、导入器 `importers`、模型 `models`、镜头 `lenses` 和角色 `actors`。审阅后通过 [plugins/index.ts](https://github.com/lisihao/forma/blob/main/plugins/index.ts) 装配。

## 五种首次贡献，任选一种

1. **做一个新世界。** 把下方 [25 行蓝图](https://github.com/lisihao/forma/blob/main/examples/habitat/island-beacon.world.json)另存为 `examples/habitat/my-world.world.json`。改标题、皮肤或规则，提交蓝图和一句试玩提示。
2. **贡献一件免费的活体 3D 物件。** 参照 [catalog.json](https://github.com/lisihao/forma/blob/main/public/assets/hub/catalog.json) 填写版本化 URI、署名、许可、几何和点击或触发行为。核对[资产来源与契约](https://github.com/lisihao/forma/blob/main/docs/habitat/asset-hub.md)。公共库目前识别 `cafe-models` 和 `tea-models` 两个模型集合。新增集合时一并更新[适配器](https://github.com/lisihao/forma/blob/main/src/assets-hub/store.ts)。
3. **做一个 S0 Widget。** 用下方命令创建可点击的方块，改它的点击效果。按[插件指南](https://github.com/lisihao/forma/blob/main/docs/plugins.md)自检、装配，确认切换世界后会释放资源。
4. **给 Micro-ECS 加一个小行为。** 例如让浇水改变花盆的含水量。参考[内核](https://github.com/lisihao/forma/blob/main/src/ecs/index.ts)的 `registerComponent` 和 `registerSystem`，给出一次输入、结算后的快照和恢复结果。
5. **在真机上试一次交接。** 把离线文件发到另一台设备，试改名和再次导出。在 [Issue](https://github.com/lisihao/forma/issues/new) 写清设备、浏览器、操作、预期和实际结果，也可以提交一个有复现步骤的小修复。

## 25 行 World IR

```json
{
  "version": "forma.world.v1",
  "world": {
    "id": "island-beacon", "title": "山海茶会", "skin": "coastal-valley", "camera": "clean",
    "character": { "name": "林岚", "role": "山海茶主人", "greeting": "点一下茶壶，给下一只杯子斟茶。" }
  },
  "domain": { "budget": 100, "ledger": [], "tasks": [] },
  "laws": [
    { "id": "sun", "title": "开席放晴", "metric": "pending", "op": "==", "threshold": 0, "when": "pending == 0", "target": "weather", "value": "1" },
    { "id": "coast", "title": "满席亮塔", "metric": "cup5_level", "op": ">=", "threshold": 1, "when": "cup5_level >= 1", "target": "lampGlow", "value": "1" }
  ],
  "objects": [
    { "kind": "asset", "asset": "asset://forma/mist-teapot@1", "id": "teapot", "position": [-0.33, -0.05] },
    { "kind": "asset", "asset": "asset://forma/porcelain-cup@1", "id": "cup1", "position": [-0.25, 0.27] },
    { "kind": "asset", "asset": "asset://forma/porcelain-cup@1", "id": "cup2", "position": [-0.05, 0.34] },
    { "kind": "asset", "asset": "asset://forma/porcelain-cup@1", "id": "cup3", "position": [0.16, 0.33] },
    { "kind": "asset", "asset": "asset://forma/porcelain-cup@1", "id": "cup4", "position": [0.35, 0.23] },
    { "kind": "asset", "asset": "asset://forma/porcelain-cup@1", "id": "cup5", "position": [0.46, 0.05] },
    {
      "kind": "asset", "asset": "asset://forma/beacon-lamp@1", "id": "beacon", "position": [0.2, -0.18],
      "rule": { "metric": "cup5_level", "op": ">=", "threshold": 1, "when": "cup5_level >= 1",
        "actions": ["glow"], "color": "amber", "message": "五杯已满，航标亮了。" }
    }
  ]
}
```

## 常用命令

准备好 Node.js 22.14+，先检出仓库并启动本地服务。

```sh
git clone https://github.com/lisihao/forma.git
cd forma
npm ci
npm run dev
```

打开终端显示的本机地址，进入 `/habitat.html#world`。另一个终端可编译上面的资产蓝图，或创建并检查插件。

```sh
npm run world -- compile examples/habitat/island-beacon.world.json --out island.json
node tools/habitat.mjs create-plugin widget signal-block
node tools/habitat.mjs check-plugin plugins/signal-block
```

把示例路径换成你的蓝图即可。`island.json` 是编译结果。插件创建命令不会覆盖已有目录。需要几何创作时，另读 [Sculta 装配指南](https://github.com/lisihao/forma/blob/main/docs/agent-setup.md)。

提交 PR 前运行最小检查。

```sh
npm run check && npm test && npm run build
```

PR 请写清改变了什么、如何体验和实际运行了哪些检查。涉及素材时附来源、许可与署名。不要提交密钥、私有数据或无关生成物。遇到问题可以先开 [Issue](https://github.com/lisihao/forma/issues/new) 分享复现步骤。
