import installed from './motion/installed'
import garments from './garment/installed'
import finishes from './aesthetic/installed'
import circles from './showcase/installed'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { tsImport } from 'tsx/esm/api'
import { build } from 'esbuild'
import { gzipSync } from 'node:zlib'
import {
  inlineJson,
  resourceEncodingTag,
  resourceStorageBytes,
} from '../src/composer/resource-encoding.ts'

/** The code is a build-time literal, independent of the user's resource or
 * workspace JSON. Remove the transient module before the app saves its own
 * template. The same inline CSP is sufficient on a second file:// export. */
function compressedModule(js: string, css: string) {
  const payload = gzipSync(js, { level: 9 }).toString('base64')
  const styles = gzipSync(css, { level: 9 }).toString('base64')
  return `try {
    const unpack = async (payload) => {
      const bytes = Uint8Array.from(atob(payload), ch => ch.charCodeAt(0))
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
      return new Response(stream).text()
    }
    const [css, code] = await Promise.all([unpack('${styles}'), unpack('${payload}')])
    const gate = document.getElementById('forma-style-gate')
    if ('adoptedStyleSheets' in document && typeof CSSStyleSheet !== 'undefined' && typeof CSSStyleSheet.prototype.replaceSync === 'function') {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(css)
      const visible = new CSSStyleSheet()
      visible.replaceSync('html{visibility:visible}')
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet, visible]
    } else {
      // Keep the original rule text intact. Serializing individual CSSOM
      // rules can discard shorthand declarations containing var(). The
      // unconditional media group is not serialized when the DOM is cloned.
      gate.sheet.insertRule('@media all{' + css + '}', gate.sheet.cssRules.length)
      gate.sheet.insertRule('html{visibility:visible}', gate.sheet.cssRules.length)
    }
    const script = document.createElement('script')
    script.id = 'forma-running-module'
    script.type = 'module'
    script.textContent = 'document.getElementById("forma-running-module").remove();' + code
    document.body.append(script)
  } catch (error) {
    const gate = document.getElementById('forma-style-gate')
    if (gate) gate.textContent = ''
    document.getElementById('loading').textContent = '无法解压离线播放器。' + error.message
  }`
}

/** Inline the same application surface and license notices. This is a build
 * helper; an exported app neither starts an HTTP service nor imports code. */
