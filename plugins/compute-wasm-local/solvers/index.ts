import { schedulerProgram, shelfProgram } from './programs'

// Pinned SHA-256 values are independently checked by build.mjs and tests.
export const schedulerBinary = schedulerProgram()
export const schedulerDigest = '08351f3292044c35a66c00470f5946522d08a70e650b2473ccdaee86aaeb44d4'
export const shelfBinary = shelfProgram()
export const shelfDigest = '29f2af313ccc2056c1fa151114669c311d8f103739a34add9768d8eee6932c5b'
