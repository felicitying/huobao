import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,mkdirSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import sharp from 'sharp'

test('use the last decoded frame even when just one frame has the final colour',async t=>{
  const tmp=mkdtempSync(path.join(tmpdir(),'tail-check-'))
  process.env.HUOBAO_DATA_DIR=tmp
  process.env.SQLITE_PATH=path.join(tmp,'verify.sqlite')
  process.env.STORAGE_PATH=path.join(tmp,'static')
  process.env.MYSQL_AUTO_IMPORT='false'
  const bin=process.env.FFMPEG_BIN || (await import('ffmpeg-static')).default
  if(typeof bin!=='string'||!existsSync(bin)){rmSync(tmp,{recursive:true,force:true});return t.skip('ffmpeg unavailable')}
  const {previousFrame}=await import('../src/services/previous-frame.js')
  const {closeDb,db,schema}=await import('../src/db/index.js')
  try{
    mkdirSync(path.join(tmp,'static','videos'),{recursive:true})
    const source=path.join(tmp,'static','videos','source.mp4')
    const dates={createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}
    db.insert(schema.dramas).values({id:1,title:'Test',...dates}).run()
    db.insert(schema.episodes).values({id:1,dramaId:1,title:'Test',episodeNumber:1,...dates}).run()
    for(const id of [1,2])db.insert(schema.storyboards).values({id,episodeId:1,storyboardNumber:id,videoUrl:'static/videos/source.mp4',...dates}).run()
    execFileSync(bin,['-v','error','-f','lavfi','-i','color=red:size=128x128:r=10:d=3','-vf',"drawbox=color=blue:t=fill:enable='eq(n,29)'",'-c:v','mpeg4',source])
    await assert.rejects(()=>previousFrame(1),/上一段/)
    const output=path.join(tmp,await previousFrame(2))
    const [r,,b]=await sharp(output).resize(1,1).raw().toBuffer()
    assert.ok(b>220 && r<30)
    const {mergeEpisodeVideos,probeClipStream}=await import('../src/services/ffmpeg-merge.js')
    await mergeEpisodeVideos(1,1,{storyboardIds:[1,2]})
    for(let i=0;i<200;i++){
      const result=db.select().from(schema.videoMerges).get()!
      assert.notEqual(result.status,'failed',result.errorMsg||'merge failed')
      if(result.status==='completed'){
        const info=await probeClipStream(path.join(tmp,result.mergedUrl!))
        assert.ok(Math.abs(info.durationSec-6)<0.2)
        return
      }
      await new Promise(resolve=>setTimeout(resolve,100))
    }
    assert.fail('merge did not finish')
  }finally{closeDb();rmSync(tmp,{recursive:true,force:true})}
})
