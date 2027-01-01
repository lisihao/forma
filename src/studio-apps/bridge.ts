import { idSchema, providerNames } from '../compute/contract'
import { z } from 'zod'

export const hasCompanionService = () =>
  import.meta.env?.DEV === true &&
  location.protocol === 'http:' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
  !document.getElementById('portable')
export async function local<T>(operation: string, args: unknown, signal?: AbortSignal): Promise<T> {
  if (!hasCompanionService()) throw Error('需要从本机开发工作台打开。')
  const response = await fetch('/api/studio-apps/' + operation, {
    method: 'POST',
    signal,
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    keepalive: operation === 'revoke',
    headers: { 'Content-Type': 'application/json', 'X-Forma-Studio': '1' },
    body: JSON.stringify(args),
  })
  const data = await response.json()
  if (!response.ok) throw Error(data.error || '本机服务不可用。')
  return data
}
const answer = z.strictObject({
  result: z.record(z.string(), z.string()),
  provider: idSchema,
  source: z.literal('real_model'),
  elapsedMs: z.number().nonnegative(),
  usage: z
    .strictObject({
      input: z.int().nonnegative(),
      output: z.int().nonnegative(),
      cached: z.int().nonnegative(),
    })
    .nullable(),
})
type Field = { key: string; guide: string; choices?: string[] }
export type Decision = z.infer<typeof answer> & { candidates: string[] }
export async function selectLocal(
  instructions: string,
  request: string,
  fields: Field[],
  turns: Decision[],
  signal: AbortSignal,
) {
  const { planWithRoute } = await import('../compute/client')
  const input = {
    instructions,
    request: request.trim(),
    fields: fields.map((f) => ({
      key: f.key,
      guide: f.guide.trim(),
      ...(f.choices ? { choices: f.choices.map((s) => s.trim()) } : {}),
    })),
  }
  const a = answer.parse(await planWithRoute(input, signal))
  for (const f of fields)
    if (!a.result[f.key]?.trim() || (f.choices && !f.choices.includes(a.result[f.key])))
      throw Error('未匹配当前的选项。')
  turns.push({ ...a, candidates: fields.flatMap((f) => f.choices ?? []) })
  return a.result
}
export function totals(turns: Decision[]) {
  return {
    model: [...new Set(turns.map((t) => providerNames[t.provider]))].join(' + ') || 'Forma',
    vision: false,
    calls: turns.length,
    elapsedMs: turns.reduce((n, v) => n + v.elapsedMs, 0),
    usage: turns.reduce(
      (s, { usage: u }) => ({
        input: s.input + (u?.input ?? 0),
        output: s.output + (u?.output ?? 0),
        cached: s.cached + (u?.cached ?? 0),
      }),
      { input: 0, output: 0, cached: 0 },
    ),
  }
}
