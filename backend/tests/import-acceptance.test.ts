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
    const items=[...db.select().from(schema.characters).all(),...db.select().from(schema.scenes).all(),...db.select().from(schema.props).all()]
    assert.equal(items.length,first.assets)
    assert.equal(items.filter(i=>i.imageUrl).length,first.images)
    for(const x of items)if(x.imageUrl)assert.ok(fs.statSync(path.join(tmp,x.imageUrl)).size>0)
    db.update(schema.dramas).set({title:'修改后的标题'}).where(eq(schema.dramas.id,projects[0].id)).run()
    assert.deepEqual(importAcceptance(),{created:0,skipped:first.created,assets:0,images:0})
    assert.equal(db.select().from(schema.dramas).where(eq(schema.dramas.id,projects[0].id)).get()?.title,'修改后的标题')
    console.log(first)
  }finally{closeDb();fs.rmSync(tmp,{recursive:true,force:true})}
})
