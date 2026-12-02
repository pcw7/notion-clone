/**
 * AI 채팅 — 답을 페이지로 · 대화 찾기 · 고정의 순수 부분 (QA-3 · F-10-17 · DB 없음)
 *
 *   ① 답 → 블록: AI-2 와 같은 변환(헤딩 · 목록 · 코드) · 인용 `[n]` 은 지금 볼 수 있는 출처만 그 블록의 링크 · 볼 수 없는 것 · 없는 번호 ·
 *      코드 안 · 이미 링크인 글은 글 그대로 · 묶음 `[1, 2]` 은 번호마다 · 꾸밈은 그대로
 *   ② 검색어 정규화 · 걸린 메시지의 한 줄 · 칠하기(대소문자 · 정규식 글자) · 고정 칸 가르기(고정한 시각의 내림차순)
 *   ③ 화면 쪽 요청 — 찾기 · 고정(409 → pin_limit) · 페이지로 저장(거부의 말)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { aiAnswerBlocks } from '../editor/ai-insert.ts'
import { CHAT_PIN_LIMIT_NOTE, chatSavePageMessage, saveChatAnswerPage, searchChats, sendChatPin } from './chat-client.ts'
import { chatAnswerBlocks, type ChatPageSource } from './chat-page.ts'
import { CHAT_SEARCH_QUERY_MAX, chatSearchSnippet, highlightParts, normalizeChatSearch, splitPinned } from './chat-shared.ts'

const WS = '00000000-0000-4000-8000-000000000001'
const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const B1 = 'bbbbbbbb-1111-4111-8111-111111111111'
const B2 = 'bbbbbbbb-2222-4222-8222-222222222222'

const SOURCES: ChatPageSource[] = [
  { n: 1, pageId: P1, blockId: B1, viewable: true },
  { n: 2, pageId: P2, blockId: B2, viewable: false },
]

/** 블록의 글 조각 — `[글, 링크]` 로(꾸밈은 따로 본다). */
const runsOf = (b: EditorBlock) => b.title.map((r) => [r.text?.content ?? '', r.text?.link?.url ?? null])
const plainOf = (b: EditorBlock) => b.title.map((r) => r.text?.content ?? '').join('')

test('★ ① 인용 — 지금 볼 수 있는 출처만 그 구절의 블록 링크 · 볼 수 없는 출처 · 없는 번호는 글 그대로(제목을 싣지 않는다)', () => {
  const out = chatAnswerBlocks(WS, '출시는 금요일입니다 [1]. 담당은 김 대리입니다 [2]. 없는 번호 [7].', SOURCES)
  assert.equal(out.blocks.length, 1)
  assert.equal(out.blocks[0]!.type, 'paragraph')
  assert.deepEqual(runsOf(out.blocks[0]!), [
    ['출시는 금요일입니다 ', null],
    ['[1]', `/w/${WS}/${P1}#${B1}`],
    ['. 담당은 김 대리입니다 [2]. 없는 번호 [7].', null],
  ])
  assert.equal(plainOf(out.blocks[0]!), '출시는 금요일입니다 [1]. 담당은 김 대리입니다 [2]. 없는 번호 [7].', '글은 바뀌지 않는다')
  assert.deepEqual([out.linked, out.unlinked], [1, 1])
  assert.equal(out.blocks[0]!.title[1]!.href, `/w/${WS}/${P1}#${B1}`, '응답용 href 도 같은 주소')
})

