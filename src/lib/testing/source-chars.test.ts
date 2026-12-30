// 소스 파일에 제어 문자가 글자 그대로 박혀 있지 않은가(HC-10) — NUL 하나만 있어도 grep 이 그 파일을 바이너리로 보고 건너뛴다.
// 문자열에 넣어야 하면 이스케이프로 쓴다.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { test } from 'node:test'

import { walkSources } from './import-graph.ts'

const ROOT = resolve(import.meta.dirname, '../../..')
/** 탭 · 줄바꿈(CR · LF) 말고의 제어 문자. */
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/

const linesWithControl = (text: string): number[] =>
  text.split('\n').flatMap((line, i) => (CONTROL.test(line) ? [i + 1] : []))

test('제어 문자가 있는 줄을 잡는다 — 탭 · CR 은 아니다', () => {
  assert.deepEqual(linesWithControl('a\tb\r\nc\x00d\n\x1b[0m\nok'), [2, 3])
})

test('소스 파일에 제어 문자가 없다', () => {
  const source = (name: string) => /\.(ts|tsx|mjs|js|css|sql)$/.test(name)
  const paths = ['src', 'scripts', 'db'].flatMap((dir) => walkSources(join(ROOT, dir), [], source))
  // 걷는 법이 틀려 아무것도 못 읽었는데 통과하는 일을 막는다
  assert.ok(paths.length > 500, '파일을 너무 적게 읽었다 — 걷는 법이 틀렸다')
  const found = paths.flatMap((full) =>
    linesWithControl(readFileSync(full, 'utf8')).map((line) => `${relative(ROOT, full).replaceAll('\\', '/')}:${line}`),
  )
  assert.deepEqual(found, [])
})
