// One plan for local development and Actions. Paths are data, never shell code.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, appendFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { runLane, run } from './run.mjs'

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trimEnd()
const rev = (ref) => git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}')
const files = (...args) =>
  git(...args)
    .split('\0')
    .filter(Boolean)
export function range(base, head, merge = false) {
  const a = rev(base),
    b = rev(head)
  return files(
    'diff',
    '--name-only',
    '--no-renames',
    '-z',
    merge ? git('merge-base', a, b) : a,
    b,
    '--',
  )
}
export function changes(argv, env = process.env, inspect = () => {}) {
  const compare = (left, right, merge = false) => {
    const base = merge ? git('merge-base', rev(left), rev(right)) : rev(left)
    inspect([base, rev(right)])
    return range(base, right)
  }
  const base = argv.indexOf('--base')
  if (env.GITHUB_ACTIONS === 'true' && argv.includes('--github')) {
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))
    if (env.GITHUB_EVENT_NAME === 'pull_request')
      return compare(event.pull_request.base.sha, event.pull_request.head.sha, true)
    if (env.GITHUB_EVENT_NAME === 'push') {
      if (event.before && !/^0+$/.test(event.before)) return compare(event.before, env.GITHUB_SHA)
      // A stacked feature may branch from an already tested development branch.
      // Count commits unique to this new ref, never skip the initial commit on main.
      const branch = (event.ref ?? env.GITHUB_REF ?? '').replace(/^refs\/heads\//, '')
      if (branch && branch !== event.repository.default_branch) {
        const others = git('for-each-ref', '--format=%(refname)', 'refs/remotes/origin/')
          .split('\n')
          .filter((r) => r && r !== 'refs/remotes/origin/' + branch && r !== 'refs/remotes/origin/HEAD')
        const head = rev(env.GITHUB_SHA)
        if (others.length) {
          const first = git('rev-list', '--first-parent', head, '--not', ...others)
            .split('\n')
            .at(-1)
          if (first && git('rev-list', '--parents', '-n', '1', first).includes(' '))
            return compare(first + '^1', head)
        }
      }
      return compare('refs/remotes/origin/' + event.repository.default_branch, env.GITHUB_SHA, true)
    }
    if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') throw Error('Unknown CI event')
    return compare('HEAD^', 'HEAD')
  }
  let start = 'HEAD'
  if (base >= 0) start = rev(argv[base + 1])
  else {
    // Include committed but unpushed changes as well as the working tree.
    const upstream = git(
      'for-each-ref',
      '--format=%(upstream)',
      'refs/heads/' + git('branch', '--show-current'),
    )
    if (upstream) start = git('merge-base', upstream, 'HEAD')
    else if (git('branch', '--list', '--remotes', 'origin/main'))
      start = git('merge-base', 'origin/main', 'HEAD')
  }
  inspect([start])
  return [
    ...new Set([
      ...files('diff', '--name-only', '--no-renames', '-z', start, '--'),
      ...files('ls-files', '-z', '--others', '--exclude-standard'),
    ]),
  ]
}

// Ignore fan-in at registration barrels. Installing a sibling provider does
// not make it a consumer of each of the other plugins. Follow real imports,
// including the existing in-browser dynamic imports and relative fixtures.
const barrels = new Set([
  'plugins/index.ts',
  'src/habitat/presets.ts',
  'src/plugins/authoring-entries.ts',
  'src/composer/habitat.ts',
  'src/composer/habitat-session.ts',
  'src/plugins/catalog.ts',
  'src/plugins/runtime.ts',
  'src/world-ir/ir.ts',
])
const rootName = (p) => p.replace(/\.(?:[cm]?[tj]sx?)$/, '').replace(/\/index$/, '')
const unitFiles = () =>
  readdirSync('tests')
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => 'tests/' + f)
    .sort()
const pluginNames = () =>
  readdirSync('plugins')
    .filter((n) => existsSync('plugins/' + n + '/plugin.json'))
    .sort()
