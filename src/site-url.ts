/** Resolve registered site-root resource keys against the current HTML page's directory. */
export function siteResource(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//') || typeof location === 'undefined') return path
  return new URL('.' + path, location.href).pathname
}

/** The bundled static site has no local API when hosted under a path prefix. */
export function hasLocalBackend(): boolean {
  if (typeof location === 'undefined' || !['http:', 'https:'].includes(location.protocol)) return false
  return new URL('.', location.href).pathname === '/'
}