test('① 변환은 AI-2 와 같은 것 — 헤딩 · 목록 · 코드 블록 · 할 일 · 블록 수와 글이 같다(링크만 더해진다)', () => {
  const md = '## 요약 [1]\n\n- 첫째 [1]\n- 둘째\n\n```js\nconst a = [1]\n```\n\n- [ ] 할 일 [1]\n'
  const plain = aiAnswerBlocks(md)
  const out = chatAnswerBlocks(WS, md, SOURCES)
  assert.deepEqual(
    out.blocks.map((b) => [b.type, plainOf(b)]),
    plain.map((b) => [b.type, plainOf(b)]),
  )
  assert.deepEqual(out.blocks.map((b) => b.type), ['heading_2', 'bulleted_list_item', 'bulleted_list_item', 'code', 'to_do'])
  const code = out.blocks.find((b) => b.type === 'code')!
  assert.ok(code.title.every((r) => r.text?.link == null), '코드 블록 안의 [1] 은 링크가 아니다')
  assert.equal(out.linked, 3, '헤딩 · 목록 · 할 일의 [1]')
})

test('① 코드 꾸밈 · 이미 링크인 글 · 묶음 [1, 2] · 굵게 안의 인용', () => {
  const out = chatAnswerBlocks(WS, '`[1]` 은 코드 · [링크 [1]](https://example.com) · 묶음 [1, 2] · **굵게 [1]**', SOURCES)
  const runs = out.blocks[0]!.title as RichTextRun[]
  const linked = runs.filter((r) => r.text?.link?.url === `/w/${WS}/${P1}#${B1}`)
  assert.equal(linked.length, 2, '묶음의 1 · 굵게 안의 [1] 만')
  assert.equal(linked[0]!.text?.content, '1', '묶음은 번호만 링크 — 괄호 · 쉼표는 글')
  assert.equal(linked[1]!.text?.content, '[1]')
  assert.equal(linked[1]!.annotations.bold, true, '꾸밈은 그대로')
  const code = runs.find((r) => r.annotations.code)!
  assert.equal(code.text?.link ?? null, null)
  assert.equal(runs.find((r) => r.text?.content.includes('링크'))?.text?.link?.url, 'https://example.com', '이미 링크인 글은 그 링크 그대로')
  assert.equal(runs.map((r) => r.text?.content ?? '').join(''), '[1] 은 코드 · 링크 [1] · 묶음 [1, 2] · 굵게 [1]')
})

test('① 블록이 없는 옛 출처는 페이지로 · 출처가 없으면 링크가 없다 · 빈 답이면 블록이 없다', () => {
  const old = chatAnswerBlocks(WS, '옛 답 [1]', [{ n: 1, pageId: P1, viewable: true }])
  assert.equal(old.blocks[0]!.title.find((r) => r.text?.link)?.text?.link?.url, `/w/${WS}/${P1}`)
  const none = chatAnswerBlocks(WS, '출처 없는 답 [1]', [])
  assert.deepEqual([none.linked, none.unlinked], [0, 0])
  assert.ok(none.blocks[0]!.title.every((r) => r.text?.link == null))
  assert.deepEqual(chatAnswerBlocks(WS, '   ', SOURCES).blocks, [])
})

test('② 검색어 — 공백을 접고 100자까지 · 비면 null', () => {
  assert.equal(normalizeChatSearch('  결재 \n 서류 '), '결재 서류')
  assert.equal(normalizeChatSearch('   '), null)
  assert.equal(normalizeChatSearch(7), null)
  assert.equal([...normalizeChatSearch('가'.repeat(150))!].length, CHAT_SEARCH_QUERY_MAX)
})

test('② 걸린 메시지의 한 줄 — 앞 40 · 뒤 80 · 잘랐으면 … · 대소문자 무시 · 공백을 접는다', () => {
  const content = `${'앞'.repeat(100)} Alpha\n결재 ${'뒤'.repeat(200)}`
  const s = chatSearchSnippet(content, 'alpha')
  assert.ok(s.startsWith('…') && s.endsWith('…'), s)
  assert.ok(s.includes('Alpha 결재'), '줄바꿈을 접는다')
  assert.equal(chatSearchSnippet('짧은 결재 글', '결재'), '짧은 결재 글')
  assert.equal(chatSearchSnippet('없는 글', '모름'), '없는 글', '못 찾으면 머리부터')
})

