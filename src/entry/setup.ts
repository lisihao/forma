import { entrySetup, type EntrySetup } from '../../plugins/entry'

export function setupEntry(root: Document, setup: EntrySetup | null = entrySetup) {
  const button = root.querySelector<HTMLButtonElement>('#agent-setup')
  const fallback = root.querySelector<HTMLTextAreaElement>('#setup-prompt')
  if (!button || !fallback) return
  button.hidden = !setup
  if (setup) setup(button, fallback)
  else {
    button.onclick = null
    fallback.hidden = true
  }
}

const contributionPrompt =
  '请先读取 https://lisihao.github.io/forma/llms.txt，无法访问时读取 https://github.com/lisihao/forma 中的 public/llms.txt。核对 MITNC-1.0 许可范围，阅读 docs/contribute.md。按我的目标选一项十分钟任务，做出可以试玩的小作品，说明怎样验证。不要提交密钥或个人数据。'

export function setupContribution(root: Document) {
  const button = root.querySelector<HTMLButtonElement>('#contribute-copy')
  const fallback = root.querySelector<HTMLTextAreaElement>('#contribute-prompt')
  if (!button || !fallback) return
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(contributionPrompt)
      fallback.hidden = true
      const label = button.querySelector('span')
      if (label) {
        label.textContent = '已复制共建指令'
        setTimeout(() => {
          label.textContent = '复制 AI 共建指令'
        }, 1800)
      }
    } catch {
      fallback.value = contributionPrompt
      fallback.hidden = false
      fallback.focus()
      fallback.select()
    }
  }
}

if (typeof document !== 'undefined') {
  setupEntry(document)
  setupContribution(document)
}
