/**
 * 风格预设服务 — 将项目绑定的视觉风格解析为提示词片段
 * dramas.style 存 style_presets.value；查不到/已停用时返回空串（调用方走兜底）
 */
import { and, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

/** 查询项目绑定的风格预设提示词片段；查不到返回 '' */
export async function getDramaStylePrompt(dramaId: number | null | undefined): Promise<string> {
  if (!dramaId) return ''
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId))
  if (!drama?.style) return ''
  const [preset] = await db.select().from(schema.stylePresets)
    .where(and(eq(schema.stylePresets.value, drama.style), eq(schema.stylePresets.isActive, true)))
  return preset?.prompt || ''
}

// Resolve the reference at delivery, never embed binary data or private settings in task rows.
export async function assetStyle(dramaId: number, prompt: string, role: 'character' | 'scene' | 'prop') {
  const [row] = await db.select({ value: schema.stylePresets.value, prefix: schema.stylePresets.prompt })
    .from(schema.dramas).innerJoin(schema.stylePresets, eq(schema.stylePresets.value, schema.dramas.style))
    .where(and(eq(schema.dramas.id, dramaId), eq(schema.stylePresets.isActive, true)))
  if (!row?.prefix) return { prompt, value: undefined }
  const prefix = row.prefix.trim()
  let body = prompt.trim()
  if (!body.includes(prefix)) {
    // Discard a cached prefix only when it is an exact match for a known preset.
    const known = await db.select({ prefix: schema.stylePresets.prompt }).from(schema.stylePresets)
    const old = known.find(p => body.startsWith(p.prefix + ', '))
    if (old) body = body.slice(old.prefix.length + 2)
    body = prefix + ', ' + body
  }
  const constraint = {
    character:'角色设定图。保持人物身份、五官、发型、服饰与材质统一，背景干净。',
    scene:'无人物空镜。去除人影、剪影与倒影，前中后景清晰，保留环境的光色层次。',
    prop:'单件道具，完整轮廓，素色背景，接触阴影，不出现手和人物。'
  }[role]
  return { value: row.value, prompt: body + '\n' + constraint }
}
