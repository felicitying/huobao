// Shared by the workbench, the episode runner and the cloud pilot.
export function sheetRequest(dramaId, shot, refs) {
  const custom = (shot.image_prompt || shot.imagePrompt || '').trim()
  const prompt = custom || [
    '依据时间轴选取九个有变化的瞬间，第一格为初始状态，第九格是下段可承接的最后姿态。每格保留主体、视线和持物，禁止复制空白面孔。按出镜顺序安排，不新增事件。',
    shot.atmosphere, shot.description, shot.video_prompt || shot.videoPrompt,
  ].filter(Boolean).join('\n')
  return { type:'image', frame_type:'storyboard_grid', drama_id:dramaId, storyboard_id:shot.id,
    size:'1920x1080', reference_images:refs, prompt }
}

export function gridVideoRequest(dramaId, shot, grid, ratio, continuation) {
  const prompt = [
    '九宫格从左向右逐行读取，按目标画幅重新构图。只输出单幅连续动态画面，不展示分格线、编号、四视图、字幕或配乐。',
    '首秒进入动作，保持角色面貌、服饰、持物手、轴线、光向及环境声连续。切镜跟随视线或动作，禁止重复表演和重复对白。对白及表情自然收尾，留动作接点，不黑场。',
    shot.atmosphere, shot.result, shot.video_prompt || shot.videoPrompt || shot.description,
  ].filter(Boolean).join('\n')
  return { type:'video', drama_id:dramaId, storyboard_id:shot.id, continue_previous:!!continuation,
    prompt, duration:Number(shot.duration), aspect_ratio:ratio, generate_audio:true, reference_image_urls:[grid] }
}

export function timelineIssues(shot) {
  const lines = (shot.video_prompt || '').split(/\r?\n/)
  let end = 0
  const issues = []
  for (const line of lines) {
    const range = line.match(/^\s*\[?\s*(\d+(?:\.\d+)?)\s*[-–—~～至]\s*(\d+(?:\.\d+)?)\s*(?:秒|s)\s*\]?\s*[：:]?\s*(.*)$/i)
    if (!range) continue
    const [start, stop] = [Number(range[1]), Number(range[2])]
    if (start !== end || stop <= start || !range[3].trim()) issues.push('第 '+end+' 秒附近存在缺口、重叠或空行')
    end = stop
  }
  if (end !== shot.duration) issues.push('时间轴应从 0 连续到 '+shot.duration+' 秒，当前到 '+end+' 秒')
  return issues
}

export function canMatchFrame(prev, shot, protocol) {
  if (!prev || protocol !== 'hxyyds' || prev.scene_id !== shot.scene_id) return false
  if (prev.time && shot.time && prev.time !== shot.time) return false
  const opening = [shot.result, shot.description?.split('\n')[0], shot.video_prompt?.split('\n')[0]].join(' ')
  return !/时间跳|跳切|闪回|转场|切场|时空转换|次日|翌日|多年后|稍后|flashback|time skip|jump cut/i.test(opening)
}
