import { PluginRegistry } from './registry'

// One instance for the application and its portable resource allowlist. Keeping
// composition in catalog.ts avoids evaluating entry modules while reading assets.
export const plugins = new PluginRegistry()
