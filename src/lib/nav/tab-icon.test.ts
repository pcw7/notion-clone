/**
 * 탭 아이콘의 모양 — 플랫폼 잔여 IC-1 (F-02-05 · F-12-13)
 *
 *   ① 이모지 → SVG data URL(되풀이해 풀면 같은 글자 · 피부색 · ZWJ · 국기도 한 덩어리)
 *   ② 글자 이스케이프 — `<` `&` 가 SVG 를 깨지 않는다
 *   ③ 이미지 — 올린 파일 · 커스텀 이모지는 우리 경로 · 외부는 그 주소 + no-referrer · 워크스페이스를 모르면 null
 *   ④ 없음 → null(기본 아이콘)
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { emojiTabIconHref, tabIconLink } from './tab-icon.ts'

const PREFIX = 'data:image/svg+xml,'
const decode = (href: string) => decodeURIComponent(href.slice(PREFIX.length))
const FILE_ID = '123e4567-e89b-12d3-a456-426614174000'
const WS = '9c0b1c1e-0a4a-4a4e-8b0a-0a4a4a4e8b0a'

test('이모지 — SVG data URL 이고 글자가 한 번 그대로 들어 있다', () => {
  const href = emojiTabIconHref('🔥')
  assert.ok(href.startsWith(PREFIX))
  const svg = decode(href)
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100">/)
  assert.ok(svg.includes('>🔥</text>'))
  assert.ok(!href.includes('🔥'), 'URL 에는 퍼센트 부호화된 글자로')
})

test('이모지 — 피부색 · ZWJ · 국기 · 키캡도 한 덩어리 그대로', () => {
  for (const e of ['👍🏽', '👨‍👩‍👧‍👦', '🇰🇷', '1️⃣', '🏳️‍🌈']) {
    assert.ok(decode(emojiTabIconHref(e)).includes(`>${e}</text>`), e)
  }
})

test('이스케이프 — & < > 는 SVG 의 글자로만 들어간다', () => {
  const svg = decode(emojiTabIconHref('<&>'))
  assert.ok(svg.includes('>&lt;&amp;&gt;</text>'))
  assert.ok(!svg.includes('<&>'))
})

test('이모지 아이콘 — SVG 종류와 크기를 단다', () => {
  assert.deepEqual(
    { ...tabIconLink({ type: 'emoji', emoji: '🌱' }, WS), href: undefined },
    { href: undefined, type: 'image/svg+xml', sizes: 'any' },
  )
})

test('올린 이미지 · 커스텀 이모지 — 사이드바와 같은 우리 경로', () => {
  const file = tabIconLink({ type: 'file', file_id: FILE_ID }, WS)
  assert.ok(file !== null && file.href.startsWith(`/api/workspaces/${WS}/files/${FILE_ID}/`))
  assert.equal(file.referrerPolicy, undefined)
  const custom = tabIconLink({ type: 'custom_emoji', custom_emoji: { id: FILE_ID } }, WS)
  assert.equal(custom?.href, `/api/workspaces/${WS}/emoji/${FILE_ID}/image`)
})

test('외부 이미지 — 그 주소 · referrer 를 보내지 않는다', () => {
  assert.deepEqual(tabIconLink({ type: 'external', url: 'https://example.invalid/a.png' }, WS), {
    href: 'https://example.invalid/a.png',
    referrerPolicy: 'no-referrer',
  })
  // 워크스페이스 없이도 외부 주소는 만든다
  assert.equal(tabIconLink({ type: 'external', url: 'https://example.invalid/a.png' }, null)?.href, 'https://example.invalid/a.png')
})

test('워크스페이스를 모르면 우리 경로 아이콘은 null · 아이콘이 없어도 null', () => {
  assert.equal(tabIconLink({ type: 'file', file_id: FILE_ID }, null), null)
  assert.equal(tabIconLink({ type: 'custom_emoji', custom_emoji: { id: FILE_ID } }, ''), null)
  assert.equal(tabIconLink(null, WS), null)
})
