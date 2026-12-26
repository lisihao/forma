import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { chromeWebGLArgs } from './chrome-webgl'

// Opt-in: requires local Chrome and a working WebGL2 implementation.
test(
  'GPU frame picking, occlusion, camera modes and lifecycle',
  { skip: !process.env.FORMA_GPU_TEST, timeout: 60000 },
  async () => {
    const bundle = await build({
      stdin: {
        resolveDir: process.cwd(),
        sourcefile: 'a5-gpu-probe.ts',
        loader: 'ts',
        contents: `
import {createGpuInterior} from './src/spatial/interior-gpu'
import {calibrate,defaultOrbit,sampleLens,project} from './src/spatial/interior'
import {assemble} from './src/spatial/upholstery'
const room={w:5.6,d:3.4,route:[{x:1,z:0},{x:1,z:2},{x:4,z:2}],clearance:.9,obstacles:[]};
const item={name:'Sofa',description:'leather',color:'brown',material:'leather',width:2,depth:1,height:.8};
const original=assemble(item); const piece={...original.pieces[0],x:0,y:.5,z:0,w:1,h:1,d:.5,form:0,r:.03,puff:0,ground:false};
const model={...original,pieces:[{...piece,x:8},piece]};
const spec={room,source:calibrate(room,sampleLens),sample:true,orbit:defaultOrbit(),actors:[{model,owner:3,pose:{x:2.8,z:1.2,yaw:0},alert:false},{model,owner:8,pose:{x:2.8,z:2.3,yaw:0},alert:false}],guides:true,warn:false,debug:false};
const canvas=document.querySelector('canvas');let finish;let error;const renderer=createGpuInterior(canvas,f=>finish(f),e=>{error=e});await renderer.start();renderer.setPhoto(new ImageData(new Uint8ClampedArray(4*4*4).fill(180),4,4));let revision=0;
const draw=(motion=false)=>new Promise((resolve,reject)=>{finish=resolve;renderer.show(spec,++revision,motion);setTimeout(()=>reject(new Error(error||'frame timeout')),5000)});
window.run=async()=>{const first=await draw();let p=project(first.camera,{x:2.8,y:.5,z:1.2});const near=renderer.hit(p);const depth=renderer.readDepth();const x=Math.floor(p.x*depth.width),y=Math.floor(p.y*depth.height);const sample=depth.depth[y*depth.width+x];const gl=canvas.getContext("webgl2"),cornerData=new Uint8Array(4),corners=[];gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);for(const [cx,cy] of [[0,0],[canvas.width-1,0],[0,canvas.height-1],[canvas.width-1,canvas.height-1]]){gl.readPixels(cx,cy,1,1,gl.RGBA,gl.UNSIGNED_BYTE,cornerData);corners.push([...cornerData])}const motionFrame=await draw(true),motionHit=renderer.hit(p);spec.actors.reverse();const second=await draw();const reordered=renderer.hit(p);spec.actors=spec.actors.filter(a=>a.owner===8);const third=await draw();const far=renderer.hit(p);spec.orbit.mode='plan';const plan=await draw();const pp=project(plan.camera,{x:2.8,y:.5,z:2.3});const top=renderer.hit(pp);spec.orbit.mode='inspect';const inspect=await draw();const ip=project(inspect.camera,{x:0,y:.5,z:0});const detail=renderer.hit(ip);spec.orbit.mode='plan';model.pieces=Array.from({length:220},(_,i)=>({...piece,x:(i%20)*.05-.5,z:Math.floor(i/20)*.05-.25,w:.045,h:.08,d:.045,y:.04}));const stress=await draw();canvas.style.width='400px';canvas.style.height='300px';const resized=await draw();renderer.stop();return {first,second,third,near,reordered,far,sample,top,detail,stress,resized,motionFrame,motionHit,corners,stopped:renderer.latest===undefined,error}};
window.ready=true;
`,
      },
      bundle: true,
      format: 'esm',
      write: false,
    })
    const js = bundle.outputFiles[0].text
    const server = http.createServer((req, res) => {
      res.setHeader('content-type', req.url === '/probe.js' ? 'text/javascript' : 'text/html')
      res.end(
        req.url === '/probe.js'
          ? js
          : '<style>*{margin:0}canvas{width:800px;height:450px}</style><canvas></canvas><script type="module" src="/probe.js"></script>',
      )
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    assert(addr && typeof addr !== 'string')
    let browser
    try {
      browser = await chromium.launch({
        executablePath:
          process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        headless: true,
        args: chromeWebGLArgs,
      })
      const page = await browser.newPage()
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(`http://127.0.0.1:${addr.port}`)
      await page.waitForFunction('window.ready', null, { timeout: 15000 })
      const r = (await page.evaluate('window.run()')) as {
        first: { id: number; revision: number }
        second: { id: number; revision: number }
        third: { id: number; revision: number }
        near: { frameId: number; revision: number; owner: number; piece: number; depth: number }
        reordered: { owner: number; piece: number; depth: number }
        far: { owner: number; depth: number }
        sample: number
        top: { owner: number; piece: number }
        detail: { owner: number; piece: number }
        stress: { parts: number }
        resized: { width: number; height: number }
        motionFrame: { width: number; height: number; motion: boolean }
        motionHit: { owner: number; piece: number }
        corners: number[][]
        stopped: boolean
        error?: string
      }
      assert.deepEqual(errors, [])
      assert.equal(r.error, undefined)
      assert.equal(r.near.owner, 3)
      assert.equal(r.near.piece, 1)
      assert.equal(r.near.frameId, r.first.id)
      assert.equal(r.near.revision, r.first.revision)
      assert.equal(r.reordered.owner, 3)
      assert.equal(r.reordered.piece, 1)
      assert.equal(r.far.owner, 8)
      assert(r.far.depth > r.near.depth + 0.5)
      assert(Math.abs(r.sample - r.near.depth) < 0.002)
      assert.equal(r.top.owner, 8)
      assert.equal(r.top.piece, 1)
      assert.equal(r.detail.owner, 8)
      assert.equal(r.detail.piece, 1)
      assert(r.second.id > r.first.id && r.third.id > r.second.id)
      assert.equal(r.stress.parts, 220)
      assert.equal(r.motionFrame.width, 800)
      assert.equal(r.motionFrame.height, 450)
      assert.equal(r.motionFrame.motion, true)
      assert.equal(r.motionHit.owner, 3)
      assert.equal(r.motionHit.piece, 1)
      assert(r.corners.every((p) => p[0] > 20 && p[1] > 20 && p[2] > 20 && p[3] === 255))
      assert.equal(r.resized.width, 600)
      assert.equal(r.resized.height, 450)
      assert.equal(r.stopped, true)
    } finally {
      await browser?.close()
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())))
    }
  },
)
