// Controlled HTTP model fixture, never imported by a plugin or the player.
// Real Apple recordings are separate. No response depends on natural language.
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'

export const modelName = '回环测试模型'
export const prompt = '造一盏带石座和黄铜灯顶的航标灯，超支时亮琥珀光、倾斜并让管家提醒我，点击可抬起。'
export const warning = '航标灯亮了。可以先把相机移出本月预算。'
export function lamp(variant = 0) {
  const parts = [
    ['foot', 'granite', 'natural', 'revolve([(0,0),(36,0),(40,3),(40,9),(37,12),(0,12)],segs=48)'],
    ['ring', 'brushed_steel', 'brass', 'cyl(36,4,z0=12,segs=48)'],
    ['base', 'oak', 'ebony', 'revolve([(0,16),(33,16),(33,20),(30,23),(26,24),(0,24)],segs=48)'],
    ['shaft', 'porcelain', 'ivory', 'revolve([(0,24),(25,24),(22,47),(0,47)],segs=48)'],
    ['stripe', 'brushed_steel', 'copper', 'revolve([(0,47),(22,47),(20,62),(0,62)],segs=48)'],
    ['neck', 'porcelain', 'ivory', 'revolve([(0,62),(20,62),(17,85),(0,85)],segs=48)'],
    ['walk', 'brushed_steel', 'brass', 'revolve([(0,85),(18,85),(27,91),(27,94),(0,94)],segs=48)'],
    ['rim', 'oak', 'ebony', 'cyl(26,3,z0=94,segs=48)'],
    ['lens', 'porcelain', 'ivory', 'cyl(16,30,z0=97,segs=12)'],
    ...[
      [21, 0],
      [0, 21],
      [-21, 0],
      [0, -21],
    ].map(([x, y], i) => [
      'pillar_' + i,
      'brushed_steel',
      'brass',
      `cyl(1.5,30,segs=12,at=(${x},${y},112))`,
    ]),
    [
      'roof',
      'brushed_steel',
      variant ? 'copper' : 'brass',
      `revolve([(0,127),(28,127),(28,130),(${variant ? 15 : 8},144),(0,144)],segs=12)`,
    ],
    ['crown', 'oak', 'ebony', 'cyl(7,4,z0=144,segs=24)'],
    [
      'finial',
      'brushed_steel',
      'brass',
      'revolve([(0,148),(4,148),(6,151),(6,154),(3,157),(1,161),(0,161)],segs=24)',
    ],
  ]
  return {
    title: variant ? '红铜航标灯' : '黄铜航标灯',
    source: ['units("mm")', ...parts.map(([part, , , line]) => part + ' = ' + line)].join('\n'),
    materials: parts.map(([part, matter, tint]) => ({ part, matter, tint, emitter: part === 'lens' })),
    rule: {
      metric: 'over',
      op: '>',
      threshold: 0,
      when: 'over > 0',
      actions: ['glow', 'tilt'],
      color: 'amber',
      message: warning,
    },
    click: 'lift',
  }
}

export async function loopbackModel() {
  const requests = []
  const queue = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const request = JSON.parse(body)
    const next = queue.shift()
    requests.push({
      body: request,
      url: req.url,
      authenticated: req.headers.authorization === 'Bearer fixture-only',
    })
    if (!next) {
      res.writeHead(409)
      res.end()
      return
    }
    if (next === 'hold') return
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(next) } }],
        usage: { prompt_tokens: 413, completion_tokens: 586 },
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
    requests,
    queue(...drafts) {
      assert.equal(queue.length, 0)
      queue.push(...drafts)
    },
    close() {
      server.closeAllConnections()
      return new Promise((done) => server.close(done))
    },
  }
}
