// The homepage only loads the setup contribution, never the 3D player.
import { copySetup } from './forge-sculta/setup'

export type EntrySetup = (button: HTMLButtonElement, fallback: HTMLTextAreaElement) => void
export const entrySetup: EntrySetup | null = copySetup
