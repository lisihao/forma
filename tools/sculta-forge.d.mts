import type { IncomingMessage, ServerResponse } from 'node:http'
export interface ScultaEvidence {
  version: string
  glb: string
  quad: string
  compileMs: number
  parts: string[]
  triangles: number
  bounds: { min: number[]; max: number[] }
  unit: string
  watertight: true
  lint: {
    boolean_approximate: false
    clean: true
    contacts: unknown[]
    findings: unknown[]
    warnings: unknown[]
  }
}
export function forgeSculta(
  source: string,
  options?: { signal?: AbortSignal; timeoutMs?: number; allowIntersectionWarn?: boolean },
): Promise<ScultaEvidence>
export function allowedRequest(req: IncomingMessage): boolean
export function scultaMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void): void
