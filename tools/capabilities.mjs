import { z } from 'zod'
import { access, link, mkdir, mkdtemp, readFile, rm, lstat, open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { execFile, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash, randomUUID } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const release = 'https://github.com/wrong-nebula/sculta/releases/download/v0.5.1/'
const asset = (name) =>
  z.strictObject({
    name: z.literal(name),
    url: z.literal(release + name),
    sha256: digest,
  })
const platforms = {
  'darwin-arm64': 'macos-aarch64',
  'darwin-x64': 'macos-x86_64',
  'linux-arm64': 'linux-aarch64-musl',
  'linux-x64': 'linux-x86_64-musl',
  'win32-x64': 'windows-x86_64',
}
const base = {
  version: z.string().nullable(),
  license: z.string().min(1),
  description: z.string().min(1),
  paths: z.array(z.string().min(1)),
  install: z.string().min(1),
}
const sculta = z.strictObject({
  ...base,
  type: z.literal('executable'),
  license: z.literal('GPL-3.0'),
  version: z.literal('0.5.1'),
  platforms: z.strictObject(
    Object.fromEntries(
      Object.entries(platforms).map(([key, suffix]) => {
        const file = 'sculta-' + suffix
        return [
          key,
          z.strictObject({
            archive: asset(file + (key.startsWith('win32') ? '.zip' : '.tar.gz')),
            checksum: asset(file + '.sha256'),
          }),
        ]
      }),
    ),
  ),
})
const blender = z.strictObject({
  ...base,
  type: z.literal('executable'),
  license: z.literal('GPL-3.0'),
  version: z.null(),
})
const matsynth = z.strictObject({
  ...base,
  type: z.literal('wasm-sidecar'),
  license: z.literal('MPL-2.0'),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  bytes: z.number().int().positive(),
  sha256: digest,
  paths: z.tuple([
    z.literal('public/plugins/material-matsynth/matsynth.wasm'),
    z.literal('tools/matsynth-sidecar.mjs'),
  ]),
})
const adapter = z.strictObject({
  ...base,
  type: z.literal('adapter'),
  license: z.literal('LicenseRef-MITNC-1.0'),
  version: z.null(),
  protocol: z.literal('openai-compatible'),
  paths: z.tuple([
    z.literal('plugins/model-openai-compat/index.ts'),
    z.literal('plugins/importer-screenshot/index.ts'),
  ]),
  apiVersion: z.literal(1),
})
const mote = z.strictObject({
  ...base,
  type: z.literal('roadmap'),
  license: z.literal('MIT'),
  version: z.null(),
  scale: z.literal('world'),
  runtime: z.literal('WebGPU'),
  stage: z.literal('roadmap'),
})
export const capabilitiesSchema = z.strictObject({
  formatVersion: z.literal(1),
  capabilities: z.strictObject({ sculta, blender, matsynth, 'openai-compat': adapter, mote }),
})
export async function loadCapabilities() {
  return capabilitiesSchema.parse(
    JSON.parse(await readFile(join(root, 'forma.capabilities.json'), 'utf8')),
  )
}
const executable = async (p) => {
  try {
    await access(p, constants.X_OK)
    return true
  } catch {
    return false
  }
}
export async function findExecutable(name, paths = []) {
  for (const p of paths) if (await executable(p)) return p
  for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    const p = resolve(dir, name)
    if (await executable(p)) return p
  }
  return null
}
const execute = promisify(execFile)
const scultaVersion = /^sculta\s+v?(\d+\.\d+\.\d+)(?:\s|$)/i
async function versionOf(path, pattern, signal) {
  try {
    const { stdout } = await execute(path, ['--version'], {
      signal,
      encoding: 'utf8',
      timeout: 5000,
      maxBuffer: 65536,
      windowsHide: true,
      killSignal: 'SIGKILL',
    })
    return stdout.match(pattern)?.[1] ?? null
  } catch {
    signal?.throwIfAborted()
    return null
  }
}
export async function probeSculta(signal) {
  return probeExecutable((await loadCapabilities()).capabilities.sculta, signal)
}
async function probeExecutable(config, signal) {
  signal?.throwIfAborted()
  const override = process.env.FORMA_SCULTA
  const next = `Install Sculta ${config.version}: ${config.install}; or set FORMA_SCULTA to its absolute path.`
  if (override !== undefined && (!isAbsolute(override) || !(await executable(override))))
    return { status: 'missing', version: null, path: null, next }
  const path =
    override ??
    (await findExecutable(process.platform === 'win32' ? 'sculta.exe' : 'sculta', [
      join(homedir(), '.forma', 'bin', process.platform === 'win32' ? 'sculta.exe' : 'sculta'),
    ]))
  if (!path) return { status: 'missing', version: null, path: null, next }
  const version = await versionOf(path, scultaVersion, signal)
  return {
    status: version === config.version ? 'available' : 'missing',
    version,
    path,
    next: version === config.version ? 'Ready.' : next,
  }
}
async function exists(path) {
  try {
    await access(path, constants.R_OK)
    return true
  } catch {
    return false
  }
}
export async function probeCapabilities() {
  const manifest = await loadCapabilities()
  const c = manifest.capabilities
  const blenderPath = await findExecutable(process.platform === 'win32' ? 'blender.exe' : 'blender', [
    '/Applications/Blender.app/Contents/MacOS/Blender',
  ])
  const blenderVersion = blenderPath
    ? await versionOf(blenderPath, /Blender\s+(\d+\.\d+(?:\.\d+)?)/i)
    : null
  const present = async (paths) =>
    (await Promise.all(paths.map((p) => exists(join(root, p))))).every(Boolean)
  const wasm = await readFile(join(root, c.matsynth.paths[0])).catch(() => null)
  const matsynth =
    wasm?.length === c.matsynth.bytes &&
    sha256(wasm) === c.matsynth.sha256 &&
    (await exists(join(root, c.matsynth.paths[1])))
  const plugin = z
    .object({
      id: z.literal('model-openai-compat'),
      apiVersion: z.literal(1),
      version: z.string().regex(/^\d+\.\d+\.\d+$/),
    })
    .safeParse(
      await readFile(join(root, 'plugins/model-openai-compat/plugin.json'), 'utf8')
        .then(JSON.parse)
        .catch(() => null),
    )
  const adapter = plugin.success && (await present(c['openai-compat'].paths))
  const results = {
    sculta: await probeExecutable(c.sculta),
    blender: {
      status: blenderVersion ? 'available' : 'missing',
      version: blenderVersion,
      path: blenderPath,
      next: blenderVersion
        ? 'Verify Cycles and Metal support on the target machine.'
        : c.blender.install,
    },
    matsynth: {
      status: matsynth ? 'available' : 'missing',
      version: matsynth ? c.matsynth.version : null,
      path: matsynth ? c.matsynth.paths.map((p) => join(root, p)).join(', ') : null,
      next: matsynth
        ? 'WASM digest verified and sidecar found. Run node tools/verify-matsynth.mjs for build verification.'
        : c.matsynth.install,
    },
    'openai-compat': {
      status: adapter ? 'available' : 'missing',
      version: adapter ? plugin.data.version : null,
      connection: 'not_checked',
      path: adapter ? c['openai-compat'].paths.map((p) => join(root, p)).join(', ') : null,
      next: adapter
        ? 'Adapters found; configure an endpoint and model. Connectivity and vision support are not checked.'
        : c['openai-compat'].install,
    },
    mote: { status: 'missing', version: null, path: null, next: c.mote.install },
  }
  return Object.entries(results).map(([name, result]) => ({
    name,
    ...result,
    license: c[name].license,
    description: c[name].description,
  }))
}
const sha256 = (b) => createHash('sha256').update(b).digest('hex')
export function verifyAsset(bytes, asset) {
  if (sha256(bytes) !== asset.sha256) throw Error(`SHA256 mismatch: ${asset.name}`)
}
export function verifyChecksumFile(bytes, archive) {
  const lines = bytes.toString('utf8').split(/\r?\n/)
  if (
    !lines.some((line) => {
      const m = line.match(/^([a-fA-F0-9]{64})\s+[* ]?(.+)$/)
      return m && m[1].toLowerCase() === archive.sha256 && m[2] === archive.name
    })
  )
    throw Error('Official checksum file does not match the manifest archive')
}
async function fetchAsset(asset, temp) {
  const destination = join(temp, asset.name)
  const result = spawnSync(
    'curl',
    [
      '--disable',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--fail',
      '--location',
      '--silent',
      '--show-error',
      '--max-time',
      '300',
      '--max-filesize',
      '50000000',
      '--output',
      destination,
      asset.url,
    ],
    { encoding: 'utf8', timeout: 310000, maxBuffer: 65536 },
  )
  if (result.error || result.status !== 0)
    throw Error(`Download failed: ${asset.name}: ${result.error?.message || result.stderr}`)
  const bytes = await readFile(destination)
  if (bytes.length > 50_000_000) throw Error('Download too large')
  verifyAsset(bytes, asset)
  return bytes
}
export async function installSculta() {
  const c = (await loadCapabilities()).capabilities.sculta
  const platform = c.platforms[`${process.platform}-${process.arch}`]
  if (!platform) throw Error('No official Sculta archive for this platform')
  const target = join(
    homedir(),
    '.forma',
    'bin',
    process.platform === 'win32' ? 'sculta.exe' : 'sculta',
  )
  if (await exists(target)) throw Error(`Refusing to overwrite ${target}`)
  const temp = await mkdtemp(join(tmpdir(), 'forma-sculta-'))
  try {
    await fetchAsset(platform.archive, temp)
    const checksum = await fetchAsset(platform.checksum, temp)
    verifyChecksumFile(checksum, platform.archive)
    const archivePath = join(temp, platform.archive.name)
    const member = process.platform === 'win32' ? 'sculta.exe' : 'sculta'
    const extracted = spawnSync('tar', ['-xOf', archivePath, member], {
      maxBuffer: 40_000_000,
      timeout: 30000,
    })
    if (extracted.error || extracted.status !== 0 || !extracted.stdout?.length)
      throw Error(
        `Cannot extract ${member}: ${extracted.error?.message || extracted.stderr?.toString()}`,
      )
    const binDir = join(homedir(), '.forma', 'bin')
    await mkdir(binDir, { recursive: true })
    const candidate = join(
      binDir,
      `.sculta-${randomUUID()}${process.platform === 'win32' ? '.exe' : ''}`,
    )
    const handle = await open(candidate, 'wx', 0o755)
    try {
      try {
        await handle.writeFile(extracted.stdout)
      } finally {
        await handle.close()
      }
      if ((await versionOf(candidate, scultaVersion)) !== c.version)
        throw Error('Downloaded Sculta failed version verification')
      await link(candidate, target)
      try {
        if ((await versionOf(target, scultaVersion)) !== c.version)
          throw Error('Installed Sculta failed version verification')
      } catch (error) {
        const [installed, original] = await Promise.all([
          lstat(target).catch(() => null),
          lstat(candidate),
        ])
        if (installed && installed.dev === original.dev && installed.ino === original.ino)
          await rm(target)
        throw error
      }
    } finally {
      await rm(candidate, { force: true })
    }
    return { ok: true, path: target, version: c.version }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
