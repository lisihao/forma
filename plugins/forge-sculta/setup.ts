export const setupPrompt =
  '请在 https://github.com/lisihao/forma 中读取 forma.capabilities.json 和 docs/agent-setup.md（默认分支尚无清单时另取 feat/ai-native-sculta-forge），装配造物台，缺少依赖时执行 npm ci，运行 node tools/habitat.mjs capabilities --json，缺少 Sculta 0.5.1 时用 node tools/habitat.mjs install sculta 核验 SHA-256 并安装到用户目录，复验后启动 npm run dev 打开 /habitat.html#forge，修改 knob_r 并编译四视图，等我确认后再放上桌。'
export function copySetup(button: HTMLButtonElement, fallback: HTMLTextAreaElement) {
  const label = button.textContent
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(setupPrompt)
      fallback.hidden = true
      button.textContent = '已复制装配指令'
      setTimeout(() => {
        button.textContent = label
      }, 1800)
    } catch {
      fallback.value = setupPrompt
      fallback.hidden = false
      fallback.focus()
      fallback.select()
    }
  }
}
