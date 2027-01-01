import { button, el } from '../studio/controls'
import {
  approvalContent,
  projection,
  readyRoute,
  providerNames,
  routeNames,
  isOnline,
  type PanelState,
  type Purpose,
} from './contract'
import { setAvailability } from './availability'
import './settings.css'

export const canConfigure = () =>
  import.meta.env?.DEV === true &&
  typeof location !== 'undefined' &&
  location.protocol === 'http:' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
  !document.getElementById('portable')
export async function send<T>(data: unknown, signal?: AbortSignal): Promise<T> {
  if (!canConfigure()) throw Error('请从本机 Forma 开发工作台打开。')
  const response = await fetch('/api/compute', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'X-Forma-Studio': '1' },
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    body: JSON.stringify(data),
  })
  const value = await response.json()
  if (!response.ok) throw Error(value.error || '本机算力服务暂不可用。')
  return value
}
const channel =
  typeof window !== 'undefined' && canConfigure() && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('forma-compute-v1')
    : undefined
export async function settings(data: unknown = { op: 'read' }, signal?: AbortSignal) {
  const state = await send<PanelState>(data, signal)
  setAvailability(projection(state))
  if (!['read', 'agy-models'].includes((data as { op: string }).op)) {
    channel?.postMessage('changed')
    window.dispatchEvent(new Event('forma-compute-updated'))
  }
  return state
}
if (channel)
  channel.onmessage = () => {
    setAvailability(undefined)
    window.dispatchEvent(new Event('forma-compute-invalidated'))
    void settings().catch(() => {})
  }
export function ask(
  title: string,
  body: string,
  action: string,
  signal?: AbortSignal,
  details?: string,
) {
  signal?.throwIfAborted()
  return new Promise<boolean>((resolve) => {
    const dialog = el('dialog', undefined, 'compute-grant')
    dialog.setAttribute('aria-label', title)
    dialog.append(el('h2', title), el('p', body))
    if (details) {
      const d = el('details')
      d.append(el('summary', '查看发送内容'), el('pre', details))
      dialog.append(d)
    }
    const cancel = button('取消', () => dialog.close('cancel'))
    const ok = button(action, () => dialog.close('yes'), undefined, 'cp-primary')
    ok.id = 'compute-approve'
    const bar = el('div', undefined, 'cp-actions')
    bar.append(cancel, ok)
    dialog.append(bar)
    const abort = () => dialog.close('cancel')
    signal?.addEventListener('abort', abort, { once: true })
    dialog.onclose = () => {
      signal?.removeEventListener('abort', abort)
      dialog.remove()
      resolve(dialog.returnValue === 'yes' && !signal?.aborted)
    }
    document.body.append(dialog)
    dialog.showModal()
    cancel.focus()
  })
}
export async function authorize(
  state: PanelState,
  scope: Purpose | 'gpu',
  input: unknown,
  signal: AbortSignal,
  description?: string,
) {
  const id = scope === 'gpu' ? undefined : readyRoute(state, scope)
  if (scope === 'gpu' && !state.worker) throw Error('请先配对 GPU 节点。')
  const model = id && state.models[id]
  const dest =
    scope === 'gpu'
      ? new URL(state.gpu!.base).host
      : providerNames[id!] +
        (model && model.base
          ? ' · ' + new URL(model.base).host
          : id === 'agy' && model
            ? ' · ' + (model.model || 'CLI 默认模型')
            : '')
  const budget = model
    ? '本次预算提醒 ' +
      model.budget.toLocaleString() +
      ' tokens' +
      (id && isOnline(id) ? '，可能消耗账号额度。' : '。')
    : ''
  const data = approvalContent(input)
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))),
    (v) => v.toString(16).padStart(2, '0'),
  ).join('')
  const needsConfirmation = scope !== 'planning' || id !== 'apple'
  const overview = description || '规划请求、可用工具与候选项。'
  const details =
    scope === 'planning'
      ? JSON.stringify(input, null, 2)
      : scope === 'design'
        ? JSON.stringify(input, null, 2)
        : undefined
  if (
    needsConfirmation &&
    !(await ask(
      scope === 'gpu' ? '确认提交给 GPU 节点' : '确认' + routeNames[scope] + '请求',
      '接收方为 ' +
        dest +
        '。\n' +
        overview +
        '\n' +
        budget +
        '仅限这一次。撤权会停止后续传输，已发送的内容无法收回。',
      scope === 'gpu' ? '确认提交' : '确认发送',
      signal,
      details,
    ))
  )
    throw Error('已取消，未发送。')
  signal.throwIfAborted()
  const { ticket } = await send<{ ticket: string }>(
    { op: 'approve', revision: state.revision, scope, hash, confirmed: true },
    signal,
  )
  return ticket
}
export async function planWithRoute(input: unknown, signal: AbortSignal) {
  const state = await settings(undefined, signal)
  const ticket = await authorize(state, 'planning', input, signal)
  return send({ op: 'planning', input, ticket }, signal)
}
