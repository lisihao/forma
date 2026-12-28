import type { SimreadyFile } from './simready-fetch.mjs'
export function simreadyTree(id?: string): Promise<{
  entries: (SimreadyFile & { type: 'file' | 'directory' })[]
  pages: number
}>
export function useCliProxy(): void
