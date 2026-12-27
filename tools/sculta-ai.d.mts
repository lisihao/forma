import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ForgeApp, ForgeReceipt, verifyRule } from '../plugins/forge-sculta/proposal'
import type { forgeSculta } from './sculta-forge.mjs'

export type Generation =
  | {
      ok: true
      design: string
      app: ForgeApp & { receipt: ForgeReceipt }
      checks: ReturnType<typeof verifyRule>['checks']
    }
  | { ok: false; receipt: ForgeReceipt; error: string }
export function generateSculta(
  input: unknown,
  options?: {
    signal?: AbortSignal
    compile?: typeof forgeSculta
    device?(
      text: string,
      signal: AbortSignal,
      account: (value: { input: number; output: number }) => void,
      usageSchema: unknown,
      repair?: string,
    ): Promise<unknown>
    observe?(value: { round: number; draft: unknown; attempt: ForgeReceipt['attempts'][number] }): void
  },
): Promise<Generation>
export function aiForgeMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void): void
