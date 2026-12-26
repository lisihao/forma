import { siteResource } from '../site-url'
/** Local by default. The standalone build fills in these same-origin assets before mounting. */
type Assets = { __formaFiles?: Record<string, string>; __formaWorkers?: Record<string, string> }
export const embedded = (globalThis as Assets).__formaFiles
export const scripts = (globalThis as Assets).__formaWorkers
export const resource = (path: string) => embedded?.[path] ?? siteResource(path)
