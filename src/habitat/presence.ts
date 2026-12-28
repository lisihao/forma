import type { Manipulation } from './hands-on'
import type { ActorCue, ActorPerformance } from '../plugins/types'
import type * as THREE from 'three'
import { riskLabel, type ProjectRow } from '../composer/project-board'

export function riskCue(origin: string, project?: ProjectRow): ActorCue | null {
  const task = project?.atRisk[0]
  if (!project || !task?.risk) return null
  return {
    id: origin + ':' + project.id + ':' + task.id,
    targetId: project.id,
    intent: 'point',
    mood: 'concerned',
    line: project.title + '的「' + task.name + '」' + riskLabel[task.risk] + '了。',
    durationMs: 4300,
  }
}

/** A single owner for transient performances. No timers or deferred callbacks. */
export function presence(
  now: () => number,
  target: (id: string, part?: string) => THREE.Vector3 | undefined,
  perform: (cue: ActorPerformance | null) => void,
  request: () => void,
) {
  let active: ActorPerformance | undefined
  // undefined means run to the deadline, null means finish with the object.
  let next: ActorCue | null | undefined
  function start(cue: ActorCue, time: number, hand?: Manipulation) {
    const duration = Number.isFinite(cue.durationMs)
      ? Math.max(1, Math.min(15000, cue.durationMs!))
      : 3000
    const performance: ActorPerformance = { ...cue, durationMs: duration, startedAt: time }
    if (hand) {
      performance.grip = () => (active === performance ? hand.grip() : undefined)
      performance.target = () => (active === performance ? hand.target() : undefined)
    } else if (cue.targetId)
      performance.target = () =>
        active === performance ? target(cue.targetId!, cue.partName) : undefined
    active = performance
    perform(performance)
  }
  function clear() {
    const had = !!active
    active = undefined
    next = undefined
    if (had) perform(null)
  }
  return {
    manipulate(hand: Manipulation) {
      next = null
      start(
        {
          id: 'grip:' + hand.targetId,
          intent: 'manipulate',
          targetId: hand.targetId,
          partName: hand.part,
          mood: 'focused',
        },
        now(),
        hand,
      )
      request()
    },
    manipulating: () => !!active?.grip,
    grip: () => active?.grip?.(),
    cue(cue: ActorCue | null, afterMotion?: ActorCue | null) {
      if (!cue) {
        clear()
        request()
        return
      }
      if (active?.grip) {
        // A warning after a pour or the warm-oven acknowledgement waits
        // until the hand is back. It cannot steal the arm in mid-action.
        next = afterMotion === undefined ? cue : afterMotion
        return
      }
      if (active?.id === cue.id) return
      next = afterMotion
      start(cue, now())
      request()
    },
    step(time: number, moving: boolean) {
      if (!active) return
      if (!active.grip && time >= active.startedAt + active.durationMs! / 1000) {
        clear()
      } else if (next !== undefined && !moving) {
        const follow = next
        next = undefined
        if (follow) start(follow, time)
        else clear()
      }
    },
    clear,
    restore() {
      if (active) perform(active)
    },
    active: () => !!active,
    line: () => active?.line,
    diagnostics() {
      const p = active?.target?.()
      const grip = active?.grip?.()
      return active
        ? {
            id: active.id,
            intent: active.intent,
            mood: active.mood,
            line: active.line,
            targetId: active.targetId,
            partName: active.partName,
            startedAt: active.startedAt,
            durationMs: active.durationMs,
            target: p?.toArray() ?? null,
            waiting: next !== undefined,
            ...(grip
              ? {
                  grip: {
                    phase: grip.phase,
                    weight: grip.weight,
                    closure: grip.closure,
                    anchorId: grip.anchorId,
                    position: grip.position.toArray(),
                    rotation: grip.rotation.toArray(),
                    objectCenter: grip.objectCenter.toArray(),
                  },
                }
              : {}),
          }
        : null
    },
  }
}