function affectedBy(paths) {
  const dirty = new Set(paths.map(rootName)),
    reverse = new Map(),
    seen = new Set()
  function visit(path) {
    if (seen.has(path) || barrels.has(path) || !/[.][cm]?[tj]sx?$/.test(path)) return
    seen.add(path)
    const code = readFileSync(path, 'utf8')
    // Types are covered by tsc. A lazy import in the product is not an
    // unconditional caller: follow it at the test boundary, route UI via suites.
    const executable = code.replace(
      /\b(?:import|export)\s+type\s+(?:\{[^}]*\}|[\w$]+)\s+from\s+['"][^'"]+['"]/g,
      '',
    )
    const scan =
      path.startsWith('tests/') || path.endsWith('.test.ts')
        ? executable
        : executable.replace(/\bimport\s*\(/g, 'lazy(')
    const refs = ts.preProcessFile(scan, true, true).importedFiles.map((t) => t.fileName)
    for (const match of code.matchAll(
      /(?:new URL\(|\bload\(|\breadFileSync\(|\breadFile\()\s*['"]((?:\.\.?\/|\/?(?:src|examples|plugins|tools|public)\/)[^'"]+)['"]/g,
    ))
      refs.push(match[1])
    for (const ref of refs) {
      const name = ref.startsWith('.') ? posix.join(posix.dirname(path), ref) : ref.replace(/^\//, '')
      if (!/^(src|tools|native|tests|plugins|examples|public|renderer|third_party)\//.test(name))
        continue
      const key = rootName(name.split('?')[0])
      const parents = reverse.get(key) ?? new Set()
      parents.add(rootName(path))
      reverse.set(key, parents)
      const target = [name, key + '.ts', key + '/index.ts', key + '.mjs', key + '.js'].find(
        (v) => /\.[cm]?[tj]sx?$/.test(v) && existsSync(v),
      )
      if (target) visit(target)
    }
  }
  for (const file of unitFiles()) visit(file)
  for (const plugin of pluginNames()) {
    const path = 'plugins/' + plugin + '/selftest.test.ts'
    if (existsSync(path)) visit(path)
  }
  // Limit implicit propagation across the application's registration boundaries.
  // Explicit integration paths below own cross-system checks.
  const topics = new Set(paths.map((p) => p.split('/').slice(0, 2).join('/')))
  for (const key of dirty)
    for (const parent of reverse.get(key) ?? []) {
      if (
        parent.startsWith('tests/') ||
        parent.endsWith('/selftest.test') ||
        topics.has(parent.split('/').slice(0, 2).join('/'))
      )
        dirty.add(parent)
    }
  return (path) => dirty.has(rootName(path))
}

// Only these runtime integrations cannot be inferred reliably from imports.
// The last column is an approximate weight in seconds from completed CI runs.
const computePath =
  /^(?:(?:src|tools)\/compute\/|plugins\/compute-gpu3d\/|tools\/colab\/|tests\/compute-providers\.test\.ts$)/
export const suites = [
  ['compute', computePath, 44],
  [
    'routing',
    /^(?:[.]github\/workflows\/ci\.yml$|tools\/ci\/(?:affected(?:\.test)?\.mjs|run\.mjs|units\.sh)$)/,
    2,
  ],
  ['renderer', /^(?:renderer\/|tools\/(?:wasm\.sh|verify-wasm\.mjs)|public\/forma\.wasm)/, 8],
  [
    'matsynth',
    /^(?:third_party\/matsynth\/|plugins\/material-matsynth\/|tools\/(?:matsynth\.sh|verify-matsynth\.mjs))/,
    8,
  ],
  ['splat', /^(?:tools\/splat-companion\/|plugins\/actor-splat-gnm\/|src\/habitat\/splat-)/, 22],
  ['sculta-assets', /^(?:tools\/sculta-examples|plugins\/forge-sculta\/|examples\/sculta\/)/, 4],
  [
    'geometry',
    /^(?:tools\/(?:acceptance|design)\/|src\/world-ir\/photo-design|src\/habitat\/(?:design-dialog|design-review)|src\/assets-hub\/visual-match|plugins\/(?:widget-photo-solid|forge-sculta)\/|examples\/design\/)/,
    405,
  ],
  ['sculta', /^(?:tools\/sculta-check\.|plugins\/forge-sculta\/|examples\/sculta\/)/, 285],
  ['ai-forge', /^(?:tools\/ai-forge|plugins\/forge-sculta\/ai|src\/.*\/sculta-ai)/, 490],
  [
    'home',
    /^(?:plugins\/world-co-built-home\/|examples\/habitat\/co-built-home\.|src\/habitat\/(?:ferry|home-room|home-profile|home-save)|tools\/(?:co-built-home-check|bundle-report)\.)/,
    435,
  ],
  ['query', /^(?:src\/world-query\/|src\/habitat\/world-query|tools\/world-query-check\.)/, 285],
  [
    'planner',
    /^(?:src\/world-planner\/|src\/habitat\/(?:intent-panel|component-intent)|tools\/world-planner-check\.)/,
    210,
  ],
  ['skills', /^(?:src\/world-skills\/|src\/habitat\/skills-panel|tools\/world-skills-check\.)/, 535],
  [
    'customize',
    /^(?:plugins\/actor-anime-code\/|public\/plugins\/actor-anime-code\/|src\/composer\/appearance\.|src\/habitat\/companion-(?:looks|panel|editor)|tools\/actor-customize-check\.)/,
    500,
  ],
  [
    'companion',
    /^(?:src\/world-companion\/|src\/habitat\/home-runtime\.|tools\/world-companion-check\.)/,
    510,
  ],
  ['solvers', /^(?:plugins\/compute-wasm-local\/solvers\/|src\/world-capabilities\/builtins\.)/, 2],
  [
    'capabilities',
    /^(?:src\/world-capabilities\/|plugins\/compute-wasm-local\/|src\/habitat\/capabilities-panel|tools\/world-capabilities-check\.)/,
    310,
  ],
  ['spatial', /^(?:src\/world-spatial\/|tools\/world-spatial-check\.)/, 3],
  [
    'lantern',
    /^(?:src\/world-spatial\/|src\/habitat\/hide-seek-panel|tools\/star-lantern-hide-check\.)/,
    195,
  ],
  ['dev-service', /^(?:tools\/capability-dev(?:\/|-check\.)|native\/CapabilitySchema\.)/, 4],
  [
    'dev-room',
    /^(?:tools\/(?:capability-dev\/|p1d-in-room-dev-check\.)|src\/habitat\/capability-dev-|native\/CapabilitySchema\.)/,
    96,
  ],
  [
    'touch',
    /^(?:src\/mobile-probe\/|tools\/mobile-probe-|src\/habitat\/(?:touch\.|habitat\.css|layout\.)|habitat\.html$)/,
    185,
  ],
  ['author', /^(?:tools\/author-kit|examples\/author|docs\/stranger-author|tools\/q5-field)/, 205],
  [
    'pages',
    /^(?:tools\/pages-(?:check|actor-check|import-check|static)\.|\.github\/workflows\/pages\.yml$)/,
    980,
  ],
  [
    'studio',
    /^(?:src\/studio-apps\/|plugins\/(?:app-humanoit|app-studio-devices|material-depth-interior|widget-assembly)\/|public\/plugins\/material-depth-interior\/|tools\/(?:studio-apps|depth-interior|humanoit)\/|src\/plugins\/ai-manifest\.|native\/StudioToolPlanner\.|src\/habitat\/(?:app|stage)\.ts$|tools\/browser-plugins\.|vite\.config\.)/,
    100,
  ],
]
const showcasePath =
  /^(?:src\/showcase\/|tools\/showcase\/|plugins\/(?:vfx-nixie|showcase-stage)\/|public\/plugins\/showcase-packs\/|examples\/habitat\/dusk-showcase\.world\.json|showcase\.html|tests\/showcase(?:-room)?\.test\.ts$)/
const garmentPath =
  /^(?:tools\/garment\/|public\/plugins\/garment-packs\/|plugins\/actor-gnm-real\/(?:garment(?:-contact)?|sections|shoulders|inertia|gown)\.ts$|tests\/garment(?:-room)?\.test\.ts$)/
const navigationPath =
  /^(?:(?:src|tools)\/navigation\/|plugins\/nav-raysynapse\/|src\/motion\/route\.ts$|src\/showcase\/route-panel\.ts$|tests\/navigation(?:-room|-offline-room)?\.test\.ts$)/
const testsForAssets = [
  [navigationPath, /^navigation(?:-room|-offline-room)?$/],
  [garmentPath, /^garment(?:-room)?$/],
  [showcasePath, /^showcase(?:-room)?$/],
  [/^src\/habitat\/motion-director\.ts$/, /^motion-community$/],
  [/^plugins\/showcase-stage\/index\.ts$/, /^(?:plugin-registry|plugin-habitat|startup-selection)$/],
  [/^(?:plugins|public\/plugins)\/actor-gnm-real\//, /^actor-gnm-real$/],
  [/^src\/world-skills\//, /^world-skills(?:-|$)/],
  [/^src\/world-companion\//, /^world-companion(?:-|$)/],
  [/^src\/world-capabilities\//, /^world-capabilities(?:-|$)/],
  [/^src\/plugins\/ai-manifest\./, /^plugin-registry$/],
  [/^(?:public\/plugins\/actor-gnm-real\/|tools\/gnm\/)/, /^actor-gnm-real$/],
  [/^tools\/humanoit\//, /^(humanoit-setup|rigged-private)$/],
  [/^(?:src\/entry\/|index\.html|public\/entry\/|public\/llms\.txt)/, /^entry-(pages|setup)$/],
  [/^src\/spatial\/(?:interior-gpu|interior|previews|upholstery)\./, /^a5-(interior-gpu|previews)$/],
  [
    /^src\/world-ir\/(?:design-change|design-template|template-placement)\./,
    /^(design-change|design-template)$/,
  ],
  [
    /^(?:plugins\/index\.ts|src\/plugins\/(?:registry|runtime|activation)\.)/,
    /^(plugin-registry|startup-selection|plugin-habitat)$/,
  ],
  [
    /^tools\/(?:browser-(?:delivery|plugins)|player)\.ts|^vite\.config\.ts/,
    /^(portable-dependencies|startup-selection|entry-pages)$/,
  ],
]
// Inspect the changed hunks, not just the path of a shared adapter. Mixed edits
// or missing git evidence always retain the ordinary consumer graph.
const computeSeams = [
  [
    /^(?:plugins\/index|plugins\/app-humanoit\/index|vite\.config)\.ts$/,
    /compute|gpu3d|localToolReady/i,
  ],
  [/^src\/plugins\/(?:activation|ai-manifest)\.ts$/, /metadata|aiFor|forWidgets/],
  [
    /^src\/composer\/(?:portable|world-resources)\.ts$/,
    /compute\/models|modelPins|readModel|gpu-|asset:\/\/nvidia-simready/,
  ],
  [/^src\/habitat\/(?:app|template-panel)\.ts$/, /compute|SlidersHorizontal|Codex|provider/i],
  [
    /^src\/studio-apps\/(?:bridge|panel|planner|mirror|windows)\.ts$/,
    /compute|gpu3d|routes\.planning|provider|Apple|usage|cached|nullable\(/i,
  ],
  [/^src\/world-ir\/design-change\.ts$/, /generation\.model/],
  [
    /^tools\/(?:studio-apps\/middleware|design\/(?:strong-template|middleware)|render\/lumen-(?:bridge|middleware))\.ts$/,
    /compute|center\(|ticket|provider|localLumen|renderLumen|designCall|planning =|usage|FORMA_LUMEN_HOME/,
  ],
]
export function providerWiring(file, patch) {
  const test = computeSeams.find(([path]) => path.test(file))?.[1]
  const hunks = patch.split(/^@@ .*@@.*$/m).slice(1)
  return !!test && hunks.length > 0 && hunks.every((h) => test.test(h))
}
function providerChange(paths, refs) {
  if (!paths.some((f) => computePath.test(f))) return false
  return paths.every((f) => {
    if (computePath.test(f) || f.endsWith('.md') || suites.find(([id]) => id === 'routing')[1].test(f))
      return true
    if (!refs.length || !existsSync(f) || !computeSeams.some(([path]) => path.test(f))) return false
    try {
      return providerWiring(f, git('diff', '--no-ext-diff', '--unified=0', ...refs, '--', f))
    } catch {
      return false
    }
  })
}
// A motion adapter touches several registration barrels. Narrow only when
// every changed hunk in each shared file is motion wiring. Mixed edits take
// the ordinary dependency walk, including unrelated consumers as required.
const motionPath =
  /^(?:(?:src|tools)\/motion\/|(?:public\/)?plugins\/motion-poise\/|public\/plugins\/motion-packs\/|public\/plugins\/actor-anime-code\/motion\/|plugins\/actor-anime-code\/poise\.ts$|plugins\/actor-gnm-real\/(?:poise|drape|rig|runtime|index)\.ts$|plugins\/world-coastal-valley\/seats\.ts$|src\/habitat\/motion-director\.ts$|tests\/motion(?:-gnm|-community|-fullbody(?:-pilot)?)?(?:-room)?\.test\.ts$)/
const fullBodyPath =
  /^(?:public\/plugins\/motion-packs\/|src\/motion\/(?:community|pose\/|contracts)|src\/habitat\/motion-director\.ts|tools\/motion\/(?:ajian-|fullbody-)|tests\/motion-fullbody)/
const motionPorts = [
  [/^tools\/community\/check-pack\.mjs$/, /[vV][rR][mM][aA]|selectPackTracks|rootMotion/],
  [/^src\/showcase\/shell\.ts$/, /motionRoom\(/],
  [/^plugins\/actor-gnm-real\/gown\.ts$/, /lagMm/],
  [/^plugins\/actor-gnm-real\/inertia\.ts$/, /hip|lift|delta\.y/i],
  [
    /^plugins\/actor-anime-code\/(?:index|motion|resources|runtime)\.ts$/,
    /motion|vrma|poise|ctx\.ready|clips\.flatMap|\.tracks\.map|accad-|\.fpm|driver\.prepare|idleLift/i,
  ],
  [/^plugins\/world-coastal-valley\/index\.ts$/, /seats/],
  [/^plugins\/index\.ts$/, /poise|communityMotions/],
  [/^src\/composer\/world-resources\.ts$/, /motion-/],
  [/^tools\/(?:browser-plugins|player)\.ts$/, /motion[-/]|motion\\\//],
  [/^plugins\/actor-gnm-real\/complexion\.ts$/, /transmissionYarn|venous|extensor/],
  [/^tools\/gnm\/(?:compile-bg3-pack|evening)\.py$/, /instep|limb_field|unbend|relief=/],
  [
    /^src\/habitat\/(?:app|stage)\.ts$/,
    /motion|posture|taskPerformance|director|starting\s*=|workTask/i,
  ],
  [/^src\/composer\/habitat\.ts$|^src\/world-ir\/source\.ts$/, /posture/i],
  [
    /^src\/plugins\/(?:types|ai-manifest|registry)\.ts$/,
    /affordances?|resources|resourceOwner|motion|seats/i,
  ],
  [/^src\/studio-apps\/(?:panel|planner)\.(?:css|ts)$/, /motion|仪态|Armchair|\.studio-dock nav/],
  [/^examples\/habitat\/seaside-residence\.world\.json$/, /cropped-jacket/],
  [/^public\/NOTICES\.txt$|^tests\/pilot-resources\.test\.ts$/, /motion|ACCAD/i],
]
export function motionWiring(file, patch) {
  const matcher = motionPorts.find(([re]) => re.test(file))?.[1]
  const hunks = patch.split(/^@@ .*@@.*$/m).slice(1)
  return !!matcher && !!hunks.length && hunks.every((h) => matcher.test(h))
}
function motionChange(paths, refs) {
  if (!paths.some((f) => motionPath.test(f))) return false
  return paths.every((f) => {
    if (f === 'public/plugins/actor-gnm-real/gnm-bg3-pack.bin' || f === 'tools/gnm/limb_field.py')
      return true
    if (motionPath.test(f) || f.endsWith('.md') || suites.find(([id]) => id === 'routing')[1].test(f))
      return true
    if (!refs.length || !existsSync(f) || !motionPorts.some(([path]) => path.test(f))) return false
    return motionWiring(f, git('diff', '--no-ext-diff', '--unified=0', ...refs, '--', f))
  })
}
const finishPath =
  /^(?:(?:src|tools)\/aesthetic\/|plugins\/actor-gnm-real\/(?:bundled|recipes|finish|inspection)\.ts$|public\/plugins\/aesthetic-packs\/|tests\/aesthetic(?:-room)?\.test\.ts$)/
// Bound the camera / appearance wiring by hunk. Mixed changes keep the
// ordinary consumer walk as well as the appearance editor's own checks.
const finishPorts = [
  [/^plugins\/index\.ts$/, /communityFinishes/],
  [/^src\/composer\/appearance\.ts$/, /assetUri|aesthetic|pinned/i],
  [/^src\/habitat\/stage\.ts$|^src\/plugins\/types\.ts$/, /reviewShot|reviewAppearance/],
  [/^src\/plugins\/ai-manifest\.ts$|^src\/studio-apps\/planner\.ts$/, /enumFields|enums|t\.plan/],
  [/^src\/studio-apps\/panel\.(?:css|ts)$/, /finish|camera|mirror|aesthetic/i],
  [/^tools\/(?:browser-plugins|player)\.ts$/, /collection|aesthetic|finishes/],
  [/^plugins\/actor-gnm-real\/rig\.ts$/, /support\(evening/],
]
function finishChange(paths, refs) {
  return (
    paths.some((f) => finishPath.test(f)) &&
    paths.every((f) => {
      if (finishPath.test(f) || f.endsWith('.md') || suites.find(([id]) => id === 'routing')[1].test(f))
        return true
      if (/^plugins\/actor-gnm-real\/(?:index|runtime|complexion|groom)\.ts$/.test(f)) return true
      const port = finishPorts.find(([re]) => re.test(f))
      if (!port || !refs.length || !existsSync(f)) return false
      const changes = git('diff', '--no-ext-diff', '--unified=0', ...refs, '--', f)
        .split(/^@@ .*@@.*$/m)
        .slice(1)
      return changes.length > 0 && changes.every((h) => port[1].test(h))
    })
  )
}
// An opt-in room can add a route, a stylesheet and a work surface without
// editing other studios. Retain normal consumer routing for any mixed hunk.
const showcaseWires = [
  [/^plugins\/index\.ts$/, /showcase|communityCircles|vfx-nixie/],
  [/^src\/habitat\/(?:app\.ts|habitat\.css|presets\.ts)$/, /showcase/i],
  [/^src\/habitat\/stage\.ts$/, /sunDirection|stage\.setCamera/],
  [/^src\/plugins\/types\.ts$/, /haze\?:/],
  [/^(?:tools\/(?:browser-plugins|player)|vite\.config)\.ts$/, /showcase|circles/i],
  [/^public\/NOTICES\.txt$/, /NixieFX/],
]
export function showcaseWiring(file, patch) {
  const match = showcaseWires.find(([pattern]) => pattern.test(file))?.[1]
  const hunks = patch.split(/^@@ .*@@.*$/m).slice(1)
  return !!match && hunks.length > 0 && hunks.every((h) => match.test(h))
}
// A dress declaration exercises the fitter and the mounted room. Only narrow
// the shared ports if every hunk is clothing wiring. Other GNM or host edits
// retain the normal dependency walk.
const garmentWires = [
  [/^src\/(?:plugins\/types|habitat\/stage)\.ts$/, /secondary/],
  [/^src\/studio-apps\/panel\.ts$/, /garment|dresses|wear\(/i],
  [/^src\/showcase\/(?:actions|shell)\.ts$/, /garment|wardrobeChanges|dress|wear\(/i],
  [/^tools\/(?:browser-plugins|player)\.ts$/, /garment/i],
]
function garmentChange(paths, refs) {
  return (
    paths.some((p) => garmentPath.test(p)) &&
    paths.every((p) => {
      if (
        garmentPath.test(p) ||
        p.endsWith('.md') ||
        suites.find(([id]) => id === 'routing')[1].test(p)
      )
        return true
      if (
        /^plugins\/actor-gnm-real\/(?:bundled|complexion|customize|groom|index|inspection|poise|recipes|rig|runtime)\.ts$/.test(
          p,
        )
      )
        return true
      const re = garmentWires.find(([file]) => file.test(p))?.[1]
      if (!re || !refs.length || !existsSync(p)) return false
      const hunks = git('diff', '--no-ext-diff', '--unified=0', ...refs, '--', p)
        .split(/^@@ .*@@.*$/m)
        .slice(1)
      return hunks.length > 0 && hunks.every((h) => re.test(h))
    })
  )
}
// New optional ports cross a few high fan-in barrels. Narrow those only when
// each shared hunk belongs to the walking surface, otherwise keep the graph.
const walkingPorts = [
  [
    /^(?:package(?:-lock)?\.json|vite\.config\.ts|tools\/(?:browser-plugins|player)\.ts|public\/NOTICES\.txt)$/,
    /raysynapse/i,
  ],
  [
    /^(?:src\/plugins\/(?:registry|types)|plugins\/index|src\/habitat\/plugin-panel|tools\/plugin-check)\.ts$|^tools\/habitat-plugins-check\.mjs$/,
    /navigation|pedestrian/i,
  ],
  [/^src\/habitat\/stage\.ts$/, /pedestrian|focusPoint|focus\?\.distance|frameAt/],
  [/^plugins\/world-coastal-valley\/index\.ts$/, /deckBounds|pedestrian/],
  [/^src\/motion\/(?:scope|controls|seats)\.ts$/, /navigation|unreachable|current\(\)/],
  [
    /^src\/motion\/contracts\.ts$|^src\/motion\/pose\/player\.ts$|^plugins\/actor-gnm-real\/poise\.ts$/,
    /footholds|stanceTarget|plantedYaw|r\.axis\(boot, 0, yaw/,
  ],
  [
    /^src\/showcase\/(?:companion|actions|contracts|opening|shell)\.(?:ts|css)$/,
    /navigation|route|motionContext|furnishing|unreachable|watch|onReady|director\.submit|arrange/i,
  ],
  [
    /^src\/habitat\/motion-director\.ts$/,
    /navigation|route|journey|walk|polyline|remaining|approach|continuing|heading|prior|#room|line\.|turn\(end/i,
  ],
]
function walkingChange(paths, refs) {
  if (!paths.some((p) => navigationPath.test(p))) return false
  return paths.every((p) => {
    if (navigationPath.test(p) || p.endsWith('.md') || p.startsWith('tools/ci/')) return true
    const match = walkingPorts.find(([path]) => path.test(p))?.[1]
    if (!match || !refs.length || !existsSync(p)) return false
    const hunks = git('diff', '--no-ext-diff', '--unified=0', ...refs, '--', p)
      .split(/^@@ .*@@.*$/m)
      .slice(1)
    return hunks.length > 0 && hunks.every((h) => match.test(h))
  })
}
export function plan(paths, full = false, refs = []) {
  const walking = !full && walkingChange(paths, refs)
  const walkingTests = new Set([
    'tests/navigation.test.ts',
    'tests/navigation-room.test.ts',
    'tests/navigation-offline-room.test.ts',
  ])
  if (walking) {
    if (paths.some((p) => p.startsWith('src/motion/') || p.startsWith('src/habitat/')))
      for (const key of ['motion', 'motion-room', 'motion-gnm-room', 'motion-fullbody', 'task-motion'])
        walkingTests.add('tests/' + key + '.test.ts')
    if (paths.some((p) => p.startsWith('src/showcase/'))) {
      walkingTests.add('tests/showcase.test.ts')
      walkingTests.add('tests/showcase-room.test.ts')
    }
    if (paths.includes('plugins/world-coastal-valley/index.ts')) {
      walkingTests.add('tests/coastal-valley.test.ts')
      walkingTests.add('tests/coastal-inventory.test.ts')
    }
    // Preserve asset/registry-specific checks below, without running the
    // independent editor and remote tool suites for a lazy import declaration.
    if (paths.some((p) => /^(?:tools\/(?:browser-plugins|player)|vite\.config)\.ts$/.test(p))) {
      walkingTests.add('tests/startup-selection.test.ts')
      walkingTests.add('tests/portable-dependencies.test.ts')
    }
    paths = paths.filter(
      (p) =>
        ![
          'src/habitat/stage.ts',
          'tools/browser-plugins.ts',
          'tools/player.ts',
          'vite.config.ts',
        ].includes(p),
    )
  }
  const garment = !full && garmentChange(paths, refs)
  const fittedActor = garment && paths.some((f) => f.startsWith('plugins/actor-gnm-real/'))
  const dressedShell = garment && paths.some((f) => f.startsWith('src/showcase/'))
  if (garment) paths = paths.filter((f) => garmentPath.test(f) || f.startsWith('tools/ci/'))

  if (!full && refs.length && paths.some((f) => showcasePath.test(f)))
    paths = paths.filter(
      (f) =>
        !showcaseWires.some(([p]) => p.test(f)) ||
        !existsSync(f) ||
        !showcaseWiring(f, git('diff', '--no-ext-diff', '--unified=0', ...refs, '--', f)),
    )
  const finish = !full && finishChange(paths, refs)
  const legacyAppearance = paths.includes('src/composer/appearance.ts')
  if (finish) paths = paths.filter((f) => !finishPorts.some(([re]) => re.test(f)))
  const motion = !full && !finish && motionChange(paths, refs)
  const surfaces = motion ? paths : []
  if (motion)
    paths = paths.filter(
      (f) =>
        !motionPorts.some(([path]) => path.test(f)) &&
        !/^(?:public\/)?plugins\/actor-anime-code\//.test(f),
    )
  const scoped = !full && providerChange(paths, refs)
  if (scoped) paths = paths.filter((f) => !computeSeams.some(([p]) => p.test(f)))
  const hit = (re) => paths.some((f) => re.test(f))
  const tasks = suites
    .filter(([, pattern]) => full || hit(pattern))
    .map(([id, , weight]) => ({ id, weight }))
  const lanes = []
  const inspect = full || hit(/\.(?:[cm]?[tj]sx?|json|css|wasm|glb|vrma|fdi|bin|png|html|webp)$/)
  if (inspect) {
    const motionTests = new Set(['tests/motion.test.ts', 'tests/motion-room.test.ts'])
    if (surfaces.some((p) => fullBodyPath.test(p))) {
      motionTests.add('tests/motion-fullbody.test.ts')
      motionTests.add('tests/motion-fullbody-room.test.ts')
      motionTests.add('tests/motion-fullbody-pilot-room.test.ts')
    }
    if (surfaces.includes('tools/community/check-pack.mjs'))
      motionTests.add('tests/community-pack.test.ts')
    if (surfaces.some((p) => garmentPath.test(p))) motionTests.add('tests/garment.test.ts')
    if (surfaces.includes('src/showcase/shell.ts')) motionTests.add('tests/showcase.test.ts')
    if (
      surfaces.some((f) =>
        /motion-packs|motion-community|motion-poise|motion\/|motion-director/.test(f),
      )
    ) {
      motionTests.add('tests/motion-community.test.ts')
    }
    if (
      surfaces.some(
        (p) =>
          p.startsWith('plugins/actor-anime-code/') || p.startsWith('public/plugins/actor-anime-code/'),
      )
    ) {
      motionTests.add('tests/actor-customize-contact.test.ts')
      motionTests.add('plugins/actor-anime-code/selftest.test.ts')
    }
    if (
      surfaces.some((p) =>
        /^(?:plugins\/actor-gnm-real\/|public\/plugins\/(?:actor-gnm-real|motion-packs)\/|tests\/motion-gnm|src\/motion\/(?:community|pose\/)|tools\/motion\/(?:gnm-|check\.mjs))/.test(
          p,
        ),
      )
    ) {
      for (const test of [
        'tests/motion-gnm-room.test.ts',
        'tests/motion-gnm.test.ts',
        'tests/actor-gnm-real.test.ts',
        'plugins/actor-gnm-real/selftest.test.ts',
      ])
        motionTests.add(test)
    }
    if (surfaces.includes('tests/pilot-resources.test.ts'))
      motionTests.add('tests/pilot-resources.test.ts')
    if (surfaces.includes('src/habitat/stage.ts')) motionTests.add('tests/task-motion.test.ts')
    if (surfaces.some((p) => p.startsWith('plugins/world-coastal-valley/')))
      motionTests.add('plugins/world-coastal-valley/selftest.test.ts')
    const affected = walking
      ? (f) => walkingTests.has(f)
      : garment
        ? (f) =>
            garmentPath.test(f) ||
            (fittedActor &&
              /^(?:tests\/(?:aesthetic|actor-gnm-real|motion-gnm)|plugins\/actor-gnm-real\/selftest)\.test\.ts$/.test(
                f,
              )) ||
            (dressedShell && f === 'tests/showcase.test.ts')
        : finish
          ? (f) => finishPath.test(f) || (legacyAppearance && f === 'tests/actor-appearance.test.ts')
          : motion
            ? (f) => motionTests.has(f)
            : full
              ? () => true
              : scoped
                ? (f) =>
                    f === 'tests/compute-providers.test.ts' ||
                    f === 'plugins/compute-gpu3d/selftest.test.ts'
                : affectedBy(paths)
    const units = unitFiles().filter(
      (file) =>
        affected(file) ||
        (!full && hit(finishPath) && finishPath.test(file)) ||
        (!full && !finish && hit(motionPath) && /^tests\/motion(?:-room)?\.test\.ts$/.test(file)) ||
        testsForAssets.some(([re, t]) => hit(re) && t.test(posix.basename(file, '.test.ts'))),
    )
    const plugins = pluginNames().filter(
      (name) =>
        full ||
        (paths.includes('src/plugins/ai-manifest.ts') &&
          existsSync('plugins/' + name + '/index.ts') &&
          readFileSync('plugins/' + name + '/index.ts', 'utf8').includes('registerAI(')) ||
        paths.some(
          (p) => p.startsWith('plugins/' + name + '/') || p.startsWith('public/plugins/' + name + '/'),
        ) ||
        affected('plugins/' + name + '/selftest.test.ts'),
    )
    if (plugins.length) tasks.push({ id: 'plugins', plugins, weight: plugins.length * 2 })
    // Node runs files within a test invocation concurrently. Give each selected
    // SwiftShader room its own runner before balancing the remaining jobs. Even
    // at six lanes, additional tasks on that runner execute in series.
    const rooms = new Map([
      ['tests/navigation-room.test.ts', 'navigation-room'],
      ['tests/navigation-offline-room.test.ts', 'navigation-offline'],
      ['tests/motion-room.test.ts', 'motion-pilot'],
      ['tests/motion-gnm-room.test.ts', 'motion-gnm'],
      ['tests/motion-fullbody-room.test.ts', 'motion-fullbody'],
      ['tests/motion-fullbody-pilot-room.test.ts', 'motion-fullbody-pilot'],
      ['tests/aesthetic-room.test.ts', 'aesthetic-room'],
      ['tests/showcase-room.test.ts', 'showcase-room'],
      ['tests/garment-room.test.ts', 'garment-room'],
    ])
    for (const [file, name] of rooms) {
      if (!units.includes(file)) continue
      const task = { id: 'browser-units', tests: [file], weight: 420 }
      if (lanes.length < 6) lanes.push({ name, tasks: [task], seconds: task.weight })
      else tasks.push(task) // keep any overflow room a separate, sequential invocation
    }
    const other = units.filter((f) => !rooms.has(f))
    const browser =
      /\/(?:a5-(?:previews|interior-gpu)|field-labels|simready-(?:runtime|lazy)|companion-lifecycle)\.test\.ts$/
    for (const [id, tests] of [
      ['units', other.filter((f) => !browser.test(f))],
      ['browser-units', other.filter((f) => browser.test(f))],
    ]) {
      if (tests.length)
        tasks.push({ id, tests, weight: id === 'units' ? Math.min(380, tests.length * 3) : 420 })
    }
  }
  for (const task of tasks.sort((a, b) => b.weight - a.weight)) {
    if (lanes.length < 6) lanes.push({ name: task.id, tasks: [], seconds: 0 })
    lanes.sort((a, b) => a.seconds - b.seconds)
    lanes[0].tasks.push(task)
    lanes[0].seconds += task.weight
  }
  for (const lane of lanes)
    lane.needsDist = lane.tasks.some(
      (t) => !['routing', 'renderer', 'matsynth', 'splat', 'spatial', 'solvers'].includes(t.id),
    )
  return lanes
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  const github = args.includes('--github')
  const full =
    github && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.FORMA_FULL === 'true'
  let refs = []
  const paths = full
    ? []
    : changes(args, process.env, (r) => {
        refs = r
      })
  const lanes = plan(paths, full, refs)
  const summary = [
    '### ' + (full ? 'Manual full regression' : 'Affected checks'),
    paths.length + ' changed paths · ' + lanes.length + ' lanes · typecheck included in build',
    ...lanes.flatMap((l) =>
      l.tasks.map(
        (t) =>
          '- ' +
          (t.id === 'browser-units' && t.tests.length === 1 ? t.tests[0] : t.id) +
          (t.tests ? ' (' + t.tests.length + ' files)' : '') +
          (t.plugins ? ' (' + t.plugins.join(', ') + ')' : ''),
      ),
    ),
  ].join('\n')
  console.log(summary)
  if (github) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n')
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      'matrix=' +
        JSON.stringify({ include: lanes }) +
        '\ncount=' +
        lanes.length +
        '\ndist=' +
        lanes.some((l) => l.needsDist) +
        '\n',
    )
  } else if (args.includes('--plan')) console.log(JSON.stringify(lanes, null, 2))
  else {
    run('npm', ['run', 'build'])
    for (const lane of lanes) await runLane(lane)
  }
}
