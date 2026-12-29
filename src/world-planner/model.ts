import { planWithModel } from '../plugins/plan'
import { parsePlan, planInstruction, type IntentPlan } from './schema'
import { PlannerMeter, type PlannerMode } from './telemetry'

export async function modelPlan(
  mode: Exclude<PlannerMode, { source: 'offline_rule' }>,
  request: string,
  slice: unknown,
  signal: AbortSignal,
  meter: PlannerMeter,
): Promise<IntentPlan> {
  signal.throwIfAborted()
  if (mode.source === 'replay' && 'plan' in mode) return parsePlan(mode.plan)
  if (typeof location !== 'undefined' && location.protocol === 'file:')
    throw Error('便携文件仅支持离线规则')
  const settings = mode.source === 'real_model' ? mode.settings : { ...mode.loopback }
  if (mode.source === 'replay') {
    delete settings.apiKey
    let url: URL
    try {
      url = new URL(settings.baseUrl)
    } catch {
      throw Error('回环地址无效')
    }
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw Error('回放测试仅允许本机 HTTP')
  }
  const prompt = JSON.stringify({ request, slice })
  const raw = await planWithModel('openai-compat', prompt, signal, {
    settings,
    output: { instruction: planInstruction, maxTokens: 1024 },
    requestStarted: () => meter.requestStarted(),
    usage: (value) => meter.recordUsage(value),
    servedModel: (name) => {
      if (mode.source === 'real_model') meter.servedModel(name)
    },
  })
  return parsePlan(raw)
}
