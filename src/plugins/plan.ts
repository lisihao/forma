import { assertPlainData } from '../modeling/plain-data'
import { plugins } from './catalog'
import type { ModelContext } from './types'

/** A turn and the provider lifetime both own this request. Late callbacks cannot
 * publish usage or a result after either owner has cancelled. */
export async function planWithModel(
  id: string,
  prompt: string,
  turn: AbortSignal,
  options: Omit<ModelContext, 'signal'> = {},
): Promise<unknown> {
  return plugins.models.run(id, async (model, lifetime) => {
    if (
      typeof document !== 'undefined' &&
      document.getElementById('portable') &&
      model.mode !== 'offline'
    )
      throw Error('便携文件仅支持离线规则')
    const signal = AbortSignal.any([turn, lifetime])
    signal.throwIfAborted()
    let abort: (() => void) | undefined
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
    })
    try {
      const result = await Promise.race([
        Promise.resolve().then(() => {
          signal.throwIfAborted()
          return model.plan(prompt, {
            signal,
            output: options.output,
            device: options.device,
            settings: options.settings,
            requestStarted() {
              if (!signal.aborted) options.requestStarted?.()
            },
            servedModel(name) {
              if (!signal.aborted && typeof name === 'string' && name.trim() && name.length <= 256)
                options.servedModel?.(name.trim())
            },
            usage: (value) => {
              if (
                !signal.aborted &&
                value &&
                Number.isSafeInteger(value.input) &&
                value.input >= 0 &&
                Number.isSafeInteger(value.output) &&
                value.output >= 0
              )
                options.usage?.(value)
            },
          })
        }),
        cancelled,
      ])
      signal.throwIfAborted()
      assertPlainData(result)
      if (!result || typeof result !== 'object' || Array.isArray(result))
        throw Error('模型没有给出有效草案')
      return result
    } finally {
      if (abort) signal.removeEventListener('abort', abort)
    }
  })
}
