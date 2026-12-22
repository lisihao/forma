import type { IncomingMessage, ServerResponse } from 'node:http';
export type LocalHandler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;
export function createLocal(options?: { plannerPath?: string; timeoutMs?: number }): LocalHandler;
export const local: LocalHandler;
