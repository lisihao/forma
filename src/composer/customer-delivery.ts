import { openHabitat, saveHabitat } from './habitat-session'

const viewerMarker = '<meta name="forma-delivery" content="viewer/1">'

/** The marker stays in a standalone HTML file across offline reopen. This is a
 * product mode, not cryptographic access control or a defence against editing HTML. */
export function isCustomerViewer(
  doc: Pick<Document, 'querySelector'> | undefined = typeof document === 'undefined'
    ? undefined
    : document,
): boolean {
  return !!doc?.querySelector?.('meta[name="forma-delivery"][content="viewer/1"]')
}
// The Studio runtime ships an uncompressed script that also contains the
// marker literal. Only metadata in the document head selects viewer mode.
function hasViewerMarker(html: string) {
  const end = html.indexOf('</head>')
  return end >= 0 && html.slice(0, end).includes(viewerMarker)
}
export function viewerRuntime(runtimeHtml: string): string {
  if (!runtimeHtml.includes('<meta name="forma-runtime" content="1">')) throw Error('需要 Forma 播放器')
  if (hasViewerMarker(runtimeHtml)) return runtimeHtml
  if (runtimeHtml.split('</head>').length !== 2) throw Error('播放器缺少唯一的 head')
  return runtimeHtml.replace('</head>', viewerMarker + '</head>')
}
export function assertAuthorExportAllowed(runtimeHtml: string) {
  if (isCustomerViewer() || hasViewerMarker(runtimeHtml)) throw Error('客户查看版不能导出作者版')
}
/** Caller must first apply domain-specific public sharing (e.g. shareHome).
 * Rebuild removes business rows, private capability inputs, portals and history.
 * Arbitrary free text or user-supplied models still require review before delivery. */
export function customerSnapshot(value: unknown) {
  const { session, skin, worldIR } = openHabitat(value)
  return saveHabitat(session, skin, { worldIR, stripBusiness: true })
}
