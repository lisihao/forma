# Habitat 发布短片录制器

从仓库根目录运行。使用项目已有的 Node.js ≥ 22.14、Playwright Core、Vite 和 Zod。实拍需要本机 Google Chrome 和 WebGL 2，组装还需要 PATH 中的 `ffmpeg`（含 libx264）和 `ffprobe`。首次检出先运行 `npm ci`。无需启动开发服务器或登录账号。完整录制建议预留 5 GB 空间。

```sh
node tools/launch-film/record.mjs --dry-run
node tools/launch-film/record.mjs
node tools/launch-film/assemble.mjs
```

默认在 Git 忽略的 `deliverables/Habitat-Q5-Film/60fps/` 下工作。每一幕有独立的原始 JPEG 序列和 `capture.json`。打开 `preview/preview.mp4` 看带章节的静音成片，`preview/walnut-split.mp4` 单独看同机位横滑，`preview/contact-sheet.jpg` 查镜头起点，`preview/report.json` 查实测数据。每镜一张 PNG 从已编码视频解出。

默认分镜有 5 幕、31 镜。成片为 90 秒、5,400 帧，另采 360 帧同机位线框。先检查联系表、换装前后、暂停接管和夜读帧，再用 `cwebp` 从成片解码图更新文档。这一步会覆盖同名 WebP，正常录制与组装不会修改文档。

```sh
preview=deliverables/Habitat-Q5-Film/60fps/preview
for shot in overlook footsteps squall pour explode door walnut ferry lantern home \
  sculpt coat jacket takeover cup teach night reading trace night-reading; do
  cwebp -quiet -sharp_yuv -q 87 -resize 1120 0 \
    "$preview/$shot.png" \
    -o "docs/habitat/launch-film/$shot.webp"
done
# 这一帧在“暂停 / 接管”按下前 0.15 秒。takeover.png 则保留接管后的状态。
ffmpeg -nostdin -v error -ss 74.55 -i "$preview/preview.mp4" \
  -frames:v 1 -c:v png -f image2pipe - | \
  cwebp -quiet -sharp_yuv -q 87 -resize 1120 0 -o docs/habitat/launch-film/gesture.webp -- -
```

## 单幕与试拍

```sh
node tools/launch-film/record.mjs --act act-q4e --fps 10
node tools/launch-film/assemble.mjs --act act-q4e --fps 10
node tools/launch-film/assemble.mjs --dry-run --act act-q4e
node --import tsx --test tests/launch-film.test.ts
```

前两条将低帧率试拍独立保存到 `10fps/act-q4e/` 和 `10fps/preview-act-q4e/`。两个 CLI 均接受 `--act`、`--fps`、`--shotlist <json 文件>` 与 `--dry-run`。干跑只校验计划，不启动浏览器、不读素材、不写盘。默认使用 [shotlist.json](shotlist.json)。FPS 取 1–60 的整数，过低可能采不到短暂信号，或让末尾操作落在最后一帧之后。

重录同帧率、同编号的一幕会覆盖该幕素材，先移除旧回执，成功后才写新回执。请等一幕录完再组装，不要同时向同一目录写入。中断时用相同参数重录该幕。要保留旧版，请先移走对应帧率目录。

完整组装按分镜顺序读取所有启用的幕。每幕核对分镜、轨道、帧数、实测机位、交互读数和逐帧内容摘要。各幕的录制器和运行时输入指纹须一致。指纹覆盖应用源码、插件、内置资产、Habitat 示例、入口、构建配置、依赖清单及锁文件，包含未提交的工作区改动。每幕还记录录制时的 Git HEAD。只改分镜时，可只重拍受影响的幕。换了应用版本或录制器后，应重新采集全片。

## 读懂 report.json

- `video` 来自 ffprobe，包含解码帧数、时长、播放帧率和字节数。输出是 H.264 / yuv420p / BT.709。FFmpeg 从头解码，同时抽取 `poster` 帧供联系表使用。图下方标的是镜头起点。
- `capture.fps` 用所有轨道实收的 JPEG 数除以逐帧采集循环的实耗秒数，含取景、交互、读数和写盘，不含加载页面、轨间设置和编码。`dropped` 只计时间表中缺失的采样点。每次等待上一帧写完再推进时间。没有插帧或用旧图补号。缺帧时组装会失败。
- `consecutiveIdentical` 统计每轨内与上一帧字节相同的截图。`webgl.frames` 累计每次时钟推进期间 Habitat 渲染帧计数的增量。`pendingTicks` 统计推进前应用报告有待绘制工作或待测光的采样点，其中没有新帧的记入 `pendingWithoutDraw`。相机指令后没有绘制会直接报错。`ticksWithoutDraw` 也包含按需停绘、DOM 变化和夜航的独立 2D 画布。以上数据无法衡量显示器实时掉帧或 GPU 耗时。

