// Application composition root. Only reviewed modules are shipped to the browser
// and offline player. A declaration can name a contribution, never import code.
import focusDial from './widget-focus-dial'
import nightAtelier from './world-night-atelier'
import openAICompat from './model-openai-compat'

export default [focusDial, nightAtelier, openAICompat]
