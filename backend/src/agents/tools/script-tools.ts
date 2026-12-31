/**
 * 剧本改写 Agent 工具
 * 模块级单例 — episodeId 通过 RequestContext 按请求注入
 */
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { db, schema } from '../../db/index.js'
import { eq } from 'drizzle-orm'
import { now } from '../../utils/response.js'
import { getEpisodeId } from '../context.js'
import { getBannedWords, applyBannedWords } from '../../services/app-settings.js'
import { captureScriptSnapshot } from '../../services/snapshots.js'
import { buildScriptWorkflowConstraints } from '../../services/workflow-constraints.js'

function workflowConstraints(ep: typeof schema.episodes.$inferSelect) {
  return buildScriptWorkflowConstraints(ep)
}

function workflowConstraintInstruction(ep: typeof schema.episodes.$inferSelect): string {
  const c = workflowConstraints(ep)
  const lines = [
    '',
    '分镜参数约束（来自本集分镜参数，见 workflow_constraints）：',
    `- 每段分镜时长：${c.segment_duration_sec ? `${c.segment_duration_sec} 秒` : '未锁定（由分镜拆解按 10/15/30/45 秒自动混选）'}`,
    `- 剧本分镜数量：${c.storyboard_count ? `${c.storyboard_count} 段` : 'AI 匹配（按内容自然决定）'}`,
  ]
  if (c.target_total_duration_sec) lines.push(`- 整集目标总时长：${c.target_total_duration_sec} 秒（${c.storyboard_count} 段 × ${c.segment_duration_sec} 秒），允许 ±10%；场次数不超过 ${c.storyboard_count}，建议约 ${c.target_scene_count} 场`)
  lines.push(
    `- 台词按约 4.5 字/秒、动作与表演按时间线估算内容时长。${c.note}`,
    c.storyboard_count
      ? `- 每个场景的内容时长尽量为 ${c.segment_duration_sec} 秒的整数倍且不少于 ${c.segment_duration_sec} 秒（保证后续每个分镜段只含一个场景且正好 ${c.segment_duration_sec} 秒）。`
      : '- 不限制场次数，但每个场景的内容时长不少于每段分镜时长且尽量为其整数倍。',
    '- 为对齐目标时长可压缩冗余描写或补充表演/氛围细节；不得删改核心剧情、人物关系与关键台词，也不得注水重复。场景头、动作、对白格式保持不变。',
  )
  return lines.join('\n')
}

/** 屏蔽词规则（随读取工具一起返回给改写 Agent）；没有配置时不返回 */
function bannedWordsPayload() {
  const list = getBannedWords()
  if (!list.length) return {}
  return {
    banned_words: list,
    banned_words_rule: `【屏蔽词规则】剧本中不得出现 banned_words 里的任何词（容易触发后续生图/生视频的内容审核）。
有 replace 的用 replace 代替；没有 replace 的请换一种不含该词的说法表达同样的意思，保持剧情不变。
save_script 会再次检查：有替换词的会被自动替换，无替换词的会被拒绝保存。`,
  }
}

const readEpisodeScript = createTool({
  id: 'read_episode_script',
  description: 'Read the script content of the current episode.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const episodeId = getEpisodeId(context?.requestContext)
    if (!episodeId) return { error: 'Missing episodeId in request context' }
    const [ep] = await db.select().from(schema.episodes)
      .where(eq(schema.episodes.id, episodeId))
    if (!ep) return { error: `Episode not found (id=${episodeId})` }
    const content = ep.content || ep.scriptContent
    if (!content) return { error: `Episode has no content (id=${episodeId})` }
    return {
      content,
      word_count: content.length,
      episode_id: episodeId,
      workflow_constraints: workflowConstraints(ep),
      ...bannedWordsPayload(),
    }
  },
})

const rewriteToScreenplay = createTool({
  id: 'rewrite_to_screenplay',
  description: 'Read the original content with formatting instructions for AI rewriting. Use instead of read_episode_script, not after it. This tool does not perform the rewriting.',
  inputSchema: z.object({
    instructions: z.string().optional().describe('Additional rewrite instructions'),
  }),
  execute: async ({ instructions }, context) => {
    const episodeId = getEpisodeId(context?.requestContext)
    if (!episodeId) return { error: 'Missing episodeId in request context' }
    const [ep] = await db.select().from(schema.episodes)
      .where(eq(schema.episodes.id, episodeId))
    if (!ep) return { error: `Episode not found` }
    const source = ep.content || ep.scriptContent
    if (!source) return { error: `Episode has no content to rewrite` }

    return {
      ...bannedWordsPayload(),
      source_content: source,
      workflow_constraints: workflowConstraints(ep),
      instruction: `请将 source_content 中的原始内容改写为格式化剧本。

格式规范：
- 场景头：## S编号 | 内景/外景 · 地点 | 时间段
- 动作描写：自然段落，不包含镜头语言
- 对白：角色名：（状态/表情）台词内容
- 每个场景 30-60 秒内容
${workflowConstraintInstruction(ep)}

${instructions || ''}`,
    }
  },
})

const saveScript = createTool({
  id: 'save_script',
  description: 'Save the rewritten screenplay content to the current episode.',
  inputSchema: z.object({
    content: z.string().describe('The formatted screenplay content to save'),
  }),
  execute: async ({ content }, context) => {
    const episodeId = getEpisodeId(context?.requestContext)
    if (!episodeId) return { error: 'Missing episodeId in request context' }
    // 屏蔽词兜底：有替换词的自动替换；仍残留无替换词的屏蔽词则拒绝保存，让 Agent 改写后重试
    const checked = applyBannedWords(content)
    if (checked.remaining.length) {
      return {
        error: `剧本中仍包含屏蔽词：${checked.remaining.join('、')}。请把这些词换成不含它们的说法（保持剧情不变）后重新调用 save_script。`,
      }
    }
    await captureScriptSnapshot(episodeId, 'AI 改写前自动备份')
    await db.update(schema.episodes)
      .set({ scriptContent: checked.text, updatedAt: now() })
      .where(eq(schema.episodes.id, episodeId))

    return {
      message: `Script saved`,
      word_count: checked.text.length,
      ...(checked.replaced.length ? { banned_words_replaced: checked.replaced } : {}),
    }
  },
})

export const scriptTools = { readEpisodeScript, rewriteToScreenplay, saveScript }
