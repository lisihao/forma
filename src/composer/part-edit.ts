import { z } from 'zod'
import { schema } from '../../plugins/forge-sculta/artifact'
import { checkParts, partEdit, type PartEdit } from '../../plugins/forge-sculta/parts'
import { editHabitat } from './habitat-session'
import { widgetConfig } from './habitat'
import type { StudioSession } from './studio'

/** The mount supplies the reviewed part names, including for bare sample meshes. */
export function editPart(
  session: StudioSession,
  id: string,
  names: readonly string[],
  part: string,
  patch: Partial<Omit<PartEdit, 'part'>> | null,
) {
  editHabitat(session, (spec) => {
    const w = spec.widgets?.find((w) => w.id === id && w.type === 'forge')
    if (!w) throw Error('找不到当前造物')
    const config = schema.parse(widgetConfig(w, spec.widgets))
    checkParts([{ part }], names)
    const edits = config.partEdits ?? []
    const next = edits.filter((p) => p.part !== part)
    if (patch) {
      const entry = partEdit.parse({ ...edits.find((p) => p.part === part), ...patch, part })
      for (const key of Object.keys(entry) as (keyof PartEdit)[])
        if (entry[key] === undefined) delete entry[key]
      if (Object.keys(entry).length > 1) next.push(entry)
    }
    const local = z.record(z.string(), z.json()).parse(w.config ?? {})
    if (next.length) local.partEdits = next
    else delete local.partEdits
    w.config = local
  })
}
