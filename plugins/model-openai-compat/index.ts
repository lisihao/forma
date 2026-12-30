import manifest from './plugin.json'
import type { FormaPlugin } from '../../src/plugins/types'

const instruction = `Translate the user's environment rule into one JSON object only, with exactly these fields: metric (surplus, spent, or pending), op (>, >=, <, or <=), threshold (number), weather (sunny, rain, or keep), fruitDelta (0, 1, 2, or 3), fog (boolean), blockNewTasks (boolean). Preserve only actions explicitly requested. Do not add explanations or markdown.`

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: manifest.apiVersion as 1,
  register(host) {
    host.models.register({
      id: 'openai-compat',
      title: 'OpenAI 兼容模型',
      mode: 'remote',
      settings: [
        { key: 'baseUrl', title: 'API 地址', placeholder: 'http://127.0.0.1:11434/v1' },
        { key: 'model', title: '模型名称', placeholder: '模型名称' },
        { key: 'apiKey', title: 'API 密钥（可选）', secret: true },
        { key: 'timeoutMs', title: '超时毫秒（可选）', placeholder: '180000' },
      ],
      async plan(prompt, context) {
        const settings = context.settings ?? {}
        let base: URL
        try {
          base = new URL(settings.baseUrl)
        } catch {
          throw Error('请输入有效的 API 地址')
        }
        const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
        if (
          (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback)) ||
          base.username ||
          base.password ||
          base.search ||
          base.hash
        )
          throw Error('API 地址必须为 HTTPS 或本机 HTTP，且不能含凭据或查询参数')
        if (!settings.model?.trim()) throw Error('请输入模型名称')
        const timeout = settings.timeoutMs ? Number(settings.timeoutMs) : 180000
        if (!Number.isInteger(timeout) || timeout < 100 || timeout > 600000)
          throw Error('超时必须为 100 至 600000 毫秒')
        base.pathname = base.pathname.replace(/\/+$/, '')
        if (!base.pathname.endsWith('/chat/completions'))
          base.pathname = base.pathname.replace(/\/+$/, '') + '/chat/completions'
        const signal = AbortSignal.any([context.signal, AbortSignal.timeout(timeout)])
        signal.throwIfAborted()
        context.requestStarted?.()
        const response = await fetch(base, {
          method: 'POST',
          redirect: 'error',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          headers: {
            'content-type': 'application/json',
            ...(settings.apiKey ? { authorization: `Bearer ${settings.apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: settings.model.trim(),
            messages: [
              { role: 'system', content: context.output?.instruction ?? instruction },
              { role: 'user', content: prompt },
            ],
            ...(/^gpt-[5-9](?:[.-]|$)/i.test(settings.model.trim())
              ? context.output
                ? { max_completion_tokens: context.output.maxTokens }
                : {}
              : {
                  temperature: 0,
                  ...(context.output ? { max_tokens: context.output.maxTokens } : {}),
                }),
          }),
          signal,
        })
        if (!response.ok) {
          await response.body?.cancel()
          throw Error(`模型服务返回 HTTP ${response.status}`)
        }
        const reader = response.body?.getReader()
        if (!reader) throw Error('模型响应为空')
        const chunks: Uint8Array[] = []
        let size = 0
        try {
          while (true) {
            const chunk = await reader.read()
            if (chunk.done) break
            size += chunk.value.byteLength
            if (size > 1_000_000) {
              await reader.cancel()
              throw Error('模型响应过大')
            }
            chunks.push(chunk.value)
          }
        } finally {
          reader.releaseLock()
        }
        const bytes = new Uint8Array(size)
        let offset = 0
        for (const chunk of chunks) {
          bytes.set(chunk, offset)
          offset += chunk.byteLength
        }
        const text = new TextDecoder().decode(bytes)
        let data: unknown
        try {
          data = JSON.parse(text)
        } catch {
          throw Error('模型响应不是有效 JSON')
        }
        const envelope = record(data),
          usage = record(envelope.usage)
        if (!signal.aborted && typeof envelope.model === 'string') context.servedModel?.(envelope.model)
        const input = usage.prompt_tokens,
          output = usage.completion_tokens
        if (
          !signal.aborted &&
          typeof input === 'number' &&
          Number.isSafeInteger(input) &&
          input >= 0 &&
          typeof output === 'number' &&
          Number.isSafeInteger(output) &&
          output >= 0
        )
          context.usage?.({ input, output })
        const choices = Array.isArray(envelope.choices) ? envelope.choices : []
        const content = record(record(choices[0]).message).content
        if (typeof content !== 'string' || content.length > 250_000) throw Error('模型没有给出有效草案')
        signal.throwIfAborted()
        const trimmed = content.trim()
        const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
        const jsonText = fenced ? fenced[1].trim() : trimmed
        try {
          return JSON.parse(jsonText)
        } catch {
          throw Object.assign(Error('模型草案不是有效 JSON'), { invalidDraft: true })
        }
      },
    })
  },
}
export default plugin
