/**
 * AI 채팅에 그림 넣기 — 가르기 · 멀티모달 메시지 · 그림을 읽는 모델 설정 (FI-3 · F-10-16 범위 A · DB 없음 · 공급자를 부르지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [FI-3]
 *
 *   ① 가르기 — png · jpeg · gif · webp 는 내용의 머리로 받는다 · SVG(이름 · 글) · 이름만 .png 인 글 · 2.5 MiB 초과 · 움직이는 그림(GIF 여러
 *      장면 · 애니메이션 WebP · APNG) · 끊긴 짜임은 까닭과 함께 거부
 *   ② 메시지 — 그림이 없으면 공급자에 가는 본문이 그림 전과 같다(글 그대로) · 있으면 글 → (표지 → 그림)… · 출처는 `(image) 이름` 두 줄과
 *      `image: true` · 번호를 받은 그림만 질문에 붙는다 · 앞 턴의 그림은 한 줄로만
 *   ③ 설정 — `AI_VISION_MODEL` 이 없거나 비었으면 null(그림을 받지 않는다)
 *   ④ 화면 쪽 — 거부의 한국어 말 · 붙여 넣은 그림의 이름 · 저장된 출처의 `image`
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { gifBytes, jpegBytes, pngBytes, SVG_TEXT, webpBytes } from '../testing/image-fixtures.ts'
import { chatFailureMessage, chatFailureOf, chatFileUploadMessage, pastedFileName } from './chat-client.ts'
import { chatImageKindOf, checkChatImage, looksLikeSvg } from './chat-image.ts'
import {
  buildChatMessages,
  CHAT_IMAGE_ENTRY_NOTE,
  CHAT_SYSTEM_PROMPT,
  chatEarlierImagesNote,
  hasGrounding,
  type ChatFoundFile,
  type ChatFoundImage,
} from './chat-prompt.ts'
import { CHAT_FILE_ACCEPT, CHAT_IMAGE_MAX_BYTES, isChatImageFormat, markCited, readChatSources } from './chat-shared.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { chatRequestBody, messageContentOf, type ChatMessage } from './provider.ts'

const enc = new TextEncoder()
const ID = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'

test('★ ① 가르기 — 받는 넷은 내용의 머리로 형식을 정한다(그림 확장자끼리 다르면 내용의 것)', () => {
  assert.deepEqual(checkChatImage('a.png', pngBytes()), { ok: true, format: 'png' })
  assert.deepEqual(checkChatImage('a.jpg', jpegBytes()), { ok: true, format: 'jpeg' })
  assert.deepEqual(checkChatImage('a.JPEG', jpegBytes()), { ok: true, format: 'jpeg' })
  assert.deepEqual(checkChatImage('a.gif', gifBytes(1)), { ok: true, format: 'gif' })
  for (const kind of ['VP8 ', 'VP8L', 'VP8X'] as const) assert.deepEqual(checkChatImage('a.webp', webpBytes(kind)), { ok: true, format: 'webp' }, kind)
  assert.deepEqual(checkChatImage('사진.png', jpegBytes()), { ok: true, format: 'jpeg' }, 'JPEG 를 .png 로 — 내용의 형식')
  assert.equal(chatImageKindOf('a.PNG'), 'image')
  assert.equal(chatImageKindOf('a.jfif'), 'image')
  assert.equal(chatImageKindOf('a.svg'), 'svg')
  assert.equal(chatImageKindOf('a.svgz'), 'svg')
  assert.equal(chatImageKindOf('a.txt'), null)
  assert.equal(chatImageKindOf('그림'), null)
  assert.ok(['png', 'jpeg', 'gif', 'webp'].every(isChatImageFormat) && !isChatImageFormat('svg') && !isChatImageFormat('pdf'))
  assert.ok(['.png', '.jpg', '.jpeg', '.gif', '.webp'].every((e) => CHAT_FILE_ACCEPT.split(',').includes(e)) && !CHAT_FILE_ACCEPT.includes('.svg'))
})

test('★ ① 가르기 — SVG · 이름만 .png 인 글 · 2.5 MiB 초과는 까닭과 함께 거부(확장자를 믿지 않는다)', () => {
  assert.deepEqual(checkChatImage('a.svg', enc.encode(SVG_TEXT)), { ok: false, reason: 'svg_image' }, 'SVG 이름')
  assert.deepEqual(checkChatImage('a.svg', pngBytes()), { ok: false, reason: 'svg_image' }, '이름이 SVG 면 내용과 상관없이')
  assert.deepEqual(checkChatImage('a.png', enc.encode(SVG_TEXT)), { ok: false, reason: 'svg_image' }, 'SVG 의 글을 .png 로')
  assert.deepEqual(checkChatImage('a.png', enc.encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), { ok: false, reason: 'svg_image' })
  assert.ok(looksLikeSvg(enc.encode('﻿  <!-- c --><svg/>')) && !looksLikeSvg(enc.encode('<html><body>svg</body></html>')))
  assert.deepEqual(checkChatImage('a.png', enc.encode('이것은 그림이 아니라 글이다')), { ok: false, reason: 'content_mismatch' }, '이름만 .png 인 글')
  assert.deepEqual(checkChatImage('a.png', enc.encode('<html><script>alert(1)</script></html>')), { ok: false, reason: 'content_mismatch' }, '.png 라는 HTML')
  assert.deepEqual(checkChatImage('a.gif', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])), { ok: false, reason: 'content_mismatch' }, '.gif 라는 PDF')
  // 2.5 MiB — 꼭 맞으면 받고 한 바이트 넘으면 거부(줄이지 않는다)
  const fits = pngBytes({ padTo: CHAT_IMAGE_MAX_BYTES })
  assert.equal(fits.byteLength, CHAT_IMAGE_MAX_BYTES)
  assert.deepEqual(checkChatImage('a.png', fits), { ok: true, format: 'png' })
  assert.deepEqual(checkChatImage('a.png', pngBytes({ padTo: CHAT_IMAGE_MAX_BYTES + 1 })), { ok: false, reason: 'image_too_large' })
})

test('★ ① 움직이는 그림은 받지 않는다 · 끊긴 짜임은 손상', () => {
  assert.deepEqual(checkChatImage('a.gif', gifBytes(2)), { ok: false, reason: 'animated_image' }, 'GIF 두 장면')
  assert.deepEqual(checkChatImage('a.webp', webpBytes('VP8X', true)), { ok: false, reason: 'animated_image' }, '애니메이션 WebP')
  assert.deepEqual(checkChatImage('a.png', pngBytes({ animated: true })), { ok: false, reason: 'animated_image' }, 'APNG(acTL)')
  assert.deepEqual(checkChatImage('a.gif', gifBytes(0)), { ok: false, reason: 'corrupt' }, '장면이 없는 GIF')
  const png = pngBytes()
  assert.deepEqual(checkChatImage('a.png', png.subarray(0, 30)), { ok: false, reason: 'corrupt' }, 'IDAT 전에 끊긴 PNG')
  const noIhdr = new Uint8Array(png)
  noIhdr.set(enc.encode('ABCD'), 12)
  assert.deepEqual(checkChatImage('a.png', noIhdr), { ok: false, reason: 'corrupt' }, '첫 조각이 IHDR 가 아니다')
  const odd = new Uint8Array(webpBytes('VP8 '))
  odd.set(enc.encode('ALPH'), 12)
  assert.deepEqual(checkChatImage('a.webp', odd), { ok: false, reason: 'corrupt' }, '모르는 WebP 조각')
})

const config: AiConfig = {
  baseUrl: 'http://127.0.0.1:1/v1',
  apiKey: 'k',
  model: 'm',
  maxOutputTokens: 64,
  maxInputChars: 6000,
  dailyCap: 10,
  timeoutMs: 10_000,
  streamUsage: true,
  reasoningEffort: null,
  visionModel: null,
}
const DATA_URL = 'data:image/png;base64,iVBORw0KGgo='
const picture = (over: Partial<ChatFoundImage> = {}): ChatFoundImage => ({ attachmentId: ID, name: '포장 시안.png', url: DATA_URL, ...over })
const file = (over: Partial<ChatFoundFile> = {}): ChatFoundFile => ({ attachmentId: ID2, name: '메모.txt', text: '두리안 납품은 수요일이다', ...over })

test('★ ② 그림이 없으면 공급자에 가는 본문이 그림 전과 같다(글 그대로 · image_url 없음)', () => {
  const build = buildChatMessages({ question: '두리안 납품?', instructions: null, context: { files: [file()], found: [], terms: ['두리안'] }, history: [] }, 6000)
  assert.ok(build.ok)
  assert.ok(build.messages.every((m) => m.images === undefined), '그림 칸이 없다')
  const body = chatRequestBody(config, build.messages)
  // 그림 전의 꼴 — { role, content: string } 그대로
  assert.deepEqual(body.messages, build.messages.map((m) => ({ role: m.role, content: m.content })))
  assert.ok(!JSON.stringify(body).includes('image_url') && !JSON.stringify(body).includes('(image)'))
  assert.equal(messageContentOf({ role: 'user', content: 'x', images: [] }), 'x', '빈 그림 목록도 글 그대로')
})

test('★ ② 그림 턴 — 출처는 (image) 두 줄 · image: true · 질문은 글 → 표지 → 그림 · 공급자 본문은 멀티모달 꼴', () => {
  const build = buildChatMessages(
    { question: '이 포장 어때?', instructions: null, context: { images: [picture()], files: [file()], found: [], terms: [] }, history: [] },
    6000,
  )
  assert.ok(build.ok)
  // 차례: 그림 → 파일
  assert.deepEqual(build.sources[0], { n: 1, attachmentId: ID, title: '포장 시안.png', at: 0, image: true })
  assert.equal((build.sources[1] as { attachmentId: string }).attachmentId, ID2)
  const context = build.messages.at(-2)!.content
  assert.ok(context.includes(`[1] (image) 포장 시안.png\n${CHAT_IMAGE_ENTRY_NOTE}`), context)
  assert.ok(context.includes('Entries titled "(image) …" are images the user attached'), '출처 머리말이 그림을 말한다')
  const asked = build.messages.at(-1)!
  assert.equal(asked.content, '이 포장 어때?')
  assert.deepEqual(asked.images, [{ label: '[1] (image) 포장 시안.png', url: DATA_URL }])
  const body = chatRequestBody({ ...config, model: 'vision' }, build.messages) as { model: string; messages: { content: unknown }[] }
  assert.equal(body.model, 'vision')
  assert.deepEqual(body.messages.at(-1)!.content, [
    { type: 'text', text: '이 포장 어때?' },
    { type: 'text', text: '[1] (image) 포장 시안.png' },
    { type: 'image_url', image_url: { url: DATA_URL } },
  ])
  assert.ok(body.messages.slice(0, -1).every((m) => typeof m.content === 'string'), '질문 말고는 글 그대로')
  assert.equal(hasGrounding({ images: [picture()], found: [], terms: [] }), true, '그림도 근거다')
  // 인용 — 답이 [1] 을 쓰면 그 그림이 인용됐다
  assert.deepEqual(markCited('좋아 보입니다 [1]', build.sources)[0], { n: 1, attachmentId: ID, title: '포장 시안.png', at: 0, image: true, cited: true })
})

test('② 그림은 파일 몫(넷)에 든다 · 앞 턴의 그림은 한 줄로만 · 자리가 없으면 그림도 붙지 않는다', () => {
  const files = [0, 1, 2, 3].map((i) => file({ attachmentId: `3333333${i}-3333-4333-8333-333333333333`, name: `f${i}.txt` }))
  const build = buildChatMessages({ question: 'q', instructions: null, context: { images: [picture()], files, found: [], terms: [] }, history: [] }, 6000)
  assert.ok(build.ok)
  const fileSources = build.sources.filter((s) => 'attachmentId' in s)
  assert.equal(new Set(fileSources.map((s) => (s as { attachmentId: string }).attachmentId)).size, 4, '그림 하나 + 글 파일 셋')
  // 앞 턴의 그림
  const later = buildChatMessages(
    { question: 'q', instructions: null, context: { files: [file()], earlierImages: ['a.png', 'b.jpg'], found: [], terms: [] }, history: [] },
    6000,
  )
  assert.ok(later.ok)
  assert.ok(later.messages.at(-2)!.content.endsWith(`</sources>\n\n${chatEarlierImagesNote(['a.png', 'b.jpg'])}`))
  assert.ok(later.messages.every((m) => m.images === undefined), '앞 턴의 그림은 보내지 않는다')
  assert.match(chatEarlierImagesNote(['1', '2', '3', '4', '5', '6', '7'])!, /"5" and 2 more\./)
  assert.equal(chatEarlierImagesNote([]), null)
  // 자리가 모자라 출처에 들지 못한 그림은 질문에도 붙지 않는다
  const ask = (room: number) =>
    buildChatMessages({ question: 'q'.repeat(10), instructions: null, context: { images: [picture()], found: [], terms: [] }, history: [] }, CHAT_SYSTEM_PROMPT.length + 10 + room)
  const tight = ask(100)
  assert.ok(tight.ok)
  assert.equal(tight.sources.length, 0)
  assert.equal((tight.messages.at(-1)! as ChatMessage).images, undefined, '번호를 받지 못한 그림은 붙지 않는다')
  const roomy = ask(1000)
  assert.ok(roomy.ok)
  assert.equal(roomy.sources.length, 1)
  assert.equal((roomy.messages.at(-1)! as ChatMessage).images?.length, 1)
})

test('★ ③ 그림을 읽는 모델 — AI_VISION_MODEL 이 없거나 비었으면 null(그림을 받지 않는다) · 앞뒤 공백을 뗀다', () => {
  const base = { AI_BASE_URL: 'https://api.groq.com/openai/v1', AI_API_KEY: 'k', AI_MODEL: 'm' }
  assert.equal(readAiConfig(base)!.visionModel, null)
  assert.equal(readAiConfig({ ...base, AI_VISION_MODEL: '   ' })!.visionModel, null)
  assert.equal(readAiConfig({ ...base, AI_VISION_MODEL: 'x'.repeat(201) })!.visionModel, null)
  assert.equal(readAiConfig({ ...base, AI_VISION_MODEL: ' meta-llama/llama-4-scout-17b-16e-instruct ' })!.visionModel, 'meta-llama/llama-4-scout-17b-16e-instruct')
  assert.equal(readAiConfig({ ...base, AI_MODEL: '', AI_VISION_MODEL: 'v' }), null, '비전 모델만으로는 AI 가 켜지지 않는다')
})

test('④ 화면 쪽 — 거부의 한국어 말 · 턴의 거부 · 붙여 넣은 그림의 이름 · 저장된 출처의 image', () => {
  assert.equal(chatFileUploadMessage('vision_unavailable'), '그림을 읽을 모델이 설정되지 않았습니다 — 운영자에게 문의하세요.')
  assert.match(chatFileUploadMessage('svg_image'), /SVG 그림은 읽지 않습니다/)
  assert.match(chatFileUploadMessage('image_too_large'), /2\.5 MB 까지/)
  assert.match(chatFileUploadMessage('animated_image'), /움직이는 그림/)
  assert.deepEqual(chatFailureOf({ error: 'vision_unavailable' }), { kind: 'vision_unavailable' })
  assert.match(chatFailureMessage(chatFailureOf({ error: 'vision_unavailable' })), /그림을 읽을 모델이 설정되지 않았습니다/)
  assert.match(chatFailureMessage(chatFailureOf({ error: 'images_too_large' })), /합쳐 2\.5 MB 를 넘습니다/)
  const at = new Date(2026, 11, 3, 14, 5, 9)
  assert.equal(pastedFileName('image.png', 'image/png', at, 0), '붙여넣은 그림 140509.png')
  assert.equal(pastedFileName('', 'image/jpeg', at, 1), '붙여넣은 그림 140509-2.jpg')
  assert.equal(pastedFileName('image.png', 'image/svg+xml', at, 0), '붙여넣은 그림 140509.svg', 'SVG 는 SVG 로 — 서버가 까닭을 말한다')
  assert.equal(pastedFileName('보고서.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', at, 0), '보고서.docx', '이름이 있으면 그대로')
  const stored = readChatSources([
    { n: 1, attachmentId: ID, title: 'a.png', at: 0, image: true, cited: true },
    { n: 2, attachmentId: ID2, title: 'b.txt', at: 5, image: 'yes', cited: false },
  ])
  assert.deepEqual(stored, [
    { n: 1, attachmentId: ID, title: 'a.png', at: 0, image: true, cited: true },
    { n: 2, attachmentId: ID2, title: 'b.txt', at: 5, cited: false },
  ])
})
