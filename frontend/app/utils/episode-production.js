import { sheetRequest, gridVideoRequest, canMatchFrame, timelineIssues } from './shot-production.js'
// The server owns saved work. A poll may repeat a GET, never a paid POST.
const kinds = ['characters', 'scenes', 'props']
const labels = { characters: '角色', scenes: '场景', props: '道具' }
const imageOf = asset => asset?.image_url || asset?.imageUrl
const gridOf = shot => shot.composed_image || shot.composedImage
const videoOf = shot => shot.video_url || shot.videoUrl
const check = (ok, message) => { if (!ok) throw new Error(message) }

export async function produceEpisode(api, options) {
  const { dramaId, episodeId, text, image, video, ratio, timing, duration, count, limit,
    maxImages, maxVideos, progress, signal, narrator, verifyImage, verifyMovie } = options
  const ep = '/episodes/' + episodeId
  const live = () => check(!signal.aborted, '已停止后续提交，已提交的任务仍可在任务列表中查看')
  const step = name => { live(); progress(name) }
  const submit = (path, data) => { live(); return api.post(path, data) }
  async function wait(read) {
    const until = Date.now() + 90 * 60 * 1000
    while (Date.now() < until) {
      live()
      const value = await read()
      if (value) return value
      await new Promise(resolve => setTimeout(resolve, 3000))
    }
    throw new Error('等待超时，请在任务列表核对原订单，未重新提交')
  }
  const episode = async () => (await api.get('/dramas/' + dramaId)).episodes.find(e => e.id === episodeId)
  const boards = async () => (await api.get(ep + '/storyboards')).sort((a,b) => a.storyboard_number - b.storyboard_number)
  const chat = (type, message) => submit('/agent/' + type + '/chat', {
    ...text, drama_id: dramaId, episode_id: episodeId, message: timing + '\n' + message,
  })
  const tasks = async () => (await api.get(ep + '/generation-tasks')).tasks.sort((a,b) => b.id - a.id)
  const waitTask = id => wait(async () => {
    const task = await api.get('/tasks/' + id)
    check(task.status !== 'failed', '任务 #' + id + ' 失败，已停止，请先核对原订单。' + (task.error_msg || task.errorMsg || ''))
    return task.status === 'completed'
  })
  step('检查原文与任务记录')
  check([maxImages, maxVideos, limit].every(n => Number.isSafeInteger(n) && n >= 0), '请设置有效的任务上限')
  check(['16:9','9:16'].includes(ratio), '一键制作目前支持 16:9 和 9:16，请先核对项目画幅')
  const current = await episode()
  check(current, '找不到当前集')
  let shots = await boards()
  const script = e => (e.script_content || e.scriptContent || '').trim()
  if (!shots.length && !script(current)) {
    check(current.content?.trim(), '请先录入原文或标准剧本')
    step('改编标准剧本')
    await chat('script_rewriter', '阅读本集原文，忠实改编为可拍摄的标准剧本，保留开头动机、因果和结尾，调用 save_script 保存。')
    check(script(await episode()), '标准剧本未保存')
  }
  const assets = {}
  for (const kind of kinds) {
    const path = ep + '/' + kind
    assets[kind] = await api.get(path)
    if (!shots.length && !assets[kind].length) {
      step('从标准剧本提取' + labels[kind])
      const status = async () => (await api.get(ep + '/extract-status'))[kind]
      const previous = await status()
      if (previous?.status !== 'running' && previous?.status !== 'done')
        await submit(ep + '/extract', { ...text, target: kind })
      await wait(async () => {
        const state = await status()
        check(state?.status !== 'error', state?.error || labels[kind] + '提取失败')
        return state?.status === 'done'
      })
      assets[kind] = await api.get(path)
    }
  }
  if (!shots.length) {
    step('拆分镜头')
    await chat('storyboard_breaker', '读取 read_storyboard_context，按剧本顺序拆分并保存，逐段绑定出镜角色、场景与道具 ID，写全 video_prompt。另在 result 中记录接剪状态与时间跳切，image_prompt 记录九个依次发生的视觉瞬间。每段 2–4 镜，最后动作和下一段首帧承接，覆盖原作结尾。')
    shots = await boards()
    check(shots.length, '没有生成分镜')
    await submit(ep + '/snapshots', { type: 'storyboards', label: '一键制作 · 优化前' })
    step('优化分镜与衔接')
    await chat('storyboard_optimizer', '原地逐段调用 update_storyboard 优化 description、video_prompt。保留段数、时长与绑定。对照 original_ending 和标准剧本核对收尾，修正因果遗漏。逐段校验时间从零连续到结束，核对动作落点、视线、轴线、光向、服装、道具与对白接续。同步更新 image_prompt 九个关键瞬间，result 写明跳切或接剪动作。')
    const optimized = await boards()
    check(shots.length === optimized.length && shots.every((s,i) => s.id === optimized[i].id), '优化改变了原分镜结构，已暂停')
    shots = optimized
  }
  check(!count || shots.length === count, '分镜数量与本集设置不符，请核对分镜')
  check(shots.length, '当前没有可制作的分镜')
  const flagged = shots.find(s => s.result?.trim().startsWith('【待核对】'))
  check(!flagged, '分镜 ' + flagged?.storyboard_number + ' · ' + flagged?.result + '。请在九格与衔接设置中核对')
  const selected = limit ? shots.slice(0, limit) : shots
  const pending = selected.filter(s => !videoOf(s))
  const inventory = new Map()
  for (const kind of kinds) for (const item of assets[kind]) {
    if (kind === 'characters' && narrator(item)) continue
    inventory.set(kind + item.id, {kind, item})
  }
  const missing = [...inventory.values()].filter(a => !imageOf(a.item))
  const references = shot => {
    const items = []
    function include(kind, id) {
      const entry = inventory.get(kind + id)
      if (!entry && kind === 'characters' && assets.characters.some(c => c.id === id && narrator(c))) return
      check(entry, '分镜 ' + shot.storyboard_number + ' 缺少绑定的' + labels[kind] + '，请修复后继续')
      const styling = kind === 'characters' && shot.character_stylings?.[id]
      const item = styling ? entry.item.stylings?.find(s => s.id === Number(styling)) : entry.item
      check(!styling || imageOf(item), '请先补齐指定造型图')
      items.push(imageOf(item))
    }
    for (const id of shot.character_ids || []) include('characters', id)
    include('scenes', shot.scene_id)
    for (const id of shot.prop_ids || []) include('props', id)
    return [...new Set(items)]
  }
  step('核对资产、分镜时长和任务上限')
  const grids = pending.filter(s => !gridOf(s))
  const images = (pending.length ? missing.length : 0) + grids.length
  check(images <= maxImages, '需新增 ' + images + ' 张图片，超出本次上限，未提交图片或视频')
  let parts = 0
  const plans = new Map()
  for (const [i,s] of selected.entries()) {
    check(s.storyboard_number === i+1 && s.duration > 0 && (!duration || s.duration === duration), '分镜顺序或时长不符合本集设置')
    if (videoOf(s)) continue
    check(s.video_prompt?.trim(), '分镜 ' + (i+1) + ' 缺少视频提示词')
    const issues = timelineIssues(s)
    check(!issues.length, '分镜 ' + (i+1) + ' · ' + issues.join('，') + '。请先优化时间轴')
    references(s)
    const plan = await submit('/tasks/video-plan', { ...video, duration: s.duration })
    check(plan.parts?.length && plan.parts.reduce((n,p) => n + Number(p.duration),0) === s.duration, '视频时长计划异常')
    parts += plan.parts.length
    plans.set(s.id, plan)
  }
  check(parts <= maxVideos, '拆分后需 ' + parts + ' 个视频任务，超出本次上限，未提交图片或视频')
  // Do not buy a replacement for a failed, in-flight, or undelivered order.
  const guard = (rows, matches) => {
    const previous = rows.find(matches)
    check(!previous, '已有任务 #' + previous?.id + '，结果尚未写回。请在任务列表核对，未重复下单')
  }
  const assetMatch = ({kind,item}) => row => row.type === 'image' && !row.styling_id && row[kind.slice(0,-1)+'_id'] === item.id
  const shotMatch = (s,type) => row => row.type === type && row.storyboard_id === s.id &&
    (type === 'video' || JSON.parse(row.params || '{}').frameType === 'storyboard_grid')
  // Check existing grids before any new image order, including after importing a cloud project.
  for (const s of pending) if (gridOf(s)) await verifyImage(gridOf(s), '16:9')
  const history = await tasks()
  for (const s of pending) guard(history, shotMatch(s,'video'))
  for (const s of grids) guard(history, shotMatch(s,'image'))
  if (pending.length) for (const asset of missing) guard(history, assetMatch(asset))
  if (pending.length) for (const asset of missing) {
    const {kind,item} = asset
    step('补齐' + labels[kind] + ' · ' + (item.name || item.location))
    guard(await tasks(), assetMatch(asset))
    const job = await submit('/' + kind + '/' + item.id + '/generate-image', {
      ...image, episode_id: episodeId, text_model: text.model, text_config_id: text.config_id,
    })
    await waitTask(job.image_generation_id)
    const updated = (await api.get(ep + '/' + kind)).find(a => a.id === item.id)
    check(imageOf(updated), '图片尚未写回资产')
    asset.item = updated
    await verifyImage(imageOf(updated))
  }
  for (const s of grids) {
    step('生成九宫格 · 分镜 ' + s.storyboard_number)
    const refs = references(s)
    check(refs.length && refs.every(Boolean), '参考图缺失')
    guard(await tasks(), shotMatch(s,'image'))
    const job = await submit('/tasks', { ...image, ...sheetRequest(dramaId,s,refs) })
    await waitTask(job.id)
    Object.assign(s,(await boards()).find(b => b.id === s.id))
    check(gridOf(s), '九宫格未写回，已暂停')
  }
  for (const s of grids) await verifyImage(gridOf(s), '16:9')
  for (const [i,s] of selected.entries()) {
    if (videoOf(s)) continue
    step('生成视频 · 分镜 ' + (i+1))
    guard(await tasks(), shotMatch(s,'video'))
    const plan = plans.get(s.id)
    const continuation = canMatchFrame(selected[i-1],s,plan.protocol || plan.provider)
    const job = await submit('/tasks', { ...video, ...gridVideoRequest(dramaId,s,gridOf(s),ratio,continuation) })
    const ids = job.split?.task_ids || [job.id]
    check(ids.length === plan.parts.length, '实际拆分数量变动，请核查任务')
    for (const id of ids) await waitTask(id)
    await wait(async () => videoOf((await boards()).find(b => b.id === s.id)))
  }
  step('拼接并检查成片')
  const endpoint = '/merge' + ep + '/merge'
  const job = await submit(endpoint, { storyboard_ids:selected.map(s => s.id), burn_subtitles:false })
  const result = await wait(async () => {
    const status = await api.get(endpoint)
    check(status.id === job.merge_id && status.status !== 'failed', '合成任务异常，请查看导出记录')
    return status.status === 'completed' && status
  })
  const seconds = selected.reduce((n,s) => n + s.duration, 0)
  check(result.merged_url, '成片地址缺失')
  await verifyMovie(result.merged_url, seconds, ratio)
  return result.merged_url
}
