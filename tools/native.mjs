import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
if (process.platform !== 'darwin') {
  console.log('此平台可使用离线指令和公开 SDK。')
  process.exit(0)
}
mkdirSync('.local', { recursive: true })
for (const [src, target] of [
  ['native/places/Planner.swift', 'places-planner'],
  ['native/Planner.swift', 'forma-planner'],
  ['native/ModelPlanner.swift', 'model-planner'],
  ['native/DesignPlanner.swift', 'design-planner'],
  ['native/StudioToolPlanner.swift', 'studio-tool-planner'],
]) {
  if (!existsSync(src)) continue
  const path = '.local/' + target
  const sources =
    target === 'model-planner'
      ? [
          src,
          'native/SceneSchema.swift',
          'native/ExperimentSchema.swift',
          'native/AppSchema.swift',
          'native/StackSchema.swift',
          'native/OptimizeSchema.swift',
          'native/LaneSchema.swift',
          'native/HabitatSchema.swift',
          'native/ForgeSchema.swift',
          'native/CapabilitySchema.swift',
        ]
      : [src]
  const fingerprint = createHash('sha256')
  for (const file of sources) fingerprint.update(readFileSync(file))
  const digest = fingerprint.digest('hex')
  if (
    existsSync(path) &&
    existsSync(path + '.source') &&
    readFileSync(path + '.source', 'utf8') === digest
  )
    continue
  if (spawnSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore', timeout: 3000 }).status !== 0) {
    console.warn('没有可用的 Swift 开发工具。继续使用快捷工具和开发台。')
    break
  }
  const temp = path + '.' + process.pid
  const result = spawnSync('/usr/bin/swiftc', ['-O', '-parse-as-library', ...sources, '-o', temp], {
    stdio: 'inherit',
    timeout: 90000,
  })
  if (result.status !== 0) {
    console.warn('未能编译 ' + src + '，快捷工具和开发台仍可工作。')
    continue
  }
  renameSync(temp, path)
  writeFileSync(path + '.source', digest)
}
