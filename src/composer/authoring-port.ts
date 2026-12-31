/** Keep scripted-world playback independent of the modelling and experiment
 * toolchain. The full authoring entry registers all optional project types.
 * Resolving a missing tool fails closed before any transaction is adopted. */
type AuthoringTools = typeof import('./authoring-tools')
let tools: AuthoringTools | undefined
export function installAuthoringTools(value: AuthoringTools) {
  tools = value
}
export function authoring(): AuthoringTools {
  if (!tools) throw Error('请在完整 Studio 中打开此类项目')
  return tools
}
