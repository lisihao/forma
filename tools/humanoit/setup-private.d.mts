import type { IncomingMessage, ServerResponse } from 'node:http'
export function humanoitPreviewMiddleware(): (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
) => void
export function privateHome(input: string): Promise<string>
