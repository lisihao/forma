import { SpatialApplication } from './application'

/** A packaged player is the SDK's own template. Input supplied by the app
 * author is only a bounded JSON document and never evaluated as source. */
export function packageApplication(value: unknown, runtimeHtml: string) {
  const archive = SpatialApplication.open(value).save()
  const marker = '<script type="application/json" id="portable">null</script>'
  if (
    typeof runtimeHtml !== 'string' ||
    runtimeHtml.split(marker).length !== 2 ||
    !runtimeHtml.split('</head>')[0].includes('<meta name="forma-runtime" content="1">')
  )
    throw Error('找不到兼容的离线播放器，请重新构建开发包')
  const payload = JSON.stringify(archive)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
  if (payload.length > 2_000_000) throw Error('应用记录过长，无法打包')
  return runtimeHtml.replace(
    marker,
    () => '<script type="application/json" id="portable">' + payload + '</script>',
  )
}
