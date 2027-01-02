/**
 * 암호가 있는 공개 링크 — 연 표시 · 돌아갈 주소 · 화면의 글 (UL-1, DB 없음)
 */

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

import { LOCKED_TITLE, unlockNoticeOf } from '../../app/p/locked-messages.ts'
import { isLinkPassword } from './link-password.ts'
import { isUnlocked, issueUnlock, NO_UNLOCK, UNLOCK_SECONDS, unlockCookieName, unlockSetCookie, type Unlocks } from './public-unlock.ts'
import { unlockBack } from './unlock-back.ts'

process.env.AUTH_SECRET ??= 'unit-test-secret-0123456789abcdef'

const TOKEN = 'AAAAAAAAAAAAAAAAAAAAAA'
const OTHER = 'BBBBBBBBBBBBBBBBBBBBBB'
const HASH = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$dGFndGFndGFndGFndGFn'
const NOW = Date.UTC(2027, 0, 1)
const ID = '11111111-2222-4333-8444-555555555555'

const jar = (name: string, value: string): Unlocks => ({ get: (asked) => (asked === name ? value : undefined) })

test('연 표시 — 같은 토큰 · 같은 해시 · 만료 전에만 열린다', () => {
  const value = issueUnlock(TOKEN, HASH, NOW)
  const held = jar(unlockCookieName(TOKEN), value)
  assert.equal(isUnlocked(held, TOKEN, HASH, NOW), true)
  assert.equal(isUnlocked(held, TOKEN, HASH, NOW + UNLOCK_SECONDS * 1000 - 1000), true)
  assert.equal(isUnlocked(held, TOKEN, HASH, NOW + UNLOCK_SECONDS * 1000), false, '7일이 지났다')
  assert.equal(isUnlocked(NO_UNLOCK, TOKEN, HASH, NOW), false)
  // 다른 토큰 — 이름이 다르고, 이름을 옮겨 적어도 서명이 다르다
  assert.equal(isUnlocked(held, OTHER, HASH, NOW), false)
  assert.equal(isUnlocked(jar(unlockCookieName(OTHER), value), OTHER, HASH, NOW), false)
  // 암호를 바꾸거나 다시 걸면 해시가 달라진다
  assert.equal(isUnlocked(held, TOKEN, HASH.replace('c2FsdHNhbHQ', 'b3RoZXJzYWx0'), NOW), false)
})

test('연 표시 — 글자 하나를 바꾸거나 모양이 틀리면 닫힌다', () => {
  const value = issueUnlock(TOKEN, HASH, NOW)
  const name = unlockCookieName(TOKEN)
  for (let at = 0; at < value.length; at += 1) {
    const changed = value.slice(0, at) + (value[at] === 'A' ? 'B' : 'A') + value.slice(at + 1)
    assert.equal(isUnlocked(jar(name, changed), TOKEN, HASH, NOW), false, `${at}번째 글자`)
  }
  const [, expires, mac] = value.split('.')
  for (const bad of ['', 'v1', `v2.${expires}.${mac}`, `v1.${Number(expires) + 1}.${mac}`, `v1.${expires}.${mac}.x`, `v1.${expires}.`, `v1.${expires}.${mac}=`]) {
    assert.equal(isUnlocked(jar(name, bad), TOKEN, HASH, NOW), false, bad)
  }
})

test('쿠키 — 이름은 토큰 해시의 12자 · 속성', () => {
  assert.match(unlockCookieName(TOKEN), /^nc_pl_[0-9a-f]{12}$/)
  assert.notEqual(unlockCookieName(TOKEN), unlockCookieName(OTHER))
  assert.equal(unlockSetCookie(TOKEN, 'v', false), `${unlockCookieName(TOKEN)}=v; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax`)
  assert.ok(unlockSetCookie(TOKEN, 'v', true).endsWith('; Secure'))
})

test('돌아갈 주소 — 허용한 네 모양만', () => {
  for (const ok of [`/p/${TOKEN}`, `/p/${TOKEN}/${ID}`, '/s/acme/about-us', `/s/acme/about-us/${ID}`]) {
    assert.equal(unlockBack(TOKEN, ok), ok)
  }
  for (const bad of [
    '//evil.example',
    '/\\evil.example',
    `//p/${TOKEN}`,
    'https://evil.example/p/x',
    `/p/${OTHER}`,
    `/p/${TOKEN}?next=//evil`,
    `/p/${TOKEN}#x`,
    `/p/${TOKEN}/`,
    `/p/${TOKEN}/report`,
    `/p/${TOKEN}/${ID}/x`,
    `/p/${TOKEN}/../../w`,
    `/p/${TOKEN}\n/x`,
    `/p/${TOKEN}%2F%2Fevil`,
    '/s/acme',
    '/s//evil.example',
    '/s/acme/about-us?x=1',
    '/s/acme/..',
    `/s/acme/about-us/not-a-uuid`,
    '/w/123',
    'p/x',
    '',
  ]) {
    assert.equal(unlockBack(TOKEN, bad), `/p/${TOKEN}`, JSON.stringify(bad))
  }
  assert.equal(unlockBack(TOKEN, null), `/p/${TOKEN}`)
  assert.equal(unlockBack(TOKEN, 3), `/p/${TOKEN}`)
})

test('암호의 길이 — 4~128자 · 앞뒤 공백은 글자다', () => {
  assert.equal(isLinkPassword('abc'), false)
  assert.equal(isLinkPassword(' ab '), true)
  assert.equal(isLinkPassword('a'.repeat(128)), true)
  assert.equal(isLinkPassword('a'.repeat(129)), false)
  assert.equal(isLinkPassword(null), false)
})

test('암호 화면의 글 — 제목은 늘 같은 글 · 안내는 아는 값만', () => {
  assert.equal(LOCKED_TITLE, '암호가 있는 페이지입니다')
  assert.equal(unlockNoticeOf('wrong'), '암호가 맞지 않습니다.')
  assert.ok(unlockNoticeOf('wait')?.includes('잠시 뒤에'))
  for (const other of [undefined, 'x', 'constructor', ['wrong']]) assert.equal(unlockNoticeOf(other), null)
})

test("연 표시를 보지 않는 'any' 는 이동 미리보기만 쓴다 — 공개 경로에서 쓰면 잠긴 본문이 샌다", () => {
  const root = new URL('../../', import.meta.url)
  const users = (readdirSync(root, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .filter((file) => /webExposureIn\([^)]*'any'\)/.test(readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8')))
    .map((file) => file.replaceAll('\\', '/'))
  assert.deepEqual(users, ['lib/block/move-page.ts'])
})
