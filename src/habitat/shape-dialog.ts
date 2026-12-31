import { ensureAuthoringPlugins } from '../plugins/catalog'
import { btn, byId } from '../studio/controls'
import type { StudioSession } from '../composer/studio'

type Dialog = ReturnType<typeof import('./shape-dialog-detail').installShapeDialog>
const editable = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), dialog')

export function installShapeDialog(
  owner: () => StudioSession,
  committed: (session: StudioSession, reviewedSkin?: string) => void,
  fork: () => boolean,
) {
  const modal = byId<HTMLDialogElement>('sheet')
  let loaded: Promise<Dialog> | undefined
  const load = () =>
    (loaded ??= Promise.all([import('./shape-dialog-detail'), ensureAuthoringPlugins()])
      .then(([module]) => module.installShapeDialog(owner, committed, fork))
      .catch((error) => {
        loaded = undefined
        throw error
      }))
  let request = 0
  const open = async (text = '', files?: File[]) => {
    if (modal.open || btn('shape').disabled) return
    const token = ++request,
      session = owner(),
      revision = session.revision
    try {
      const dialog = await load()
      if (
        token !== request ||
        modal.open ||
        btn('shape').disabled ||
        owner() !== session ||
        session.revision !== revision ||
        session.status !== 'idle'
      )
        return
      dialog.open(text)
      if (files?.length) {
        const input = document.querySelector<HTMLInputElement>('#shape-file')
        if (input) {
          const transfer = new DataTransfer()
          for (const file of files) transfer.items.add(file)
          input.files = transfer.files
          input.dispatchEvent(new Event('change'))
        }
      }
    } catch (error) {
      console.error('打开赋形面板失败', error)
    }
  }
  btn('shape').addEventListener('click', () => void open())
  window.addEventListener('paste', (event) => {
    if (modal.open || editable(event.target)) return
    const text = event.clipboardData?.getData('text/plain')
    if (!text) return
    event.preventDefault()
    void open(text)
  })
  window.addEventListener('dragover', (event) => {
    if (modal.open || editable(event.target)) return
    if ([...(event.dataTransfer?.types ?? [])].some((t) => t === 'Files' || t === 'text/plain'))
      event.preventDefault()
  })
  window.addEventListener('drop', (event) => {
    if (modal.open || editable(event.target)) return
    const files = Array.from(event.dataTransfer?.files ?? [])
    const text = event.dataTransfer?.getData('text/plain') ?? ''
    if (files.length || text) {
      event.preventDefault()
      void open(files.length ? '' : text, files)
    }
  })
}
