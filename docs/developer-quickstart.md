# 第一个 Forma 空间 / Your first Forma space

在仓库根目录打开终端，使用 Node.js 22.14+ 和支持 WebGL 2 的浏览器。已解压的 Forma SDK 自带生产构建，可跳过前两条命令。

Start at the repository root with Node.js 22.14+ and a WebGL 2 browser. The extracted Forma SDK includes the production build, so skip the first two commands there.

```sh
npm ci
npm run build
node tools/habitat.mjs init my-space.json
node tools/habitat.mjs serve my-space.json
```

打开终端打印的本机地址。`init` 复制[咖啡预算示例](../examples/habitat/hello-world.json)，遇到同名文件就停止。把 `my-space.json` 中的 `"amount": 30` 改为 `"amount": 60`，保存后刷新。超过 ¥50，秤盘下沉，窗外下雨。点木牌移出咖啡，或打开「平行未来」看两个结果。

Open the printed loopback URL. `init` copies the [coffee example](../examples/habitat/hello-world.json) and refuses to overwrite a file. Change `"amount": 30` to `"amount": 60`, save and refresh. Above ¥50 the pan dips and rain falls. Click the tile to exclude coffee, or choose 平行未来 to compare both outcomes.

## 换成自己的表 / Try a CSV

按 Ctrl+C 结束预览。将以下内容存为 UTF-8 文件 `my-table.csv`，或在应用中点「表格赋形」直接粘贴、确认列和阈值。

Stop the preview with Ctrl+C. Save this as UTF-8 `my-table.csv`, or paste it into 表格赋形 in the app and check the columns and threshold.

```csv
name,amount,category
Coffee,30,Daily
Books,60,Study
```

```sh
node tools/habitat.mjs serve my-table.csv
```

`serve` 每次刷新都重读源文件。CSV 与界面共用列推断，桌面最多容纳 16 件木牌和书册。遇到歧义可在「表格赋形」中调整映射。

Reload to reread the source file. CSV uses the app’s column inference and fits up to 16 tiles and books in total. Use 表格赋形 to adjust ambiguous mappings.

## 离线分享 / Share offline

按 Ctrl+C 后，选择下面一条命令导出源文件。要保留网页中刚做的改动，直接点「导出」。HTML 内含数据、运行时和素材，双击即可离线打开，分享前检查数据。

After Ctrl+C, choose one command to package a source file. To keep edits made in the browser, click 导出 instead. Double-click the HTML to run offline. It includes the data, runtime and assets, so check the data before sharing.

```sh
node tools/habitat.mjs pack my-space.json > my-space.html
node tools/habitat.mjs pack my-table.csv > my-table.html
```

## 增加控件 / Add a widget

想在同一张桌子上放一个可操作的计时器，可以打开[夜间专注书桌](../examples/habitat/focus-desk.json)。从源码开发自己的控件，见[五分钟插件指南](plugins.md)。

Open the [focus desk](../examples/habitat/focus-desk.json) to try a working clock. To create your own widget from source, follow the [five-minute plugin guide](plugins.md).
