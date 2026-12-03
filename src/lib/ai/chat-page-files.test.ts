/**
 * AI 채팅에 페이지에 있는 파일 넣기 — 채팅 이름 · 화면 쪽 말 (FI-4 · F-10-16 범위 A · DB 없음 · 공급자를 부르지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [FI-4]
 *
 *   ① 채팅 이름 — 확장자가 있으면 올린 이름 그대로 · 없으면 MIME 으로 붙인다 · 이름이 없으면 그림 · 파일 · 모르는 MIME 이면 이름만(읽기가 거부한다)
 *   ② 화면 쪽 — 409 · 404 의 한국어 말 · 열 때의 `droppedFiles`
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { chatFailureMessage, chatFailureOf, chatFileUploadMessage, chatOpenedOf } from './chat-client.ts'
import { pageFileChatName } from './chat-page-files.ts'
import { CHAT_FILE_UNVIEWABLE, CHAT_IMAGE_EXPIRED } from './chat-shared.ts'

test('① 확장자가 있으면 올린 이름 그대로 — MIME 이 달라도(내용은 읽기가 다시 본다)', () => {
  assert.equal(pageFileChatName('회의록.txt', 'text/plain'), '회의록.txt')
  assert.equal(pageFileChatName('  보고서.PDF ', 'application/pdf'), '보고서.PDF', '앞뒤 공백만 걷는다')
  assert.equal(pageFileChatName('사진.png', 'application/octet-stream'), '사진.png')
  assert.equal(pageFileChatName('v1.2 메모.md', null), 'v1.2 메모.md')
})

test('① 확장자가 없으면 MIME 으로 붙인다 · 매개변수는 뗀다 · 대소문자를 가리지 않는다', () => {
  assert.equal(pageFileChatName('회의록', 'text/plain; charset=utf-8'), '회의록.txt')
  assert.equal(pageFileChatName('포장', 'IMAGE/JPEG'), '포장.jpg')
  assert.equal(pageFileChatName('분기', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), '분기.xlsx')
  assert.equal(pageFileChatName('.env', 'text/plain'), '.env.txt', '점으로 시작하는 이름은 확장자가 아니다')
  assert.equal(pageFileChatName('끝에 점.', 'application/pdf'), '끝에 점..pdf')
})

test('① 이름이 없으면 그림 · 파일 — 모르는 MIME 이면 이름만(읽기가 unsupported_type 으로 거부한다)', () => {
  assert.equal(pageFileChatName(null, 'image/webp'), '그림.webp')
  assert.equal(pageFileChatName('', 'application/pdf'), '파일.pdf')
  assert.equal(pageFileChatName('   ', null), '파일')
  assert.equal(pageFileChatName('압축', 'application/zip'), '압축', '읽을 수 없는 형식은 확장자를 꾸며 붙이지 않는다')
  assert.equal(pageFileChatName(null, 'image/svg+xml'), '그림')
})

test('② 409 · 404 · 열 때 빠진 파일 — 한국어 말 · 상태 그대로', () => {
  assert.match(chatFileUploadMessage('already_attached'), /이미 붙어/)
  assert.match(chatFileUploadMessage('not_found'), /찾을 수 없습니다/)
  assert.deepEqual(chatFailureOf({ ok: false, error: 'already_attached' }), { kind: 'already_attached' })
  assert.match(chatFailureMessage({ kind: 'already_attached' }), /이미 붙어/)
  const opened = chatOpenedOf({ sessionId: 's', title: '제목', messageId: 'q', model: 'm', droppedFiles: ['a', 7, 'b'] })
  assert.deepEqual(opened?.droppedFiles, ['a', 'b'], '글이 아닌 것은 버린다')
  assert.equal(opened?.dropped, undefined, 'QA-4 의 범위 알림과 따로다')
  assert.equal(chatOpenedOf({ sessionId: 's', title: '제목', messageId: 'q', model: 'm' })?.droppedFiles, undefined, '없으면 없다')
  assert.notEqual(CHAT_FILE_UNVIEWABLE, CHAT_IMAGE_EXPIRED)
})
