/** An optional screen-only operator pilot. Operators get a fresh local page
 * and coordinate controls. This browser is marked as automation. */
import { chromium } from 'playwright-core'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { mkdir, writeFile, readFile, appendFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

const [group, dir] = process.argv.slice(2)
if (!/^[0-3]$/.test(group) || !dir) throw Error('node tools/field-observer.mjs <0..3> <new folder>')
const source = resolve('deliverables/Forma/Forma-Field.html')
const file = pathToFileURL(source)
file.search = 'study&automation&group=' + group
await mkdir(dir, { recursive: false })
const viewport = { width: 1440, height: 900 }
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const p = await browser.newPage({ viewport, deviceScaleFactor: 1, locale: 'zh-CN', offline: true })
await writeFile(
  join(dir, 'start.json'),
  JSON.stringify(
    {
      startUTC: new Date().toISOString(),
      browser: browser.version(),
      viewport,
      group,
      sha256: createHash('sha256')
        .update(await readFile(source))
        .digest('hex'),
    },
    null,
    2,
  ) + '\n',
  { flag: 'wx' },
)
let n = 0,
  download
const save = async () => {
  await p.waitForTimeout(180)
  const path = join(dir, 'frame-' + String(++n).padStart(3, '0') + '.jpg')
  await p.screenshot({ path, quality: 91 })
  console.log(path)
}
p.on('download', (d) => {
  if (!download)
    download = d.saveAs(join(dir, 'record.json')).then(() => console.log('saved record.json'))
})
p.on('pageerror', (e) => console.error('error:', e.message))
p.on('request', (r) => {
  if (r.url().startsWith('http')) console.error('Unexpected external URL')
})
try {
  await p.goto(file.href)
  await p.evaluate(() => document.fonts.ready)
  await save()
  const lines = createInterface({ input: process.stdin, terminal: false })
  for await (const line of lines) {
    const text = line.trim()
    await appendFile(
      join(dir, 'commands.jsonl'),
      JSON.stringify({ ts: new Date().toISOString(), command: text }) + '\n',
    )
    if (text === 'end') {
      lines.close()
      break
    }
    if (n > 160) throw Error('Maximum screenshot count exceeded')
    for (const command of text.split(';')) {
      const [op, ...rest] = command.trim().split(/\s+/)
      const [x, y, a, b] = rest.map(Number)
      if (op === 'click') await p.mouse.click(x, y)
      else if (op === 'drag') {
        await p.mouse.move(x, y)
        await p.mouse.down()
        await p.mouse.move(a, b, { steps: 12 })
        await p.mouse.up()
      } else if (op === 'scroll') {
        await p.mouse.move(x, y)
        await p.mouse.wheel(0, a)
      } else if (op === 'hover') await p.mouse.move(x, y)
      else if (op === 'esc') await p.keyboard.press('Escape')
      else if (op !== 'shot')
        console.log('click x y; drag x y x2 y2; scroll x y dy; hover x y; esc; shot; end')
      await p.waitForTimeout(70)
    }
    await save()
  }
  await download
} finally {
  await browser.close()
}
