/**
 * 공개 페이지 복제 화면의 문구 — DU-2 · DU-3 (순수)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { MAX_DUPLICATE_BLOCKS, MAX_DUPLICATE_PAGES } from '../../lib/block/duplicate.ts'
import { MAX_DUPLICATE_FILE_BYTES } from '../../lib/publish/duplicate-public.ts'
import { MAX_DUPLICATE_DATABASE_ROWS } from '../../lib/publish/public-database-copy-plan.ts'
import {
  DUPLICATE_LIMIT_TEXT,
  DUPLICATE_UNKNOWN_FAILURE,
  duplicateFailureMessage,
  duplicateOpenPath,
  duplicateResultMessage,
  duplicateTargetsOf,
} from './duplicate-messages.ts'

test('상한의 숫자는 서버의 것', () => {
  assert.equal(
    DUPLICATE_LIMIT_TEXT,
    `페이지 ${MAX_DUPLICATE_PAGES}개 · 블록 ${MAX_DUPLICATE_BLOCKS.toLocaleString('en-US')}개 · 데이터베이스 행 ${MAX_DUPLICATE_DATABASE_ROWS}개 · 파일 ${MAX_DUPLICATE_FILE_BYTES / 1024 / 1024}MB`,
  )
  assert.ok(duplicateFailureMessage('too_large').includes(DUPLICATE_LIMIT_TEXT))
})

test('서버가 내는 거부마다 제 문구가 있다 — 모르는 것 · 원형의 이름은 그 밖', () => {
  const codes = ['not_allowed', 'not_found', 'expired', 'too_large', 'forbidden', 'rate_limited']
  for (const code of codes) assert.notEqual(duplicateFailureMessage(code), DUPLICATE_UNKNOWN_FAILURE, code)
  for (const code of ['invalid_input', 'unsupported', 'constructor', undefined, 3]) assert.equal(duplicateFailureMessage(code), DUPLICATE_UNKNOWN_FAILURE)
})

test('너무 잦음 — Retry-After 를 분으로 올림', () => {
  assert.ok(duplicateFailureMessage('rate_limited', '61').includes('2분 뒤'))
  for (const header of [null, undefined, '', 'x', '0']) assert.ok(duplicateFailureMessage('rate_limited', header).includes('잠시 뒤'), String(header))
})

const clean = { pages: 3, truncatedDatabases: 0, skippedDatabases: 0, skippedFiles: 0 }

test('결과 — 빠진 것이 없으면 글이 없다', () => {
  assert.equal(duplicateResultMessage(clean), null)
  assert.equal(duplicateResultMessage({ ...clean, skippedDatabases: 1 }), '페이지 3개를 복제했습니다. 데이터베이스 1개는 복제하지 못해 빠졌습니다.')
  assert.equal(duplicateResultMessage({ ...clean, pages: 1, skippedFiles: 2 }), '페이지 1개를 복제했습니다. 파일 2개는 읽지 못해 빠졌습니다.')
  assert.equal(duplicateResultMessage({ ...clean, truncatedDatabases: 1 }), '페이지 3개를 복제했습니다. 데이터베이스 1개는 처음 100줄만 복제했습니다.')
  // 게시한 데이터베이스 — 페이지가 없다
  assert.equal(duplicateResultMessage({ ...clean, pages: 0, truncatedDatabases: 1 }), '데이터베이스를 복제했습니다. 데이터베이스 1개는 처음 100줄만 복제했습니다.')
})

test('사본의 주소 — 데이터베이스는 db 길', () => {
  assert.equal(duplicateOpenPath('w', { pageId: 'p', isDatabase: false }), '/w/w/p')
  assert.equal(duplicateOpenPath('w', { pageId: 'd', isDatabase: true }), '/w/w/db/d')
})

test('★ 받을 워크스페이스 — 게스트만인 곳은 없다', () => {
  const list = ['owner', 'membership_admin', 'member', 'guest'].map((role) => ({ role }))
  assert.deepEqual(duplicateTargetsOf(list).map((w) => w.role), ['owner', 'membership_admin', 'member'])
})
