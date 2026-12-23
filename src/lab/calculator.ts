import {
  admit,
  createReview,
  type Evaluation,
  type Problem,
  type Values,
  type Preview,
} from '../modeling'

/** A drag previews as many inputs as necessary but creates one undo step.
 * Restoring an old input has to pass the currently installed model. */
export function calculator(problem: Problem, candidate: unknown, initial: Values) {
  let model = admit(problem, candidate)
  let last = model.run(initial)
  let draft: Preview<Values, Evaluation> | undefined
  const review = createReview<Values, number, Values, Evaluation>({
    historyMode: 'inputs',
    initial,
    dependencies: 0,
    decide: (_, __, next) => ({ kind: 'ready', next, report: model.run(next) }),
    assert: (next, _, __, report) => {
      if (!problem.verify(next, report.output).ok) throw Error('复核未通过')
    },
  })
  function commit() {
    if (!draft) return
    const current = draft
    draft = undefined
    review.adopt(current)
    last = current.report
  }
  function history(direction: 'undo' | 'redo') {
    const target = review.peek(direction)
    if (!target) return
    const result = model.run(target)
    review[direction]()
    draft = undefined
    last = result
  }
  return {
    get model() {
      return model
    },
    get result() {
      return draft?.report ?? last
    },
    get state() {
      return draft?.report.input ?? review.world
    },
    get canUndo() {
      return review.canUndo
    },
    get canRedo() {
      return review.canRedo
    },
    apply(input: Values, preview = false) {
      draft = undefined
      draft = review.preview(input)
      if (!preview) commit()
    },
    commit,
    cancel() {
      draft = undefined
      review.dismiss()
    },
    undo: () => history('undo'),
    redo: () => history('redo'),
    install(card: unknown) {
      const accepted = admit(problem, card)
      const result = accepted.run(review.world)
      model = accepted
      last = result
      draft = undefined
      review.replaceDependencies(review.dependencies + 1)
      return model.audit
    },
  }
}
