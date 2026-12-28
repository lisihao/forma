/** Bake the shipped Anime Pilot using Chrome. Run from the repository root:
 * node plugins/actor-turntable/generate.mjs [--out directory] */
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const args = process.argv.slice(2)
if (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1]))
  throw Error('Usage: node plugins/actor-turntable/generate.mjs [--out directory]')
const out = resolve(args[1] ?? 'public/plugins/actor-turntable')
const directory = 'public/plugins/actor-anime-code/'
const files = await Promise.all(
  ['pilot.glb', 'coat.png', 'legs.png', 'clear.png'].map(async (name) =>
    (await readFile(directory + name)).toString('base64'),
  ),
)
const notice = await readFile('public/NOTICES.txt', 'utf8')
const section = notice.split('\nanime-pilot · https://github.com/andrewtdiz/anime-pilot\n')[1]
if (!section || !section.includes('Copyright (c) 2026 Andrew DiZenzo'))
  throw Error('Missing Anime Pilot MIT notice')
const license = section.slice(section.indexOf('MIT License')).trim()
if (!license.startsWith('MIT License') || license.length > 1700)
  throw Error('Invalid Anime Pilot MIT notice')

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import * as THREE from 'three'
      import {decodePilot,dress} from './plugins/actor-anime-code/runtime'
      const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
      async function texture(s){
        const url=URL.createObjectURL(new Blob([bytes(s)],{type:'image/png'}))
        try{return await new THREE.TextureLoader().loadAsync(url)}finally{URL.revokeObjectURL(url)}
      }
      window.bake=async files=>{
        const [gltf,coat,legs,clear]=await Promise.all([decodePilot(bytes(files[0])),...files.slice(1).map(texture)])
        const width=352,height=832,columns=8,rows=4,cw=640,ch=560,pw=704,ph=608
        const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true})
        renderer.setPixelRatio(1)
        const scene=new THREE.Scene(),root=new THREE.Group()
        scene.add(root)
        const body=dress(gltf,{coat,legs,clear})
        root.add(body.model)
        body.paint({outfit:'maple',hair:'#563e62'})
        const camera=new THREE.PerspectiveCamera(21,width/height,.01,30)
        const ctx={root,camera,renderer,request(){},error(message){throw Error(message)}}
        const atlas=document.createElement('canvas')
        atlas.width=columns*width
        const detailY=3*height+ph*2
        atlas.height=detailY+ch*4
        const canvas=atlas.getContext('2d',{willReadFrequently:true})
        const frames=[],bounds=[]
        function view(angle,y,distance){
          const rad=angle*Math.PI/180
          camera.position.set(distance*Math.sin(rad),y,distance*Math.cos(rad))
          camera.lookAt(0,y,0)
          camera.updateMatrixWorld()
        }
        function size(w,h){renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix()}
        for(let i=0;i<columns*rows;i++){
          const column=i%columns,row=Math.floor(i/columns),pointing=row===3
          const w=pointing?pw:width,h=pointing?ph:height
          const x=pointing?(column%4)*pw:column*width
          const y=pointing?height*3+Math.floor(column/4)*ph:row*height
          size(w,h)
          const angle=i<16?i*22.5:column*45
          view(angle,.88,5.8)
          const expression=i<16?'neutral':pointing?'concerned':'happy'
          const pose=i<16?'idle':pointing?'point':'react'
          const cue=i<16?null:{id:'bake',startedAt:0,intent:pose,durationMs:3100,mood:expression,
            target:()=>pointing?new THREE.Vector3(1.24,.85,1.23):new THREE.Vector3(.22,1.46,1.24)}
          root.position.set(0,0,0);root.rotation.set(0,0,0)
          if(cue) for(let j=0;j<=58;j++)body.pose(j/60,cue,ctx)
          else body.pose(0,null,ctx)
          renderer.render(scene,camera)
          canvas.drawImage(renderer.domElement,x,y)
          const rgba=canvas.getImageData(x,y,w,h).data
          let minX=w,minY=h,maxX=-1,maxY=-1,count=0
          for(let yy=0;yy<h;yy++)for(let xx=0;xx<w;xx++)if(rgba[(yy*w+xx)*4+3]>8){
            count++;minX=Math.min(minX,xx);maxX=Math.max(maxX,xx);minY=Math.min(minY,yy);maxY=Math.max(maxY,yy)
          }
          if(count<100||minX<=1||minY<=1||maxX>=w-2||maxY>=h-2)
            throw Error('Empty or clipped full-body frame '+i+': '+[count,minX,minY,maxX,maxY,w,h])
          bounds.push({count,minX,minY,maxX,maxY,width:w,height:h})
          frames.push({angle,expression,pose,rect:{x:x/atlas.width,y:y/atlas.height,width:w/atlas.width,height:h/atlas.height}})
        }
        size(cw,ch)
        for(let i=0;i<16;i++){
          view(frames[i].angle,1.53,1.5)
          body.pose(0,null,ctx)
          renderer.render(scene,camera)
          const x=(i%4)*cw,y=detailY+Math.floor(i/4)*ch
          canvas.drawImage(renderer.domElement,x,y)
          frames[i].detail={x:x/atlas.width,y:y/atlas.height,width:cw/atlas.width,height:ch/atlas.height}
        }
        body.dispose();renderer.dispose()
        return {columns,rows,frames,bounds,image:atlas.toDataURL('image/webp',.872)}
      }
    `,
  },
  bundle: true,
  write: false,
  minify: true,
  platform: 'browser',
  format: 'iife',
})
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.addScriptTag({ content: outputFiles[0].text })
  const card = await page.evaluate((files) => window.bake(files), files)
  if (errors.length || !card) throw Error(errors.join('\n') || 'No atlas')
  const { bounds, ...atlas } = card
  const data = {
    schema: 'forma.actor-turntable/1',
    name: '林岚 · 暮秋',
    ...atlas,
    expressions: ['neutral', 'happy', 'concerned'],
    poses: ['idle', 'point', 'react'],
    attribution: {
      creator: 'Andrew DiZenzo; adaptations by Forma Contributors',
      source: 'https://github.com/andrewtdiz/anime-pilot',
      license: 'MIT',
      changes:
        'Adapted geometry, animation, textures and rendering to a 32-view atlas with 16 close-ups.\n\n' +
        license,
    },
  }
  await mkdir(out, { recursive: true })
  const text = JSON.stringify(data) + '\n'
  await writeFile(join(out, 'companion.json'), text)
  console.log(
    'Baked',
    card.frames.length,
    'views with Chrome',
    browser.version(),
    Buffer.byteLength(text),
    'bytes',
  )
  console.log('Front frame alpha bounds:', JSON.stringify(bounds[0]))
} finally {
  await browser.close()
}
