import { button, el, message } from '../../src/studio/controls'
import { Download } from 'lucide'

function link(text: string, url: string) {
  const a = el('a', text)
  a.href = url
  a.rel = 'noopener noreferrer'
  a.target = '_blank'
  return a
}
export function guidance(host: HTMLElement, signal: AbortSignal) {
  const help = el('details', undefined, 'private-actor-help')
  const title = el('summary', '导出教程与本机资源')
  const description = el(
    'p',
    '在 Humanoit 中选好服装和发型，导出带骨骼、内嵌贴图的 Rigged GLB。导入已有文件无需安装角色资源。',
  )
  const docs = el('p')
  docs.append(
    link('打开 Humanoit 编辑器', 'https://humanoit.dev/'),
    ' · ',
    link('本机设置说明', 'https://github.com/azakhary/humanoit/blob/main/docs/local-setup.md'),
  )
  const legal = el('p')
  legal.append(
    link('Unreal Engine EULA', 'https://www.unrealengine.com/eula/unrealengine'),
    ' · ',
    link('Humanoit 许可条款', 'https://humanoit.dev/licenses/index.html'),
  )
  help.append(
    title,
    description,
    docs,
    el('p', '可选安装约 83 MB 的本机预览资源，包含 Epic MetaHuman 内容。请先阅读适用条款。'),
    legal,
  )
  const usage = el('code', 'node tools/humanoit/setup-private.mjs')
  help.append(el('p', '在 Forma 源码目录运行下方命令，按提示选择是否同意。'), usage)
  if (
    import.meta.env?.DEV &&
    location.protocol === 'http:' &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
  ) {
    const destination = el(
      'p',
      '资源保存在 HUMANOIT_PREVIEW_HOME。未配置时使用 ~/Forma-Private-Assets/Humanoit。',
    )
    const field = el('input')
    field.type = 'text'
    field.autocomplete = 'off'
    field.spellcheck = false
    field.id = 'humanoit-confirm'
    const caption = el('label', '本人同意上述适用条款并选择下载时，请输入 I agree。')
    caption.htmlFor = field.id
    const result = el('p')
    result.setAttribute('role', 'status')
    const install = button(
      '下载并校验本机资源',
      async () => {
        if (install.disabled || field.value !== 'I agree') return
        const confirmation = field.value
        field.value = ''
        install.disabled = true
        field.disabled = true
        result.textContent = '正在本机获取清单并逐文件校验…'
        try {
          const r = await fetch('/api/humanoit/prepare-private', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirmation }),
            signal,
          })
          const receipt = await r.json()
          if (!r.ok) throw Error(receipt.error ?? '本机安装失败')
          result.textContent = '校验完成，共 ' + receipt.verified + ' 个文件，位于 ' + receipt.home
        } catch (e) {
          if (!signal.aborted) result.textContent = message(e)
        } finally {
          field.disabled = false
        }
      },
      Download,
    )
    install.id = 'humanoit-install'
    install.disabled = true
    field.oninput = () => {
      install.disabled = field.value !== 'I agree'
    }
    help.append(destination, caption, field, install, result)
  }
  if (!signal.aborted) host.append(help)
}
