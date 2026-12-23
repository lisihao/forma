/** Fixed-size direct renderer probe. No provider or product state is touched. */
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const rounds = Number(process.env.FORMA_MATCHED_ROUNDS ?? 3)
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 8)
  throw Error('FORMA_MATCHED_ROUNDS must be 1..8')
const input = `
import {createCpuInterior} from './src/spatial/interior-cpu'
import {createGpuInterior} from './src/spatial/interior-gpu'
import {calibrate,defaultOrbit,sampleLens} from './src/spatial/interior'
import {assemble} from './src/spatial/upholstery'
const room={w:5.6,d:3.4,route:[{x:1,z:0},{x:1,z:2},{x:4,z:2}],clearance:.9,obstacles:[]};
const item={name:'Sofa',description:'leather',color:'brown',material:'leather',width:2,depth:1,height:.8};
const original=assemble(item), piece={...original.pieces[0],x:0,y:.5,z:0,w:1,h:1,d:.5,form:0,r:0,puff:0,ground:false};
const model={...original,pieces:[piece]};
const spec={room,source:calibrate(room,sampleLens),sample:true,orbit:defaultOrbit(),actors:[{model,owner:3,pose:{x:2.8,z:1.2,yaw:0},alert:false},{model,owner:8,pose:{x:2.8,z:2.3,yaw:0},alert:false}],guides:true,warn:false,debug:false};
const canvas=document.querySelector('canvas'); let done,err,frames=0; const factory=location.search.includes('cpu')?createCpuInterior:createGpuInterior;
const renderer=factory(canvas,f=>{frames++; if(done){const fDone=done;done=undefined;fDone(f)}},e=>{err=e});
await renderer.start();renderer.setPhoto(new ImageData(new Uint8ClampedArray(4*4*4).fill(180),4,4));
let revision=0;
const draw=()=>new Promise((resolve,reject)=>{const id=++revision; const timer=setTimeout(()=>reject(Error(err||'timeout')),20000);done=f=>{clearTimeout(timer);if(f.revision!==id)reject(Error('unexpected revision'));else resolve(f)};renderer.show(spec,id,true)});
function pixels(){if(renderer.kind==='cpu')return [...canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data];const gl=canvas.getContext('webgl2'), p=new Uint8Array(canvas.width*canvas.height*4);gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,p);const row=canvas.width*4,o=new Uint8Array(p.length);for(let y=0;y<canvas.height;y++)o.set(p.subarray(y*row,(y+1)*row),(canvas.height-1-y)*row);return [...o]}
// Independent ray/AABB intersections for a small box well inside each silhouette.
function ray(c,x,y){const u=(x-c.u)/c.f,h=(c.v-y)/(c.f*c.aspect),s=Math.sin(c.tilt),co=Math.cos(c.tilt),sn=Math.sin(c.yaw||0),cs=Math.cos(c.yaw||0);return {o:[c.x,c.y,c.z],d:[cs*u-sn*(co+s*h),co*h-s,sn*u+cs*(co+s*h)]}}
function box(ray,center,half=[.43,.43,.18]){let lo=0,hi=Infinity;for(let i=0;i<3;i++){const a=(center[i]-half[i]-ray.o[i])/ray.d[i],b=(center[i]+half[i]-ray.o[i])/ray.d[i];lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b))}return hi>=lo?lo:Infinity}
window.run=async()=>{const out=[];for(let step=0;step<6;step++){spec.orbit.angle=-.34+step*.025;spec.actors[0].pose.x=2.8+step*.035;const start=performance.now(),f=await draw(),wall=performance.now()-start;const depth=renderer.readDepth(),samples=[];for(let y=8;y<f.height;y+=12)for(let x=8;x<f.width;x+=12){const q={x:(x+.5)/f.width,y:(y+.5)/f.height},r=ray(f.camera,q.x,q.y),a=box(r,[spec.actors[0].pose.x,.5,1.2]),b=box(r,[2.8,.5,2.3]),frontOuter=box(r,[spec.actors[0].pose.x,.5,1.2],[.5,.5,.25]),backOuter=box(r,[2.8,.5,2.3],[.5,.5,.25]),expected=Number.isFinite(a)?3:(!Number.isFinite(frontOuter)&&Number.isFinite(b)?8:0),expectedDepth=expected===3?frontOuter:expected===8?backOuter:null,occluded=expected===3&&Number.isFinite(b),hit=renderer.hit(q);samples.push({x,y,expected,expectedDepth,occluded,hit:hit||null,depth:depth.depth[y*f.width+x]})}out.push({frame:f,wall,samples,pixels:pixels()})}await new Promise(r=>setTimeout(r,500));const before=frames;await new Promise(r=>setTimeout(r,500));const idle={frames:frames-before,reported:renderer.idle};renderer.stop();return {out,idle,error:err||null}};window.ready=true;
`
const js = (
  await build({
    stdin: { resolveDir: process.cwd(), sourcefile: 'matched-probe.ts', loader: 'ts', contents: input },
    bundle: true,
    format: 'esm',
    write: false,
  })
).outputFiles[0].contents
const worker = (
  await build({
    entryPoints: ['src/spatial/interior-worker.ts'],
    bundle: true,
    format: 'esm',
    write: false,
  })
).outputFiles[0].contents
const wasm = await readFile('public/forma.wasm')
const hash = (x) => createHash('sha256').update(x).digest('hex')
const server = createServer((req, res) => {
  if (req.url.startsWith('/probe.js')) {
    res.setHeader('content-type', 'text/javascript')
    res.end(js)
  } else if (req.url.startsWith('/worker.js')) {
    res.setHeader('content-type', 'text/javascript')
    res.end(worker)
  } else if (req.url === '/forma.wasm') {
    res.setHeader('content-type', 'application/wasm')
    res.end(wasm)
  } else {
    res.setHeader('content-type', 'text/html')
    res.end(
      '<style>*{margin:0}canvas{width:480px;height:320px}</style><canvas></canvas><script>window.__formaWorkers={interior:"/worker.js"}</script><script type="module" src="/probe.js"></script>',
    )
  }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const output = []
let browser
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-domain-reliability',
    ],
  })
  const system = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
  for (let round = 1; round <= rounds; round++)
    for (const mode of round % 2 ? ['cpu', 'gpu'] : ['gpu', 'cpu']) {
      console.log(`round ${round} ${mode}`)
      const context = await browser.newContext({
        viewport: { width: 480, height: 320 },
        deviceScaleFactor: 1,
      })
      await context.addInitScript(() =>
        Object.defineProperty(navigator, 'hardwareConcurrency', { value: 4 }),
      )
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      try {
        await page.goto(`http://127.0.0.1:${port}/?${mode}`)
        await page.waitForFunction('window.ready', null, { timeout: 30000 })
        const result = await page.evaluate('window.run()')
        assert.deepEqual(errors, [])
        assert.equal(result.error, null)
        for (const f of result.out) assert.deepEqual([f.frame.width, f.frame.height], [480, 320])
        output.push({ round, mode, ...result })
      } finally {
        await context.close()
      }
    }
  const checks = []
  for (let round = 1; round <= rounds; round++) {
    const cpu = output.find((x) => x.round === round && x.mode === 'cpu'),
      gpu = output.find((x) => x.round === round && x.mode === 'gpu')
    for (let step = 0; step < 6; step++) {
      const a = cpu.out[step],
        b = gpu.out[step]
      let n = 0,
        ownerMismatch = 0,
        independentHits = 0,
        independentFar = 0,
        independentOccluded = 0,
        independentMiss = 0,
        independentDepthMismatch = 0,
        depthSelfMismatch = 0,
        pieceMismatch = 0,
        revisionMismatch = 0,
        maxDepthDelta = 0,
        depthOver003 = 0,
        rgbAbs = 0
      for (let i = 0; i < a.samples.length; i++) {
        const x = a.samples[i],
          y = b.samples[i]
        if (x.hit?.owner !== y.hit?.owner) ownerMismatch++
        if (x.hit?.piece !== y.hit?.piece) pieceMismatch++
        if (
          (x.hit && (x.hit.frameId !== a.frame.id || x.hit.revision !== a.frame.revision)) ||
          (y.hit && (y.hit.frameId !== b.frame.id || y.hit.revision !== b.frame.revision))
        )
          revisionMismatch++
        if (x.expected) {
          independentHits++
          if (x.expected === 8) independentFar++
          if (x.occluded) independentOccluded++
          if (x.hit?.owner !== x.expected || y.hit?.owner !== x.expected) independentMiss++
          if (
            !x.hit ||
            !y.hit ||
            Math.abs(x.hit.depth - x.expectedDepth) > 0.02 ||
            Math.abs(y.hit.depth - x.expectedDepth) > 0.02
          )
            independentDepthMismatch++
        }
        if (
          (x.hit && Math.abs(x.hit.depth - x.depth) > 0.002) ||
          (y.hit && Math.abs(y.hit.depth - y.depth) > 0.002)
        )
          depthSelfMismatch++
        if (x.hit && y.hit && x.hit.owner === y.hit.owner) {
          const d = Math.abs(x.hit.depth - y.hit.depth)
          maxDepthDelta = Math.max(maxDepthDelta, d)
          if (d > 0.03) depthOver003++
        }
        n++
      }
      for (let i = 0; i < a.pixels.length; i++)
        if (i % 4 !== 3) rgbAbs += Math.abs(a.pixels[i] - b.pixels[i])
      checks.push({
        round,
        step,
        samples: n,
        ownerMismatch,
        pieceMismatch,
        revisionMismatch,
        independentHits,
        independentFar,
        independentOccluded,
        independentMiss,
        independentDepthMismatch,
        depthSelfMismatch,
        maxDepthDelta,
        depthOver003,
        meanRgbAbs: rgbAbs / (a.pixels.length * 0.75),
      })
    }
  }
  const stats = (mode) => {
    const s = output
      .filter((x) => x.mode === mode)
      .flatMap((x) => x.out.map((y) => y.frame.ms))
      .sort((a, b) => a - b)
    return {
      samples: s.length,
      median: s[Math.floor((s.length - 1) * 0.5)],
      p95: s[Math.ceil(s.length * 0.95) - 1],
      all: s,
    }
  }
  const metadata = {
    createdAt: new Date().toISOString(),
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    dirty: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }).trim(),
    browser: browser.version(),
    gpu: system.gpu,
    wasmSha256: hash(wasm),
    probeBundleSha256: hash(js),
    workerBundleSha256: hash(worker),
    rounds,
    dimensions: [480, 320],
    workers: 3,
    energy: 'not measured; process counters and whole-system energy unavailable in this probe',
  }
  await mkdir('.local/closure/matched', { recursive: true })
  await writeFile(
    '.local/closure/matched/render.json',
    JSON.stringify({
      metadata,
      stats: { cpu: stats('cpu'), gpu: stats('gpu') },
      checks,
      results: output,
    }) + '\n',
  )
  assert.ok(
    checks.every(
      (c) =>
        c.ownerMismatch === 0 &&
        c.pieceMismatch === 0 &&
        c.revisionMismatch === 0 &&
        c.independentMiss === 0 &&
        c.independentDepthMismatch === 0 &&
        c.depthSelfMismatch === 0 &&
        c.depthOver003 === 0 &&
        c.independentHits > 0 &&
        c.independentFar > 0 &&
        c.independentOccluded > 0,
    ),
    'fixed-scene correctness check failed',
  )
  assert.ok(
    output.every((x) => x.idle.reported && x.idle.frames === 0),
    'unexpected idle redraw',
  )
  console.log(
    JSON.stringify(
      {
        metadata,
        stats: { cpu: stats('cpu'), gpu: stats('gpu') },
        checks,
        idle: output.map(({ round, mode, idle }) => ({ round, mode, idle })),
      },
      null,
      2,
    ),
  )
} finally {
  await browser?.close()
  await new Promise((r) => server.close(r))
}
