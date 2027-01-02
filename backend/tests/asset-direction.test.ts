import test from 'node:test'
import assert from 'node:assert/strict'
import { composeAssetPrompt } from '../src/services/asset-direction.js'
import { stylePresetSeeds } from '../src/db/sqlite-schema.js'
import { readFileSync,existsSync } from 'node:fs'

test('All catalog styles retain their own medium across three asset types and unrelated stories',()=>{
  const samples=JSON.parse(readFileSync(new URL('../../frontend/app/style-samples.json',import.meta.url),'utf8'))
  assert.equal(samples.length,stylePresetSeeds.length)
  assert.equal(new Set(samples.map((s:{value:string})=>s.value)).size,samples.length)
  const known=stylePresetSeeds.map(s=>s.prompt)
  for(const {value,prompt} of samples){
    assert.equal(stylePresetSeeds.find(s=>s.value===value)?.prompt,prompt)
    assert.ok(existsSync(new URL('../../frontend/app/public/styles/'+value+'-cover.webp',import.meta.url)))
    const stale=known.find(p=>p!==prompt)!
    for(const role of ['character','scene','prop'] as const){
      for(const story of ['山路上的猎户拿着水彩笔','实验室研究员手持3.5厘米金属圆片']){
        const result=composeAssetPrompt(value,prompt,stale+', 真人摄影，'+story+'，style: photorealistic',role,known)
        assert.ok(result.startsWith(prompt+', '+story+'\n'))
        assert.ok(!result.includes(stale))
        assert.equal(composeAssetPrompt(value,prompt,result,role,known),result)
      }
    }
  }
})

test('character output keeps one four-view layout when reusing a legacy or generated prompt',()=>{
  const preset=stylePresetSeeds.find(s=>s.value==='3d')!
  const story='武松，玄色衣，布鞋'
  const legacy='旧版半身海报，'+story
  const prompt=composeAssetPrompt(preset.value,preset.prompt,legacy,'character',[])
  assert.match(prompt,/单张16:9横图/)
  assert.match(prompt,/第1格正面头肩特写.*双眼自然睁开/)
  assert.match(prompt,/第2格正面全身.*第3格严格90度侧面全身.*第4格严格背面全身/)
  assert.match(prompt,/后三格是无面部细节/)
  assert.ok(prompt.includes(story))
  assert.equal(prompt.match(/【角色四视图】/g)?.length,1)
  assert.equal(composeAssetPrompt(preset.value,preset.prompt,prompt,'character',[]),prompt)
  assert.doesNotMatch(composeAssetPrompt(preset.value,preset.prompt,story,'scene',[]),/【角色四视图】/)
})

test('layout reference keeps a detailed portrait and blank mannequin faces',async()=>{
  const {characterLayoutGuide}=await import('../src/services/character-sheet.js')
  const {default:sharp}=await import('sharp')
  const png=Buffer.from((await characterLayoutGuide()).split(',')[1],'base64')
  const img=sharp(png)
  const {width,height}=await img.metadata()
  assert.deepEqual([width,height],[960,540])
  const {data,info}=await img.removeAlpha().raw().toBuffer({resolveWithObject:true})
  const red=(x:number,y:number)=>data[(y*info.width+x)*info.channels]
  assert.ok(red(105,230)<red(160,230))
  for(const x of [428,638])for(let y=62;y<=85;y++){
    for(let dx=-17;dx<=17;dx++)assert.equal(red(x+dx,y),red(x,70))
  }
})

test('storyboard layout has two uninterrupted dividers on both axes',async()=>{
  const {storyboardGridGuide,storyboardGridPrompt}=await import('../src/services/storyboard-grid.js')
  const {default:sharp}=await import('sharp')
  for(const portrait of [true,false]){
    const image=await storyboardGridGuide(portrait)
    const {data,info:{width:w,height:h}}=await sharp(Buffer.from(image.split(',')[1],'base64')).greyscale().raw().toBuffer({resolveWithObject:true})
    assert.equal(h>w,portrait)
    for(const i of [1,2]){
      for(let x=0;x<w;x++)assert.equal(data[(h*i/3)*w+x],255)
      for(let y=0;y<h;y++)assert.equal(data[y*w+w*i/3],255)
    }
  }
  const prompt=storyboardGridPrompt('3D青玉仙侠','两枝莲花')
  assert.match(prompt,/^3D青玉仙侠[\s\S]*第三行[\s\S]*两枝莲花$/)
})

test('grid guide, empty cell and wrong orientation are rejected before writeback', async () => {
  const { validateStoryboardGrid, storyboardGridGuide } = await import('../src/services/storyboard-grid.js')
  const { default: sharp } = await import('sharp')
  const guide = Buffer.from((await storyboardGridGuide(true)).split(',')[1], 'base64')
  await assert.rejects(validateStoryboardGrid(guide, true), /空白/)
  const input = { create: { width: 540, height: 960, channels: 3 as const, noise: { type: 'gaussian' as const, mean: 130, sigma: 50 } } }
  const filled = await sharp(input).png().toBuffer()
  await validateStoryboardGrid(filled, true)
  await assert.rejects(validateStoryboardGrid(filled, false), /画幅/)
  const blank = await sharp(filled).composite([{input: {create: {width: 180, height: 320, channels: 3, background: 'white'}}, top:320, left:180}]).png().toBuffer()
  await assert.rejects(validateStoryboardGrid(blank, true), /第 5 格/)
})
