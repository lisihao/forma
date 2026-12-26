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

if (typeof document !== 'undefined') setupEntry(document)
