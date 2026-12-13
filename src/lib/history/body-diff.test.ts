/**
 * 되돌리기가 바꾸는 블록 수 (80번 트랙 VH-1 · F-11-02 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.7 [보강 VH-1] ②
 *
 *   ① ★ 블록 id 로 더함 · 지움 · 고침을 센다
 *   ② ★ 하위 페이지 · 인라인 데이터베이스 참조는 셈에서 빠진다
 *   ③ ★ 같으면 same · 자리만 바뀐 것(순서 · 부모)도 고침이다
 *   ④ ★ 상한을 넘으면 세지 않고 many · 같은지는 본다
 *   ⑤ 묻는 상자의 말
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { textRun } from '../contracts/rich-text.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { DIFF_BLOCK_CAP, diffBodies, formatBodyDiff, markBodyChanges } from './body-diff.ts'

const para = (id: string, text: string, children: EditorBlock[] = []): EditorBlock => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children })
const ref = (id: string, type: 'page' | 'database'): EditorBlock => ({ id, type, title: [], properties: {}, format: {}, children: [] })
const doc = (...blocks: EditorBlock[]): EditorDoc => ({ blocks })

test('① ★ 더함 · 지움 · 고침을 블록 id 로 센다', () => {
  const [a, b, c, d] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  const now = doc(para(a, 'A'), para(b, 'B2'), para(d, 'D'))
  const old = doc(para(a, 'A'), para(b, 'B'), para(c, 'C'))
  assert.deepEqual(diffBodies(now, old), { added: 1, removed: 1, changed: 1, many: false, same: false })
})

test('① 속성 · 서식이 달라도 고침이다 — 키 순서는 상관없다', () => {
  const id = randomUUID()
  const same = diffBodies(
    doc({ ...para(id, 'A'), properties: { a: 1, b: 2 } }),
    doc({ ...para(id, 'A'), properties: { b: 2, a: 1 } }),
  )
  assert.equal(same.same, true)
  const other = diffBodies(doc({ ...para(id, 'A'), format: { color: 'red' } }), doc(para(id, 'A')))
  assert.deepEqual([other.changed, other.same], [1, false])
})

test('② ★ 하위 페이지 · 인라인 데이터베이스 참조는 셈에서 빠진다', () => {
  const [a, p, db] = [randomUUID(), randomUUID(), randomUUID()]
  const now = doc(para(a, 'A'), ref(p, 'page'), ref(db, 'database'))
  const old = doc(para(a, 'A'))
  assert.deepEqual(diffBodies(now, old), { added: 0, removed: 0, changed: 0, many: false, same: true })
  assert.equal(diffBodies(old, now).same, true)
})

test('③ ★ 자리만 바뀐 것은 고침이다 — 순서 · 부모', () => {
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()]
  const order = diffBodies(doc(para(a, 'A'), para(b, 'B'), para(c, 'C')), doc(para(b, 'B'), para(a, 'A'), para(c, 'C')))
  assert.deepEqual([order.added, order.removed, order.changed, order.same], [0, 0, 1, false], '하나만 옮기면 하나가 고침이다')
  const parent = diffBodies(doc(para(a, 'A', [para(b, 'B')])), doc(para(a, 'A'), para(b, 'B')))
  assert.deepEqual([parent.added, parent.removed, parent.changed, parent.same], [0, 0, 1, false], '부모가 달라진 블록')
  assert.equal(diffBodies(doc(para(a, 'A', [para(b, 'B')])), doc(para(a, 'A', [para(b, 'B')]))).same, true)
})

test('④ ★ 상한을 넘으면 세지 않고 many — 같은지는 본다', () => {
  const blocks = Array.from({ length: DIFF_BLOCK_CAP + 1 }, (_, i) => para(randomUUID(), `글 ${i}`))
  const big = doc(...blocks)
  assert.deepEqual(diffBodies(big, big), { added: 0, removed: 0, changed: 0, many: true, same: true })
  const other = doc(...blocks.slice(1))
  assert.deepEqual(diffBodies(big, other), { added: 0, removed: 0, changed: 0, many: true, same: false })
  const edge = doc(...blocks.slice(0, DIFF_BLOCK_CAP))
  assert.equal(diffBodies(edge, edge).many, false, '상한 그대로는 센다')
})

test('⑥ ★ VH-2 바뀐 곳의 id — 더해짐 · 고쳐짐(내용 · 부모 · 자리) · 지워짐은 수', () => {
  const [a, b, c, d, e] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  const prev = doc(para(a, 'A'), para(b, 'B'), para(c, 'C'))
  const next = doc(para(a, 'A'), para(b, 'B2'), para(d, 'D'))
  const m = markBodyChanges(prev, next)
  assert.deepEqual([m.added, m.changed, m.removed, m.many, m.same], [[d], [b], 1, false, false])

  const moved = markBodyChanges(doc(para(a, 'A'), para(b, 'B'), para(c, 'C')), doc(para(b, 'B'), para(a, 'A'), para(c, 'C')))
  assert.equal(moved.changed.length, 1, '하나만 옮기면 하나가 고침이다')
  assert.ok(moved.changed[0] === a || moved.changed[0] === b)

  const parent = markBodyChanges(doc(para(a, 'A', [para(b, 'B')])), doc(para(a, 'A'), para(b, 'B')))
  assert.deepEqual(parent.changed, [b], '부모가 달라진 블록')

  const nested = markBodyChanges(doc(para(a, 'A')), doc(para(a, 'A', [para(e, 'E')])))
  assert.deepEqual([nested.added, nested.changed], [[e], []])

  assert.equal(markBodyChanges(prev, prev).same, true)
})

test('⑥ 참조 블록은 id 에서도 빠진다 · 상한은 many · 수는 diffBodies 와 같다', () => {
  const [a, p] = [randomUUID(), randomUUID()]
  const m = markBodyChanges(doc(para(a, 'A')), doc(para(a, 'A'), ref(p, 'page')))
  assert.deepEqual([m.added, m.changed, m.removed, m.same], [[], [], 0, true])

  const blocks = Array.from({ length: DIFF_BLOCK_CAP + 1 }, (_, i) => para(randomUUID(), `글 ${i}`))
  const big = markBodyChanges(doc(...blocks.slice(1)), doc(...blocks))
  assert.deepEqual([big.added, big.changed, big.removed, big.many], [[], [], 0, true])

  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  const from = doc(para(ids[0]!, 'A'), para(ids[1]!, 'B'), para(ids[2]!, 'C', [para(ids[3]!, 'D')]))
  const to = doc(para(ids[1]!, 'B'), para(ids[0]!, 'A2'), para(randomUUID(), 'N'))
  const d = diffBodies(from, to)
  const k = markBodyChanges(from, to)
  assert.deepEqual([k.added.length, k.changed.length, k.removed, k.many, k.same], [d.added, d.changed, d.removed, d.many, d.same])
})

test('⑤ 묻는 상자의 말', () => {
  assert.equal(formatBodyDiff({ added: 1, removed: 2, changed: 3, many: false, same: false }), '블록 6개가 바뀝니다(더해짐 1 · 지워짐 2 · 고쳐짐 3).')
  assert.equal(formatBodyDiff({ added: 0, removed: 0, changed: 0, many: true, same: false }), '많은 블록이 바뀝니다.')
  assert.equal(formatBodyDiff({ added: 0, removed: 0, changed: 0, many: false, same: true }), '지금과 같습니다 — 되돌려도 바뀌지 않습니다.')
})
