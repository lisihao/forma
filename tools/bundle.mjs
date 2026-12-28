/**
 * Standalone HTML and a no-install Node kit. Only source-controlled assets,
 * the Vite build and an explicit list of support files are distributed.
 */
import { build } from 'esbuild'
import { verifyWasm } from './verify-wasm.mjs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('..', import.meta.url)))
verifyWasm()
const out = resolve('deliverables/Forma')
mkdirSync(out, { recursive: true })
const work = mkdtempSync(join(out, '.pack-'))
const text = (p) => readFileSync(p, 'utf8')
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const sources = [
  'docs/assets.md',
  'docs/room-textures.md',
  'docs/home-assets.md',
  'docs/lab-assets.md',
  'docs/places/characters.md',
  'docs/places/scenery.md',
  'docs/places/wood.md',
  'docs/asset-import.md',
]
const credits = ['LICENSE', 'public/NOTICES.txt', ...sources].map(text).join('\n\n')
const worldAssets = Object.keys(JSON.parse(text('src/composer/world-geometry.json')))
const skies = ['coast', 'studio', 'sunset', 'wood'].map((k) => '/places/' + k + '.jpg')
const scans = Object.keys(JSON.parse(text('src/catalogue/scans.json')))
const products = scans.flatMap((k) =>
  ['.mesh', '.jpg', '-arm.jpg', '-normal.jpg'].map((s) => '/objects/' + k + s),
)
const entries = ['/forma.svg', '/forma.wasm', ...skies, ...products]
const art = ['/lab/wheat.jpg', '/lab/irises.jpg']
const homeAssets = [
  '/home/sunroom.png',
  '/guide/lin.fgm',
  '/guide/lin.png',
  '/guide/wardrobe.png',
  ...JSON.parse(text('src/home/catalogue.json')).map((item) => '/home/views/' + item.id + '.webp'),
]
const types = {
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.jpg': 'image/jpeg',
  '.mesh': 'application/octet-stream',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.fgm': 'application/octet-stream',
}
const escapeScript = (s) => s.replace(/<\/script/gi, '<\\/script')
const opts = {
  bundle: true,
  write: false,
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
  outdir: 'memory',
  loader: { '.woff2': 'dataurl' },
}
const cssPlugin = {
  name: 'shadow-css',
  setup(builder) {
    builder.onResolve({ filter: /solver-worker\?worker&inline$/ }, () => ({
      path: 'solver',
      namespace: 'inline-worker',
    }))
    builder.onLoad({ filter: /.*/, namespace: 'inline-worker' }, () => ({
      loader: 'js',
      contents:
        'export default class Solver extends Worker { constructor(){super(globalThis.__formaWorkers.solver)} }',
    }))
    builder.onResolve({ filter: /\.css\?inline$/ }, (req) => ({
      path: resolve(req.resolveDir, req.path.split('?')[0]),
      namespace: 'style',
    }))
    builder.onLoad({ filter: /.*/, namespace: 'style' }, (req) => ({
      contents: text(req.path),
      loader: 'text',
    }))
  },
}
try {
  for (const f of [
    ...['oak', 'view', 'art'].map((key) => '/room-textures/' + key + '.webp'),
    ...products,
    ...art,
    ...homeAssets,
    ...readdirSync('public/places')
      .filter((n) => !n.startsWith('.'))
      .map((n) => '/places/' + n),
  ]) {
    const hash = sha('public' + f)
    if (!credits.includes(hash)) throw Error('缺少素材来源摘要 ' + f)
    if (hash !== sha('dist' + f)) throw Error('请用最新素材重新构建 ' + f)
  }
  if (sha('dist/forma.wasm') !== sha('public/forma.wasm')) throw Error('需要重新构建渲染器')
  const { habitatResourcePaths } = await import('../dist/composer.mjs')
  for (const f of [...worldAssets, ...habitatResourcePaths(undefined, 'anime-code')])
    if (sha('dist' + f) !== sha('public' + f)) throw Error('请用最新素材重新构建 ' + f)
  const worker = (await build({ ...opts, format: 'iife', entryPoints: ['src/places/tile-worker.ts'] }))
    .outputFiles[0].text
  const roomWorker = (
    await build({ ...opts, format: 'iife', entryPoints: ['src/spatial/interior-worker.ts'] })
  ).outputFiles[0].text
  const solverWorker = (
    await build({ ...opts, format: 'iife', entryPoints: ['src/field/solver-worker.ts'] })
  ).outputFiles[0].text
  async function standalone(name, template, source, resources, workerName = 'places') {
    const app = await build({
      ...opts,
      format: 'esm',
      stdin: {
        contents: source,
        resolveDir: process.cwd(),
        loader: 'js',
      },
      plugins: [cssPlugin],
    })
    const js = app.outputFiles.find((f) => f.path.endsWith('.js')).text,
      css = app.outputFiles.find((f) => f.path.endsWith('.css')).text
    const files = Object.fromEntries(
      resources.map((n) => [
        n,
        'data:' + types[extname(n)] + ';base64,' + readFileSync('public' + n).toString('base64'),
      ]),
    )
    const bootstrap =
      'globalThis.__formaWorkers={' +
      workerName +
      ':URL.createObjectURL(new Blob([' +
      JSON.stringify(
        workerName === 'interior' ? roomWorker : workerName === 'solver' ? solverWorker : worker,
      ) +
      '],{type:"text/javascript"}))};\n' +
      'globalThis.__formaFiles=' +
      JSON.stringify(files) +
      ';\n'
    const policy =
      "default-src 'none'; img-src data: blob:; worker-src blob:; connect-src data: blob:; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'unsafe-inline'; font-src data:; object-src 'none'; base-uri 'none'; form-action 'none'"
    const page = text(template)
      .replace(/href="\.\/studio\.html"/g, 'href="#work"')
      .replace(
        /<meta charset="utf-8"\s*\/?>/i,
        () =>
          '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">',
      )
      .replace(/<link\s+rel="stylesheet"[^>]*>/i, () => '<style>' + css + '</style>')
      .replace(/"\.?\/forma\.svg"/g, () => '"' + files['/forma.svg'] + '"')
      .replace(
        /<script type="module"[^>]*><\/script>/i,
        () =>
          '<script type="application/json" id="credits">' +
          escapeScript(JSON.stringify(credits)) +
          '</script>\n<script type="module">' +
          escapeScript(bootstrap + js) +
          '</script>',
      )
    if (
      /src="\.\/src\//.test(page) ||
      !page.includes('globalThis.__formaWorkers=') ||
      !page.includes('Content-Security-Policy')
    )
      throw Error('单文件入口不完整')
    writeFileSync(join(out, name), page)
  }
  await standalone(
    'Forma.html',
    'table.html',
    "import './src/table/app.ts';import './src/table/table.css'",
    entries,
  )
  await standalone(
    'Forma-Lab.html',
    'lab.html',
    "import './src/lab/app.ts';import './src/lab/lab.css'",
    ['/forma.svg', '/forma.wasm', '/places/wood.jpg', ...art],
  )
  await standalone(
    'Forma-Home.html',
    'home.html',
    "import './src/home/app.ts';import './src/home/home.css'",
    ['/forma.svg', '/forma.wasm', ...homeAssets],
    'interior',
  )
  await standalone(
    'Forma-Field.html',
    'field.html',
    "import './src/field/app.ts';import './src/field/field.css'",
    ['/forma.svg'],
    'solver',
  )
  for (const [file, source] of [
    ['Forma-Habitat.html', 'personal-study.json'],
    ['Forma-Island.html', 'island-beacon.world.json'],
  ]) {
    const html = execFileSync(
      process.execPath,
      ['tools/habitat.mjs', 'pack', 'examples/habitat/' + source],
      { maxBuffer: 64 * 1024 * 1024 },
    )
    writeFileSync(join(out, file), html)
  }
  const roomReply = JSON.parse(text('examples/studio/room-replay.json'))
  const { authorModelFirst, compileRoomKit, StudioSession, discoverModel } =
    await import('../dist/composer.mjs')
  const room = authorModelFirst(roomReply.prompt, roomReply.app).project
  const portableRoom = execFileSync(process.execPath, ['tools/pack-app.mjs', '-'], {
    input: JSON.stringify(room),
    maxBuffer: 64 * 1024 * 1024,
  })
  writeFileSync(join(out, 'Forma-World.html'), portableRoom)
  function measuredExample(path) {
    const { project } = compileRoomKit(JSON.parse(text(path)))
    const studio = new StudioSession(project)
    const inferred = discoverModel(project.model, studio.current)
    const ticket = studio.installModel(studio.begin(), inferred.program)
    // The shipped examples have been reviewed. No local inference is needed at startup.
    studio.adopt(ticket)
    return execFileSync(process.execPath, ['tools/pack-app.mjs', '-'], {
      input: JSON.stringify(studio.save()),
      maxBuffer: 64 * 1024 * 1024,
    })
  }
  const portableOptics = measuredExample('examples/optics/studio.json')
  const portableProduct = measuredExample('examples/spatial-trial/Z.json')
  writeFileSync(join(out, 'Forma-Optics.html'), portableOptics)
  writeFileSync(join(out, 'Forma-Workshop.html'), portableProduct)
  if (!process.argv.includes('--html')) {
    // The compact handout uses the very same player and project compiler
    // as user exports. Only the selected JSON, media and guide are included.
    const demo = join(work, 'Forma-Studio')
    mkdirSync(demo)
    writeFileSync(join(demo, '00-Room.html'), portableRoom)
    writeFileSync(join(demo, '06-Optics.html'), portableOptics)
    writeFileSync(join(demo, '07-Workshop.html'), portableProduct)
    copyFileSync('docs/spatial-studio.mp4', join(out, 'Forma-Spatial.mp4'))
    copyFileSync('docs/spatial-studio.mp4', join(demo, 'Forma-Spatial.mp4'))
    copyFileSync('docs/spatial-measurements.json', join(demo, 'spatial-measurements.json'))
    for (const [input, file] of [
      ['mixing', '01-Mixing.html'],
      ['print-5', '02-Print.html'],
      ['print-7', '03-Print-Revised.html'],
      ['books', '04-Library.html'],
      ['energy', '05-Energy.html'],
    ]) {
      const html = execFileSync(
        process.execPath,
        ['tools/pack-app.mjs', 'examples/studio/' + input + '.json'],
        { maxBuffer: 5_000_000 },
      )
      writeFileSync(join(demo, file), html)
    }
    copyFileSync('docs/studio-demo.txt', join(demo, '00-README.txt'))
    copyFileSync('docs/studio-demo.mp4', join(demo, 'Forma-Studio.mp4'))
    copyFileSync('docs/world-studio.mp4', join(demo, 'Forma-World.mp4'))
    copyFileSync('docs/world-validation.json', join(demo, 'room-measurements.json'))
    copyFileSync('docs/studio-metrics.json', join(demo, 'measurements.json'))
    const demoList =
      readdirSync(demo)
        .sort()
        .map((f) => sha(join(demo, f)) + '  ' + f)
        .join('\n') + '\n'
    writeFileSync(join(demo, 'SHA256SUMS'), demoList)
    execFileSync('zip', ['-q', '-X', '-r', join(work, 'Forma-Studio-Demo.zip'), 'Forma-Studio'], {
      cwd: work,
    })
    copyFileSync(join(work, 'Forma-Studio-Demo.zip'), join(out, 'Forma-Studio-Demo.zip'))
    mkdirSync(join(out, 'Forma-Studio'), { recursive: true })
    for (const f of readdirSync(demo)) copyFileSync(join(demo, f), join(out, 'Forma-Studio', f))
    copyFileSync('docs/studio-demo.mp4', join(out, 'Forma-Studio.mp4'))
    copyFileSync('docs/world-studio.mp4', join(out, 'Forma-World.mp4'))
    const field = join(work, 'Forma-Field')
    mkdirSync(field)
    copyFileSync(join(out, 'Forma-Field.html'), join(field, 'Forma-Field.html'))
    copyFileSync('docs/field-demo.mp4', join(field, 'Forma-Field.mp4'))
    copyFileSync('docs/field-demo.txt', join(field, '00-README.txt'))
    copyFileSync('docs/field-results.json', join(field, 'field-results.json'))
    const festival = JSON.parse(
      execFileSync(
        process.execPath,
        [
          'tools/field.mjs',
          'draft',
          'examples/field/festival/inventory.json',
          'examples/field/festival/receipt.json',
          text('examples/field/festival/request.txt').trim(),
        ],
        { encoding: 'utf8' },
      ),
    )
    if (festival.decision !== 'apply' || festival.requiresConfirmation !== true || !festival.script)
      throw Error('无法从已保存回执生成供导入核对的示例')
    writeFileSync(join(field, 'festival.json'), JSON.stringify(festival.script, null, 2) + '\n')
    writeFileSync(
      join(field, 'SHA256SUMS'),
      readdirSync(field)
        .sort()
        .map((f) => sha(join(field, f)) + '  ' + f)
        .join('\n') + '\n',
    )
    execFileSync('zip', ['-q', '-X', '-r', join(work, 'Forma-Field-Demo.zip'), 'Forma-Field'], {
      cwd: work,
    })
    copyFileSync(join(work, 'Forma-Field-Demo.zip'), join(out, 'Forma-Field-Demo.zip'))
    const kit = join(work, 'Forma-SDK')
    cpSync('dist', join(kit, 'dist'), { recursive: true, filter: (p) => !p.includes('.DS_Store') })
    cpSync('examples/spatial-trial', join(kit, 'examples/spatial-trial'), {
      recursive: true,
      filter: (p) => !p.includes('.DS_Store') && !p.endsWith('.html'),
    })
    for (const file of [
      'start.mjs',
      'LICENSE',
      'native/Planner.swift',
      'native/ModelPlanner.swift',
      'native/SceneSchema.swift',
      'native/ExperimentSchema.swift',
      'native/AppSchema.swift',
      'native/StackSchema.swift',
      'native/HabitatSchema.swift',
      'native/ForgeSchema.swift',
      'tools/habitat.mjs',
      'forma.capabilities.json',
      'tools/capabilities.mjs',
      'tools/capabilities.d.mts',
      'tools/sculta-forge.mjs',
      'tools/sculta-forge.d.mts',
      'tools/sculta-ai.mjs',
      'tools/sculta-ai.d.mts',
      'tools/sculta-examples.mjs',
      'tools/sculta-check.mjs',
      'docs/agent-setup.md',
      'tools/plugin-create.mjs',
      'tools/habitat-author-check.mjs',
      'tools/habitat-plugins-check.mjs',
      'tools/habitat-gpu-check.mjs',
      'tools/pages-check.mjs',
      'tools/pages-actor-check.mjs',
      'tools/pages-import-check.mjs',
      'tools/pages-static.mjs',
      'src/site-url.ts',
      'tools/plugin-check.ts',
      'tools/sidecar.ts',
      'tools/lightmap/scene.ts',
      ...readdirSync('src/plugins')
        .filter((name) => name.endsWith('.ts'))
        .map((name) => 'src/plugins/' + name),
      'plugins/index.ts',
      'plugins/index.css',
      ...['artifact.ts', 'editor.ts', 'editor.css', 'finish.ts', 'setup.ts', 'proposal.ts', 'prompt.ts', 'ai-panel.ts'].map(
        (file) => 'plugins/forge-sculta/' + file,
      ),
      'plugins/world-night-atelier/finishes.ts',
      'plugins/world-coastal-valley/landscape.ts',
      'src/ecs/index.ts',
      'src/ecs/transfer.ts',
      'src/composer/interaction.ts',
      ...['finish.ts', 'kernel.ts', 'library.ts', 'worker.ts', 'inspector.ts', 'inspector.css'].map(
        (file) => 'plugins/material-matsynth/' + file,
      ),
      'plugins/actor-vrm/rig.ts',
      'plugins/actor-vrm/generate.mjs',
      'plugins/importer-screenshot/review.css',
      'plugins/importer-screenshot/analysis.ts',
      'plugins/importer-screenshot/sample-images.ts',
      'plugins/importer-screenshot/generate-samples.mjs',
      // Ship the reviewed examples as reference source. Local experiments
      // outside the composition root must never be swept into a handout.
      ...[
        'material-matsynth',
        'forge-sculta',
        'widget-focus-dial',
        'world-night-atelier',
        'world-coastal-valley',
        'model-openai-compat',
        'importer-screenshot',
        'actor-vrm',
      ].flatMap((name) =>
        ['plugin.json', 'index.ts', 'selftest.test.ts'].map((file) => `plugins/${name}/${file}`),
      ),
      'examples/habitat/optional.ts',
      'examples/habitat/forged-desk.json',
      'examples/sculta/espresso-pot.sculta',
      'examples/sculta/mini-pavilion.sculta',
      'examples/sculta/README.md',
      'examples/habitat/focus-desk.json',
      'examples/habitat/hello-world.json',
      'examples/habitat/personal-study.json',
      'examples/habitat/studio-ops.json',
      'examples/habitat/sprint-board.json',
      'examples/habitat/cafe-day.json',
      'examples/habitat/tea-ceremony.world.json',
      'examples/habitat/island-beacon.world.json',
      'docs/contribute.md',
      'tools/photoreal-ruler.mjs',
      'docs/habitat.md',
      'docs/habitat/anime-pilot-actor.md',
      'docs/developer-quickstart.md',
      'docs/plugins.md',
      'docs/BACKLOG.md',
      'docs/habitat/ai-forge.md',
      ...[
        'prompt-to-preview.webp',
        'repair-receipt.webp',
        'rule-linked-object.webp',
        'phone-ai-forge.webp',
        'verified.json',
      ].map((name) => 'docs/habitat/ai-forge/' + name),
      'docs/habitat/sculta-forge.md',
      ...[
        'forged-closeup.webp',
        'sculta-pipe-live.webp',
        'quad-verify.webp',
        'phone-forged.webp',
        'verified.json',
        'authoring.json',
      ].map((name) => 'docs/habitat/sculta/' + name),
      'docs/habitat/ab.md',
      ...[
        'pages-home.webp',
        'screenshot-import.webp',
        'vrm-actor.webp',
        'phone-vrm.webp',
        'verified.json',
        'authoring.json',
        'gltf.json',
        'vrm-conformance.json',
      ].map((name) => 'docs/habitat/ab/' + name),
      'docs/habitat/s0.md',
      ...[
        'focus-dial.webp',
        'night-atelier.webp',
        'plugins-inspector.webp',
        'phone-plugins.webp',
        'verified.json',
        'authoring.json',
      ].map((name) => 'docs/habitat/s0/' + name),
      'docs/habitat/phase4.md',
      ...[
        'Forma-Demo-contact.jpg',
        'before-transfer.webp',
        'hybrid.webp',
        'phone-portals.webp',
        'portals.webp',
        'tour-proof.webp',
        'tour-harvest.webp',
        'tour-carry.webp',
        'tour-idle.webp',
        'measurements.json',
      ].map((name) => 'docs/habitat/phase4/' + name),
      'docs/habitat/results.json',
      'docs/habitat/phase3.md',
      ...[
        'Compare.html',
        'SHA256SUMS',
        'audio.json',
        'baseline.json',
        'benchmark.json',
        'cafe.png',
        'camera.json',
        'compare-ae.png',
        'compare-face.png',
        'compare.png',
        'desktop-csv-preview.png',
        'device.json',
        'earlier-timing.json',
        'handheld-real-face.png',
        'phone-inspector.png',
        'phone-retina.png',
        'phone-tsv-preview.png',
        'results.json',
        'ruler.json',
        'sprint-inspector.png',
        'tables.json',
        'tuning.json',
        'verified.json',
      ].map((name) => 'docs/habitat/phase3/' + name),
      'docs/habitat/phase2.md',
      'docs/habitat/compare.html',
      'docs/habitat/audio.md',
      'docs/habitat/phase2/results.json',
      'docs/habitat/phase2/audio.json',
      'docs/habitat/phase2/verified.json',
      'docs/habitat/phase2/legacy.json',
      'docs/habitat/phase2/SHA256SUMS',
      ...[
        'rain',
        'sun',
        'modern',
        'phone',
        'phone-inspector',
        'phone-peek',
        'phone-focus',
        'phone-book',
        'phone-retina',
        'sun-unbaked',
        'rain-unbaked',
        'apple',
        'inspector',
      ].map((name) => 'docs/habitat/phase2/' + name + '.png'),
      ...[
        'rain',
        'sun',
        'modern',
        'phone',
        'phone-inspector',
        'inspector',
        'apple',
        'futures',
        'table',
      ].map((name) => 'docs/habitat/' + name + '.png'),
      ...readdirSync('src/habitat')
        .filter((f) => /\.(ts|css)$/.test(f))
        .map((f) => 'src/habitat/' + f),
      'native/OptimizeSchema.swift',
      'native/LaneSchema.swift',
      'tools/model-planner.mjs',
      'tools/model.mjs',
      'tools/space.mjs',
      'tools/create.mjs',
      'tools/field.mjs',
      'docs/field-sdk.md',
      'docs/field-protocol.md',
      'docs/field-automation.md',
      'docs/field-visibility.md',
      'docs/field-study.md',
      'docs/field-results.json',
      'docs/field-plan.jpg',
      'docs/field-deck.jpg',
      'docs/field-festival.jpg',
      'docs/field-demo.mp4',
      'examples/field/brief.json',
      'examples/optics/lamp.json',
      'examples/optics/studio.json',
      'docs/spatial-models.md',
      'docs/spatial-model-protocol.md',
      'docs/spatial-measurements.json',
      'docs/spatial-results.md',
      'docs/spatial-lighting.jpg',
      'docs/spatial-product.jpg',
      'docs/spatial-catalogue.jpg',
      'docs/spatial-studio.mp4',
      'examples/field/replay.json',
      'examples/field/festival/request.txt',
      'examples/field/festival/inventory.json',
      'examples/field/festival/receipt.json',
      'examples/field/trial/expected.json',
      'examples/field/trial/prompts.json',
      'examples/field/trial/first/manifest.json',
      'examples/field/trial/first/receipts.jsonl',
      ...readdirSync('src/field')
        .filter((f) => /\.(ts|css)$/.test(f))
        .map((f) => 'src/field/' + f),
      'tools/pack-app.mjs',
      'tools/author-trial.mjs',
      'docs/world-room-pbr.jpg',
      'docs/world-sofa-closeup.jpg',
      'docs/world-validation.json',
      ...['a', 'b'].flatMap((group) =>
        ['prompts', 'expected'].map(
          (name) => 'examples/studio-trial/rooms/' + group + '/' + name + '.json',
        ),
      ),
      ...['src/composer', 'examples/studio', 'examples/exploration', 'examples/studio-trial'].flatMap(
        (folder) =>
          readdirSync(folder)
            .filter((f) => /\.(ts|json|txt)$/.test(f))
            .map((f) => folder + '/' + f),
      ),
      ...[
        'studio',
        'studio-validation',
        'world-validation',
        'avatar-acceptance',
        'matched-views',
        'asset-import',
        'asset-revisions',
        'asset-view',
        'behavior-batches',
        'create-cli',
        'experiment-intent',
        'experiment-plan',
        'formula-examples',
        'guide-action',
        'lanes',
        'miniatures',
        'level-gauge',
        'objects',
      ].map((n) => 'docs/' + n + '.md'),
      'tools/room-source.mjs',
      'examples/workcell.json',
      'examples/products.html',
      'examples/readout.json',
      'examples/board/first.json',
      'examples/board/cards.json',
      'examples/board/moves.json',
      'examples/board/revise.json',
      'examples/pair/stations.json',
      'examples/pair/moves.json',
      'examples/route/first.json',
      'examples/route/moves.json',
      'docs/spatial-sdk.md',
      'docs/studio-metrics.json',
      'docs/guide-gpu.jpg',
      'docs/guide-cpu.jpg',
      'docs/studio-print.jpg',
      'docs/studio-assembly.jpg',
      'docs/studio-mix-updated.jpg',
      'docs/studio-linked.jpg',
      'docs/home-validation.md',
      'docs/home-metrics.json',
      'src/home/catalogue.json',
      'src/spatial/vendor/basis.js',
      'src/spatial/vendor/basis.d.ts',
      ...readdirSync('src/spatial')
        .filter((f) => f.endsWith('.ts'))
        .map((f) => 'src/spatial/' + f),
      'tools/gnm/bake.py',
      'tools/gnm/style.py',
      'tools/gnm/LICENSE',
      'examples/pair/first.json',
      'tools/model-audit.mjs',
      'src/engine/expression.ts',
      'src/engine/symbolic-unit.ts',
      ...readdirSync('src/modeling')
        .filter((f) => f.endsWith('.ts'))
        .map((f) => 'src/modeling/' + f),
      'examples/lab-tasks.ts',
      'examples/trail/check.ts',
      'examples/trail/problem.ts',
      'examples/trail/first.json',
      'examples/trail/repaired.json',
      'examples/trail/verified.json',
      'tests/model-challenge.test.ts',
      'tests/model-contract.test.ts',
      'src/lab/intent.ts',
      'docs/modeling.md',
      'docs/mote.md',
      'native/places/Planner.swift',
      'tools/native.mjs',
      'tools/serve.mjs',
      'tools/planner.mjs',
      'tools/local.mjs',
      'docs/architecture.md',
      'docs/sdk.md',
      'docs/verification.md',
      'docs/places/energy.md',
      'examples/scale.mjs',
      ...sources,
    ]) {
      const dst = join(kit, file)
      mkdirSync(dirname(dst), { recursive: true })
      copyFileSync(file, dst)
    }
    writeFileSync(
      join(kit, 'README.md'),
      `# Forma 开发体验包

需要 Node.js 22.14 或更高版本。在解压后的目录运行以下命令，无需安装依赖。

    node start.mjs

用浏览器打开 http://127.0.0.1:5350/ 。Ctrl+C 关闭。端口被占用时可用 FORMA_PORT=5354 node start.mjs 。

- 打开 /habitat.html，选「90 秒全景演示」。点画布即可接管。打开「平行未来」，把一块木牌拖到另一扇门，采纳后试试撤销。使用说明和实测见 docs/habitat.md 和 docs/habitat/phase4.md。
- 打开「夜间专注书桌」可体验表盘和工坊，透视台内可开关插件。见 docs/habitat/s0.md。开发和自检新插件需要完整源码及其依赖，见 docs/plugins.md。
- 打开 /habitat.html#forge，核对四视图并切换摩卡壶与江南小亭。体验包不含 Sculta。要自己改写几何，请在完整源码仓库按 docs/agent-setup.md 装配。实测见 docs/habitat/sculta-forge.md。
- 在个人月度账本选「透视台 → 造物 → 回放 Apple 实录」，核对后放上桌。完成待办看线轴亮灯。用自己的话现场创作需要完整源码、本机 Sculta 和模型服务。见 docs/habitat/ai-forge.md 和 docs/BACKLOG.md。
- 在本目录执行 node tools/habitat.mjs init my-space.json，再执行 node tools/habitat.mjs serve my-space.json。也可以直接预览 CSV。详见 docs/developer-quickstart.md。
- 在 /field.html 试用室外配载。自由操作可试算、导入货单、重新生成规则。在 /field.html?study 进入两种界面计时对照。开发接口见 docs/field-sdk.md。
- 从 /studio.html?world&fresh 开始，直接打开一次本机模型曾生成的房间。试着拆下靠垫、移动茶几、试坐、核对报价和通道。回放不调用模型。详见 docs/world-validation.md。
- 空间创作台位于 /studio.html。支持本机模型时可输入自己的房间需求，核对预览后采用。文件菜单可将当前应用导出为离线 HTML。
- 资产装配位于 /objects.html。试试把一台唱机的音箱移到另一台上，再切换模型版本。
- 编程代理可从 node tools/create.mjs describe 开始。使用 node tools/pack-app.mjs examples/studio/energy.json > energy.html 创建首个离线应用。见 docs/studio.md。
- 用 /studio.html?optics 打开布光示例，点灯具调功率，移动灯架后重新求解。开发者可用 node tools/create.mjs describe-kit 查看房间声明，见 docs/spatial-models.md。

- 客厅试摆在 /home.html 。拖动沙发，长按取垫，点击林岚试坐。点击“新工具”检查和安装自动记录布局的规则。购物篮仅保存在浏览器，不下单。读取网页需要本机服务和网络，也可以离线粘贴 examples/products.html 试用。
- 空间应用开发台在 /workshop.html 。修改应用声明并运行，或用 node tools/space.mjs describe 查看接口，再用 node tools/space.mjs patch examples/pair/stations.json examples/pair/moves.json 重放双测点示例。详见 docs/spatial-sdk.md 。
- 空间建模实验室在 /lab.html 。试试移动画廊的灯、改变摆角和规划步道。用 node tools/model.mjs list 查看三个问题，node tools/model-audit.mjs 运行数值审计。详见 docs/modeling.md 。体验包使用已构建的浏览器模块，指南中的 npm 命令用于源码仓库。
- 从首页 / 进入截图赋形，选示例账单，核对后采用。打开「透视台 → 插件」切换 VRM 角色，导出可离线运行的 HTML。见 docs/habitat/ab.md。
- 旧物店在 /table.html 。输入一句话，先核对试算再应用。所有金额和重量都是演示数据。
- 最小发货台在 /scale.html 。修改 dist/scale.mjs 里的 mass 和 budget 后刷新页面，就能看到称重约束改变。
- 陶坊、书房和人物示例在 /places.html 。开发说明在 docs/sdk.md 。
- 在支持 Apple Intelligence 的 Mac 上可使用本机适配器，首次运行会尝试用本机 Swift 工具链编译。使用 node start.mjs --offline 可跳过编译与模型推理。未提供云端模型和权重。
- 服务仅监听本机。需要联网读取宜家公开网页时，用普通启动模式并主动选择网页。独立示例共享 dist/ 下的 SDK、渲染器和素材。src/spatial 提供阅读用 TypeScript 源码，开发构建请使用完整源码仓库。第三方许可在 dist/NOTICES.txt 及 docs/ 下。

源码和复现说明见 https://github.com/lisihao/forma 。
`,
    )
    execFileSync('zip', ['-q', '-X', '-r', join(work, 'Forma-SDK.zip'), 'Forma-SDK'], { cwd: work })
    copyFileSync(join(work, 'Forma-SDK.zip'), join(out, 'Forma-SDK.zip'))
  }
  const names = [
    'Forma.html',
    'Forma-Lab.html',
    'Forma-Home.html',
    'Forma-World.html',
    'Forma-Habitat.html',
    'Forma-Island.html',
    'Forma-Optics.html',
    'Forma-Workshop.html',
    'Forma-Field.html',
  ]
  if (!process.argv.includes('--html'))
    names.push(
      'Forma-SDK.zip',
      'Forma-Studio-Demo.zip',
      'Forma-Field-Demo.zip',
      'Forma-Studio.mp4',
      'Forma-World.mp4',
      'Forma-Spatial.mp4',
    )
  const list = names.map((f) => sha(join(out, f)) + '  ' + f).join('\n') + '\n'
  if (!process.argv.includes('--html')) writeFileSync(join(out, 'SHA256SUMS'), list)
  console.log(list.trim())
} finally {
  rmSync(work, { recursive: true, force: true })
}
