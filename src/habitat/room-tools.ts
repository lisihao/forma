import './editing.css'
import { homePanel } from './home-panel'
import { capabilitiesPanel } from './capabilities-panel'

export function roomTools(ctx: Parameters<typeof homePanel>[0]) {
  const home = homePanel(ctx)
  const capabilities = capabilitiesPanel(ctx.current, ctx.refresh, ctx.stage)
  return { home, capabilities }
}
