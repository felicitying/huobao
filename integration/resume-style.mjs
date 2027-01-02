// A repeat dispatch must not rebill successful roles or replay a stale plan.
export function resumePlan(previous, plan) {
  if (!plan || !previous?.inventoryComplete || previous.complete ||
      !previous.script || !previous.failure || previous.run !== plan.run) return null
  const attempts = [...(previous.previous || []),previous].flatMap(x => x.assets)
  const ready = previous.assets.filter(a => a.completed)
  const roles = ['character','scene','prop'].filter(role => {
    const history = attempts.filter(a => a.role === role)
    if (!history.length) return true
    return history.length === 1 && !history[0].completed &&
      history[0].failureType === 'submission' && plan.retry === role
  })
  return roles.length ? { ready, roles } : null
}
