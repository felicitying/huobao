// 真实模型验收：新建项目(选风格) → 改写剧本 → 提取角色/场景/道具 → 生成最终提示词 → 生图。
// 使用本地正在运行的后端（默认 http://127.0.0.1:5679），图片走 agnes-image-2.5-flash（config 20）。
// 用法：node integration/real-style-flow.mjs            （全部 5 个新风格）
//       STYLES=3d-family node integration/real-style-flow.mjs
// 输出：data/style-real-check/<value>/{character,scene,prop}.png + state.json，同时回填
//       frontend/app/public/styles/<value>-{character,scene,prop}.webp 作为风格选择器的角色/场景/道具样张。
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { resolve } from 'node:path'
import sharp from '../backend/node_modules/sharp/lib/index.js'

const here = import.meta.dirname
const repo = resolve(here, '..')
const origin = process.env.API_ORIGIN || 'http://127.0.0.1:5679'
const base = origin + '/api/v1'
const root = resolve(repo, 'data/style-real-check')
const stylesDir = resolve(repo, 'frontend/app/public/styles')
await mkdir(root, { recursive: true })

const IMAGE_CONFIG_ID = Number(process.env.IMAGE_CONFIG_ID || 29)
const IMAGE_MODEL = process.env.IMAGE_MODEL || 'GPT image 2.6 1K'
const STYLES = (process.env.STYLES || '3d-family,live-daily,live-period-film,live-wasteland,2d-motion-comic').split(',').map(s => s.trim()).filter(Boolean)
const TARGETS = [['characters', 'character'], ['scenes', 'scene'], ['props', 'prop']]

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const samples = JSON.parse(await readFile(resolve(repo, 'frontend/app/style-samples.json'), 'utf8'))
const statePath = resolve(root, 'state.json')
let state = {}
try { state = JSON.parse(await readFile(statePath, 'utf8')) } catch {}
const saveState = () => writeFile(statePath, JSON.stringify(state, null, 2))

async function api(path, data, method = data ? 'POST' : 'GET', timeout = 180000) {
  let lastErr
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: data ? JSON.stringify(data) : undefined,
        signal: AbortSignal.timeout(timeout),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw Error(`${method} ${path} ${res.status} ${json.message || json.error || ''}`)
      return json.data
    } catch (err) {
      lastErr = err
      // 后端 tsx watch 热重载时会短暂 connection reset：非 HTTP 状态类错误才重试
      if (/^\w+ .* \d{3} /.test(String(err?.message || ''))) throw err
      if (attempt < 5) await delay(2500)
    }
  }
  throw lastErr
}

async function until(fn, label, { interval = 3000, max = 240 } = {}) {
  for (let i = 0; i < max; i++) {
    const v = await fn()
    if (v) return v
    await delay(interval)
  }
  throw Error('timeout ' + label)
}

async function downloadAsset(imageUrl) {
  const url = /^https?:\/\//.test(imageUrl) ? imageUrl : origin + (imageUrl.startsWith('/') ? '' : '/') + imageUrl
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) })
  if (!res.ok) throw Error('download failed ' + res.status + ' ' + url)
  return Buffer.from(await res.arrayBuffer())
}

