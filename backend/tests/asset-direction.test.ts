import test from 'node:test'
import assert from 'node:assert/strict'
import { composeAssetPrompt } from '../src/services/asset-direction.js'
import { stylePresetSeeds } from '../src/db/sqlite-schema.js'
import { readFileSync,existsSync } from 'node:fs'

test('64 styles retain their own medium across three asset types and unrelated stories',()=>{
  const samples=JSON.parse(readFileSync(new URL('../../frontend/app/style-samples.json',import.meta.url),'utf8'))
  assert.equal(samples.length,64)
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
