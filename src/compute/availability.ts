import type { Availability, LocalTool } from './contract'

// Volatile projection shared by S0 contributions. Profile objects and secrets have no accessor here.
let current: Availability | undefined
export function setAvailability(next?: Availability) {
  current = next ? structuredClone(next) : undefined
}
export function availability(): Availability | undefined {
  if (!current) return undefined
  const { gpu, ...active } = current
  return structuredClone(gpu && gpu.expires > Date.now() ? { ...active, gpu } : active)
}
export const localToolReady = (id: LocalTool) => current?.tools.includes(id) ?? true
