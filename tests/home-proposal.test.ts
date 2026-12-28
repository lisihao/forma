import assert from 'node:assert/strict'
import test from 'node:test'
import sample from '../examples/habitat/co-built-home.world.json'
import { homeConfig } from '../plugins/world-co-built-home/config'
import { openHabitat } from '../src/composer/habitat-session'
import { readHabitat } from '../src/composer/habitat'
import {
  previewWindow,
  requestText,
  resolveReward,
  HomeVisit,
  emptyMemories,
} from '../src/habitat/home-runtime'
import { parseWorldIR } from '../src/world-ir/ir'
import { assembleAssets } from '../src/world-ir/compiler'
import { publicHub } from '../tools/world-compiler'

async function room() {
  const { ir, spec } = await assembleAssets(parseWorldIR(sample), publicHub)
  const { session } = openHabitat(spec)
  const config = homeConfig(spec)!
  const visit = new HomeVisit()
  const trip = visit.enter(config, config.cartridges[0].id)
  const entry = await resolveReward(trip.cartridge.reward, publicHub)
  const profile = visit.leave(trip, { outcome: 'won', score: 7 }, config, entry, emptyMemories())
  profile.sharedMemory = 'never-send-private-memories'
  return { ir, session, profile, prompt: requestText(profile.earned[0]) }
}
const settings = { baseUrl: 'http://127.0.0.1:5001/v1', model: 'local-alias', apiKey: 'fixture-only' }
const intent = {
  action: 'hang',
  asset: 'asset://forma/star-lantern@1',
  anchor: 'window_hook',
  when: 'home_console_night == 1',
  target: 'lampGlow',
}
const reply = (data: unknown) =>
  Response.json({
    model: 'fixture-served-name',
    usage: { prompt_tokens: 33, completion_tokens: 24 },
    choices: [{ message: { content: JSON.stringify(data) } }],
  })

test('offline accepts the exact instruction only for owned assets and never calls a model', async (t) => {
  const { ir, session, profile, prompt } = await room()
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw Error('unexpected call')
  })
  assert.equal(prompt, '把刚才捡到的星星挂到窗边，以后天黑就亮')
  for (const text of [
    '不要' + prompt,
    prompt + '再扔掉',
    prompt.replace('星星', '月光风铃'),
    '把星星挂到桌边',
  ]) {
    await assert.rejects(
      previewWindow(session, ir, profile, text, undefined, publicHub),
      /本地离线提案器/,
    )
    assert.equal(session.status, 'idle')
  }
  const { receipt } = await previewWindow(session, ir, profile, prompt, undefined, publicHub)
  assert.deepEqual(receipt, { source: '本地离线提案器', usage: { input: 0, output: 0 } })
  assert.equal(fetch.mock.callCount(), 0)
})

test('OpenAI-compatible transport fixture reports the served name and cannot substitute a different object or a second effect', async (t) => {
  const { ir, session, profile, prompt } = await room()
  const original = session.save()
  let answer: unknown = intent
  const fetch = t.mock.method(globalThis, 'fetch', (url: URL, options: RequestInit) => {
    assert.equal(url.href, settings.baseUrl + '/chat/completions')
    const body = JSON.parse(String(options.body))
    assert.equal(body.model, settings.model)
    assert.equal(body.messages[1].content, prompt)
    assert.ok(!JSON.stringify(body).includes(profile.sharedMemory))
    assert.ok(!JSON.stringify(body).includes(settings.apiKey))
    return Promise.resolve(reply(answer))
  })
  for (const negative of ['不要' + prompt, prompt.replace('就亮', '不亮'), '取消刚才的提案']) {
    await assert.rejects(previewWindow(session, ir, profile, negative, settings, publicHub), /反向操作/)
    assert.deepEqual(session.save(), original)
  }
  assert.equal(fetch.mock.callCount(), 0)
  for (const unsafe of [
    { ...intent, asset: 'asset://forma/moon-chime@1' },
    { ...intent, anchor: 'door' },
    { ...intent, action: 'remove' },
    { ...intent, extra: 'another-effect' },
  ]) {
    answer = unsafe
    await assert.rejects(previewWindow(session, ir, profile, prompt, settings, publicHub), /提案/)
    assert.deepEqual(session.save(), original)
    assert.equal(session.status, 'idle')
  }
  answer = intent
  const preview = await previewWindow(session, ir, profile, prompt, settings, publicHub)
  assert.equal(fetch.mock.callCount(), 5)
  assert.deepEqual(preview.receipt, {
    source: 'OpenAI 兼容模型',
    model: 'fixture-served-name',
    requested: settings.model,
    usage: { input: 33, output: 24 },
  })
  assert.deepEqual(session.save(), original)
  preview.accept()
  assert.equal(readHabitat(session.current).spec.widgets?.at(-1)?.asset, intent.asset)
  assert.doesNotMatch(
    JSON.stringify(session.save()),
    /fixture-served-name|local-alias|fixture-only|never-send-private-memories/,
  )
})

test('a cancelled model request cannot publish over a subsequent offline preview', async (t) => {
  const { ir, session, profile, prompt } = await room()
  let begin!: () => void, complete!: (value: Response) => void
  const started = new Promise<void>((resolve) => {
    begin = resolve
  })
  const response = new Promise<Response>((resolve) => {
    complete = resolve
  })
  t.mock.method(globalThis, 'fetch', () => {
    begin()
    return response
  })
  const old = previewWindow(session, ir, profile, prompt, settings, publicHub)
  await started
  session.cancel()
  const next = await previewWindow(session, ir, profile, prompt, undefined, publicHub)
  complete(reply(intent))
  await assert.rejects(old, { name: 'AbortError' })
  assert.equal(session.approval, next.approval)
  next.accept()
  assert.equal(session.revision, 1)
})
