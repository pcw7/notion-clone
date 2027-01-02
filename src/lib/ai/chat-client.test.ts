/**
 * AI 채팅 — 화면 쪽 스트림 읽기 (AI-6 · F-10-17 · DB 없음)
 *
 *   session → delta… → done(출처 · 남은 수) · 거부(JSON) · 도중의 error · 끊김 · 멈추기 · 출처 칩의 글
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { askFailureMessage } from './ask-client.ts'
import {
  chatFailureMessage,
  chatFailureOf,
  chatFileUploadMessage,
  chatOpenedOf,
  chatScopeDroppedNote,
  readChatFilePassage,
  sourceChipText,
  streamChat,
  uploadChatFile,
  type ChatOpened,
} from './chat-client.ts'
import { CHAT_FILE_ACCEPT, CHAT_FILE_MAX_BYTES, isFileSource, markCited, readChatSources } from './chat-shared.ts'

const PAGE = '11111111-2222-4333-8444-555555555555'
const sse = (...events: [string, unknown][]) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('')
const streamOf = (text: string, split = 7) => {
  const bytes = new TextEncoder().encode(text)
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += split) c.enqueue(bytes.slice(i, i + split))
      c.close()
    },
  })
}
const fakeFetch = (res: Response) => async () => res

test('★ session → delta… → done — 대화가 먼저 서고 조각이 차례대로 · 끝에 출처(인용 여부) · 메시지 id', async () => {
  let opened: ChatOpened | null = null
  const pieces: string[] = []
  const body = sse(
    ['session', { sessionId: PAGE, title: '알파', created: true, messageId: 'm1', model: 'fake-model-large' }],
    ['delta', { text: '마감은 ' }],
    ['delta', { text: '12월 3일 [1]' }],
    ['done', { status: 'completed', truncated: false, quota: null, sources: [{ n: 1, pageId: PAGE, title: '계획', cited: true }], messageId: 'm2', model: 'fake-model-large' }],
  )
  let sent: { url: string; body: unknown } | null = null
  const outcome = await streamChat(
    'ws',
    { sessionId: null, message: '알파?', scope: { kind: 'workspace' }, model: 'fake-model-large' },
    new AbortController().signal,
    { onOpened: (o) => (opened = o), onDelta: (t) => pieces.push(t) },
    async (url, init) => {
      sent = { url, body: JSON.parse(String(init.body)) }
      return new Response(streamOf(body), { headers: { 'content-type': 'text/event-stream' } })
    },
  )
  assert.deepEqual(sent, { url: '/api/workspaces/ws/ai/chat', body: { sessionId: null, message: '알파?', scope: { kind: 'workspace' }, model: 'fake-model-large' } })
  assert.deepEqual(opened, { sessionId: PAGE, title: '알파', created: true, messageId: 'm1', model: 'fake-model-large' })
  assert.equal(pieces.join(''), '마감은 12월 3일 [1]')
  assert.deepEqual(outcome, {
    kind: 'done',
    status: 'completed',
    truncated: false,
    quota: null,
    sources: [{ n: 1, pageId: PAGE, title: '계획', cited: true }],
    messageId: 'm2',
    model: 'fake-model-large',
  })
})

test('FX-41 — done 의 droppedPages(자리가 없어 뺀 `@` 페이지 수)를 받는다 · 0 이거나 없으면 없다', async () => {
  const read = async (done: Record<string, unknown>) => {
    const res = new Response(streamOf(sse(['done', { status: 'completed', truncated: false, quota: null, sources: [], messageId: null, model: null, ...done }])), { headers: { 'content-type': 'text/event-stream' } })
    const outcome = await streamChat('ws', { sessionId: null, message: 'q', scope: { kind: 'workspace' } }, new AbortController().signal, { onOpened: () => undefined, onDelta: () => undefined }, fakeFetch(res))
    assert.equal(outcome.kind, 'done')
    return outcome.kind === 'done' ? outcome.droppedPages : undefined
  }
  assert.deepEqual([await read({ droppedPages: 2 }), await read({ droppedPages: 0 }), await read({})], [2, undefined, undefined])
})

test('★ 조사의 단계 사건(RS-1 · event: stage)은 지금 대화 화면이 모르는 사건 — 무시하고 글 · 끝은 그대로 받는다', async () => {
  const pieces: string[] = []
  let opened = 0
  const body = sse(
    ['session', { sessionId: PAGE, title: '알파', created: true, messageId: 'm1', model: 'fake-model' }],
    ['stage', { stage: 'expand' }],
    ['stage', { stage: 'search', queries: ['알파', '마감'] }],
    ['stage', { stage: 'write', pages: 2 }],
    ['delta', { text: '보고서 [1]' }],
    ['done', { status: 'completed', truncated: false, quota: null, sources: [{ n: 1, pageId: PAGE, title: '계획', cited: true }], messageId: 'm2', model: 'fake-model' }],
  )
  const outcome = await streamChat('ws', { sessionId: null, message: '알파?', scope: { kind: 'workspace' } }, new AbortController().signal, { onOpened: () => (opened += 1), onDelta: (t) => pieces.push(t) }, async () =>
    new Response(streamOf(body), { headers: { 'content-type': 'text/event-stream' } }),
  )
  assert.equal(opened, 1)
  assert.deepEqual(pieces, ['보고서 [1]'])
  assert.equal(outcome.kind, 'done')
})

test('★ 조사(RS-2) — 요청에 mode 를 싣고 stage 사건을 onStage 로 넘긴다 · 모양이 틀린 단계는 무시', async () => {
  const stages: unknown[] = []
  let sent: unknown = null
  const outcome = await streamChat(
    'ws',
    { sessionId: null, message: '알파?', scope: { kind: 'workspace' }, mode: 'research' },
    new AbortController().signal,
    { onOpened: () => undefined, onDelta: () => undefined, onStage: (s) => stages.push(s) },
    async (_url, init) => {
      sent = JSON.parse(String(init.body))
      return new Response(
        streamOf(
          sse(
            ['stage', { stage: 'expand' }],
            ['stage', { stage: 'search', queries: ['알파', '마감'] }],
            ['stage', { stage: 'nope' }],
            ['stage', { stage: 'write', pages: 2 }],
            ['done', { status: 'completed', truncated: false, quota: null, sources: [], messageId: 'm2', model: null }],
          ),
        ),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    },
  )
  assert.deepEqual(sent, { sessionId: null, message: '알파?', scope: { kind: 'workspace' }, mode: 'research' })
  assert.deepEqual(stages, [{ stage: 'expand' }, { stage: 'search', queries: ['알파', '마감'] }, { stage: 'write', pages: 2 }])
  assert.equal(outcome.kind, 'done')
})

test('★ 빈 결과(QA-2) — done 의 status no_sources · 알림 글은 delta 로 · 출처의 블록을 읽는다 · 검색에서 물었으면 fromSearch 를 싣는다', async () => {
  const pieces: string[] = []
  const block = '66666666-7777-4888-8999-aaaaaaaaaaaa'
  let sent: unknown = null
  const empty = await streamChat(
    'ws',
    { sessionId: null, message: '없는 것?', scope: { kind: 'workspace' }, fromSearch: true },
    new AbortController().signal,
    { onOpened: () => undefined, onDelta: (t) => pieces.push(t) },
    async (_url, init) => {
      sent = JSON.parse(String(init.body))
      return new Response(
        streamOf(
          sse(
            ['session', { sessionId: PAGE, title: '없는 것?', created: true, messageId: 'm1', model: null }],
            ['delta', { text: '찾은 페이지가 없습니다. 다른 낱말로 다시 물어 보세요.' }],
            ['done', { status: 'no_sources', truncated: false, quota: null, sources: [], messageId: 'm2', model: null }],
          ),
        ),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    },
  )
  assert.deepEqual(sent, { sessionId: null, message: '없는 것?', scope: { kind: 'workspace' }, fromSearch: true })
  assert.ok(empty.kind === 'done' && empty.status === 'no_sources' && empty.sources.length === 0)
  assert.equal(pieces.join(''), '찾은 페이지가 없습니다. 다른 낱말로 다시 물어 보세요.')
  const withBlock = await streamChat('ws', { sessionId: null, message: 'q', scope: { kind: 'workspace' } }, new AbortController().signal, { onOpened: () => undefined, onDelta: () => undefined }, async () =>
    new Response(streamOf(sse(['done', { status: 'completed', sources: [{ n: 1, pageId: PAGE, title: '계획', cited: true, blockId: block }] }])), { headers: { 'content-type': 'text/event-stream' } }),
  )
  assert.ok(withBlock.kind === 'done')
  const source = withBlock.sources[0]
  assert.ok(source !== undefined && !isFileSource(source) && source.blockId === block)
})

test('★ 허용 밖의 모델(AI-7) — 400 model_not_allowed 는 그 실패 · 말은 다른 모델을 고르라', async () => {
  const handlers = { onOpened: () => undefined, onDelta: () => undefined }
  const out = await streamChat('ws', { sessionId: null, message: 'q', scope: { kind: 'workspace' }, model: 'nope' }, new AbortController().signal, handlers,
    fakeFetch(Response.json({ ok: false, error: 'model_not_allowed' }, { status: 400 })))
  assert.deepEqual(out, { kind: 'failed', failure: { kind: 'model_not_allowed' } })
  assert.equal(chatFailureMessage({ kind: 'model_not_allowed' }), '그 모델은 이 워크스페이스에서 쓸 수 없습니다 — 다른 모델을 고르세요.')
  assert.equal(chatFailureMessage({ kind: 'not_found' }), askFailureMessage({ kind: 'not_found' }), '나머지는 AI-2 의 말')
})

test('★ 거부(JSON) — 한도 · 꺼짐 · 없는 대화는 AI-2 의 실패로 · 도중의 error · 끊김은 연결 실패', async () => {
  const handlers = { onOpened: () => undefined, onDelta: () => undefined }
  const limit = await streamChat('ws', { sessionId: null, message: 'q', scope: { kind: 'workspace' } }, new AbortController().signal, handlers,
    fakeFetch(Response.json({ ok: false, error: 'ai_limit_reached', limit: 'trial', resetsAt: null }, { status: 429 })))
  assert.deepEqual(limit, { kind: 'failed', failure: { kind: 'limit', limit: 'trial', resetsAt: null } })
  const gone = await streamChat('ws', { sessionId: PAGE, message: 'q', scope: { kind: 'workspace' } }, new AbortController().signal, handlers,
    fakeFetch(Response.json({ ok: false, error: 'not_found' }, { status: 404 })))
  assert.deepEqual(gone, { kind: 'failed', failure: { kind: 'not_found' } })
  const mid = await streamChat('ws', { sessionId: null, message: 'q', scope: { kind: 'workspace' } }, new AbortController().signal, handlers,
    fakeFetch(new Response(streamOf(sse(['delta', { text: 'a' }], ['error', { error: 'ai_provider_failed', reason: 'provider_error' }])))))
  assert.deepEqual(mid, { kind: 'failed', failure: { kind: 'provider' } })
  const cut = await streamChat('ws', { sessionId: null, message: 'q', scope: { kind: 'workspace' } }, new AbortController().signal, handlers,
    fakeFetch(new Response(streamOf(sse(['delta', { text: 'a' }])))))
  assert.deepEqual(cut, { kind: 'failed', failure: { kind: 'network' } })
})

test('멈추기 — 신호가 멎으면 aborted', async () => {
  const stop = new AbortController()
  stop.abort()
  const out = await streamChat('ws', { sessionId: null, message: 'q', scope: { kind: 'workspace' } }, stop.signal, { onOpened: () => undefined, onDelta: () => undefined }, async () => {
    throw new DOMException('aborted', 'AbortError')
  })
  assert.deepEqual(out, { kind: 'aborted' })
})

test('session 사건의 모양 · 출처 칩의 글', () => {
  assert.equal(chatOpenedOf({ sessionId: 'x' }), null)
  assert.deepEqual(chatOpenedOf({ sessionId: 's', title: 't', messageId: 'm' }), { sessionId: 's', title: 't', created: false, messageId: 'm', model: null })
  // 출처 여러 개(QA-4) — 뺀 출처는 있을 때만(id 글만 · 빈 것은 없는 것과 같다)
  assert.deepEqual(chatOpenedOf({ sessionId: 's', title: 't', messageId: 'm', dropped: { pageIds: ['p', 3], teamspaceIds: ['t'] } })?.dropped, { pageIds: ['p'], teamspaceIds: ['t'] })
  assert.equal(chatOpenedOf({ sessionId: 's', title: 't', messageId: 'm', dropped: { pageIds: [], teamspaceIds: [] } })?.dropped, undefined)
  assert.equal(chatOpenedOf({ sessionId: 's', title: 't', messageId: 'm', dropped: 'x' })?.dropped, undefined)
  assert.equal(chatScopeDroppedNote(2, true), '고른 출처 중 2개를 지금 볼 수 없어 이번 답에서 뺐습니다.')
  assert.equal(chatScopeDroppedNote(1, false), '고른 출처 중 1개를 지금 볼 수 없어 범위에서 뺐습니다.')
  assert.equal(sourceChipText({ n: 2, title: '계획' }), '[2] 계획')
  assert.equal(sourceChipText({ n: 1, title: '(untitled)' }), '[1] 제목 없음')
  assert.equal(sourceChipText({ n: 1, title: ' ' }), '[1] 제목 없음')
})

// ── 붙인 파일(FI-1) ───────────────────────────────────────────────────

const FILE = 'f1111111-2222-4333-8444-555555555555'

test('★ FI-1 파일의 출처 — 저장 · 사건에서 읽고(자리가 정수가 아니면 버린다) · 인용을 적는다 · 페이지 출처와 섞인다', () => {
  const raw = [
    { n: 1, attachmentId: FILE, title: '보고서.docx', at: 120, cited: true },
    { n: 2, pageId: PAGE, title: '계획', cited: false },
    { n: 3, attachmentId: FILE, title: '보고서.docx', at: -1 },
    { n: 4, attachmentId: 'x', title: '틀림', at: 0 },
  ]
  assert.deepEqual(readChatSources(raw), [
    { n: 1, attachmentId: FILE, title: '보고서.docx', at: 120, cited: true },
    { n: 2, pageId: PAGE, title: '계획', cited: false },
  ])
  assert.deepEqual(markCited('[1] 이다', [{ n: 1, attachmentId: FILE, title: '보고서.docx', at: 0 }]), [{ n: 1, attachmentId: FILE, title: '보고서.docx', at: 0, cited: true }])
})

test('★ FI-1 올리기 — 20 MiB 를 넘으면 보내지 않는다 · 서버의 까닭을 그대로 · 모르는 것은 failed · 말은 한국어', async () => {
  let calls = 0
  const big = { size: CHAT_FILE_MAX_BYTES + 1 } as File
  assert.deepEqual(await uploadChatFile('w', big, async () => (calls++, new Response('{}'))), { ok: false, error: 'too_large' })
  assert.equal(calls, 0)
  const file = new File(['가'], 'a.docx')
  const refused = await uploadChatFile('w', file, async () => Response.json({ ok: false, error: 'content_mismatch' }, { status: 415 }))
  assert.deepEqual(refused, { ok: false, error: 'content_mismatch' })
  const odd = await uploadChatFile('w', file, async () => Response.json({ ok: false, error: 'teapot' }, { status: 418 }))
  assert.deepEqual(odd, { ok: false, error: 'failed' })
  assert.match(chatFileUploadMessage('content_mismatch'), /확장자와 맞지 않습니다/)
  assert.match(chatFileUploadMessage('encrypted'), /암호/)
  assert.match(chatFileUploadMessage('empty'), /읽을 글이 없습니다/)
  assert.match(chatFailureMessage(chatFailureOf({ error: 'attachment_not_found' })), /붙인 파일을 찾을 수 없습니다/)
  assert.match(chatFailureMessage(chatFailureOf({ error: 'chat_files_full' })), /20개까지/)
  assert.equal(await readChatFilePassage('w', FILE, 0, async () => new Response('{}', { status: 404 })), 'gone')
})

test('★ FI-2 PDF 의 거부 — 글 층 없음 · 시간 넘김은 서버의 까닭 그대로 · 한국어 말 · 받는 형식에 PDF', async () => {
  const pdf = new File(['%PDF-'], '스캔.pdf')
  assert.deepEqual(await uploadChatFile('w', pdf, async () => Response.json({ ok: false, error: 'no_text_layer' }, { status: 422 })), { ok: false, error: 'no_text_layer' })
  assert.deepEqual(await uploadChatFile('w', pdf, async () => Response.json({ ok: false, error: 'timeout' }, { status: 422 })), { ok: false, error: 'timeout' })
  // FI-3 뒤 — 그림은 읽지만 PDF 속 그림은 읽지 않는다(쪽을 그림으로 올리라고 한다)
  assert.equal(chatFileUploadMessage('no_text_layer'), '글이 없는 PDF 입니다(스캔한 문서) — PDF 속 그림은 읽지 않습니다. 쪽을 그림(PNG · JPEG)으로 올려 주세요.')
  assert.match(chatFileUploadMessage('timeout'), /PDF 를 읽는 데 너무 오래/)
  assert.match(chatFileUploadMessage('unsupported_type'), /PDF · 그림\(PNG · JPEG · GIF · WebP\)을 올릴 수 있습니다/)
  assert.ok(CHAT_FILE_ACCEPT.split(',').includes('.pdf'))
})

test('SK-3 스킬의 거부 — 404 · 400 셋이 각자의 말로 · session 사건의 skillTruncated', () => {
  assert.deepEqual(chatFailureOf({ error: 'skill_not_found' }), { kind: 'skill_unusable', reason: 'skill_not_found' })
  assert.match(chatFailureMessage(chatFailureOf({ error: 'skill_not_found' })), /고른 스킬을 찾을 수 없습니다/)
  assert.match(chatFailureMessage(chatFailureOf({ error: 'not_a_skill' })), /더 이상 스킬이 아닙니다/)
  assert.match(chatFailureMessage(chatFailureOf({ error: 'skill_empty' })), /글이 없습니다/)
  assert.equal(chatOpenedOf({ sessionId: 's', title: 't', messageId: 'm', skillTruncated: true })?.skillTruncated, true)
  assert.equal(chatOpenedOf({ sessionId: 's', title: 't', messageId: 'm', skillTruncated: false })?.skillTruncated, undefined)
})
