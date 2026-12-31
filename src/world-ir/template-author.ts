import { assemblySchema } from '../composer/assembly'
import type { TemplateInfo } from '../composer/template-info'
import { captureTemplate, packTemplate, type DesignTemplate } from './design-template'

// The board's private position, job, photo and unrelated world state
// are never serialized into a transferable design.
export function authorVariation(
  raw: unknown,
  fields: Pick<TemplateInfo, 'title' | 'category' | 'attribution' | 'style' | 'license' | 'tags'>,
) {
  const current = assemblySchema.parse(raw)
  const original = current.template
  const basedOn =
    original &&
    (original.basedOn ?? {
      uri: original.uri,
      source: original.source,
      attribution: original.attribution,
      license: original.license,
      ...(original.generation ? { generation: original.generation } : {}),
      ...(original.sha256 ? { sha256: original.sha256 } : {}),
    })
  return captureTemplate(
    {
      ...fields,
      uri: 'asset://local/design-' + crypto.randomUUID() + '@1',
      source: 'author_supplied',
      ...(basedOn ? { basedOn } : {}),
      slots:
        original?.slots ??
        current.design.parameters.map((p) => ({ kind: 'number', key: p.key, parameter: p.key })),
    },
    current,
  )
}

// Preserve the original producer's signed-off defaults and digest on
// re-distribution. A changed blueprint must instead be credited as a fork.
export async function originalPackage(raw: unknown) {
  const { template, ...current } = assemblySchema.parse(raw)
  if (!template?.sha256) return
  const { sha256, via: _via, ...info } = template
  const pristine: DesignTemplate = captureTemplate(info, { ...current, values: {} })
  const pkg = await packTemplate(pristine)
  if (sha256 !== pkg.sha256) throw Error('蓝图已改变，请另存为作者改作')
  return pkg
}
