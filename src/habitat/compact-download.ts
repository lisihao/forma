import { fillCompact } from '../composer/compact-delivery'
import { siteResource } from '../site-url'
import type { WidgetSpec } from '../composer/habitat'

export async function downloadCompact(widget: WidgetSpec) {
  if (location.protocol === 'file:') throw Error('请回到在线工作台导出轻览版。')
  const response = await fetch(siteResource('/forma-assembly-runtime.html'), {
    credentials: 'omit',
    redirect: 'error',
  })
  if (!response.ok) throw Error('暂时无法读取轻览播放器。')
  const html = fillCompact(await response.text(), widget)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
  link.download = (widget.title ?? widget.id).replace(/[\\/:*?"<>|]/g, '_') + '-轻览.html'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 15000)
}
