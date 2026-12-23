export { sampleSurface, planeReading, type HeightField, type Cloud } from './surface'
export { createSplats } from './splats'
export {
  Renderer,
  pixels,
  type RenderBackend,
  type Shot,
  type FrameInfo,
  type Projection,
} from '../places/render'
export { solid, group, type Solid, type Vec } from '../places/solid'
export { lookAt, project, unproject, type Lens, type Spot } from '../places/camera'
// Never load the raster dependency when an app selects the CPU path.
export const loadGpu = async () => (await import('../places/gpu')).GpuRenderer
