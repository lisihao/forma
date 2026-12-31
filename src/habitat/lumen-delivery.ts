import { Camera } from 'lucide'
import { button, el, message } from '../studio/controls'
import type { AssemblyConfig } from '../composer/assembly'
import { finishes } from '../../plugins/material-matsynth/library'

/** Development only. Closing the sheet cancels a render and releases the preview. */
export async function attachLumen(
  status: HTMLOutputElement,
  target: { id: string; title: string },
  config: AssemblyConfig,
  signal: AbortSignal,
  live: () => boolean,
) {
  const ticket = crypto.randomUUID()
  const call = (operation: string, body?: ArrayBuffer) =>
    fetch('/api/design/lumen', {
      method: 'POST',
      body,
      signal,
      redirect: 'error',
      credentials: 'omit',
      headers: {
        'Content-Type': 'model/gltf-binary',
        'X-Forma-Operation': operation,
        'X-Forma-Selection': ticket,
      },
    })
  const cap = await call('availability')
    .then((r) => (r.ok ? r.json() : undefined))
    .catch(() => undefined)
  if (!cap?.available || !live() || !status.isConnected) return
  const caption = el(
    'small',
    cap.oidn
      ? '仅本机处理，使用 Metal 和 OIDN 降噪。'
      : '仅本机处理。未安装 OIDN，出图将保留采样噪点。',
  )
  const run = button(
    '电影级路径追踪出图（本机 Lumen）',
    async () => {
      if (!live() || run.disabled) return
      const phase = finishes.diagnostics().phase
      if (phase === 'loading' || phase === 'error') {
        status.textContent = phase === 'loading' ? '材质还在生成，请稍后出图。' : '请先恢复模型材质。'
        return
      }
      run.disabled = true
      status.textContent = '正在准备当前模型的几何和材质…'
      try {
        const { exportAssemblyGLB } = await import('../../plugins/widget-assembly/export')
        const bytes = await exportAssemblyGLB(config, target)
        if (!live()) return
        status.textContent = '正在本机追踪光线。关闭面板可以取消。'
        const response = await call('render', bytes)
        if (!response.ok) throw Error((await response.json()).error)
        const image = await response.blob()
        if (!live()) return
        const header = (key: string) => response.headers.get('X-Forma-' + key)
        const time = (Number(header('Elapsed')) / 1000).toFixed(1)
        const denoise = header('OIDN')
        const glass = Number(header('Alpha-Panes')) > 0 ? '薄玻璃采用透明度近似。' : ''
        const preview = el('img')
        preview.alt = target.title + '在本机渲染的静帧'
        const url = URL.createObjectURL(image)
        signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true })
        preview.src = url
        const link = el('a', '保存 PNG 原图')
        link.download = target.id + '-Lumen.png'
        link.href = url
        link.id = 'studio-lumen-save'
        run.replaceWith(preview, link)
        caption.textContent = glass
        status.textContent =
          time +
          ' 秒，' +
          header('Samples') +
          ' spp，' +
          header('Bounces') +
          ' 次反弹，' +
          (denoise === 'off' ? '未降噪。' : 'OIDN ' + denoise + ' 降噪。')
        link.focus()
      } catch (error) {
        if (live()) status.textContent = message(error)
      } finally {
        run.disabled = false
      }
    },
    Camera,
  )
  run.id = 'studio-lumen'
  status.before(run, caption)
}
