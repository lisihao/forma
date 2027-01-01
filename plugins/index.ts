// Application composition root. Only reviewed modules are shipped to the browser
// and offline player. A declaration can name a contribution, never import code.
import showcase from './showcase-stage'
import communityCircles from './showcase-stage/bundled'
import luminous from './vfx-nixie'
import communityFinishes from './actor-gnm-real/bundled'
import communityMotions from './motion-poise/bundled'
import poise from './motion-poise'
import navigation from './nav-raysynapse'
import gpu3d from './compute-gpu3d'
import matsynth from './material-matsynth'
import forge from './forge-sculta'
import focusDial from './widget-focus-dial'
import nightAtelier from './world-night-atelier'
import coastalValley from './world-coastal-valley'
import openAICompat from './model-openai-compat'
import screenshot from './importer-screenshot'
import vrm from './actor-vrm'
import anime from './actor-anime-code'
import gnmReal from './actor-gnm-real'
import turntable from './actor-turntable'
import splat from './actor-splat-gnm'
import physicsDynamics from './physics-dynamics'
import coBuiltHome from './world-co-built-home'
import keepsake from './widget-keepsake'
import localCompute from './compute-wasm-local'
import facade from './widget-facade'
import assembly from './widget-assembly'
import studioDevices from './app-studio-devices'
import humanoit from './app-humanoit'
import interiors from './material-depth-interior'
import photoSolid from './widget-photo-solid'

// A plain offline player can omit the Spark runtime altogether.
declare const __FORMA_SPLAT_PLAYER__: boolean

export default [
  showcase,
  luminous,
  ...communityCircles,
  matsynth,
  forge,
  focusDial,
  nightAtelier,
  coastalValley,
  openAICompat,
  screenshot,
  vrm,
  anime,
  gnmReal,
  turntable,
  ...(typeof __FORMA_SPLAT_PLAYER__ === 'undefined' || __FORMA_SPLAT_PLAYER__ ? [splat] : []),
  physicsDynamics,
  coBuiltHome,
  keepsake,
  localCompute,
  gpu3d,
  poise,
  navigation,
  ...communityMotions,
  ...communityFinishes,
  facade,
  assembly,
  photoSolid,
  studioDevices,
  humanoit,
  interiors,
]
