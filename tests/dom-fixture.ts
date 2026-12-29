import { Window } from 'happy-dom'
import type { TestContext } from 'node:test'

/** Mount trusted test markup and restore only the browser globals the test requested. */
export function domFixture(
  t: TestContext,
  html: string,
  globals: ('document' | 'window' | 'Option')[] = [],
) {
  const window = new Window()
  const { document } = window
  document.body.innerHTML = html
  // happy-dom implements select.add() but does not expose the Option constructor.
  function Option(text = '', value = '') {
    const option = document.createElement('option')
    option.text = text
    option.value = value
    return option
  }
  const available = { window, document, Option }
  const previous = globals.map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  )
  t.after(async () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    await window.happyDOM.close()
  })
  for (const key of globals)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: available[key],
    })
  return document as unknown as Document
}
