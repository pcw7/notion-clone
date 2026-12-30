import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { commentSummary, MAX_COMMENT_FILES, parseCommentFileIds } from './comment-files.ts'

test('글이 비고 파일만 있으면 파일 수로 말한다', () => {
  assert.equal(commentSummary('', 2), '파일 2개')
  assert.equal(commentSummary('  \n ', 1), '파일 1개')
  assert.equal(commentSummary('여기 이상해요', 2), '여기 이상해요')
  assert.equal(commentSummary('', 0), '')
})

test('fileIds — 안 주면 undefined · 셋까지 · 소문자로', () => {
  assert.equal(parseCommentFileIds(undefined), undefined)
  assert.equal(parseCommentFileIds(null), undefined)
  assert.deepEqual(parseCommentFileIds([]), [])
  const ids = [randomUUID(), randomUUID(), randomUUID()]
  assert.equal(ids.length, MAX_COMMENT_FILES)
  assert.deepEqual(parseCommentFileIds(ids), ids)
  assert.deepEqual(parseCommentFileIds([ids[0]!.toUpperCase()]), [ids[0]])
})

test('fileIds — 넷 · 겹친 id · 모르는 모양은 거절한다', () => {
  const a = randomUUID()
  assert.equal(parseCommentFileIds([a, randomUUID(), randomUUID(), randomUUID()]), null)
  assert.equal(parseCommentFileIds([a, a]), null)
  assert.equal(parseCommentFileIds([a, a.toUpperCase()]), null)
  assert.equal(parseCommentFileIds(a), null)
  assert.equal(parseCommentFileIds({ 0: a }), null)
  assert.equal(parseCommentFileIds([1]), null)
  assert.equal(parseCommentFileIds(['파일']), null)
  assert.equal(parseCommentFileIds([null]), null)
})
