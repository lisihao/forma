import {
  jobInput,
  methodNames,
  operations,
  pose,
  type PanelState,
  type Method,
  type Primitive,
  type JobStatus,
} from './contract'
import { authorize, send, settings } from './client'
import { importResult } from './import'
import type { LoadedAsset } from '../assets-hub/objects'
import { plugins } from '../plugins/runtime'

export type Draft = { method: Method; primitive: Primitive; description: string }
export type Room = { capture: () => (model: LoadedAsset, s: AbortSignal) => Promise<boolean> }
async function attachment(file?: File) {
  if (!file) return
  if (file.size > 8 * 1024 * 1024 || file.size === 0) throw Error('请选择 8 MiB 以内的文件。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  let value = ''
  for (let i = 0; i < bytes.length; i += 32768)
    value += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return {
    mime: file.type || (/\.glb$/i.test(file.name) ? 'model/gltf-binary' : ''),
    base64: btoa(value),
  }
}
const summary = (file?: File) =>
  file ? file.name + ' · ' + Math.ceil(file.size / 1024) + ' KB' : '无附件'
export async function readReference(state: PanelState, file: File, brief: string, signal: AbortSignal) {
  const image = await attachment(file)
  if (!image?.mime.startsWith('image/')) throw Error('请选择一张 PNG、JPEG 或 WebP 图片。')
  const input = { image, brief: brief.trim().slice(0, 600) }
  const ticket = await authorize(
    state,
    'vision',
    input,
    signal,
    '本次发送一张参考图和当前文字要求。\n' + summary(file) + '\n' + input.brief,
  )
  return send<{ description: string }>({ op: 'vision', ticket, input }, signal)
}
export async function submitJob(
  host: Room,
  state: PanelState,
  draft: Draft,
  file: File | undefined,
  signal: AbortSignal,
  onStatus: (s: string, n: number) => void,
) {
  const { method, primitive, description } = draft
  const pick = host.capture()
  if (
    !state.worker ||
    operations[primitive] !== method ||
    !state.worker.caps.primitives.includes(primitive)
  )
    throw Error('此节点当前不提供所选任务。')
  if (file && file.size > state.worker.caps.maxInputBytes) throw Error('文件超过节点限制。')
  const simulated = state.worker.caps.simulated
  const payload = jobInput.safeParse({ method, primitive, description, input: await attachment(file) })
  if (!payload.success) throw Error('请检查文字与文件，重建和姿态提取必须选择图片。')
  const input = payload.data
  const ticket = await authorize(
    state,
    'gpu',
    input,
    signal,
    [
      methodNames[method] + ' · ' + primitive,
      summary(file),
      description,
      simulated ? '此节点为协议演示。' : '将使用该节点的算力额度。',
    ].join('\n'),
  )
  return plugins.invokeTool(
    method,
    { primitive, description },
    {
      allows: (scope, id) => scope === 'make' && id === method,
      async effect(_, __, s) {
        onStatus('已授权，正在提交…', 0)
        const { id } = await send<{ id: string }>({ op: 'submit', input, ticket }, s)
        const cancel = () => {
          void send({ op: 'cancel', id }).catch(() => {})
        }
        s.addEventListener('abort', cancel, { once: true })
        try {
          for (;;) {
            await new Promise((resolve) => setTimeout(resolve, 500))
            s.throwIfAborted()
            const result = await send<JobStatus & { data?: unknown }>({ op: 'poll', id }, s)
            if (result.status === 'queued' || result.status === 'running') {
              onStatus(
                (result.status === 'queued' ? '节点排队中' : '节点处理中') +
                  ' · ' +
                  result.progress +
                  '%',
                result.progress,
              )
              continue
            }
            if (result.status !== 'succeeded') throw Error('节点未完成任务，未更改房间。')
            const live = await settings(undefined, s)
            if (!live.worker || live.revision !== state.revision)
              throw Error('授权已变更，已放弃结果。')
            if (result.kind === 'pose') {
              const data = pose.parse(result.data)
              return { text: '已提取 ' + data.points.length + ' 个姿态点，仅供本地查看。', pose: data }
            }
            if (typeof result.data !== 'string') throw Error('没有收到 GLB。')
            onStatus('正在检查三维模型…', 99)
            const model = await importResult({ ...result, data: result.data }, simulated, s)
            const placed = await pick(model, s)
            return {
              text: placed
                ? '已入库并放上桌面。可在工作台撤销。'
                : '资产已入库，房间有变动，请从资产库重新放置。',
              uri: model.entry.uri,
            }
          }
        } catch (e) {
          if (!s.aborted) cancel()
          throw e
        } finally {
          s.removeEventListener('abort', cancel)
        }
      },
    },
    signal,
  ) as Promise<{ text: string; uri?: string; pose?: unknown }>
}
