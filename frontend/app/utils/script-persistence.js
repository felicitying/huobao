/**
 * 剧本工作台「原始内容 / 标准剧本」的服务端同步与自动保存纯逻辑（供工作台与单测共用）
 *
 * 背景：refresh() 会从服务端重新加载 episode；若直接把服务端值无条件写回本地输入框，
 * 原始内容未保存（或服务端为空）时会把用户正在编辑的本地内容清空。
 */

/**
 * 判断服务端内容变化时，本地输入框应该同步服务端值还是保留本地值。
 *
 * @param {object} params
 * @param {string|number|null|undefined} params.prevKey 上一次同步对应的剧集 key（null 表示尚未加载）
 * @param {string|number|null|undefined} params.key 当前剧集 key
 * @param {string} params.serverValue 服务端当前值
 * @param {string} params.localValue 本地输入框当前值
 * @param {string} params.lastServerValue 上一次已知的服务端值
 * @returns {'sync'|'keep'}
 */
export function resolveServerSyncAction({ prevKey, key, serverValue, localValue, lastServerValue }) {
  const server = String(serverValue ?? '')
  const local = String(localValue ?? '')
  const last = String(lastServerValue ?? '')

  // 尚未完成首次加载：服务端为空且本地已有输入时保留本地，避免清空用户刚输入的内容
  if (prevKey === null || prevKey === undefined) {
    return !server.trim() && local.trim() ? 'keep' : 'sync'
  }
  // 切换剧集：以新剧集的服务端内容为准
  if (key !== prevKey) return 'sync'
  // 服务端内容没有变化：保留本地（可能包含尚未保存的编辑）
  if (server === last) return 'keep'
  // 服务端内容被更新（如 Agent 写入或外部修改）：同步到本地
  if (server.trim()) return 'sync'
  // 服务端被清空但本地仍有内容：不清空本地，避免未保存内容丢失
  return local.trim() ? 'keep' : 'sync'
}

/** 本地值是否与服务端值不同（需要保存） */
export function hasUnsavedValue(localValue, serverValue) {
  return String(localValue ?? '') !== String(serverValue ?? '')
}

/**
 * 可 flush/cancel 的防抖任务：输入时延迟保存，离开页面或执行下一步前可立即落盘。
 *
 * @template {(...args: any[]) => any} F
 * @param {F} fn 实际执行函数
 * @param {number} delayMs 防抖延迟（毫秒）
 */
export function createDebouncedTask(fn, delayMs) {
  let timer = null
  let pendingArgs = null

  async function runPending() {
    const args = pendingArgs
    pendingArgs = null
    if (!args) return undefined
    return fn(...args)
  }

  function schedule(...args) {
    pendingArgs = args
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void runPending().catch(() => {})
    }, delayMs)
  }

  async function flush() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    return runPending()
  }

  function cancel() {
    if (timer) clearTimeout(timer)
    timer = null
    pendingArgs = null
  }

  function isPending() {
    return timer !== null
  }

  return { schedule, flush, cancel, isPending }
}
