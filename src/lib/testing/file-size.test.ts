// 큰 파일이 더 자라지 않는가(HC-6) — `src` · `scripts` 에서 1,500줄을 넘는 파일은 아래 표에 상한과 함께 적혀 있어야 한다.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { test } from 'node:test'

import { walkSources } from './import-graph.ts'

const ROOT = resolve(import.meta.dirname, '../../..')
/** 이 줄 수를 넘으면 표에 적어야 한다. */
const LARGE = 1500
/** 상한보다 이만큼 넘게 줄었으면 상한도 내린다. */
const SLACK = 200

/** 큰 파일의 상한 — 적을 때의 줄 수를 100 단위로 올린 값. **올리지 않는다**: 넘으면 나누고 나서 더한다. */
const LIMITS: Readonly<Record<string, number>> = {
  'scripts/e2e-editor.mjs': 2100,
  'scripts/e2e/sections/w8-b.mjs': 2100,
  'src/app/w/[workspaceId]/[pageId]/body-editor.tsx': 2400,
  'src/app/w/[workspaceId]/ai/chat-view.tsx': 1600,
  'src/app/w/[workspaceId]/db/[databaseId]/database-board.tsx': 1800,
  'src/app/w/[workspaceId]/db/[databaseId]/database-table.tsx': 3500,
  'src/app/w/[workspaceId]/db/[databaseId]/view-toolbar.tsx': 1800,
  'src/app/w/[workspaceId]/sidebar.tsx': 1700,
  'src/lib/database/group.ts': 1800,
  'src/lib/database/property.ts': 1600,
  'src/lib/database/view.ts': 2000,
}

function problems(counts: ReadonlyMap<string, number>, limits: Readonly<Record<string, number>>): string[] {
  const found: string[] = []
  for (const [path, lines] of counts) {
    const limit = limits[path]
    if (limit === undefined) {
      if (lines > LARGE) found.push(`${path}: ${lines}줄 — ${LARGE}줄을 넘었다. 나누고 나서 더하세요`)
    } else if (lines > limit) {
      found.push(`${path}: ${lines}줄 — 상한 ${limit}줄을 넘었다. 나누고 나서 더하세요 — 상한을 올리지 않는다`)
    } else if (lines <= LARGE) {
      found.push(`${path}: ${lines}줄 — 이제 크지 않다. 표에서 지운다`)
    } else if (limit - lines > SLACK) {
      found.push(`${path}: ${lines}줄 — 상한 ${limit}줄보다 ${SLACK}줄 넘게 줄었다. 상한도 ${Math.ceil(lines / 100) * 100}으로 내린다`)
    }
  }
  for (const path of Object.keys(limits)) if (!counts.has(path)) found.push(`${path}: 없는 파일이다. 표에서 지운다`)
  return found
}

const lineCount = (text: string) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0)

test('넘친 것 · 안 적은 큰 파일 · 낡은 상한을 잡는다', () => {
  const found = problems(
    new Map([
      ['new.ts', 1501],
      ['small.ts', 1500],
      ['over.ts', 1601],
      ['full.ts', 1600],
      ['shrunk.ts', 1799],
      ['near.ts', 1800],
      ['done.ts', 1400],
    ]),
    { 'over.ts': 1600, 'full.ts': 1600, 'shrunk.ts': 2000, 'near.ts': 2000, 'done.ts': 1600, 'gone.ts': 1600 },
  )
  assert.deepEqual(
    found.map((line) => line.split(':')[0]),
    ['new.ts', 'over.ts', 'shrunk.ts', 'done.ts', 'gone.ts'],
  )
})

test('큰 파일이 상한 안에 있다', () => {
  const source = (name: string) => /\.(ts|tsx|mjs)$/.test(name) && !/\.test\.tsx?$/.test(name)
  const paths = ['src', 'scripts'].flatMap((dir) => walkSources(join(ROOT, dir), [], source))
  const counts = new Map(paths.map((full) => [relative(ROOT, full).replaceAll('\\', '/'), lineCount(readFileSync(full, 'utf8'))]))
  // 걷는 법이 틀려 아무것도 못 읽었는데 통과하는 일을 막는다
  assert.ok(counts.size > 500, '파일을 너무 적게 읽었다 — 걷는 법이 틀렸다')
  assert.deepEqual(problems(counts, LIMITS), [])
})
