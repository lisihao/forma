/** Public, import-side-effect-free browser and Node entry for the spatial SDK. */
export { createSpace, Workspace, type Fit } from './workspace'
export { openScript, describeSpace, type SceneScript } from './script'
export {
  solids,
  type Definition,
  type Article,
  type AppearanceBinding,
  type CharacterSpec,
  type CharacterState,
  type CustomAction,
  type StateSpec,
  type Change,
  type World,
  type Review,
  type Layout,
} from './space-contract'
export {
  evaluateCharacterDialogue,
  previewCharacterMove,
  listCharacters,
  type DialogueResult,
} from './characters'
export { compileTool, parseTool, type Tool } from './program'
export { readTrialIntent, type TrialIntent } from './trial-intent'
export { placeAnnotation, type Box2 } from './annotation'
export { chooseInspectionView, inspectionVisibility } from './inspection-camera'
export { readToolIntent, reviewToolIntent } from './tool-intent'
export { splitExamples, checkReadout, type ReadoutCheck } from './readout-proof'
export { type Projection, movable } from './layout'
export { assemble, partLabel, renderable, type Assembly, type Piece } from './upholstery'
export { readFurniture, type FurnitureItem } from './furniture-page'
export { sourceCoverage, sourcePriceFen } from './source-coverage'
export { loadFurniture } from './furniture-source'
export {
  calibrate,
  sampleLens,
  defaultOrbit,
  project,
  onPlane,
  pixelsOf,
  type Calibration,
  type FrameSpec,
  type Camera,
  type Actor,
} from './interior'
export { wallHint } from './wall-hint'
export { assess, corners, type Room, type Point } from './floor'
export { worldParts, assessShape, type Shape, type Pose } from './footprint'
export {
  searchPoses,
  jointPlacement,
  verifyPlacement,
  defaultSearch,
  JointPlacementError,
  type JointItemEvidence,
} from './placement'
export { worldPiece, localPiece, partRect } from './soft-parts'
export { walk, standingSpot, findSeat } from './approach'
export { GnmActor, restPose, type Articulation } from './gnm'
export { GuideMotion, type GuideDestination } from './motion'
export { LocalNarrator } from './voice'
export { SpatialStage, fetchAsset } from './stage'
export { createCpuInterior } from './interior-cpu'
export { createGpuInterior } from './interior-gpu'
export { productPreviews } from './previews'
export { mountScript, type MountedOptions } from './mount'
export { importGlb, type GlbAsset, type GlbPrimitive, type GlbImportOptions } from './glb'
export {
  srgbToLinear,
  linearToSrgb,
  linearRgbToSrgbHex,
  defaultPbrMaterial,
  type PbrMaterial,
  type PbrTexture,
} from './pbr'
export { AssetSession, type AssetBinding, type AssetPreview } from './asset-session'
export { mountAssetView, type ViewAsset } from './asset-view'
export { batchSchema, batchArticleVersion, type BatchMacro, type BatchBindings } from './batch'
export { type BatchReview } from './workspace'
export * from './stacks'
export * from './stack-solver'
export * from './environment'
export { demandView, type FrameMetrics } from './demand-view'
export { createBalance } from './balance'
export { createWritingDesk } from './desk-furnishings'
export { createPersimmonTree } from './orchard'
export { createHabitatAudio } from './habitat-audio'
export * from './camera-profile'
export { Exposure, exposureTarget } from './exposure'
