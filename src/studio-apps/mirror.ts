import { ObjectAppController } from '../composer/object-app'
import { plugins } from '../plugins/runtime'
import { button, el, message } from '../studio/controls'
import { connectMirror, type MirrorConnection } from '../../plugins/app-humanoit/connection'
import { selectLocal, type Decision } from './bridge'

type Hooks = {
  replace(file: File, signal: AbortSignal): Promise<void>
  record(data: Record<string, unknown>): void
  done(message: string): void
}
const toolsOrigin = 'humanoit.'
export async function mirror(signal: AbortSignal, hooks: Hooks) {
  const { settings } = await import('../compute/client')
  if (!(await settings(undefined, signal)).tools.humanoit.enabled)
    throw Error('请先在「AI 与算力」启用 Humanoit。')
  const body = el('dialog', undefined, 'studio-mirror')
  body.id = 'studio-mirror'
  const top = el('header'),
    bar = el('div', undefined, 'mirror-controls'),
    mount = el('div', undefined, 'mirror-embed')
  const line = el('output', '正在本机载入造型工作台…')
  const exit = button('返回房间', () => body.close())
  exit.id = 'mirror-close'
  const prompt = el('input')
  prompt.placeholder = '告诉搭档如何调整造型'
  prompt.id = 'mirror-request'
  prompt.maxLength = 420
  const abort = new AbortController(),
    lifetime = AbortSignal.any([abort.signal, signal])
  type State = { kind: 'starting' } | { kind: 'live'; editor: MirrorConnection } | { kind: 'closed' }
  let state: State = { kind: 'starting' }
  const c1 = new ObjectAppController((id) =>
    id === 'humanoit.open'
      ? {
          enter() {
            body.showModal()
          },
          pause() {
            void revoke()
          },
          resume() {},
          save: () => ({}),
          exit() {
            abort.abort()
            if (state.kind === 'live') state.editor.dispose()
            state = { kind: 'closed' }
            body.remove()
          },
        }
      : undefined,
  )
  const close = () => {
    if (c1.phase !== 'closed') c1.close()
  }
  const current = () => {
    if (state.kind !== 'live') throw Error('本机更衣镜未连接。')
    return state.editor
  }
  const motion = el('input')
  motion.type = 'checkbox'
  motion.checked = true
  motion.id = 'mirror-motion'
  const label = el('label')
  label.append(motion, ' 带动作')
  const pair = button('允许本次造型编辑', () =>
    work(async () => {
      const editor = current()
      await editor.grant()
      pair.hidden = true
      unlock.hidden = false
      tools.hidden = false
      line.textContent = '本机已配对。只允许编辑，不开放文件和拍摄。'
      hooks.record({ type: 'paired', granted: editor.granted() })
    }),
  )
  pair.id = 'mirror-grant'
  const jobs = new Set<AbortController>()
  async function revoke() {
    for (const job of jobs) job.abort()
    tools.hidden = true
    unlock.hidden = true
    const editor = current()
    await editor.revoke()
    line.textContent = '编辑授权已撤销。可以继续手动设计。'
    pair.hidden = false
    hooks.record({ type: 'revoked', granted: editor.granted() })
  }
  const unlock = button('撤销编辑授权', revoke)
  unlock.id = 'mirror-revoke'
  unlock.hidden = true
  const tools = el('div', undefined, 'mirror-tools')
  tools.hidden = true
  const invoke = button('执行', () =>
    work(async (s) => {
      const editor = current()
      const rows =
        plugins.aiManifest({ detail: true, local: true }).find((g) => g.id === 'humanoit')?.tools ?? []
      // Keep capture, filesystem and undressing outside the conversational grant.
      const enabled = rows.filter(
        (t) =>
          editor.catalog.permitted.includes(t.id.slice(toolsOrigin.length)) &&
          [
            'humanoit_open_panel',
            'humanoit_set_hair_color',
            'humanoit_inspect',
            'humanoit_list_outfit',
            'humanoit_list_hairstyles',
            'humanoit_measurements',
            'humanoit_list_controls',
          ].includes(t.id.slice(toolsOrigin.length)),
      )
      const request = prompt.value.trim()
      if (!request) throw Error('请先描述调整意图。')
      const turns: Decision[] = []
      const { tool } = await selectLocal(
        'You operate an authorized local character editor. Use open_panel to open a specific workspace. Select only the native tool that meets the request.\n' +
          enabled.map((t) => t.id + ' ' + t.description.slice(0, 110)).join('\n'),
        request,
        [{ key: 'tool', guide: 'The best fitting tool', choices: enabled.map((t) => t.id) }],
        turns,
        s,
      )
      const desc = enabled.find((r) => r.id === tool)!
      const schema = desc.inputSchema as {
        properties: Record<string, { enum?: string[]; description?: string }>
        required?: string[]
      }
      const fields = (schema.required ?? []).map((key) => ({
        key,
        guide:
          key === 'color'
            ? 'RGB 十六进制色值，格式 #RRGGBB'
            : (schema.properties[key].description || key).slice(0, 210),
        choices: schema.properties[key].enum,
      }))
      const args = fields.length
        ? await selectLocal(
            'Select the matching arguments. Clothing means clothes, wardrobe, outfits and sewing. Body means face and anatomy. Hair means hairstyles.',
            request,
            fields,
            turns,
            s,
          )
        : {}
      const data = (await plugins.invokeTool(
        tool,
        args,
        {
          allows: (_scope, id) => editor.granted() && id === tool,
          effect: (id, input) => editor.invoke(id.slice(toolsOrigin.length), input),
        },
        s,
      )) as Record<string, unknown> | undefined
      hooks.record({
        type: 'native',
        tool,
        args,
        turns,
        panel: data?.panel,
        keys: Object.keys(data ?? {}),
      })
      const note = data?.panel ?? data?.hairColor
      line.textContent = typeof note === 'string' ? '已更新 · ' + note : '本机编辑器已执行指令。'
      detail.textContent = JSON.stringify(data, undefined, 2)?.slice(0, 2000) ?? ''
    }),
  )
  invoke.id = 'mirror-run'
  const detail = el('pre'),
    more = el('details')
  more.append(el('summary', '查看结果'), detail)
  tools.append(prompt, invoke, more)
  prompt.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) invoke.click()
  }
  const sync = button(
    '同步到房间',
    () =>
      work(async (s) => {
        const editor = current()
        const result = await plugins.invokeTool(
          'humanoit.sync',
          { motion: motion.checked },
          {
            allows: (_scope, id) => id === 'humanoit.sync',
            effect: (_id, args) => editor.sync((args as { motion: boolean }).motion),
          },
          s,
        )
        if (!(result instanceof File)) throw Error('同步未返回角色。')
        s.throwIfAborted()
        line.textContent = '正在本机检查骨骼与服装…'
        await hooks.replace(result, s)
        hooks.record({ type: 'sync', motion: motion.checked, bytes: result.size })
        hooks.done('已同步到房间，作品保存在本机私人伴侣库。')
        close()
      }),
    undefined,
    'primary',
  )
  sync.id = 'mirror-sync'
  async function work(f: (s: AbortSignal) => Promise<void>) {
    if (jobs.size) return
    const job = new AbortController()
    jobs.add(job)
    pair.disabled = sync.disabled = invoke.disabled = true
    line.textContent = '正在本机处理…'
    try {
      await f(AbortSignal.any([lifetime, job.signal]))
    } catch (e) {
      if (!lifetime.aborted && !job.signal.aborted) line.textContent = message(e)
    } finally {
      jobs.delete(job)
      pair.disabled = sync.disabled = invoke.disabled = false
    }
  }
  bar.hidden = true
  top.append(el('strong', '更衣镜'), line, exit)
  bar.append(pair, unlock, tools, label, sync)
  body.append(top, mount, bar)
  document.body.append(body)
  window.addEventListener('forma-compute-invalidated', () => body.close(), { signal: abort.signal })
  body.addEventListener('close', close, { once: true })
  signal.addEventListener('abort', close, { once: true, signal: abort.signal })
  c1.open({
    version: 1,
    appId: 'humanoit.open',
    objectId: 'mirror',
    controller: 'userAvatar',
    state: {},
  })
  try {
    const editor = await connectMirror(mount, lifetime)
    state = { kind: 'live', editor }
    const listed = plugins
      .aiManifest({ detail: true, local: true })
      .find((g) => g.id === 'humanoit')
      ?.tools.filter((t) => t.id.startsWith('humanoit.humanoit_')).length
    hooks.record({
      type: 'connected',
      version: editor.catalog.serverInfo.version,
      listed,
      grant: editor.granted(),
    })
    line.textContent =
      'Humanoit ' + editor.catalog.serverInfo.version + ' · ' + listed + ' 项工具 · 仅本机'
    bar.hidden = false
  } catch (e) {
    const cancelled = lifetime.aborted
    close()
    if (!cancelled) throw e
  }
}
