import type { ZodType } from 'zod'
type Manifest = typeof import('../forma.capabilities.json')
export const capabilitiesSchema: ZodType<Manifest>
export function findExecutable(name: string, paths?: string[]): Promise<string | null>
export function loadCapabilities(): Promise<Manifest>
export function verifyAsset(bytes: Buffer, asset: { name: string; sha256: string }): void
export function verifyChecksumFile(bytes: Buffer, archive: { name: string; sha256: string }): void
export function probeSculta(signal?: AbortSignal): Promise<{
  status: 'available' | 'missing'
  version: string | null
  path: string | null
  next: string
}>
export function probeCapabilities(): Promise<
  Array<{
    name: string
    status: 'available' | 'missing'
    version: string | null
    path: string | null
    next: string
    license: string
    description: string
  }>
>
export function installSculta(): Promise<{ ok: true; path: string; version: string }>
