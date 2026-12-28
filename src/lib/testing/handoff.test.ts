import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'

/*
  인계 문서는 "지금 것" 만 — 지난 기록이 한 파일에 쌓여 3.2MB 가 됐던 적이 있다(HC-4). 새 세션이 가장 먼저 읽는 글이라 작아야 쓸모가 있다.
  넘치면 예산을 올리지 말고 docs/handoff/ 로 옮긴다.
*/
const ROOT = path.resolve(import.meta.dirname, '../../..')
const DOCS = path.join(ROOT, 'docs')
const read = (name: string) => readFileSync(path.join(DOCS, name), 'utf8').replace(/\r\n/g, '\n')
const between = (text: string, tag: string) => text.split(`<!-- ${tag} -->`)[1]?.split(`<!-- /${tag} -->`)[0]?.trim() ?? ''

describe('인계 문서', () => {
  const text = read('HANDOFF.md')

  it('작다 — 60KB 안', () => {
    assert.ok(Buffer.byteLength(text) <= 60 * 1024, `${Math.round(Buffer.byteLength(text) / 1024)}KB — 지난 기록은 docs/handoff/ 로 옮긴다`)
  })

  it('마지막 조각은 여섯 줄까지이고, 맨 위의 조각이 기록에도 있다', () => {
    const rows = between(text, '조각').split('\n')
    assert.ok(rows.length >= 1 && rows.length <= 6, `${rows.length}줄`)
    const [, id, pr] = /^- \*\*(.+?)\((#\d+)/.exec(rows[0]!) ?? []
    assert.ok(id && pr, rows[0])
    assert.ok(read('handoff/pieces.md').split('\n').some((row) => row.startsWith(`| ${id} |`) && row.includes(pr)), `${id}(${pr}) 의 행이 handoff/pieces.md 에 없다`)
  })

  it('다음 차례가 적혀 있다', () => assert.match(between(text, '다음'), /^1\. \S/))

  it('가리키는 파일이 모두 있다', () => {
    const missing = [...text.matchAll(/\]\(([^)#\s]+)\)/g)].map((m) => m[1]!).filter((to) => /[./]/.test(to) && !/^https?:/.test(to) && !existsSync(path.join(DOCS, to)))
    assert.deepEqual(missing, [])
  })
})
