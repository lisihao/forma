import { computeRegistration } from '../../src/plugins/runtime'
import type { FormaPlugin } from '../../src/plugins/types'
import manifest from './plugin.json'
import { runWasm } from './worker'

const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    computeRegistration(host).register({ id: 'wasm-local', title: manifest.title, run: runWasm })
  },
}
export default plugin
