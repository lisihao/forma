import { assemblySchema, compileAssembly } from './assembly'
import { inlineJson } from './resource-encoding'

// This file contains exactly one editable object's rendered parameters,
// never the archive, private history, other assets or reference attachment.
export function fillCompact(shell: string, widget: { id: string; title?: string; config?: unknown }) {
  const config = assemblySchema.parse(widget.config)
  if (config.design.steps.some((s) => s.pieces.some((p) => p.interior)))
    throw Error('轻览播放器不包含多视差窗景。请导出完整客户查看版。')
  if (!compileAssembly(config).progress) throw Error('没有可见的装配步骤')
  if (typeof widget.id !== 'string' || typeof widget.title !== 'string')
    throw Error('物件缺少身份或名称')
  const marker = '<script id="assembly" type="application/json">@@assembly@@</script>'
  if (shell.split(marker).length !== 2) throw Error('模型轻览播放器不可用。')
  return shell.replace(marker, () =>
    marker.replace('@@assembly@@', () => inlineJson({ id: widget.id, title: widget.title, config })),
  )
}