## 修改分镜

- 每幕打开独立的 `habitat.html?diagnostics#<world>`，幕内镜头共享同一页面。幕和镜头各自使用唯一的小写短名。每镜的 `seconds` 是整秒成片时长，`poster` 是相对镜头起点的抽图秒数。时间从零起，`rate` 是每秒成片推进的应用秒数，默认 1。抽屉、L2 旋钮和夜航设为 2，分别用 3、2、8 秒呈现 6、4、16 秒的应用过程。
- `camera.keys` 用 `[秒, 数组]`，从零开始严格递增。每段使用五次平滑插值。角度用弧度，位置用米。`frame` 取目标点 x/y/z、环视角、仰角、缩放，`orbit` 只取后三项。`drone` 取视点 x/y/z、朝向、俯仰、缩放，`walk` 只设一次起点，之后交给键盘。省略相机时沿用应用自己的跟拍。可选的 `sun` 用 `[秒, 当日分钟]` 驱动原太阳滑杆。
- `hud` 可用 `clean` 清屏，`app` 恢复完整应用，或只保留 `outdoor`、`project-panel`、`part-panel`、`physics-panel`、`home-styles`、`companion-panel`、`routine`、`world-query-panel`、`intent-panel` 之一。后四种视图放大原生控件。先在 `app` 下点击入口，再切换到目标面板。取景样式只作用于录制上下文。
- `cues` 按 `at` 秒升序执行。同一时刻按声明顺序处理。使用 `click`、`fill`、`select` 操作选择器，后两者带 `value`。用 `pick` 点选真实物件、`down/up/press` 发键盘输入、`hud` 切换取景。用 `expect` 和 `value` 在指定时刻核对诊断字段。用 `proof` 捕获短暂状态，例如 `"stage.interaction.stream.length": {"gt": 0.05}`。各字段在镜头内独立记录首次匹配的帧号，缺失即失败。
- `split: "wireframe"` 或 `"ao"` 仅用于无操作、无日照变化的清屏 `frame` 运镜。选择静止主体。顺序重拍不会倒带世界，运动中的物件可能错位。[wireframe-split.mjs](wireframe-split.mjs) 由组装器调用，按实际相机位置、朝向、缩放和画布尺寸序列核对两轨，再用余弦缓动横向揭示、收回。AO 是近似环境遮蔽。此版透视台没有独立的粘土模式。

## 核验第五幕

`act-q4e` 在新的共建家页面录制 24 秒。两次试衣保持同色、同机位，检查 `coat.png` 和 `jacket.png` 的衣摆。让林岚自主收杯，在 `acting` 阶段按下暂停，再移动茶杯并关灯。

- `visible` 指定选择器，`value` 指定必须出现在原生控件中的文字。录制时检查控件可见、边界在视口内、中心命中该控件或其后代。仍需人工检查成片中的文字是否完整清晰、主体是否被遮挡。
- `sameObject` 指定 Three.js 对象名，`position` 指定诊断中的位置路径。首次检查记住唯一的场景节点，后续检查要求同一对象引用且坐标与现场相符。第五幕在移动前、移动后和点灯后检查 `desk_cup`。观察器只读，不替换渲染函数。
- 对先后关系用定时 `expect` 复核。存规则后和夜间翻书前，执行计数和桌灯光强都应为 0。翻书后检查 `reading`、`trace` 的 `seen`，应由 `userAvatar` 触发，`aiCompanion` 在 `window_shelf` 走近原杯并用它控制 `desk_lamp`。技能面板显示上次运行回执。

当前浏览器拒绝站外 HTTP 和本地 `/api/` 请求。可直接插入本地可交互的内容。未来如要实际调用联网模型，须另行明确授权、接入相应服务并记录成本。分镜里不要写凭据、私人输入或持久化账号数据。

实测和限制见[五幕成片记录](../../docs/habitat/launch-film.md)。
