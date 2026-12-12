import { test } from 'node:test'
import assert from 'node:assert/strict'

import { overlapMessages, previewOf } from './overlap-messages.ts'

test('미리보기 — 첫 줄만 · 길면 자른다 · 비면 대체 문구', () => {
  assert.equal(previewOf('안녕\n둘째 줄'), '안녕')
  assert.equal(previewOf('가'.repeat(30)), `${'가'.repeat(24)}…`)
  assert.equal(previewOf('  \n  '), overlapMessages.emptyPreview)
})

test('제목에 개수가 들어간다', () => {
  assert.equal(overlapMessages.title(2), '이 자리의 코멘트 2개')
})
