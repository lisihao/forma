import type { IncomingMessage, ServerResponse } from 'node:http'

type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void
export function simreadyLocal(options?: { cache?: string }): Middleware
export function protectSimreadyCache(options: {
  root: string
  publicDir: string | false
  cache?: string
}): Middleware
export function readSimreadyCache(
  slug: string,
  cache?: string,
): Promise<
  | {
      bytes: Uint8Array
      sha256: string
      size?: [number, number, number]
    }
  | undefined
>
