// Subset of the pinned Basis Universal Emscripten interface used by the decoder.
type KtxFile = {
  isValid(): boolean
  isUASTC(): boolean
  getHasAlpha(): boolean
  getWidth(): number
  getHeight(): number
  getLevels(): number
  getLayers(): number
  getFaces(): number
  getImageLevelInfo(
    level: number,
    layer: number,
    face: number,
  ): { origWidth: number; origHeight: number }
  getImageTranscodedSizeInBytes(level: number, layer: number, face: number, target: number): number
  startTranscoding(): boolean
  transcodeImage(
    out: Uint8Array,
    level: number,
    layer: number,
    face: number,
    target: number,
    flags: number,
    channel0: number,
    channel1: number,
  ): boolean
  close(): void
  delete(): void
}
export default function BASIS(opts: { wasmBinary: Uint8Array }): Promise<{
  initializeBasis(): void
  KTX2File: new (bytes: Uint8Array) => KtxFile
}>
