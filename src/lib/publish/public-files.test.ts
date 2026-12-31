import assert from 'node:assert/strict'
import { test } from 'node:test'

import { publicFilesValue } from './public-files.ts'

test('공개 파일 칸은 이름만 싣는다 — 파일 id 는 없다', () => {
  const id = '6c1e0d3a-1111-4222-8333-444455556666'
  const out = publicFilesValue({ type: 'files', files: [{ id, name: '계획.pdf' }, { id: 'x', name: 3 }, null] })
  assert.deepEqual(out, { type: 'files', files: [{ name: '계획.pdf' }] })
  assert.equal(JSON.stringify(out).includes(id), false)
})

test('바깥 링크(EF-1)는 이름과 주소 — 섞인 차례 · 올린 파일의 id 는 여전히 없다', () => {
  const id = '6c1e0d3a-1111-4222-8333-444455556666'
  const url = 'https://files.example.test/a.pdf'
  const out = publicFilesValue({ type: 'files', files: [{ url, name: 'a.pdf' }, { id, name: '계획.pdf' }, { url: 'javascript:alert(1)', name: '나쁜' }] })
  assert.deepEqual(out, { type: 'files', files: [{ name: 'a.pdf', url }, { name: '계획.pdf' }, { name: '나쁜' }] })
  assert.equal(JSON.stringify(out).includes(id), false)
})

test('모양이 아니면 빈 목록', () => {
  assert.deepEqual(publicFilesValue(null), { type: 'files', files: [] })
  assert.deepEqual(publicFilesValue({ files: 'nope' }), { type: 'files', files: [] })
})
