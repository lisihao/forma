import { checkStack, parseStackSpec, stackMove, type StackSpec } from './stacks'

type Step = { id: string; dest: number }
type Result = {
  status: 'solved' | 'infeasible' | 'limit'
  steps: Step[]
  examined: number
  reason: string
}
type Node = {
  spec: StackSpec
  key: string
  depth: number
  estimate: number
  parent?: Node
  step?: Step
}

// Each outstanding item needs one placement. Each currently invalid stack needs
// a move from that stack; a placement from pending cannot also repair a stack.
function remaining(spec: StackSpec): number {
  const assessment = checkStack(spec)
  return assessment.pending.length + new Set(assessment.issues.map((issue) => issue.slot)).size
}
function key(spec: StackSpec): string {
  return JSON.stringify(spec.slots)
}

/** A bounded A* search. A result is certified only by replaying the public moves. */
export function solveStack(
  input: StackSpec,
  options: { maxStates?: number; maxDepth?: number } = {},
): Result {
  const maxStates = options.maxStates ?? 2000,
    maxDepth = options.maxDepth ?? 12
  if (
    !Number.isSafeInteger(maxStates) ||
    maxStates < 0 ||
    !Number.isSafeInteger(maxDepth) ||
    maxDepth < 0
  )
    throw Error('搜索预算必须是非负安全整数')
  const initial = parseStackSpec(input)
  const first: Node = { spec: initial, key: key(initial), depth: 0, estimate: remaining(initial) }
  const queue: Node[] = [first],
    best = new Map([[first.key, 0]])
  let examined = 0,
    cutoff = false
  while (queue.length) {
    // Favor deeper paths on ties; the first completed state still has minimum cost.
    let choice = 0
    for (let i = 1; i < queue.length; i++) {
      const a = queue[i],
        b = queue[choice]
      if (
        a.depth + a.estimate < b.depth + b.estimate ||
        (a.depth + a.estimate === b.depth + b.estimate && a.depth > b.depth)
      )
        choice = i
    }
    const node = queue.splice(choice, 1)[0]
    if (best.get(node.key) !== node.depth) continue
    if (node.depth + node.estimate > maxDepth) {
      cutoff = true
      continue
    }
    if (examined >= maxStates)
      return { status: 'limit', steps: [], examined, reason: '已达到搜索状态预算' }
    examined++
    const assessment = checkStack(node.spec)
    if (assessment.complete) {
      const steps: Step[] = []
      for (let cursor: Node = node; cursor.parent; cursor = cursor.parent) steps.push(cursor.step!)
      steps.reverse()
      let replay = initial
      for (const step of steps) replay = stackMove(replay, step.id, step.dest)
      if (!checkStack(replay).complete) throw Error('求解路径复核失败')
      return { status: 'solved', steps, examined, reason: '已复核最少移动路径' }
    }
    const movable = [
      ...assessment.pending,
      ...node.spec.slots.flatMap((slot) => (slot.length ? [slot[slot.length - 1]] : [])),
    ]
    for (const id of movable)
      for (let dest = -1; dest < node.spec.slots.length; dest++) {
        let next: StackSpec
        try {
          next = stackMove(node.spec, id, dest)
        } catch {
          continue
        }
        const nextKey = key(next),
          depth = node.depth + 1
        if ((best.get(nextKey) ?? Infinity) <= depth) continue
        const estimate = remaining(next)
        if (depth + estimate > maxDepth) {
          cutoff = true
          continue
        }
        best.set(nextKey, depth)
        queue.push({ spec: next, key: nextKey, depth, estimate, parent: node, step: { id, dest } })
      }
  }
  return cutoff
    ? { status: 'limit', steps: [], examined, reason: '已达到搜索深度预算' }
    : { status: 'infeasible', steps: [], examined, reason: '已穷尽可达状态' }
}
