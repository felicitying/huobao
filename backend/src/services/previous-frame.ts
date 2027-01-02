import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { checkFfmpegSuite, ffmpeg } from '../utils/ffmpeg.js'
import { getAbsolutePath } from '../utils/storage.js'
import { randomUUID } from 'node:crypto'
import { mkdir, stat, rename, rm } from 'node:fs/promises'
import path from 'node:path'

// Decode through EOF instead of seeking to the nominal duration (often past the final frame).
export async function lastDecodedFrame(video:string, output:string){
  if (!(await checkFfmpegSuite()).ffmpeg) throw new Error('需要 FFmpeg 才能读取上一段尾帧')
  await mkdir(path.dirname(output),{recursive:true})
  const temp=output+'.'+randomUUID()+'.jpg'
  try{
    await new Promise<void>((resolve,reject)=>{
      ffmpeg(video,{timeout:90}).inputOptions(['-sseof -2','-protocol_whitelist file','-f mov'])
        .outputOptions(['-map 0:v:0','-an','-fps_mode passthrough','-q:v 2','-update 1'])
        .output(temp).on('end',()=>resolve()).on('error',reject).run()
    })
    if(!(await stat(temp)).size)throw new Error('上一段没有可用画面')
    await rename(temp,output)
  }finally{await rm(temp,{force:true})}
}

export async function previousFrame(id:number){
  const [board]=await db.select().from(schema.storyboards).where(and(eq(schema.storyboards.id,id),isNull(schema.storyboards.deletedAt)))
  if(!board||board.storyboardNumber<=1)throw new Error('未找到上一段')
  const [prev]=await db.select().from(schema.storyboards).where(and(
    eq(schema.storyboards.episodeId,board.episodeId),
    eq(schema.storyboards.storyboardNumber,board.storyboardNumber-1),isNull(schema.storyboards.deletedAt)))
  const url=prev?.videoUrl||''
  if(!/^static\/(videos|images\/acceptance)\/[a-zA-Z0-9_.-]+\.mp4$/i.test(url))throw new Error('请先生成并下载上一段视频')
  const target='static/images/continuity/'+prev.id+'-'+randomUUID()+'.jpg'
  await lastDecodedFrame(getAbsolutePath(url),getAbsolutePath(target))
  return target
}
