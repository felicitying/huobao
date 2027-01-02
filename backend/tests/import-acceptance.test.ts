import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {eq} from 'drizzle-orm'

test('local import is isolated, repeatable and preserves user edits', async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'local-import-'))
  process.env.SQLITE_PATH=path.join(tmp,'database.sqlite3')
  process.env.STORAGE_PATH=path.join(tmp,'static')
  process.env.MYSQL_AUTO_IMPORT='false'
  const {db,schema,closeDb}=await import('../src/db/index.js')
  try{
    const {importAcceptance}=await import('../src/services/import-acceptance.js')
    const first=importAcceptance()
    assert.ok(first.created>0 && first.assets>0 && first.images>0)
    const projects=db.select().from(schema.dramas).all()
    assert.equal(projects.length,first.created)
    assert.equal(db.select().from(schema.episodes).all().length,first.created)
    const pilot=projects.find(x=>x.title==='莲花重生 · 3D青玉仙侠')
    assert.ok(pilot)
    const episode=db.select().from(schema.episodes).where(eq(schema.episodes.dramaId,pilot.id)).get()!
    assert.equal(episode.segmentDurationSec,30)
    const boards=db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId,episode.id)).all()
    assert.equal(boards.length,3)
    for(const row of boards){
      assert.equal(row.duration,30)
      assert.equal(row.description?.match(/【镜头/g)?.length,4)
      assert.equal(row.videoPrompt?.split('\n').length,10)
      if(row.storyboardNumber<=2)assert.ok(fs.existsSync(path.join(tmp,row.composedImage!)))
      else assert.equal(row.videoUrl,null)
      for(const file of [row.videoUrl,row.composedImage])if(file)assert.ok(fs.statSync(path.join(tmp,file)).size>0)
      const scene=db.select().from(schema.scenes).where(eq(schema.scenes.id,row.sceneId!)).get()
      assert.equal(scene?.dramaId,pilot.id)
      assert.equal(scene?.location,row.location)
    }
    const items=[...db.select().from(schema.characters).all(),...db.select().from(schema.scenes).all(),...db.select().from(schema.props).all()]
    assert.equal(items.length,first.assets)
    assert.equal(items.filter(i=>i.imageUrl).length,first.images)
    for(const x of items)if(x.imageUrl)assert.ok(fs.statSync(path.join(tmp,x.imageUrl)).size>0)
    db.update(schema.dramas).set({title:'修改后的标题',style:'anime'}).where(eq(schema.dramas.id,projects[0].id)).run()
    assert.deepEqual(importAcceptance(),{created:0,updated:0,skipped:first.created,assets:0,images:0})
    assert.equal(db.select().from(schema.dramas).where(eq(schema.dramas.id,projects[0].id)).get()?.title,'修改后的标题')
    // Simulate an earlier installation with the original empty asset slots and a custom local edit.
    const hero=db.select().from(schema.characters).where(eq(schema.characters.dramaId,pilot.id)).all().find(c=>c.name==='哪吒')!
    const local=db.select().from(schema.props).where(eq(schema.props.dramaId,pilot.id)).all().find(p=>p.name==='莲花')!
    db.update(schema.dramas).set({metadata:JSON.stringify({acceptanceStyle:'jade-pilot-v2'})}).where(eq(schema.dramas.id,pilot.id)).run()
    db.update(schema.characters).set({imageUrl:null,localPath:null,finalPrompt:null}).where(eq(schema.characters.id,hero.id)).run()
    db.update(schema.props).set({imageUrl:'user.webp'}).where(eq(schema.props.id,local.id)).run()
    assert.equal(importAcceptance().images,1)
    assert.equal(db.select().from(schema.characters).where(eq(schema.characters.id,hero.id)).get()?.imageUrl,hero.imageUrl)
    assert.equal(db.select().from(schema.props).where(eq(schema.props.id,local.id)).get()?.imageUrl,'user.webp')
    assert.equal(importAcceptance().images,0)
    const older=db.select().from(schema.dramas).where(eq(schema.dramas.style,'film-22')).get()
    assert.ok(older)
    const olderProps=db.select().from(schema.props).where(eq(schema.props.dramaId,older.id)).all()
    const missing=olderProps.find(p=>p.name==='双桨')
    assert.ok(missing)
    db.delete(schema.episodeProps).where(eq(schema.episodeProps.propId,missing.id)).run()
    db.delete(schema.props).where(eq(schema.props.id,missing.id)).run()
    db.update(schema.dramas).set({metadata:'{"acceptanceStyle":"film-22"}',title:'保留旧版项目名'}).where(eq(schema.dramas.id,older.id)).run()
    assert.deepEqual(importAcceptance(),{created:0,updated:1,skipped:first.created-1,assets:1,images:0})
    assert.equal(db.select().from(schema.dramas).where(eq(schema.dramas.id,older.id)).get()?.title,'保留旧版项目名')
    assert.deepEqual(importAcceptance(),{created:0,updated:0,skipped:first.created,assets:0,images:0})
    console.log(first)
  }finally{closeDb();fs.rmSync(tmp,{recursive:true,force:true})}
})
