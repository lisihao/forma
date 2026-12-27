import type { IncomingMessage, ServerResponse } from 'node:http'
export function worldMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void): void
