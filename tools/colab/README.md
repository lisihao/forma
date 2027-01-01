# Forma GPU Worker

[打开模板](./forma-gpu-worker.ipynb) · [Python 参考实现](./worker.py) · [工作台配置](../../docs/habitat/compute-providers.md)

## 在自己的电脑上试用

1. 从 Forma 本机工作台的「AI 与算力 → Colab GPU」下载 Notebook。用 Jupyter 或 Colab [连接自己控制的本地运行时](https://research.google.com/colaboratory/local-runtimes.html)，在运行 Forma 的同一台电脑上执行全部单元。参考适配器只依赖 Python 标准库。PyTorch 可用时会额外检测 CUDA。
2. 将输出的 Worker Endpoint 和一次性配对码填入工作台，点「测试连通性」。配对码 5 分钟内有效，只能使用一次。配对后清除单元输出，勿保存或分享带凭证的副本。重启单元会产生新配对码。
3. 选择任务、核对本次文字或文件，在确认窗口提交。默认 `preview-mesh` 返回原创程序化陶瓶，忽略图片和提示词。它用于验证传输、真实三维几何、撤销和离线装配，不代表模型质量。
4. 点「断开并撤权」停用节点。Notebook 中可执行 `worker.shutdown(); worker.server_close()` 停止服务。

**托管 Colab 的回环地址不能从另一台电脑访问。** 托管运行时不会自动分配公网 Worker 地址。远程接入须有允许提供该服务的运行环境和自己管理的 HTTPS 入口。请遵守 [Colab 资源使用政策](https://research.google.com/colaboratory/faq.html)。模板不搭建隧道、代理或保活服务，不收集 Google 账号、密码、Cookie 或云端私钥。

## 接入已有推理程序

将已安装、获授权的 Python 回调传给 `start(handlers, port=0)`。键为下表的原语名，只登记实际可用的回调。收到的 `task` 含 method、primitive、description，可选 input 仅含 mime 和 bytes。调用 `progress(0..99)` 更新进度，检查 `cancelled.is_set()` 并主动停止。接口不执行调用方传入的脚本，也不接受文件路径或下载 URL。示例不附带模型、权重和 Google 凭证。

| S0 工具 | 节点原语 | 输出 |
| --- | --- | --- |
| `gpu3d.generate_asset` | `trellis2`、`trellis3`、`preview-mesh` | 静态 GLB 2.0 bytes |
| `gpu3d.reconstruct_object` | `sam3d-objects` | 静态 GLB 2.0 bytes |
| `gpu3d.extract_body_pose` | `sam3d-body` | `{"format":"forma.pose/1","points":[[x,y,z,confidence]]}`，最多 256 点 |

姿态输出只供下载。静态三维文件需自包含，最大 16 MiB，不含动画或蒙皮。可上传 PNG、JPEG、WebP 或 GLB，受本机 8 MiB 与节点上限共同约束。重建和姿态提取要求图片。

## HTTP 适配器 `forma.gpu3d/1`

所有路径均相对用户填写的 Base URL。本机服务向节点发送 `Authorization: Bearer …`，禁止重定向。除结果下载外均为 JSON。

| 方法和路径 | 请求与响应 |
| --- | --- |
| POST `/v1/session` | 以一次性配对码发送 `{"protocol":"forma.gpu3d/1"}`，换回 `{accessToken,ttlSeconds}`。后续仅使用新会话令牌，最长 900 秒。 |
| GET `/v1/capabilities` | 返回 `{protocol,gpu,memoryMiB,primitives,simulated,maxInputBytes}`，不上传图片或提示词。 |
| POST `/v1/jobs` | `{method,primitive,description,input?:{mime,base64}}`，返回 202 与 `{id}`。 |
| GET `/v1/jobs/{id}` | `{status:"queued"或"running",progress}`、`{status:"failed"或"cancelled"}`，或 `{status:"succeeded",kind:"glb"或"pose",bytes,sha256}`。 |
| GET `/v1/jobs/{id}/result` | 返回原始字节。校验通过再解析，不跟随回调 URL。 |
| DELETE `/v1/jobs/{id}` | 停止任务并释放结果。 |
| DELETE `/v1/session` | 撤销会话，取消未完成任务，清空结果。 |

本机撤权立即阻止后续提交与结果采纳。远端停止是尽力通知，取决于回调能否合作取消。已发往对方的内容无法收回。
