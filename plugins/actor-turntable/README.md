# 360° 转盘伴侣

插件遵循本仓库 MITNC-1.0；无第三方代码或图像随插件提供。使用者需确认自备图像及其衍生作品的授权。角色是一张面向相机的透明图集平面和实际位于地面的程序化柔影，合并为一个网格、一个材质、一次 draw call。它不是骨骼模型；没有对应表情或姿势帧时回退到 neutral/idle 或最近角度，并通过有限的轻微倾斜提示方向和说话，不生成不存在的动作或表情。

## 清单

选择本地 `.json`，或由宿主提供内置资源 `/plugins/actor-turntable/companion.json`。只接受内嵌 base64 PNG/WebP，不接受外部路径或 URL；以图像解码器实际检查格式及图集尺寸。图集每格相同尺寸，透明背景，全身同尺度同足底线；建议 4×4、每格 384×896，依行优先放 16 个角度。0° 表示人物面向 +Z、相机位于角色 +Z；90° 表示相机位于角色 +X；绕 +Y 顺序递增。角度为相机相对于角色方向，不是世界坐标。图片每格从左上角 `(column:0,row:0)` 起计。所有必填署名字段均需非空，`changes` 表示修改情况。标签是可选的自由文本；帧上 `expression` 可匹配 neutral/happy/concerned/focused/surprised，`pose` 可匹配 look/point/speak/react，未匹配时降级。`expressions` 和 `poses` 是记录标签的可选清单。

示例（请替换 `...` 为实际 base64 内容）：

```json
{
  "schema": "forma.actor-turntable/1",
  "name": "Companion",
  "image": "data:image/png;base64,...",
  "columns": 2,
  "rows": 2,
  "frames": [
    { "angle": 0, "column": 0, "row": 0, "expression": "neutral", "pose": "idle" },
    { "angle": 90, "column": 1, "row": 0 },
    { "angle": 180, "column": 0, "row": 1 },
    { "angle": 270, "column": 1, "row": 1 }
  ],
  "expressions": ["neutral"],
  "poses": ["idle"],
  "attribution": {
    "creator": "Creator",
    "source": "local original",
    "license": "MITNC-1.0",
    "changes": "none"
  }
}
```

开发模式中内置资源通过宿主同源资源读取器读取；导出的离线应用读取已嵌入资源，不会从图像清单访问网络。用户文件验证会先解码并检查尺寸，替换后再次加载；禁用或异步加载完成前销毁均关闭位图并释放纹理、材质及几何体。

## 上游兼容范围与署名

- [SleepyZone Character Studio](https://github.com/sleepy-zone/sleepy-character-lab) 的卡片是含正面、侧面、背面等视图的图片；其 [asset schema](https://github.com/sleepy-zone/sleepy-character-lab/blob/main/assets.schema.json) 的 pose 含 `tags` 和 `fields.pose/camera/framing/mood`。下述封装可直接读取这些字段并自动归一化；需要用户指出图中实际视图的位置，不会推断缺失视角。原始字段原样保留；`framing` 是来源信息，不会自动决定裁剪区域。遵守原作品及其所用模型/素材的授权。
- [FigureCue Open Asset Pack](https://github.com/pbvcity/figurecue-open-library)（作者 FigureCue，https://figurecue.com）是 CC BY 4.0 姿势及服装参考库。其 `index.json` 的 `action_en`、`camera_view_en` 数组可放入帧的 `figurecue` 对象，插件会归一化已识别的动作和相机标签；上游并未定义本插件的情绪协议或转盘图集，也不会自动生成角色。若使用或改编其素材，署名 FigureCue、网址、[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 链接，并说明修改，见其 [ATTRIBUTION.md](https://github.com/pbvcity/figurecue-open-library/blob/main/ATTRIBUTION.md)。

## 导入单张多视图卡片或 FigureCue 标签

将单张 PNG/WebP 编码为 `image` data URI，写入上面的 JSON 封装。对于等分网格指定 `columns`、`rows` 和每个实际帧的 `column`、`row`；对于 Sleepy 常见的不等分多视图排版可用 `rect` 指出实际人像区域，坐标 `x/y/width/height` 都是以图片左上为原点的 0–1 比例。`columns`、`rows` 仍必填，可设为 1。每个帧必须有明确角度，或可由其上游相机字段唯一确定。以下省略 data URI 内容：

```json
{
  "schema": "forma.actor-turntable/1",
  "name": "Card",
  "image": "data:image/png;base64,...",
  "columns": 1,
  "rows": 1,
  "frames": [
    {
      "rect": { "x": 0.02, "y": 0.05, "width": 0.28, "height": 0.9 },
      "sleepy": {
        "tags": ["smiling"],
        "fields": {
          "pose": "looking at camera",
          "camera": "front view",
          "framing": "full body",
          "mood": "happy",
          "selfie": "否"
        }
      }
    },
    {
      "rect": { "x": 0.35, "y": 0.05, "width": 0.28, "height": 0.9 },
      "angle": 90,
      "figurecue": { "action_en": ["Pointing"], "camera_view_en": ["Side view"] }
    },
    {
      "rect": { "x": 0.68, "y": 0.05, "width": 0.28, "height": 0.9 },
      "sleepy": {
        "tags": [],
        "fields": {
          "pose": "standing",
          "camera": "back view",
          "framing": "full body",
          "mood": "neutral",
          "selfie": "否"
        }
      }
    }
  ],
  "attribution": {
    "creator": "Creator",
    "source": "local original",
    "license": "MITNC-1.0",
    "changes": "none"
  }
}
```

支持前/后、明确的左/右（英文 `front view`、`back view`、`left view`、`right view` 或中文正面/背面/左侧/右侧等）；未指明左右的 `side view`、三分之四视角、俯仰视角不能确定方位，必须显式给 `angle`。明示 `angle` 优先。`sleepy.tags`、`sleepy.fields.pose/mood` 和 `figurecue.action_en` 识别常见英文及中文的 look、point、speak、react 与五种情绪；无法识别时不赋标签。上游原生索引并不含图集布局，须提供这层清单；不会自动拆分复杂拼图、访问上游路径、读取 ZIP，或伪造额外角度。

## 随包示例

在仓库根目录运行 `node plugins/actor-turntable/generate.mjs`，用本机 Chrome 从原创赛璐璐骨架生成「林岚 · 暮秋」。默认站姿按 22.5° 间隔烘焙 16 帧，担忧和微笑各有 8 帧。另有 16 个可选的 `detail` 矩形，格式同 `rect`，覆盖脚下 1.325–1.815 米的近景。只有这一高度范围填满镜头时才启用特写。单帧的平面宽度随裁片比例变化，显卡只接收当前选中的裁片和其 mipmap。浏览器还会持有解码后的完整 ImageBitmap。卡片上限 80 MB，图片单边不超过 8192 像素，总面积不超过 16777216 像素。
