// Application composition root. Only reviewed modules are shipped to the browser
// and offline player. A declaration can name a contribution, never import code.
import matsynth from './material-matsynth'
import forge from './forge-sculta'
import focusDial from './widget-focus-dial'
import nightAtelier from './world-night-atelier'
import coastalValley from './world-coastal-valley'
import openAICompat from './model-openai-compat'
import screenshot from './importer-screenshot'
import vrm from './actor-vrm'
import anime from './actor-anime-code'
import turntable from './actor-turntable'
import physicsDynamics from './physics-dynamics'

export default [
  matsynth,
  forge,
  focusDial,
  nightAtelier,
  coastalValley,
  openAICompat,
  screenshot,
  vrm,
  anime,
  turntable,
  physicsDynamics,
]
