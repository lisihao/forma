export type ProviderMode = 'http' | 'cli' | 'device'
export interface ProviderSummary {
  id: string
  title: string
  mode: ProviderMode
  baseUrl?: string
  model?: string
  hasKey: boolean
  cliAvailable: boolean
}
export interface ProviderSettings {
  baseUrl?: string
  model?: string
  mode?: ProviderMode
  apiKey?: string
  timeoutMs?: number | string
}
export interface ProviderPlanOptions {
  instruction?: string
  maxTokens?: number
  signal?: AbortSignal
  usage?: (usage: { input: number; output: number }) => void
  servedModel?: (name: string) => void
}
export function listProviders(): Promise<ProviderSummary[]>
export function resolveProvider(
  id: string,
  settings?: ProviderSettings,
): Promise<{
  id: string
  title: string
  mode: ProviderMode
  model: string
  plan(prompt: string, options?: ProviderPlanOptions): Promise<unknown>
}>
