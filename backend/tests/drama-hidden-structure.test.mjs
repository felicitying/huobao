import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

test('dramas expose a nullable hidden_at column with legacy-db migration', () => {
  const ddl = read('src/db/sqlite-schema.ts')
  const schema = read('src/db/schema.ts')

  assert.match(schema, /hiddenAt: text\('hidden_at'\)/)
  assert.match(ddl, /hidden_at TEXT/)
  assert.match(ddl, /PRAGMA table_info\(dramas\)/)
  assert.match(ddl, /ALTER TABLE dramas ADD COLUMN hidden_at TEXT/)
})

test('drama list hides hidden projects by default and includes them with include_hidden=1', () => {
  const route = read('src/routes/dramas.ts')

  assert.match(route, /const includeHidden = c\.req\.query\('include_hidden'\) === '1'/)
  assert.match(route, /includeHidden \? allRows : allRows\.filter\(d => !d\.hiddenAt\)/)
})

test('drama update toggles hidden without bumping updated_at for hidden-only changes', () => {
  const route = read('src/routes/dramas.ts')

  assert.match(route, /if \(body\.hidden !== undefined\) updates\.hiddenAt = body\.hidden \? now\(\) : null/)
  assert.match(route, /const hiddenOnly = body\.hidden !== undefined && Object\.keys\(updates\)\.length === 0/)
  assert.match(route, /if \(!hiddenOnly\) updates\.updatedAt = now\(\)/)
})