test('② 칠하기 — 대소문자 무시 · 여러 번 · 정규식 글자를 그대로 · 이어 붙이면 원래 글', () => {
  const parts = highlightParts('Alpha 와 alpha 와 ALPHA', 'alpha')
  assert.deepEqual(parts.filter((p) => p.hit).map((p) => p.text), ['Alpha', 'alpha', 'ALPHA'])
  assert.equal(parts.map((p) => p.text).join(''), 'Alpha 와 alpha 와 ALPHA')
  assert.deepEqual(highlightParts('a.b 와 axb', 'a.b').filter((p) => p.hit).map((p) => p.text), ['a.b'])
  assert.deepEqual(highlightParts('결재 서류', '결재'), [{ text: '결재', hit: true }, { text: ' 서류', hit: false }])
})

test('② 고정 칸 — 나중에 고정한 것이 위 · 최근 칸은 받은 차례 그대로', () => {
  const s = (id: string, pinnedAt: string | null) => ({ id, pinnedAt })
  const { pinned, recent } = splitPinned([s('a', null), s('b', '2031-01-01T00:00:00.000Z'), s('c', null), s('d', '2031-02-01T00:00:00.000Z')])
  assert.deepEqual(pinned.map((x) => x.id), ['d', 'b'])
  assert.deepEqual(recent.map((x) => x.id), ['a', 'c'])
})

test('③ 화면 쪽 요청 — 찾기 · 고정(409 → pin_limit) · 페이지로 저장(부모 · 거부의 말)', async () => {
  let url = ''
  let init: RequestInit | undefined
  const reply = (status: number, body: unknown) => async (u: string, i: RequestInit) => {
    url = u
    init = i
    return Response.json(body, { status })
  }
  assert.deepEqual(await searchChats('ws', '결재 서류', undefined, reply(200, { ok: true, sessions: [] })), [])
  assert.equal(url, '/api/workspaces/ws/ai/chat/sessions?q=%EA%B2%B0%EC%9E%AC%20%EC%84%9C%EB%A5%98')
  assert.equal(await searchChats('ws', 'x', undefined, reply(403, { ok: false })), null)

  const pinned = await sendChatPin('ws', 's1', true, reply(200, { ok: true, session: { id: 's1', pinnedAt: '2031-01-01T00:00:00.000Z' } }))
  assert.ok(pinned.ok)
  assert.deepEqual(JSON.parse(String(init?.body)), { pinned: true })
  assert.equal(init?.method, 'PATCH')
  assert.deepEqual(await sendChatPin('ws', 's1', true, reply(409, { ok: false, error: 'pin_limit', limit: 10 })), { ok: false, error: 'pin_limit' })
  assert.deepEqual(await sendChatPin('ws', 's1', false, reply(404, { ok: false })), { ok: false, error: 'not_found' })
  assert.ok(CHAT_PIN_LIMIT_NOTE.includes('10개'))

  assert.deepEqual(await saveChatAnswerPage('ws', 'm1', null, reply(200, { ok: true, pageId: P1, linked: 1, unlinked: 0 })), { ok: true, pageId: P1 })
  assert.equal(url, '/api/workspaces/ws/ai/chat/messages/m1/page')
  assert.deepEqual(JSON.parse(String(init?.body)), { parentPageId: null })
  assert.deepEqual(await saveChatAnswerPage('ws', 'm1', P2, reply(403, { ok: false, error: 'cannot_create' })), { ok: false, error: 'cannot_create' })
  assert.deepEqual(await saveChatAnswerPage('ws', 'm1', P2, reply(500, { ok: false, error: 'boom' })), { ok: false, error: 'failed' })
  assert.match(chatSavePageMessage('cannot_create'), /권한이 없습니다/)
  assert.match(chatSavePageMessage('parent_not_found'), /휴지통/)
})