const report = []
for (const value of STYLES) {
  const s = samples.find(x => x.value === value)
  if (!s) throw Error('unknown style ' + value)
  const st = (state[value] ||= { style: value, name: s.name, assets: {}, done: false })
  try {
    if (!st.dramaId) {
      const d = await api('/dramas', { style: s.value, title: '风格验收 · ' + s.name })
      st.dramaId = d.id
      st.episodeId = null
      await saveState()
      log('project', value, 'drama', d.id)
    }
    let detail = await api('/dramas/' + st.dramaId)
    let ep = detail.episodes?.find(e => e.id === st.episodeId) || detail.episodes?.[0]
    if (!ep) {
      ep = await api('/episodes', { drama_id: st.dramaId, title: s.name, segment_duration_sec: 10 })
      log('episode created', ep.id)
    }
    st.episodeId = ep.id
    await saveState()
    if (!ep.script_content && ep.content !== s.source) {
      await api('/episodes/' + ep.id, { content: s.source }, 'PUT')
      log('novel source saved', value, s.source.length, 'chars')
    }
    detail = await api('/dramas/' + st.dramaId)
    ep = detail.episodes.find(e => e.id === st.episodeId)
    if (!ep.script_content || !ep.script_content.includes('## S01')) {
      log('rewrite: script_rewriter ...')
      const out = await api('/agent/script_rewriter/chat', {
        drama_id: st.dramaId,
        episode_id: ep.id,
        message: '请读取剧本并改写为格式化剧本，然后保存。\n本集分镜参数：共 1 段，每段 10 秒。请按工具返回的 workflow_constraints 安排场次与内容量。',
      }, 'POST', 900000)
      detail = await api('/dramas/' + st.dramaId)
      ep = detail.episodes.find(e => e.id === st.episodeId)
      log('rewrite result:', JSON.stringify(out?.text || out?.content || '').slice(0, 120))
    }
    if (!ep.script_content?.trim()) throw Error('script_rewriter 未保存标准剧本')
    st.script = ep.script_content
    await saveState()

    for (const [target, role] of TARGETS) {
      const prev = st.assets[role]
      const redo = (process.env.REDO || '').split(',').includes(role)
      if (prev?.local && !redo) { log('skip done', value, role); continue }
      // 1) 提取资产
      let rows = await api(`/episodes/${ep.id}/${target}`)
      if (!rows.length) {
        log('extract', target, '...')
        await api(`/episodes/${ep.id}/extract`, { target })
        await until(async () => {
          const status = (await api(`/episodes/${ep.id}/extract-status`))[target]
          if (status?.status === 'error') throw Error('extract ' + target + ': ' + status.error)
          return status?.status === 'done'
        }, 'extract ' + target, { interval: 3000, max: 200 })
        rows = await api(`/episodes/${ep.id}/${target}`)
      }
      if (!rows.length) throw Error(`提取后 ${target} 为空`)
      const row = role === 'character' ? rows.find(r => r.name === s.who) || rows[0]
        : role === 'prop' ? rows.find(r => r.name === s.prop || r.name?.includes(s.prop?.slice(1))) || rows[0]
        : rows.find(r => (r.location || '').includes(s.place.slice(0, 4))) || rows[0]
      log('assets', target, rows.map(r => r.name || r.location).join(' | '), '-> use', row.id, row.name || row.location)

      // 2) 生图（后端会自动补齐该资产的最终提示词：prompt_generator → save_*_final_prompt）
      let taskId = redo ? null : prev?.taskId
      if (taskId) {
        // 上一次留着的任务若已失败（例如被后端热重载打断），重新提交一次
        const prevTask = await api('/tasks/' + taskId).catch(() => null)
        if (!prevTask || prevTask.status === 'failed') {
          log('prev task unusable, resubmit:', taskId, prevTask?.status || 'missing', prevTask?.errorMsg || '')
          taskId = null
        }
      }
      if (!taskId) {
        log('generate-image', role, row.id, IMAGE_MODEL)
        const task = await api(`/${target}/${row.id}/generate-image`, { episode_id: ep.id, config_id: IMAGE_CONFIG_ID, model: IMAGE_MODEL }, 'POST', 900000)
        taskId = task.image_generation_id
        st.assets[role] = { id: row.id, taskId, name: row.name || row.location }
        await saveState()
        log('image task', taskId)
      }
      const task = await until(async () => {
        const t = await api('/tasks/' + taskId)
        if (t?.status === 'failed') throw Error(`task ${taskId} failed: ${t.errorMsg || t.error_msg || t.error || ''}`)
        return t?.status === 'completed' ? t : null
      }, 'image task ' + taskId, { interval: 4000, max: 225 })
      const params = JSON.parse(task.params || '{}')
      const fresh = (await api(`/episodes/${ep.id}/${target}`)).find(r => r.id === row.id)
      if (!fresh?.image_url) throw Error('任务完成但没有 image_url')
      const buf = await downloadAsset(fresh.image_url)
      const local = resolve(root, value, role + '.png')
      await mkdir(resolve(root, value), { recursive: true })
      const meta = await sharp(buf).png().toFile(local)
      // 风格选择器的角色/场景/道具样张（与既有样张同尺寸规范）
      await sharp(buf).resize(378, 250, { fit: 'cover', position: 'attention' }).webp({ quality: 80 })
        .toFile(resolve(stylesDir, `${value}-${role}.webp`))
      st.assets[role] = {
        id: row.id, taskId, name: row.name || row.location,
        image_url: fresh.image_url, local, width: meta.width, height: meta.height,
        model: task.model, styleReference: params.styleReference || null,
        promptHasStyle: typeof task.prompt === 'string' && task.prompt.startsWith(s.prompt),
        promptHead: typeof task.prompt === 'string' ? task.prompt.slice(0, 160) : '',
      }
      await saveState()
      log('image saved', value, role, meta.width + 'x' + meta.height, 'styleRef=' + st.assets[role].styleReference, 'promptHasStyle=' + st.assets[role].promptHasStyle)
    }
    st.done = true
    await saveState()
    report.push({ style: value, name: s.name, dramaId: st.dramaId, episodeId: st.episodeId, assets: st.assets })
    log('DONE', value)
  } catch (err) {
    log('FAILED', value, String(err?.message || err))
    st.error = String(err?.message || err)
    await saveState()
    report.push({ style: value, error: st.error, assets: st.assets })
    if (process.env.STOP_ON_ERROR) break
  }
}
await writeFile(resolve(root, 'results.json'), JSON.stringify(report, null, 2))
console.log('ALL FINISHED', report.map(r => r.style + (r.error ? ':FAIL' : ':OK')).join(', '))
