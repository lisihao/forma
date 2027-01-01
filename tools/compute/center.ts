import { randomUUID, createHash } from 'node:crypto'
import { join, resolve, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import {
  approvalContent,
  fresh,
  profileSchema,
  projection,
  readyRoute,
  tools,
  vendors,
  uses,
  canUse,
  keyVendors,
  usesKey,
  type PanelState,
  type Vendor,
  type Purpose,
  type Usage,
  type Profile,
  type JobInput,
} from '../../src/compute/contract'
import { setAvailability } from '../../src/compute/availability'
import { complete, probeNative, probeTool, probeModel, type RequestSpec } from './providers'
import { defaultHome, KeyStore } from './keychain'
import { probeAgy } from './agy'
import { endpoint, secret } from './transport'
import { pairWorker, type WorkerSession } from './worker'
export const fingerprint = (data: unknown) =>
  createHash('sha256').update(approvalContent(data)).digest('hex')
type Scope = Purpose | 'gpu'
type Approval = { scope: Scope; hash: string; until: number }
function homePath(dir: string) {
  if (!isAbsolute(dir)) throw Error('请使用本机私有绝对目录。')
  const folder = resolve(dir)
  let parent = folder
  while (!existsSync(parent)) parent = resolve(parent, '..')
  const real = join(realpathSync(parent), folder.slice(parent.length))
  const cwd = realpathSync('.')
  if (
    real === cwd ||
    real.startsWith(cwd + '/') ||
    real === homedir() ||
    real === '/' ||
    (folder === parent && lstatSync(folder).isSymbolicLink())
  )
    throw Error('配置需要独立的仓外目录。')
  return join(folder, 'profile-v1.json')
}
const off = () => ({ ready: false, detail: '未检测' })
export class ComputeCenter {
  readonly #path: string
  readonly #store: KeyStore
  readonly #keys = new Map<Vendor, string>()
  readonly #grants = new Map<string, Approval>()
  #worker?: WorkerSession
  #life = new AbortController()
  #s: PanelState
  #origin = ''
  #probing?: Promise<void>
  constructor(dir = process.env.FORMA_COMPUTE_HOME || defaultHome) {
    this.#path = homePath(dir)
    this.#store = new KeyStore(dir)
    const raw =
      existsSync(this.#path) && lstatSync(this.#path).isFile()
        ? JSON.parse(readFileSync(this.#path, 'utf8'))
        : fresh()
    // Existing v1 profiles predate agy. Preserve all other vendor and route choices.
    const config = profileSchema.parse({ ...raw, models: { agy: fresh().models.agy, ...raw.models } })
    this.#s = this.#empty(config)
    for (const id of keyVendors) {
      const entry = config.models[id]
      if (!entry.enabled) continue
      try {
        const key = this.#store.restore(id, entry)
        if (key) {
          this.#keys.set(id, key)
          this.#s.checks[id] = { ready: true, hasKey: true, detail: '已从钥匙串恢复 · 上次验证通过' }
        }
      } catch {
        this.#s.checks[id] = { ready: false, hasKey: false, detail: '钥匙串不可用，请解锁后重新启动' }
      }
    }
  }
  #empty(profile: Profile): PanelState {
    return {
      ...profile,
      keyStorage: this.#store.mode,
      revision: randomUUID(),
      checks: Object.fromEntries(
        vendors.map((id) => [id, { ...off(), hasKey: false }]),
      ) as PanelState['checks'],
      installed: Object.fromEntries(tools.map((id) => [id, off()])) as PanelState['installed'],
    }
  }
  state(): PanelState {
    const state = structuredClone(this.#s)
    const worker = this.#worker?.status()
    if (worker) state.worker = worker
    setAvailability(projection(state))
    return state
  }
  #save() {
    const { version, models, tools, routes, gpu, usage } = this.#s
    const dir = resolve(this.#path, '..')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const mode = lstatSync(dir)
    if (!mode.isDirectory() || (mode.mode & 0o077) !== 0) throw Error('配置目录须仅限当前用户访问。')
    const tmp = this.#path + '.' + randomUUID()
    writeFileSync(
      tmp,
      JSON.stringify(profileSchema.parse({ version, models, tools, routes, gpu, usage })),
      { flag: 'wx', mode: 0o600 },
    )
    renameSync(tmp, this.#path)
  }
  #mutate() {
    this.#life.abort()
    this.#life = new AbortController()
    this.#s.revision = randomUUID()
    this.#grants.clear()
    this.#save()
    return this.state()
  }
  #check(revision: string) {
    if (revision !== this.#s.revision) throw Error('当前配置已变更，请重新确认。')
  }
  async initialize(origin: string, force = false) {
    if (!force && this.#origin === origin) return this.#probing
    this.#origin = origin
    const s = this.#s
    const rev = s.revision
    const detect = async () => {
      await Promise.all([
        ...(['apple', 'codex'] as const).map(async (id) => {
          const r = await probeNative(id)
          if (rev === this.#s.revision) s.checks[id] = { ...r, hasKey: false }
        }),
        this.agyModels(s.models.agy.enabled || force),
        ...tools.map(async (id) => {
          const r = await probeTool(id, s.tools[id], origin)
          if (rev === this.#s.revision) s.installed[id] = r
        }),
      ])
      this.state()
    }
    return (this.#probing = detect())
  }
  async agyModels(load = true) {
    const rev = this.#s.revision
    const next = await probeAgy(this.#s.models.agy.model, this.#life.signal, load)
    if (rev === this.#s.revision) this.#s.checks.agy = { ...next, hasKey: false }
    return this.state()
  }
  async model(
    id: Vendor,
    entry: Profile['models'][Vendor],
    key: string | undefined,
    originRevision: string,
    signal: AbortSignal,
  ) {
    this.#check(originRevision)
    const old = this.#s.models[id]
    let next: PanelState['checks'][Vendor] = { ...off(), hasKey: false }
    const builtIn = !usesKey(id)
    if (builtIn) {
      if (key) throw Error('本机模型与命令行工具不接收密钥。')
      entry.base = ''
      if (id === 'apple') entry.model = ''
    }
    if (!entry.enabled) {
      if (!builtIn) this.#store.remove(id)
      this.#keys.delete(id)
      entry = { ...old, enabled: false }
      next = { ...this.#s.checks[id], hasKey: false }
      if (!builtIn) next = { ...off(), hasKey: false }
    } else {
      if (!builtIn) {
        entry.base = endpoint(entry.base, id === 'local')
        if (!entry.model) throw Error('请填写模型名。')
      }
      // Never forward an existing key to a different endpoint.
      const k = builtIn
        ? undefined
        : key
          ? secret.parse(key)
          : entry.base === old.base
            ? this.#keys.get(id)
            : undefined
      const r = await probeModel(id, entry, k, AbortSignal.any([this.#life.signal, signal]))
      this.#check(originRevision)
      signal.throwIfAborted()
      if (!r.ready) throw Error('未检测到所选模型，请核对登录、地址和模型名。')
      if (k) {
        this.#store.save(id, entry, k)
        this.#keys.set(id, k)
      } else if (!builtIn) {
        this.#store.remove(id)
        this.#keys.delete(id)
      }
      next = { ...r, hasKey: !!k }
    }
    this.#s.models[id] = entry
    this.#s.checks[id] = next
    if (!entry.enabled || !next.ready)
      for (const use of uses) if (this.#s.routes[use] === id) this.#s.routes[use] = null
    return this.#mutate()
  }
  route(routes: Profile['routes'], revision: string) {
    this.#check(revision)
    for (const use of uses) {
      const id = routes[use]
      if (id && (!canUse(id, use) || !projection(this.#s).models.includes(id)))
        throw Error('请先启用并连通所选模型。')
    }
    this.#s.routes = routes
    return this.#mutate()
  }
  async tool(
    id: (typeof tools)[number],
    entry: Profile['tools'][(typeof tools)[number]],
    revision: string,
  ) {
    this.#check(revision)
    if (entry.path && !isAbsolute(entry.path)) throw Error('请输入本机绝对路径。')
    const r = await probeTool(id, entry, this.#origin)
    this.#check(revision)
    this.#s.tools[id] = entry
    this.#s.installed[id] = r
    return this.#mutate()
  }
  async connect(gpu: NonNullable<Profile['gpu']>, code: string, revision: string, signal: AbortSignal) {
    this.#check(revision)
    gpu.base = endpoint(gpu.base)
    const worker = await pairWorker(gpu.base, code, AbortSignal.any([signal, this.#life.signal]))
    if (signal.aborted || this.#s.revision !== revision) {
      worker.stop()
      throw Error('配对已取消。')
    }
    this.#worker?.stop()
    this.#worker = worker
    this.#s.gpu = gpu
    return this.#mutate()
  }
  disconnect(revision: string) {
    this.#check(revision)
    this.#worker?.stop()
    this.#worker = undefined
    this.#s.gpu = null
    return this.#mutate()
  }
  clear() {
    this.close()
    const p = fresh()
    p.routes = { planning: null, vision: null, design: null }
    for (const row of [...Object.values(p.models), ...Object.values(p.tools)]) row.enabled = false
    this.#s = this.#empty(p)
    this.#life = new AbortController()
    rmSync(this.#path, { force: true })
    const cleared = this.#mutate()
    let failed = false
    for (const id of keyVendors) {
      try {
        this.#store.remove(id)
      } catch {
        failed = true
      }
    }
    if (failed) throw Error('已停用所有服务，部分钥匙串记录未删除，请解锁后再清空。')
    return cleared
  }
  close() {
    this.#life.abort()
    this.#worker?.stop()
    this.#worker = undefined
    this.#keys.clear()
    this.#grants.clear()
    this.#origin = ''
    setAvailability()
  }
  approve(scope: Scope, hash: string, revision: string) {
    this.#check(revision)
    if (scope === 'gpu') this.#connected()
    else readyRoute(this.state(), scope)
    const token = randomUUID()
    for (const [id, g] of this.#grants) if (g.until <= Date.now()) this.#grants.delete(id)
    this.#grants.set(token, { scope, hash, until: Date.now() + 60_000 })
    return { ticket: token }
  }
  consume(scope: Scope, ticket: string, payload: unknown) {
    const grant = this.#grants.get(ticket)
    this.#grants.delete(ticket)
    if (
      !grant ||
      scope !== grant.scope ||
      grant.until < Date.now() ||
      grant.hash !== fingerprint(payload)
    )
      throw Error('授权已过期或内容已变更，请重新确认。')
  }
  #connected() {
    if (!this.#worker?.status()) throw Error('GPU 节点未连接或授权已过期。')
    return this.#worker
  }
  submit(input: JobInput, ticket: string, signal: AbortSignal) {
    this.consume('gpu', ticket, input)
    return this.#connected().start(input, signal)
  }
  poll(id: string, signal: AbortSignal) {
    return this.#connected().poll(id, signal)
  }
  cancel(id: string) {
    this.#worker?.release(id)
  }
  async run<T extends { usage: Usage | null }>(
    use: Purpose,
    id: Vendor,
    signal: AbortSignal,
    run: (signal: AbortSignal) => Promise<T>,
  ) {
    if (!projection(this.state()).models.includes(id)) throw Error('模型已停用或未就绪。')
    const combined = AbortSignal.any([signal, this.#life.signal])
    const start = performance.now()
    const result = await run(combined)
    combined.throwIfAborted()
    const elapsedMs = Math.round(performance.now() - start)
    this.#s.usage = [
      { id, use, at: Date.now(), tokens: result.usage, ms: elapsedMs },
      ...this.#s.usage,
    ].slice(0, 100)
    this.#save()
    return { ...result, elapsedMs, provider: id }
  }
  async infer(use: Purpose, req: RequestSpec, signal: AbortSignal) {
    const id = readyRoute(this.state(), use)
    return this.run(use, id, signal, (s) =>
      complete(id, this.#s.models[id], this.#keys.get(id), req, s),
    )
  }
}
let shared: ComputeCenter | undefined
export const center = () => (shared ??= new ComputeCenter())
