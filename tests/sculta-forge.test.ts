import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer, request } from 'node:http'
import { forgeSculta, scultaMiddleware } from '../tools/sculta-forge.mjs'

test('offline Sculta protocol, strict failures, cancellation and HTTP boundary', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-sculta-test-'))
  const bin = join(dir, 'sculta')
  const before = process.env.FORMA_SCULTA
  const stub = `#!${process.execPath}
const fs = require('fs');
if (process.argv.includes('--version')) { console.log('sculta 0.5.1'); process.exit(0) }
const args = process.argv.slice(2); let src=''; process.stdin.setEncoding('utf8'); process.stdin.on('data', s => src += s); process.stdin.on('end', () => {
  if (!args.includes('--strict') || !args.includes('--no-fs')) process.exit(9);
  if (src.includes('hang')) return setTimeout(() => {}, 30000);
  if (src.includes('invalid')) { console.error('invalid source'); process.exit(3) }
  if (src.includes('jsonerror')) { console.log(JSON.stringify({ok:false,error:'line 2: expected part',details:{part:'body'}})); console.error('native detail'); process.exit(1) }
  if (src.includes('hugeerror')) { console.log(JSON.stringify({ok:false,error:'x'.repeat(12000)})); process.exit(3) }
  if (args[0] === 'lint') {
    if (src.includes('lintexit')) { console.log(JSON.stringify({error:'contact calculation failed',details:{part:'lid'}})); process.exit(3) }
    const bad=src.includes('dirty') || src.includes('inconsistent');
    return console.log(JSON.stringify({boolean_approximate:src.includes('lintapprox'),clean:!src.includes('dirty'),contacts:bad ? [{a:'base',b:'lid',kind:'Intersecting',min_distance:0}] : [{a:'base',b:'lid',kind:'FlushContact',min_distance:0}],findings:bad ? [{code:'PART_INTERSECTION',part:'base<->lid',severity:'warn',message:'interpenetrate'}] : [{code:'GRAZING_GAP',part:'base<->lid',severity:'info',message:'intended reveal'}],warnings:[]}));
  }
  if (args[0] === 'render') {
    if (!args.includes('quad') || !args.includes('896')) process.exit(10);
    if (src.includes('badpng')) return fs.writeFileSync('quad.png', Buffer.from([137,80,78,71,13,10,26,10]));
    if (src.includes('tiny')) return fs.writeFileSync('quad.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    return fs.copyFileSync(${JSON.stringify(resolve('public/plugins/forge-sculta/espresso-pot.quad.png'))}, 'quad.png');
  }
  const obj={asset:{generator:'sculta-core 0.5.1',extras:{sculta_version:'0.5.1',sculta_unit:'m'}},nodes:[{name:'base',mesh:0,extras:{sculta:{watertight:!src.includes('badglb'),non_manifold_edges:0,tris:12}}}],buffers:[{byteLength:168,...(src.includes('uri') ? {uri:'file:///etc/passwd'} : {})}],bufferViews:[{buffer:0,byteOffset:0,byteLength:96},{buffer:0,byteOffset:96,byteLength:72}],accessors:[{bufferView:0,componentType:5126,count:8,type:'VEC3'},{bufferView:1,componentType:5123,count:36,type:'SCALAR'}],meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}]};
  let j=Buffer.from(JSON.stringify(obj)); let len=Math.ceil(j.length/4)*4; let b=Buffer.alloc(20+len+8+168); b.fill(32,20,20+len); b.write('glTF',0); b.writeUInt32LE(2,4); b.writeUInt32LE(b.length,8); b.writeUInt32LE(len,12); b.write('JSON',16); j.copy(b,20); b.writeUInt32LE(168,20+len); b.write('BIN\0',24+len); const offset=28+len; const verts=[0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1]; verts.forEach((v,i)=>b.writeFloatLE(v,offset+i*4)); const indices=[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]; indices.forEach((v,i)=>b.writeUInt16LE(v,offset+96+i*2)); fs.writeFileSync('scene.glb',b);
  console.log(JSON.stringify({ok:true,boolean_approximate:src === 'approx',parts:{base:{watertight:!src.includes('open'),consistent_winding:true,non_manifold_edges:0,non_manifold_verts:0,boundary_edges:0,degenerate_faces:0,nan_verts:0,tris:12,volume:1,bbox_min:[0,0,0],bbox_max:[1,1,1]}}}));
});`
  await writeFile(bin, stub)
  await chmod(bin, 0o755)
  process.env.FORMA_SCULTA = bin
  const server = createServer((req, res) =>
    scultaMiddleware(req, res, () => {
      res.writeHead(404)
      res.end()
    }),
  )
  try {
    const result = await forgeSculta('base = box(1,1,1)')
    assert.deepEqual(result.parts, ['base'])
    assert.equal(result.triangles, 12)
    assert.equal(result.lint.clean, true)
    assert.ok(result.compileMs >= 0)
    assert.equal(Buffer.from(result.glb, 'base64').toString('ascii', 0, 4), 'glTF')
    for (const bad of ['invalid', 'open', 'approx', 'dirty', 'badglb', 'badpng', 'tiny', 'uri'])
      await assert.rejects(forgeSculta(bad))
    await assert.rejects(forgeSculta('jsonerror'), /line 2: expected part.*body.*native detail/)
    await assert.rejects(
      forgeSculta('lintexit'),
      /lint failed \(exit 3\).*contact calculation failed.*lid/,
    )
    await assert.rejects(
      forgeSculta('hugeerror'),
      (error: Error) => error.message.length < 4200 && error.message.includes('[truncated]'),
    )
    await assert.rejects(forgeSculta('open'), /base.*watertight.*false/)
    await assert.rejects(forgeSculta('approx'), /approximate boolean/)
    await assert.rejects(forgeSculta('lintapprox'), /lint rejected approximate boolean/)
    await assert.rejects(forgeSculta('dirty'), /PART_INTERSECTION.*base<->lid.*Intersecting/)
    await assert.rejects(forgeSculta('inconsistent'), /PART_INTERSECTION/)
    await assert.rejects(forgeSculta('x'.repeat(65537)))
    process.env.FORMA_SCULTA = join(dir, 'missing')
    await assert.rejects(forgeSculta('base'), /Install Sculta/)
    process.env.FORMA_SCULTA = bin
    await assert.rejects(forgeSculta('hang', { timeoutMs: 100 }), /timed out/)
    const controller = new AbortController()
    const hanging = forgeSculta('hang', { signal: controller.signal })
    await assert.rejects(forgeSculta('base'), /busy/)
    setTimeout(() => controller.abort(), 100)
    await assert.rejects(hanging, /Cancelled/)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const base = `http://127.0.0.1:${address.port}`
    const status = await fetch(`${base}/__forma/sculta`)
    assert.equal(status.status, 200)
    assert.deepEqual(Object.keys(await status.json()).sort(), ['next', 'status', 'version'])
    const crossSite = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: address.port,
          path: '/__forma/sculta',
          headers: { 'sec-fetch-site': 'cross-site' },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode)
        },
      )
      req.on('error', reject)
      req.end()
    })
    assert.equal(crossSite, 403)
    assert.equal(
      (
        await fetch(`${base}/__forma/sculta`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: base },
          body: JSON.stringify({ source: 'base' }),
        })
      ).status,
      200,
    )
    assert.equal(
      (
        await fetch(`${base}/__forma/sculta`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'http://evil.test' },
          body: '{}',
        })
      ).status,
      403,
    )
    assert.equal(
      (
        await fetch(`${base}/__forma/sculta`, {
          method: 'POST',
          headers: { 'content-type': 'text/plain', origin: base },
          body: '{}',
        })
      ).status,
      415,
    )
    const badHost = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: address.port,
          path: '/__forma/sculta',
          headers: { host: `evil.test:${address.port}` },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode)
        },
      )
      req.on('error', reject)
      req.end()
    })
    assert.equal(badHost, 403)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    if (before === undefined) delete process.env.FORMA_SCULTA
    else process.env.FORMA_SCULTA = before
    await rm(dir, { recursive: true, force: true })
  }
})
