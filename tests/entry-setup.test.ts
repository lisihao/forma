import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseHTML } from 'linkedom'
import { setupEntry } from '../src/entry/setup'
import { entrySetup } from '../plugins/entry'
import { copySetup } from '../plugins/forge-sculta/setup'
import { forgeModels, validSettings } from '../plugins/forge-sculta/proposal'

test('the homepage uses only its assembled setup contribution and can omit it', () => {
  const { document } = parseHTML(
    '<button id="agent-setup"></button><textarea id="setup-prompt"></textarea>',
  )
  const root = document as unknown as Document
  const button = root.querySelector('button')!
  assert.equal(entrySetup, copySetup)
  setupEntry(root, null)
  assert.ok(button.hidden && root.querySelector('textarea')!.hidden)
  setupEntry(root, (target, fallback) => {
    target.textContent = fallback.id
  })
  assert.equal(button.hidden, false)
  assert.equal(button.textContent, 'setup-prompt')
  setupEntry(root)
  assert.equal(typeof button.onclick, 'function')
})

test('Forge discovers S0 transports by capability and honors their declared fields', () => {
  const base = { title: '模型', plan() {} }
  const providers = forgeModels([
    { ...base, id: 'offline', mode: 'offline' },
    { ...base, id: 'local-planner', mode: 'device' },
    {
      ...base,
      id: 'studio',
      mode: 'remote',
      settings: [
        { key: 'baseUrl', title: 'API' },
        { key: 'model', title: '模型' },
      ],
    },
  ])
  assert.deepEqual(
    providers.map((p) => p.id),
    ['studio', 'local-planner'],
  )
  const config = { baseUrl: 'http://localhost/v1', model: 'test' }
  assert.ok(validSettings(providers[0], config))
  assert.ok(!validSettings(providers[1], config))
})
