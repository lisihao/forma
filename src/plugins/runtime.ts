import { PluginRegistry } from './registry'
import type { ComputeExtension, FormaPlugin, PluginHost } from './types'
import type { ComputeRequest } from '../world-capabilities/contract'

// API v1 registries (including the standalone plugin CLI) have a fixed set of
// lifecycle slots. Use one reserved affordance namespace for compute providers.
// Room registries only install their own world's affordances. Providers never
// get the scene, nor do we keep a second map that can outlive a disabled slot.
const namespace = 'capability-compute'
export function computeRegistration(host: PluginHost): NonNullable<PluginHost['compute']> {
  if (host.compute) return host.compute
  return {
    register(extension) {
      const { id, title, run } = extension
      if (typeof run !== 'function') throw Error('Missing compute.run')
      const provider = Object.freeze({ id, title, run })
      return host.affordances.register({ id, title, world: namespace, install: () => provider })
    },
  }
}

function provider(slot: ReturnType<PluginRegistry['affordances']['get']>) {
  if (slot?.world !== namespace) return
  return (slot.install as () => ComputeExtension)()
}

export class PluginRuntime extends PluginRegistry {
  override install(plugin: FormaPlugin, options?: { builtin?: boolean }) {
    return super.install(
      {
        ...plugin,
        register(host) {
          return plugin.register({ ...host, compute: computeRegistration(host) })
        },
      },
      options,
    )
  }
  readonly compute = {
    get: (id: string) => provider(this.affordances.get(id)),
    list: () => this.affordances.list().flatMap((slot) => provider(slot) ?? []),
    run: async (id: string, request: ComputeRequest, signal?: AbortSignal) => {
      const result = await this.affordances.run(id, async (slot, lifetime) => {
        const extension = provider(slot)
        if (!extension) throw Error('Unavailable compute extension: ' + id)
        try {
          return await extension.run(request, signal ? AbortSignal.any([signal, lifetime]) : lifetime)
        } catch (error) {
          // Superseding a local edit is not an S0 plugin failure.
          if (!signal?.aborted) throw error
        }
      })
      signal?.throwIfAborted()
      if (!result) throw Error('Missing compute result')
      return result
    },
  }
}

// One instance for the application and its portable resource allowlist.
export const plugins = new PluginRuntime()
