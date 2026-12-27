import { createKinematic } from '../physics/kinematic'
import type { FormaPlugin } from './types'

export const builtinPhysics: FormaPlugin = {
  id: 'builtin-physics',
  apiVersion: 1,
  version: '0.1.0',
  title: '运动学物理',
  description: '内置确定性运动学物理提供者。',
  register(host) {
    host.physics.register({
      id: 'kinematic-ecs',
      title: '运动学（Micro-ECS）',
      tier: 'kinematic',
      create: createKinematic,
    })
  },
}
