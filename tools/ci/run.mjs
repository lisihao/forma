import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { appendFileSync } from 'node:fs'

export function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(command + ' failed (' + (result.signal ?? result.status) + ')')
}
const node = (...args) => run(process.execPath, args)
const check = (file) => () => node('tools/' + file + '-check.mjs', '--ci')
const actions = {
  compute: () => node('tools/compute/check.mjs'),
  routing: () => node('--test', 'tools/ci/affected.test.mjs'),
  renderer: () => run('npm', ['run', 'test:render']),
  matsynth: () =>
    run('cargo', [
      'test',
      '--locked',
      '--offline',
      '--manifest-path',
      'third_party/matsynth/Cargo.toml',
    ]),
  splat: () => {
    const python = process.env.CI ? 'python' : 'python3'
    run(python, ['-m', 'unittest', 'discover', '-s', 'tools/splat-companion/tests'])
    run(python, ['tools/splat-companion/test_worker.py'])
  },
  'sculta-assets': () => node('tools/sculta-examples.mjs', '--check'),
  geometry: () => run('npm', ['run', 'accept']),
  sculta: check('sculta'),
  'ai-forge': check('ai-forge'),
  home: () => {
    check('co-built-home')()
    node('tools/bundle-report.mjs', 'test-results/co-built-home/CoBuilt-Home.html')
  },
  query: check('world-query'),
  planner: check('world-planner'),
  skills: check('world-skills'),
  customize: check('actor-customize'),
  companion: check('world-companion'),
  solvers: () => node('plugins/compute-wasm-local/solvers/build.mjs'),
  capabilities: check('world-capabilities'),
  spatial: () => node('tools/world-spatial-check.mjs'),
  lantern: check('star-lantern-hide'),
  'dev-service': () => node('tools/capability-dev-check.mjs'),
  'dev-room': check('p1d-in-room-dev'),
  touch: () => node('tools/mobile-probe-check.mjs'),
  author: () => node('tools/author-kit.mjs', 'verify', 'all'),
  pages: () => node('tools/pages-check.mjs'),
  studio: () => node('tools/ci/run.mjs', '--studio'),
}
export function runLane(lane) {
  for (const task of lane.tasks) {
    const start = Date.now()
    console.log('::group::' + task.id)
    try {
      if (task.id === 'units' || task.id === 'browser-units') {
        if (!task.tests?.length || !task.tests.every((t) => /^tests\/[\w.-]+\.test\.ts$/.test(t)))
          throw Error('Invalid test selection')
        run('bash', ['tools/ci/units.sh', ...task.tests])
      } else if (task.id === 'plugins') {
        for (const name of task.plugins) {
          if (!/^[a-z][a-z0-9-]*$/.test(name)) throw Error('Invalid plugin')
          node('tools/habitat.mjs', 'check-plugin', 'plugins/' + name)
        }
      } else {
        if (!Object.hasOwn(actions, task.id)) throw Error('Unknown CI task')
        actions[task.id]()
      }
    } finally {
      const seconds = Math.ceil((Date.now() - start) / 1000)
      console.log('::endgroup::')
      console.log(task.id + ' · ' + seconds + ' s')
      if (process.env.GITHUB_STEP_SUMMARY)
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, '- ' + task.id + ' · ' + seconds + ' s\n')
    }
  }
}
export const taskIds = Object.keys(actions)
// The Linux check exercises the shipped plugin UI, never private assets or a model.
async function studioSmoke() {
  const { chromium } = await import('playwright-core')
  const { servePages } = await import('../pages-static.mjs')
  const { default: assert } = await import('node:assert/strict')
  const site = await servePages()
  let browser
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      args:
        process.env.FORMA_CI_SWIFTSHADER === '1'
          ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
          : [],
    })
    const p = await browser.newPage({ viewport: { width: 1280, height: 840 }, deviceScaleFactor: 0.5 })
    p.setDefaultTimeout(90000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(site.url + 'habitat.html?diagnostics#seaside-residence')
    await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
    const config = () => p.evaluate(() => window.__habitat.spec.widgets[0].config)
    const original = await config()
    for (const id of ['room-apps-open', 'apps-attach', 'apps-adopt']) await p.click('#' + id)
    await p.waitForFunction(() =>
      window.__habitat?.roomApps?.slots.some(([, , uri]) => uri?.startsWith('depth-interior://')),
    )
    await p.click('#apps-undo')
    assert.deepEqual(await config(), original)
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await site.close()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.includes('--studio')) await studioSmoke()
  else runLane(JSON.parse(process.env.FORMA_LANE))
}
