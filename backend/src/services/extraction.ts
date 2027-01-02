/**
 * 资产提取任务 — 异步执行，按「集 × 类型」粒度跟踪
 * 角色 / 场景 / 道具 可分别单独提取，同一集的不同类型可并行
 * 任务状态为进程内内存态：后端重启后运行中的任务状态丢失（Agent 调用本身已被中断）
 */
import { mastra } from '../mastra/index.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { loadBasePromptFile } from '../agents/prompts.js'
import { getConfigById, getTextConfig } from './ai.js'
import { calculateFiremuxTextCost, isFiremuxBaseUrl, type FiremuxCostResult } from './firemux-pricing.js'
import { logTaskError, logTaskProgress, logTaskStart, logTaskSuccess } from '../utils/task-logger.js'

export type ExtractTarget = 'characters' | 'scenes' | 'props'
export const EXTRACT_TARGETS: ExtractTarget[] = ['characters', 'scenes', 'props']

export interface ExtractTask {
  status: 'running' | 'done' | 'error'
  started_at: string
  finished_at?: string
  error?: string
  cost?: FiremuxCostResult | null
}

const tasks = new Map<string, ExtractTask>()
const keyOf = (episodeId: number, target: string) => `${episodeId}:${target}`

/** 每类资产的提取指令：限定只提取该类型，并要求与已有数据去重合并 */
const EXTRACT_MESSAGES: Record<ExtractTarget, string> = {
  characters: '逐场核对所有可见或有台词的角色，包括参与动作的动物及可见的群体。仅被提到、没有出场也没有声音的人物不列入。外貌需融合性格、含妆造。先用 read_existing_characters 读取项目已有角色（及其默认 styling 与已有 stylings 造型卡），同名或近名（带括号定位/别名，如「林小雨（主角）」与「林小雨」）直接复用已有、不要重复创建。若某角色在本集出现明显不同于默认主妆造的新服装或状态（如晚礼服、战损装、病号服、睡衣、古装等），不要覆盖已有默认 styling，而是将其填入该角色的 stylings 造型卡数组中（每项含 name 与 styling），再用 save_dedup_characters 保存。本次只提取角色，不要提取场景和道具。',
  scenes: '逐场核对场景头、过场和动作中的空间转换。保留所有实际呈现的地点和时段，并写清年代、环境、光照和固定陈设。本次只提取场景。',
  props: '逐一检查拿取、携带、使用、交接、开合、特写和状态变化。每件可独立辨认并参与动作或特写的物件单独记录，例如花锄和系在上面的花囊。日用品同样适用，无数量上限。物件的组成部分或同一物件的状态写在描述中；纯布景归场景，常规穿戴归妆造，活体归角色。是否出图由用户另行决定。 本次只提取道具。',
}

/** 启动异步提取任务（立即返回）；同集同类型已在运行时返回 false；可指定文本模型覆盖 */
export function startExtraction(episodeId: number, dramaId: number, target: ExtractTarget, opts: { model?: string; configId?: number } = {}): boolean {
  const key = keyOf(episodeId, target)
  if (tasks.get(key)?.status === 'running') return false

  const task: ExtractTask = { status: 'running', started_at: new Date().toISOString() }
  tasks.set(key, task)

  logTaskStart('Extract', target, { episodeId, dramaId, model: opts.model || undefined, configId: opts.configId || undefined })
  ;(async () => {
    const agent = mastra.getAgent('extractor')
    if (!agent) throw new Error('提取 Agent 不可用')
    const requestContext = buildAgentRequestContext({
      episodeId,
      dramaId,
      modelOverride: opts.model || undefined,
      textConfigId: opts.configId || undefined,
    })
    const saveTool = `save_dedup_${target}`
    const direction = `先调用 read_script_for_extraction 阅读本集标准剧本，再调用 read_existing_${target} 查看同类已有资产。按剧本场次逐段核对后，用 ${saveTool} 保存本集所有符合条件的资产，包括需复用的已有资产；没有则保存空数组。保存成功后结束。
${EXTRACT_MESSAGES[target]}`
    const result = await agent.generate([{ role: 'user', content: direction }], {
      maxSteps: 20,
      activeTools: ['read_script_for_extraction', `read_existing_${target}`, saveTool],
      requestContext,
      modelSettings: { maxRetries: 0 },
      // 逐步打印 Agent 进展：调用了哪些工具、输出了什么
      onStepFinish: (step: any) => {
        const tools = (step?.toolCalls || [])
          .map((t: any) => t?.toolName || t?.payload?.toolName)
          .filter(Boolean)
        logTaskProgress('Extract', `${target}-step`, {
          episodeId,
          tools: tools.length ? tools.join(',') : undefined,
          text: (step?.text || '').slice(0, 200) || undefined,
        })
      },
    } as any)
    const usage = (result as any)?.totalUsage ?? (result as any)?.usage
    if (usage) {
      try {
        const textConfig = (opts.configId ? await getConfigById(opts.configId) : null) || await getTextConfig()
        if (isFiremuxBaseUrl(textConfig.baseUrl)) {
          const promptFile = await loadBasePromptFile('extractor')
          const modelName = opts.model || promptFile?.model || textConfig.model
          task.cost = await calculateFiremuxTextCost({
            baseUrl: textConfig.baseUrl,
            model: modelName,
            inputTokens: Number(usage.inputTokens ?? usage.promptTokens ?? 0),
            outputTokens: Number(usage.outputTokens ?? usage.completionTokens ?? 0),
            cachedInputTokens: Number(usage.cachedInputTokens ?? 0),
          })
        }
      } catch {}
    }
    return result
  })()
    .then((result: any) => {
      task.status = 'done'
      task.finished_at = new Date().toISOString()
      const toolNames = (result?.toolCalls || []).map((t: any) => t?.toolName).filter(Boolean)
      logTaskSuccess('Extract', target, {
        episodeId,
        steps: result?.steps?.length,
        toolCalls: toolNames.join(',') || undefined,
        ...(task.cost ? { costUsd: task.cost.cost_usd, costCny: task.cost.cost_cny } : {}),
        reply: (result?.text || '').slice(0, 300) || undefined,
      })
    })
    .catch((err: any) => {
      task.status = 'error'
      task.finished_at = new Date().toISOString()
      task.error = err?.message || '提取失败'
      logTaskError('Extract', target, { episodeId, error: err?.message })
    })
  return true
}

/** 查询某集三类资产的提取任务状态（未启动过的类型为 null） */
export function getExtractionStatus(episodeId: number): Record<ExtractTarget, ExtractTask | null> {
  const result = {} as Record<ExtractTarget, ExtractTask | null>
  for (const target of EXTRACT_TARGETS) result[target] = tasks.get(keyOf(episodeId, target)) || null
  return result
}
