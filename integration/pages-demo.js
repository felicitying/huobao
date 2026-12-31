// Loaded only by the Pages build. No remote API or persistent credentials.
(() => {
  const key = 'huobao:pages:projects:v1'
  const load = () => JSON.parse(sessionStorage.getItem(key) || 'null') ?? [
    { id: 1, title: '雨夜来信', style: '电影写实', status: 'draft', aspect_ratio: '16:9',
      created_at: '2026-01-01T12:00:00Z', updated_at: '2026-01-01T12:00:00Z',
      episodes: [], characters: [], scenes: [], props: [] }
  ]
  const original = window.fetch.bind(window)
  const reply = data => Response.json({ code: 200, data })
  window.fetch = async (input, options = {}) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href)
    if (!url.pathname.startsWith('/api/')) return original(input, options)
    const path = url.pathname.slice('/api/v1'.length)
    const method = options.method || 'GET'
    const items = load()
    if (path === '/settings/tours-seen') return reply({ seen: ['index','detail'] })
    if (path === '/auth/status') return reply({ required: false })
    if (path === '/style-presets') return reply(['电影写实','国风动画','水彩插画'].map(value => ({value,label:value,name:value})))
    if (path === '/dramas' && method === 'GET') return reply({ items })
    const save = data => {
      sessionStorage.setItem(key, JSON.stringify(items))
      return reply(data)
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
    const note = document.createElement('aside')
    note.id = 'preview-note'
    note.textContent = '演示版 · 项目仅保存在当前标签页，AI 生成需本地后端。请勿输入密钥或私人素材。'
    document.body.append(note)
  })
})()
