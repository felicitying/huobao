/**
 * 风格预设服务 — 将项目绑定的视觉风格解析为提示词片段
 * dramas.style 存 style_presets.value；查不到时返回空串（调用方走兜底）
 */
import { withCharacterSheetLayout } from './character-sheet.js'
import { composeAssetPrompt } from './asset-direction.js'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

/** 查询项目绑定的风格预设提示词片段；停用仅影响新建项目，查不到返回 '' */
export async function getDramaStylePrompt(dramaId: number | null | undefined): Promise<string> {
  if (!dramaId) return ''
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId))
  if (!drama?.style) return ''
  const [preset] = await db.select().from(schema.stylePresets)
    .where(eq(schema.stylePresets.value, drama.style))
  return preset?.prompt || ''
}

// Resolve the reference at delivery, never embed binary data or private settings in task rows.
export async function assetStyle(dramaId: number, prompt: string, role: 'character' | 'scene' | 'prop') {
  const [row] = await db.select({ value: schema.stylePresets.value, prefix: schema.stylePresets.prompt })
    .from(schema.dramas).innerJoin(schema.stylePresets, eq(schema.stylePresets.value, schema.dramas.style))
    .where(eq(schema.dramas.id, dramaId))
  if (!row?.prefix) return { prompt: role==='character'?withCharacterSheetLayout(prompt):prompt, value: undefined }
  const prefix = row.prefix.trim()
  const known = await db.select({ prefix: schema.stylePresets.prompt }).from(schema.stylePresets)
  return { value: row.value, prompt: composeAssetPrompt(row.value,prefix,prompt,role,known.map(p=>p.prefix)) }
}
