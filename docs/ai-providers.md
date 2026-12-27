# 为 Forma 选择 AI

在本机打开 `habitat.html`，点「一句话建世界」选择提供方。展开「模型设置」可改模式、地址、模型和可选密钥。直接编译示例或手写蓝图无需 AI。Apple 本机模型仍可在原有「造物」和「立规矩」使用，其结构化输出不支持整座世界。

| 预设            | 默认 OpenAI 兼容地址                                      | 初始模型                                  |
| --------------- | --------------------------------------------------------- | ----------------------------------------- |
| `codex`         | `https://api.openai.com/v1`                               | `gpt-6-sol`，本机有 CLI 时自动默认免 Key CLI |
| `neon`          | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-pro`，可改中转或配置 CLI      |
| `ds`            | `https://api.deepseek.com/v1`                             | `deepseek-chat`，可填 `deepseek-reasoner` |
| `local`         | `http://127.0.0.1:11434/v1`                               | `qwen4:35b`，请填实际已安装的模型         |
| `openai-compat` | 任何 OpenAI 兼容服务                                      | 自填                                      |

本地菜单还提供 LM Studio（1234）、MLX（8080）和 vLLM（8000）地址示例。按本机服务实际端口和模型名修改。预设不代表账号权限或模型可用性。

## 本机配置

可在 `~/.forma/models.json` 添加配置，建议权限为 `600`。自定义 ID 也会出现在面板和 CLI。

```json
{
  "providers": {
    "codex": { "mode": "cli", "model": "gpt-6-sol" },
    "neon": { "mode": "http", "model": "gemini-2.5-pro" },
    "workshop": { "baseUrl": "http://127.0.0.1:1234/v1", "model": "my-model" }
  }
}
```

HTTP 密钥可放在本机条目的 `apiKey` 字段，或用环境变量 `FORMA_<ID>_API_KEY`。另有 `FORMA_<ID>_BASE_URL`、`FORMA_<ID>_MODEL`、`FORMA_<ID>_MODE`，ID 大写并把连字符换成下划线。优先使用本次面板或 CLI 设置，其次为 Forma 环境变量、文件和预设。官方地址另支持 `OPENAI_API_KEY`、`GEMINI_API_KEY`、`DEEPSEEK_API_KEY`。改地址不会自动转发原地址的文件密钥。仅接受 HTTPS 或本机 HTTP，地址不得包含凭据、查询参数或片段。

Codex CLI 自动查找 `~/.local/bin/codex` 和 PATH，使用已有登录，无需填 Key。服务在空临时目录通过标准输入运行 `codex exec --ephemeral --ignore-user-config --skip-git-repo-check --sandbox read-only`，禁用 shell、应用和浏览器工具。其他 CLI 只接受本机文件中的 `"cli": {"command":"/absolute/path/to/cli","args":["--json"]}`。请仅配置可信命令，它应自行处理登录、读取标准输入、从 `FORMA_MODEL` 取模型名并只输出 JSON。默认超时 300 秒，`timeoutMs` 范围为 100–600000。没有用量回执时显示未知。

```sh
npm run world -- providers
npm run world -- generate --provider codex --mode cli --model gpt-6-sol --prompt '深夜咖啡馆，有一座预算灯' --out cafe.json
npm run world -- generate cafe.json --provider local --mode http --baseUrl http://127.0.0.1:11434/v1 --model qwen4:35b --prompt '灯罩改为暖白瓷' --out revised.json
npm run world -- compile revised.json --out habitat.json
```

CLI 可用 `--apiKey-stdin` 从管道读密钥，避免将它写在参数或 shell 历史里。面板密钥只在当前窗口使用。生成时所选服务会收到需求，追问还会带上完整蓝图（含账目和任务），原生编译失败时最多对该件补问一次。请勿将凭据写进意图、源码、蓝图、地址或模型名。直编仅在本机运行。验收范围见 [World IR 实测](habitat/world-ir.md)。
