/** Bake the original TS character, not a downloaded character card.
 * Run from the repository root with node plugins/actor-turntable/generate.mjs. */
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
      import * as THREE from 'three'
      import {dress} from './plugins/actor-anime-code'
      const width=352,height=832,columns=8,rows=4,cw=640,ch=560,pw=704,ph=608
      const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true})
      renderer.setSize(width,height)
      const scene=new THREE.Scene(),root=new THREE.Group()
      scene.add(root)
      const body=dress(root,{preset:'amber',hair:'#563e62'})
      const half=.9*width/height
      const camera=new THREE.OrthographicCamera(-half,half,.9,-.9,.01,10)
      const atlas=document.createElement('canvas')
      atlas.width=columns*width
      // Eight broad gesture cells leave room for the outstretched hand, even
      // in profile. Keep the complete card below the mobile decoder budget.
      const detailY=3*height+ph*2
      atlas.height=detailY+ch*4
      const ctx=atlas.getContext('2d')
      const frames=[]
      for(let i=0;i<columns*rows;i++){
        const column=i%columns,row=Math.floor(i/columns)
        const pointing=row===3
        const w=pointing?pw:width,h=pointing?ph:height
        const x=pointing?(column%4)*pw:column*width
        const y=pointing?height*3+Math.floor(column/4)*ph:row*height
        if(pointing && column===0) {
          renderer.setSize(w,h)
          camera.right=.9*w/h
          camera.left=-camera.right
          camera.updateProjectionMatrix()
        }
        const angle=i<16?i*22.5:column*45
        const rad=angle*Math.PI/180
        camera.position.set(3*Math.sin(rad),.876,3*Math.cos(rad))
        camera.lookAt(0,.876,0)
        const expression=i<16?'neutral':pointing?'concerned':'happy'
        const pose=i<16?'idle':pointing?'point':'react'
        body.perform(null)
        if(i>=16) {
          body.perform({id:'bake',startedAt:0,intent:pose,durationMs:3100,mood:expression,
            target:()=>pointing?new THREE.Vector3(1.24,.85,1.23):new THREE.Vector3(.22,1.46,1.24)})
          for(let j=0;j<=58;j++) body.pose(j/60)
        }
        renderer.render(scene,camera)
        ctx.drawImage(renderer.domElement,x,y)
        frames.push({angle,expression,pose,rect:{
          x:x/atlas.width,y:y/atlas.height,width:w/atlas.width,height:h/atlas.height}})
      }
      // Separate close-up cells avoid magnifying a tiny face from a full-body tile.
      renderer.setSize(cw,ch)
      const span=.245*cw/ch
      const portrait=new THREE.OrthographicCamera(-span,span,.245,-.245,.01,10)
      body.perform(null)
      for(let i=0;i<16;i++){
        const rad=frames[i].angle*Math.PI/180
        portrait.position.set(3*Math.sin(rad),1.546,3*Math.cos(rad))
        portrait.lookAt(0,1.546,0)
        renderer.render(scene,portrait)
        const x=(i%4)*cw,y=detailY+Math.floor(i/4)*ch
        ctx.drawImage(renderer.domElement,x,y)
        frames[i].detail={x:x/atlas.width,y:y/atlas.height,width:cw/atlas.width,height:ch/atlas.height}
      }
      body.dispose()
      renderer.dispose()
      window.card={columns,rows,frames,image:atlas.toDataURL('image/webp',.872)}
      `,
    },
    bundle: true,
    write: false,
    minify: true,
    platform: 'browser',
    format: 'iife',
  })
  await page.addScriptTag({ content: outputFiles[0].text })
  const card = await page.evaluate(() => window.card)
  if (errors.length || !card) throw Error(errors.join('\n') || 'No atlas')
  const data = {
    schema: 'forma.actor-turntable/1',
    name: '林岚 · 暮秋',
    ...card,
    expressions: ['neutral', 'happy', 'concerned'],
    poses: ['idle', 'point', 'react'],
    attribution: {
      creator: 'Forma Contributors',
      source: 'plugins/actor-anime-code',
      license: 'LicenseRef-MITNC-1.0',
      changes:
        'Original 3D rig in maple dress, projected to 16 full-length views, 16 close-ups and two 8-view expressions.',
    },
  }
  const out = new URL('../../public/plugins/actor-turntable/', import.meta.url)
  await mkdir(out, { recursive: true })
  await writeFile(new URL('companion.json', out), JSON.stringify(data) + '\n')
  console.log(
    'Baked',
    card.frames.length,
    'views with Chrome',
    browser.version(),
    Buffer.byteLength(JSON.stringify(data)) + 1,
    'bytes',
  )
} finally {
  await browser.close()
}
