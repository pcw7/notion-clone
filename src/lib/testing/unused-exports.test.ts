// 안 쓰는 export 가 다시 쌓이지 않는가(HC-2) — 규칙은 `unused-exports.ts` 머리말.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { test } from 'node:test'

import { walkSources } from './import-graph.ts'
import { findUnusedExports, type SourceFile } from './unused-exports.ts'

const ROOT = resolve(import.meta.dirname, '../../..')
const SELF = 'src/lib/testing/unused-exports.test.ts'

/** 쓰는 곳이 없어도 남기는 것 — `파일 이름` 마다 까닭 한 줄. 늘리기 전에 지울 수 없는지 먼저 본다. */
const KEPT: Readonly<Record<string, string>> = {}

const file = (path: string, text: string, checked = true): SourceFile => ({ path, text, checked })
const names = (files: readonly SourceFile[]) => findUnusedExports(files).map((u) => u.name)

test('어디서도 안 쓰는 함수 · 상수 · 클래스 · 형을 잡는다', () => {
  const found = findUnusedExports([
    file('src/lib/a.ts', 'export const used = 1\n\nexport async function orphan() {}\nexport class Lonely {}\nexport type Shape = 1\n'),
    file('src/lib/b.ts', "import { used } from './a'\nconsole.log(used)\n"),
  ])
  assert.deepEqual(found, [
    { path: 'src/lib/a.ts', line: 3, name: 'orphan' },
    { path: 'src/lib/a.ts', line: 4, name: 'Lonely' },
    { path: 'src/lib/a.ts', line: 5, name: 'Shape' },
  ])
})

test('시험에서만 써도 · 그 파일의 다른 줄에서만 써도 쓰는 것이다', () => {
  assert.deepEqual(names([file('src/a.ts', 'export const probe = 1\n'), file('src/a.test.ts', 'probe\n', false)]), [])
  assert.deepEqual(names([file('src/a.ts', 'export const LIMIT = 1\nconst twice = LIMIT * 2\n')]), [])
})

test('주석에만 나오는 이름은 안 쓰는 것이고, 글자열에 나오면 쓰는 것이다', () => {
  const a = file('src/a.ts', '/** ghost 를 설명한다 */\nexport const ghost = 1\n// ghost\n')
  assert.deepEqual(names([a, file('src/b.ts', '/**\n * ghost\n */\nconst x = 1 // 무관\n{/* ghost */}\n')]), ['ghost'])
  assert.deepEqual(names([a, file('scripts/run.mjs', "call('ghost')\n", false)]), [])
})

test('Next 의 규약 이름은 규약 파일에서만 뺀다', () => {
  const text = 'export const dynamic = 1\nexport async function GET() {}\n'
  assert.deepEqual(names([file('src/app/x/route.ts', text)]), [])
  assert.deepEqual(names([file('src/lib/x.ts', text)]), ['dynamic', 'GET'])
})

/** 저장소의 소스 — 따지는 것은 `src` 의 시험이 아닌 파일이고, 이름을 쓰는 곳은 시험 · `scripts` · `public` · 뿌리의 설정까지다. */
function repositoryFiles(): SourceFile[] {
  const code = (name: string) => /\.(ts|tsx|mjs|js)$/.test(name)
  const paths = [
    ...['src', 'scripts', 'public'].flatMap((dir) => walkSources(join(ROOT, dir), [], code)),
    ...readdirSync(ROOT).filter(code).map((name) => join(ROOT, name)),
  ]
  return paths.map((full) => {
    const path = relative(ROOT, full).replaceAll('\\', '/')
    const source = readFileSync(full, 'utf8')
    // 이 파일의 예외 목록 · 본보기 글자열이 "쓰는 곳"이 되지 않게 import 줄만 본다
    const text = path === SELF ? source.split('\n').filter((line) => line.startsWith('import ')).join('\n') : source
    return { path, text, checked: path.startsWith('src/') && !/\.test\.tsx?$/.test(path) }
  })
}

test('제품 코드에 안 쓰는 export 가 없다', () => {
  const files = repositoryFiles()
  // 걷는 법이 틀려 아무것도 못 읽었는데 통과하는 일을 막는다
  assert.ok(files.filter((f) => f.checked).length > 500, '제품 파일을 너무 적게 읽었다 — 걷는 법이 틀렸다')
  const unused = findUnusedExports(files)
  const key = (u: { path: string; name: string }) => `${u.path} ${u.name}`
  assert.deepEqual(
    unused.filter((u) => !Object.hasOwn(KEPT, key(u))).map((u) => `${u.path}:${u.line} ${u.name}`),
    [],
    '아무 데서도 쓰지 않는 export 다 — 쓰지 않으면 지운다',
  )
  const found = new Set(unused.map(key))
  assert.deepEqual(Object.keys(KEPT).filter((k) => !found.has(k)), [], '예외 목록에 낡은 줄이 있다 — 지웠거나 쓰게 됐으면 목록에서도 뺀다')
})
