export interface SimreadyFile {
  path: string
  size: number
  oid: string
  lfs?: { oid: string; size: number }
}
export interface UsdMetadata {
  format: string
  metersPerUnit?: number | null
  upAxis?: string | null
  assetExtents?: number[] | null
  fields?: Record<string, string | number>
  physicsMentions?: string[]
  physicsProperties?: string[]
  semantics?: string[]
  note?: string
}
type Counts = { files: number; metadata: number; bom: number }
export interface FetchSimreadyResult {
  uri: string
  cache: string
  asset: string
  metadata: string
  files: number
  bytes: number
  verified: Counts
  conversion:
    | {
        status: 'converted' | 'cached'
        glb: string
        meshes: number
        bytes: number
        sha256: string
        command?: string
        tool?: string
      }
    | { status: 'unavailable'; reason: string; command: string }
    | { status: 'failed'; error: string; command: string }
  reused: boolean
}
export function checkGlb(bytes: Buffer): { meshes: number; bytes: number; sha256: string }
export function verifyManifest(
  files: Map<string, { size: number; digest: string }>,
  packaging: unknown,
  roots: unknown,
  bom: unknown,
): Counts
export function parseInput(input: string): { slug: string; uri: string }
export function safePath(path: string): string
export function verifyFile(bytes: Buffer, row: SimreadyFile): void
export function parseUsd(source: string): UsdMetadata
export function fetchSimready(input: string): Promise<FetchSimreadyResult>
