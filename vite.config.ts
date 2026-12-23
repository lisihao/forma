import { readFileSync } from 'node:fs'
import { defineConfig, type ViteDevServer, type PreviewServer } from 'vite'
import { planner } from './tools/planner.mjs'
import { local } from './tools/local.mjs'
import { modelPlanner } from './tools/model-planner.mjs'
import { roomSource } from './tools/room-source.mjs'
function connect(server: ViteDevServer | PreviewServer) {
  server.middlewares.use((req, res, next) => {
    if (!('transformRequest' in server) || req.url?.split('?')[0] !== '/scale.mjs') return next()
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
    res.end(
      readFileSync('examples/scale.mjs', 'utf8')
        .replace('./forma.mjs', '/src/places/index.ts')
        .replace('./zones.mjs', '/src/capabilities/zones.ts'),
    )
  })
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
  server: {
    headers,
    watch: {
      ignored: ['**/.local/**', '**/test-results/**', '**/deliverables/**', '**/renderer/target/**'],
    },
  },
  preview: { headers },
  plugins: [
    {
      name: 'forma-local',
      configureServer: connect,
      configurePreviewServer: connect,
      generateBundle() {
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
    rolldownOptions: {
      input: {
        index: 'index.html',
        places: 'places.html',
        lab: 'lab.html',
        home: 'home.html',
        workshop: 'workshop.html',
        spatial: 'src/spatial/index.ts',
        models: 'src/modeling/index.ts',
        fields: 'src/fields/index.ts',
        'lab-tasks': 'examples/lab-tasks.ts',
        forma: 'src/places/index.ts',
        zones: 'src/capabilities/zones.ts',
      },
      preserveEntrySignatures: 'strict',
      output: {
        entryFileNames: (info) =>
          ['forma', 'zones', 'models', 'fields', 'lab-tasks', 'spatial'].includes(info.name)
            ? '[name].mjs'
            : 'assets/[name]-[hash].js',
      },
    },
  },
})