export async function playerTemplate(surface: 'studio' | 'habitat' = 'studio', splat = false) {
  const result = await build({
    entryPoints: ['src/' + surface + '/app.ts', 'src/' + surface + '/' + surface + '.css'],
    outdir: 'player',
    bundle: true,
    write: false,
    define: { __FORMA_SPLAT_PLAYER__: String(splat) },
    // The S0 module only defines its manifest until registered. Mark that
    // single edge pure, so esbuild can drop Spark even with splitting off.
    plugins: [
      {
        name: 'optional-splat-actor',
        setup(builder) {
          // esbuild does not relocate package-relative new URL() assets.
          // Inline only the navigation entry's own Wasm into the file:// bundle.
          // The normal Vite build serves this asset on first route request.
          builder.onLoad({ filter: /\/raysynapse\/dist\/navigation\.js$/ }, ({ path }) => {
            const source = readFileSync(path, 'utf8')
            const location = "new URL('./raysynapse-navigation.wasm', import.meta.url)"
            if (!source.includes(location)) throw Error('Navigation Wasm location changed')
            const bytes = readFileSync(resolve(path, '../raysynapse-navigation.wasm'))
            const contents = source.replace(
              location,
              "new URL('data:application/wasm;base64," + bytes.toString('base64') + "')",
            )
            return { contents, loader: 'js' }
          })
          builder.onLoad({ filter: /tools\/showcase\/installed\.ts$/ }, () => ({
            contents: JSON.stringify(circles),
            loader: 'json',
          }))
          builder.onLoad({ filter: /tools\/garment\/installed\.ts$/ }, () => ({
            contents: JSON.stringify(garments),
            loader: 'json',
          }))
          builder.onLoad({ filter: /tools\/aesthetic\/installed\.ts$/ }, () => ({
            contents: JSON.stringify(finishes),
            loader: 'json',
          }))
          builder.onLoad({ filter: /tools\/motion\/installed\.ts$/ }, () => ({
            contents: JSON.stringify(installed),
            loader: 'json',
          }))
          builder.onResolve({ filter: /^\.\/actor-splat-gnm$/ }, ({ resolveDir }) => ({
            path: resolve(resolveDir, 'actor-splat-gnm/index.ts'),
            sideEffects: false,
          }))
        },
      },
    ],
    platform: 'browser',
    target: 'es2022',
    format: 'esm',
    minify: true,
    legalComments: 'inline',
    loader: { '.woff2': 'dataurl', '.html': 'text' },
    logLevel: 'silent',
  })
  const js = result.outputFiles.find((f) => f.path.endsWith('.js'))!.text
  // A parser dependency contains a literal HTML comment opener. If a later
  // string contains <script>, the HTML tokenizer enters the double-escaped
  // script state and eats the real closing tag. Preserve the JS string value.
  const inline = js.replaceAll('<!--', '\\x3c!--').replace(/<\/script/gi, '<\\/script')
  const css = result.outputFiles.find((f) => f.path.endsWith('.css'))!.text
  // The CSSOM fallback places the complete stylesheet inside @media all.
  // These rules cannot be nested and must never be silently discarded.
  if (surface === 'habitat' && /(^|[;}])\s*@(charset|import|namespace)\b/i.test(css))
    throw Error('离线样式包含无法安全嵌套的规则')
  const logo = 'data:image/svg+xml;base64,' + readFileSync('public/forma.svg').toString('base64')
  const wasm = surface === 'habitat' ? " 'wasm-unsafe-eval'" : ''
  const policy =
    "default-src 'none'; script-src 'unsafe-inline'" +
    wasm +
    (surface === 'habitat' ? '; connect-src blob: data:; worker-src blob:' : '') +
    "; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; object-src 'none'; base-uri 'none'; form-action 'none'"
  const notice = JSON.stringify(
    readFileSync('LICENSE', 'utf-8') + '\n\n' + readFileSync('public/NOTICES.txt', 'utf-8'),
  ).replaceAll('<', '\\u003c')
  // Measure each stock entry with the same encoder used on export. The
  // inspector can then show an exact size without loading the dictionary.
  // Resolve the exact same reviewed plugin set as the CLI. Keep application
  // imports out of Vite's config graph and do no work for the Studio player.
  const omitted = surface === 'habitat' && !splat ? 'splat-gnm' : undefined
  const composer =
    surface === 'habitat' ? await tsImport('../src/composer/index.ts', import.meta.url) : undefined
  const habitatPaths: readonly string[] =
    surface === 'habitat' ? composer!.habitatResourcePaths(omitted) : []
  const pilotPaths: readonly string[] =
    surface === 'habitat'
      ? composer!
          .habitatResourcePaths(omitted, 'anime-code')
          .filter((path: string) => !habitatPaths.includes(path))
      : []
  // Resource sizes are metadata only. They let each export choose its own
  // world/actor/widget closure and still estimate the exact encoded output.
  const resourceSizes: Record<string, number> = Object.fromEntries(
    [...new Set([...habitatPaths, ...pilotPaths, ...(composer?.selectedActorAssets() ?? [])])].map(
      (key) => [key, resourceStorageBytes(readFileSync('public' + key), true)],
    ),
  )
  const entryBytes = (n: number, key: string) =>
    n + Buffer.byteLength(inlineJson(key)) + 4 + resourceSizes[key]
  const sizeTag = habitatPaths.length
    ? resourceEncodingTag +
      '<meta name="forma-resource-scope" content="1">' +
      '<meta name="forma-assembly-ref" content="1">' +
      '<meta name="forma-resource-sizes" content="' +
      Buffer.from(JSON.stringify(resourceSizes)).toString('base64') +
      '">' +
      '<meta name="forma-resource-bytes" content="' +
      habitatPaths.reduce(entryBytes, 1) +
      '">' +
      '<meta name="forma-pilot-resource-bytes" content="' +
      pilotPaths.reduce(entryBytes, 0) +
      '">'
    : ''
  // Only the small public descriptors travel with the player. Geometry stays
  // in the deduplicated application archive, never a second model library.
  const catalog =
    surface === 'habitat'
      ? '<script type="application/json" id="forma-asset-catalog">' +
        JSON.stringify(JSON.parse(readFileSync('public/assets/hub/catalog.json', 'utf8'))).replaceAll(
          '<',
          '\\u003c',
        ) +
        '</script>\n'
      : ''
  const template = readFileSync(surface + '.html', 'utf8')
    .replace(
      /<meta\s+charset="utf-8"\s*\/?>/i,
      () =>
        '<meta charset="utf-8"><meta name="forma-runtime" content="1"><meta http-equiv="Content-Security-Policy" content="' +
        policy +
        '">' +
        (omitted ? '<meta name="forma-omitted-actor" content="' + omitted + '">' : '') +
        sizeTag,
    )
    .replace(/<link rel="stylesheet"[^>]*>/, () =>
      surface === 'habitat'
        ? '<style id="forma-style-gate">html{visibility:hidden}</style>'
        : '<style>' + css + '</style>',
    )
    .replaceAll('./forma.svg', logo)
    .replace('href="./" class="logo"', 'class="logo"')
    .replace(
      /<script type="module"[^>]*><\/script>/,
      () =>
        catalog +
        (surface === 'habitat'
          ? '<script type="application/json" id="forma-remote-companion">null</script>\n'
          : '') +
        (splat ? '<script type="application/json" id="forma-splat-companion">null</script>\n' : '') +
        '<script type="application/json" id="portable">null</script>\n<script type="application/json" id="forma-world-resources">null</script>\n<script type="application/json" id="credits">' +
        notice +
        '</script>\n<script type="module">' +
        (surface === 'habitat' ? compressedModule(js, css) : inline) +
        '</script>',
    )
  if (
    !template.split('</head>')[0].includes('<meta name="forma-runtime" content="1">') ||
    !template
      .split('</head>')[0]
      .includes('<meta http-equiv="Content-Security-Policy" content="' + policy + '">') ||
    !template.includes('id="portable"') ||
    /src="\.\/src\//.test(template) ||
    template.includes('./forma.svg') ||
    template.includes('rel="stylesheet"')
  )
    throw Error('离线播放器没有完整内联')
  return template
}
