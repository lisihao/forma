import type { IncomingMessage, ServerResponse } from 'node:http'
export function roomSource(req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void>
