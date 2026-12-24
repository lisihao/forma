import { compileExpression } from '../engine/expression'
import { units } from './program'
import { customUnits, type CharacterSpec, type Review } from './space-contract'
import type { Pose } from './footprint'
import type { Workspace } from './workspace'

export type DialogueResult = {
  characterId: string
  name: string
  line: string
  matchedRule: number | null
}

/**
 * Evaluate a character's conditional dialogue lines against live Workspace facts
 * using the single shared expression compiler. Absorbs `places` character dialogue
 * directly into the `spatial` / `SceneScript` backbone.
 */
export function evaluateCharacterDialogue(workspace: Workspace, characterId: string): DialogueResult {
  const spec = workspace.definition.characters?.find((c) => c.id === characterId)
  if (!spec) throw Error('人物不存在 · ' + characterId)
  const facts = workspace.kernel.facts(workspace.state)
  const allUnits = { ...units, ...customUnits(workspace.definition) }
  for (const [index, rule] of spec.lines.entries()) {
    const compiled = compileExpression(rule.when, allUnits)
    const matched = compiled.evaluate(facts)
    if (matched) {
      return { characterId: spec.id, name: spec.name, line: rule.say, matchedRule: index }
    }
  }
  return { characterId: spec.id, name: spec.name, line: spec.greeting, matchedRule: null }
}

/** Preview moving a character inside the room (optionally sitting on an object). */
export function previewCharacterMove(
  workspace: Workspace,
  characterId: string,
  pose: Pose,
  sittingOn?: string | null,
): Review {
  return workspace.preview({
    op: 'moveCharacter',
    characterId,
    pose,
    ...(sittingOn !== undefined ? { sittingOn } : {}),
  })
}

export function listCharacters(workspace: Workspace): Array<
  CharacterSpec & {
    livePose: Pose
    sittingOn: string | null
    currentLine: string
  }
> {
  const specs = workspace.definition.characters ?? []
  const live = workspace.state.characters ?? []
  return specs.map((spec) => {
    const state = live.find((c) => c.id === spec.id)
    const dialogue = evaluateCharacterDialogue(workspace, spec.id)
    return {
      ...spec,
      livePose: state?.pose ?? spec.pose,
      sittingOn: state?.sittingOn ?? null,
      currentLine: dialogue.line,
    }
  })
}
