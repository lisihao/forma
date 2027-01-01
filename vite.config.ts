import { computeMiddleware } from './tools/compute/middleware'
import { studioMiddleware } from './tools/studio-apps/middleware'
import { browserPlugins, habitatChunks } from './tools/browser-plugins'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type ViteDevServer, type PreviewServer } from 'vite'
import { planner } from './tools/planner.mjs'
import { local } from './tools/local.mjs'
import { modelPlanner } from './tools/model-planner.mjs'
import { roomSource } from './tools/room-source.mjs'
import { scultaMiddleware } from './tools/sculta-forge.mjs'
import { aiForgeMiddleware } from './tools/sculta-ai.mjs'
import { worldMiddleware } from './tools/world.mjs'
import { designMiddleware } from './tools/design/middleware'
import { humanoitPreviewMiddleware } from './tools/humanoit/setup-private.mjs'
import { capabilityDevMiddleware } from './tools/capability-dev/middleware'
import { createCapabilityDevService } from './tools/capability-dev/service'
import { compactRuntime } from './tools/design/compact-runtime'
import { playerTemplate } from './tools/player.ts'
import { protectSimreadyCache, simreadyLocal } from './tools/simready-local.mjs'
function connect(server: ViteDevServer | PreviewServer) {
  if ('transformRequest' in server) {
    const compute = computeMiddleware()
    server.middlewares.use(compute.handle)
    server.httpServer?.once('close', compute.close)
    const studio = studioMiddleware()
    server.middlewares.use(studio.handle)
    server.httpServer?.once('close', studio.close)
    server.middlewares.use(designMiddleware())
    server.middlewares.use(humanoitPreviewMiddleware())
    server.middlewares.use(simreadyLocal())
    server.middlewares.use(
      protectSimreadyCache({ root: server.config.root, publicDir: server.config.publicDir }),
    )
    server.middlewares.use(
      capabilityDevMiddleware(createCapabilityDevService({ defaultRealModel: 'apple' })),
    )
  }
  if ('transformRequest' in server)
    server.middlewares.use((req, res, next) => {
      const path = req.url?.split('?')[0]
      if (path === '/forma-assembly-runtime.html') {
        compactRuntime().then((body) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.end(body)
        }, next)
        return
      }
      const splat = path === '/forma-habitat-splat-runtime.html'
      if (!splat && path !== '/forma-runtime.html' && path !== '/forma-habitat-runtime.html')
        return next()
      playerTemplate(path === '/forma-runtime.html' ? 'studio' : 'habitat', splat).then((body) => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(body)
      }, next)
    })
  server.middlewares.use((req, res, next) => {
    if (!('transformRequest' in server) || req.url?.split('?')[0] !== '/scale.mjs') return next()
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
    res.end(
      readFileSync('examples/scale.mjs', 'utf8')
        .replace('./forma.mjs', '/src/places/index.ts')
        .replace('./zones.mjs', '/src/capabilities/zones.ts'),
    )
  })
  server.middlewares.use(scultaMiddleware)
  server.middlewares.use(aiForgeMiddleware)
  server.middlewares.use(worldMiddleware)
  server.middlewares.use(local)
  server.middlewares.use(planner)
  server.middlewares.use(modelPlanner)
  server.middlewares.use(roomSource)
}
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}
export default defineConfig({
  base: './',
  optimizeDeps: { exclude: ['raysynapse'] },
  server: {
    headers,
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,key,p12,pfx,cer,der}',
        '.npmrc',
        '.yarnrc.yml',
        '**/.git/**',
        '**/test-results/photo-local/**',
        '**/.local/lumen/**',
        '**/.local/depth-small.onnx',
        '**/.local/simready-cache/**',
      ],
    },
    watch: {
      ignored: ['**/.local/**', '**/test-results/**', '**/deliverables/**', '**/renderer/target/**'],
    },
  },
  preview: { headers },
  plugins: [
    browserPlugins(),
    {
      name: 'forma-simready-index',
      enforce: 'pre',
      // Keep one public index as the source for Vite, esbuild's single-file
      // player and Node. Vite normally treats public/ files as URL-only.
      resolveId(id) {
        if (id === '../../public/assets/hub/simready-index.json') return '\0forma:simready-index'
      },
      load(id) {
        if (id === resolve('src/assets-hub/simready-initial.ts')) {
          // A bundled SDK is usable under Node as well as the browser. Only
          // Node needs the synchronous reader ready at registration time.
          return "export default typeof document === 'undefined' ? (await import('../../public/assets/hub/simready-index.json')).default : undefined"
        }
        if (id !== '\0forma:simready-index') return
        const file = resolve('public/assets/hub/simready-index.json')
        this.addWatchFile(file)
        return 'export default ' + JSON.stringify(JSON.parse(readFileSync(file, 'utf8')))
      },
    },
    {
      name: 'forma-local',
      configureServer: connect,
      configurePreviewServer: connect,
      async generateBundle() {
        for (const fileName of [
          'docs/contribute.md',
          'docs/plugins.md',
          'docs/habitat/anime-pilot-actor.md',
        ])
          this.emitFile({ type: 'asset', fileName, source: readFileSync(fileName) })
        this.emitFile({
          type: 'asset',
          fileName: 'forma-assembly-runtime.html',
          source: await compactRuntime(),
        })
        this.emitFile({ type: 'asset', fileName: 'forma-runtime.html', source: await playerTemplate() })
        this.emitFile({
          type: 'asset',
          fileName: 'forma-habitat-runtime.html',
          source: await playerTemplate('habitat'),
        })
        this.emitFile({
          type: 'asset',
          fileName: 'forma-habitat-splat-runtime.html',
          source: await playerTemplate('habitat', true),
        })
        this.emitFile({
          type: 'asset',
          fileName: 'scale.mjs',
          source: readFileSync('examples/scale.mjs'),
        })
      },
    },
  ],
  build: {
    target: 'es2022',
    modulePreload: {
      polyfill: false,
      // The SDK is also imported from Node. A JS dynamic-import wrapper must
      // never walk document.head in the CLI. Browser entries preload their
      // selected dependency graph from the static delivery manifest.
      resolveDependencies: (_, deps, ctx) => (ctx.hostType === 'js' ? [] : deps),
    },
    rolldownOptions: {
      input: {
        index: 'index.html',
        table: 'table.html',
        places: 'places.html',
        lab: 'lab.html',
        home: 'home.html',
        workshop: 'workshop.html',
        studio: 'studio.html',
        objects: 'objects.html',
        field: 'field.html',
        habitat: 'habitat.html',
        showcase: 'showcase.html',
        'mobile-probe': 'mobile-probe.html',
        composer: 'src/composer/index.ts',
        spatial: 'src/spatial/index.ts',
        models: 'src/modeling/index.ts',
        fields: 'src/fields/index.ts',
        'lab-tasks': 'examples/lab-tasks.ts',
        forma: 'src/places/index.ts',
        zones: 'src/capabilities/zones.ts',
      },
      preserveEntrySignatures: 'exports-only',
      output: {
        strictExecutionOrder: true,
        codeSplitting: habitatChunks(),
        entryFileNames: (info) =>
          ['forma', 'zones', 'models', 'fields', 'lab-tasks', 'spatial', 'composer'].includes(info.name)
            ? '[name].mjs'
            : 'assets/[name]-[hash].js',
      },
    },
  },
})
