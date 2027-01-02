// Loaded only by the Pages build. No remote API or persistent credentials.
(() => {
  const jade=window.huobaoJade
  const key = 'huobao:pages:projects:v7:' + (jade ? jade.version+':' : '') + window.huobaoStyles.filter(s=>s.verified).map(s=>s.verified.run+'-'+s.verified.inventory.length+'-'+s.verified.assets.length).join('-')
  const samples = window.huobaoStyles
  const seed = (s, index) => {
    const v = s.verified
    if(v)s={...s,source:v.quote,script:v.script||''}
    const id = index + 1
    const date = v?.started || new Date(Date.UTC(2026,11,31,8,0,-index)).toISOString()
    const image = role => v && role!=='cover' ? '/huobao/acceptance/results/'+s.value+'/'+role+'.webp' : '/huobao/styles/' + s.value + '-' + role + '.webp'
    const asset = (role, prompt) => ({
      id, drama_id:id, episode_id:id, created_at:date, image_url:image(role),
      final_prompt:s.assetPrompts?.[role] || s.prompt + ', ' + prompt
    })
    const entries=role=>v.inventory.filter(x=>x.role===role).map((x,i)=>{
      const a=v.assets.find(a=>a.role===role&&a.name===x.name&&a.completed)
      const common={id:id*1000+i+1,drama_id:id,episode_id:id,created_at:date,image_url:a?image(role):'',final_prompt:a?.prompt||x.prompt||''}
      if(role==='character')return {...common,name:x.name,appearance:x.detail||'',role:i?'配角':'主角',stylings:[]}
      if(role==='scene')return {...common,location:x.name,prompt:x.detail||''}
      return {...common,name:x.name,description:x.detail||''}
    })
    return {
      id, title:(v?'原文实测 · ':'风格样片 · ') + s.name, style:s.value, status:'draft', aspect_ratio:'16:9',
      thumbnail:image('cover'), created_at:date, updated_at:date,
      episodes:[{ id, drama_id:id, episode_number:1, title:s.name, resolution:'720p',
        content:s.source, script_content:s.script, segment_duration_sec:10, duration:10,
        status:'draft', created_at:date, storyboards:[] }],
      characters:v?entries('character'):[{...asset('character',s.appearance+'，单人全身，素色背景'), name:s.who,role:'主角',appearance:s.appearance,stylings:[]}],
      scenes:v?entries('scene'):[{...asset('scene',s.place+'，'+s.description+'，空镜'),location:s.place,prompt:s.description}],
      props:v?entries('prop'):[{...asset('prop',s.prop+'，单件，素色背景'),name:s.prop,description:s.prop}]
    }
  }
  function pilot(p){
    const id=98001, date=p.updated, media=file=>file?'/huobao/jade/'+file:''
    const entries=role=>p.assets.filter(x=>x.role===role).map(a=>{
      const common={id:id*1000+a.id,drama_id:id,episode_id:id,created_at:date,image_url:media(a.file),final_prompt:a.prompt||''}
      if(role==='scene')return {...common,location:a.name,prompt:a.detail}
      if(role==='character')return {...common,name:a.name,appearance:a.detail,stylings:[]}
      return {...common,name:a.name,description:a.detail}
    })
    const characters=entries('character'),scenes=entries('scene'),props=entries('prop')
    const convert=n=>id*1000+n
    const storyboards=p.boards.map(b=>{
      const character_ids=b.character_ids.map(convert),prop_ids=b.prop_ids.map(convert)
      return {...b,id:convert(b.storyboard_number),episode_id:id,scene_id:convert(b.scene_id),character_ids,prop_ids,
        characters:characters.filter(x=>character_ids.includes(x.id)),props:props.filter(x=>prop_ids.includes(x.id)),
        composed_image:media(b.grid),video_url:b.clip?media(b.clip).slice(1):null,created_at:date}
    })
    return {id,title:p.title,style:p.style,status:'draft',aspect_ratio:'9:16',description:p.source,
      thumbnail:'/huobao/styles/3d-jade-cover.webp',created_at:date,updated_at:date,characters,scenes,props,
      episodes:[{id,drama_id:id,episode_number:1,title:'莲花重生',resolution:'1080p',content:p.quote,script_content:p.script,
        segment_duration_sec:30,storyboard_count:3,duration:90,status:'draft',created_at:date,storyboards}]}
  }
  const load = () => {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null')
    if (!saved) return [...(jade?[pilot(jade)]:[]),...samples.map(seed)]
    const existing = jade && saved.find(p => p.id === 98001)
    if (existing) {
      const current = pilot(jade)
      for (const shot of existing.episodes[0]?.storyboards || []) {
        const fresh = current.episodes[0].storyboards.find(s => s.id === shot.id)
        if (fresh && shot.description === fresh.description && shot.video_prompt === fresh.video_prompt) {
          shot.image_prompt ??= fresh.image_prompt
          shot.result ??= fresh.result
        }
      }
      for (const kind of ['characters','scenes','props']) {
        for (const asset of existing[kind] || []) {
          const fresh = current[kind].find(a => a.id === asset.id)
          if (fresh?.image_url && !asset.image_url) {
            asset.image_url = fresh.image_url
            asset.final_prompt ||= fresh.final_prompt
          }
        }
      }
    }
    return saved
  }
  window.huobaoCatalog = JSON.parse(sessionStorage.getItem(key + ':catalog') || 'null') || window.huobaoCatalog
  const original = window.fetch.bind(window)
  const reply = data => Response.json({ code: 200, data })
  window.fetch = async (input, options = {}) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href)
    if (!url.pathname.startsWith('/api/')) return original(input, options)
    const path = url.pathname.slice('/api/v1'.length)
    const method = options.method || 'GET'
    const items = load()
    if (path === '/settings/tours-seen') return reply({ seen: ['index','detail','episode','assets','settings'] })
    if (path === '/auth/status') return reply({ required: false })
    if (path === '/style-presets') return reply(samples.map(({value,name,description,prompt},i) => ({id:i+1,value,name,description,prompt,is_active:true})))
    if (path === '/dramas' && method === 'GET') return reply({ items })
    if (path === '/assets' && method === 'GET') {
      const assets = items.flatMap(d => ['character','scene','prop'].flatMap(role =>
        d[role+'s'].filter(a=>a.image_url).map(a => ({
          id:role+'-'+a.id, type:'image', source_type:role, name:a.name || a.location,
          bound:true, drama_id:d.id, drama_title:d.title, episode_number:1, episode_id:a.episode_id,
          local_path:a.image_url, url:a.image_url, thumb_url:a.image_url, exists:true, missing:false, created_at:a.created_at
        }))))
      return reply({ items:assets, total:assets.length })
    }
    const save = data => {
      sessionStorage.setItem(key, JSON.stringify(items))
      return reply(data)
    }
    const lang = url.searchParams.get('lang') || 'zh'
    const catalog = window.huobaoCatalog[lang] || window.huobaoCatalog.zh
    const [, resource, id, child] = path.split('/')
    if (resource === 'skills' || resource === 'prompts') {
      const rows = catalog[resource]
      const row = rows.find(r => (r.id || r.agent_type) === decodeURIComponent(path.slice(resource.length+2)))
      if (method === 'GET') return reply(id ? row : rows)
      if (row && method === 'PUT') {
        const field = resource === 'skills' ? 'content' : 'system_prompt'
        row[field] = JSON.parse(options.body)[field]
        sessionStorage.setItem(key + ':catalog', JSON.stringify(window.huobaoCatalog))
        return reply(row)
      }
    }
    if (path === '/episodes' && method === 'POST') {
      const body = JSON.parse(options.body)
      const d = items.find(d => d.id === Number(body.drama_id))
      if (d) {
        const n = 1 + Math.max(0,...d.episodes.map(e => e.episode_number))
        const ep = { ...body, title:body.title || '第' + n + '集', id:Date.now(), episode_number:n,
          created_at:new Date().toISOString(), status:'draft', storyboards:[] }
        d.episodes.push(ep)
        return save(ep)
      }
    }
    if (resource === 'episodes' && id) {
      const d = items.find(d => d.episodes.some(e => e.id === Number(id)))
      const ep = d?.episodes.find(e => e.id === Number(id))
      if (ep) {
        if (!child && method === 'PUT') {
          Object.assign(ep, JSON.parse(options.body))
          return save(ep)
        }
        if (!child && method === 'DELETE') {
          d.episodes = d.episodes.filter(e => e !== ep)
          return save({})
        }
        if (method === 'GET') {
          if (child === 'storyboards') return reply(ep.storyboards)
          if (['characters','scenes','props'].includes(child)) return reply(ep.id === d.id ? d[child] : [])
          if (child === 'generation-tasks') return reply({tasks:[], merges:[]})
          if (child === 'video-prompts-status') return reply({status:'idle'})
          if (child === 'extract-status') return reply({})
        }
      }
    }
    if (resource === 'storyboards' && method === 'PUT') {
      const sb = items.flatMap(d => d.episodes.flatMap(e => e.storyboards)).find(s => s.id === Number(id))
      if (sb) { Object.assign(sb,JSON.parse(options.body)); return save(sb) }
    }
    if (path === '/dramas' && method === 'POST') {
      const { title, style, aspect_ratio } = JSON.parse(options.body)
      const now = new Date().toISOString()
      items.unshift({ id: Date.now(), title, style, aspect_ratio, status: 'draft', created_at: now,
        updated_at: now, characters: [], scenes: [], episodes: [], props: [] })
      return save(items[0])
    }
    const match = path.match(/^\/dramas\/(\d+)$/)
    if (match) {
      const i = items.findIndex(d => d.id === Number(match[1]))
      if (i >= 0) {
        if (method === 'GET') return reply(items[i])
        if (method === 'DELETE') return save(items.splice(i, 1)[0])
        if (method === 'PUT') {
          const { title, status } = JSON.parse(options.body)
          if (title) items[i].title = title
          if (status) items[i].status = status
          return save(items[i])
        }
      }
    }
    if (method === 'GET') return reply([])
    return Response.json({code: 403, message:'此功能需要完整后端，请在本地运行。'}, {status:403})
  }
  document.addEventListener('DOMContentLoaded', () => {
    const disableKeys = () => document.querySelectorAll('input[type=password]:not(:disabled)').forEach(input => {
      input.disabled = true
      input.placeholder = '演示版不接收 API Key'
    })
    disableKeys()
    new MutationObserver(disableKeys).observe(document.body,{childList:true,subtree:true})
    const note = document.createElement('aside')
    note.id = 'preview-note'
    const count=samples.filter(s=>s.verified).length
    note.textContent = '原文实测 '+count+'/'+samples.length+' · 其余为样片。修改仅保存在此标签页，请勿输入密钥。'
    const checks=document.createElement('a')
    checks.textContent='查看云端验收 ↗'
    checks.href='/huobao/acceptance/'
    note.append(checks)
    if(jade){
      const link=document.createElement('a')
      link.textContent='莲花重生 · 分镜与试片 ↗'
      link.href='/huobao/jade/'
      note.append(link)
    }
    document.body.append(note)
  })
})()
