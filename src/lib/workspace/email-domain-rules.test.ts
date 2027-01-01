/**
 * 허용 이메일 도메인의 다듬기 · 공용 메일 — DJ-1 (순수)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { isPublicEmailDomain, normalizeEmailDomain, PUBLIC_EMAIL_DOMAINS } from './email-domain-rules.ts'

test('★ 다듬기 — 공백 · 앞의 @ · 대소문자 · 국제화 도메인은 퓨니코드', () => {
  assert.equal(normalizeEmailDomain('  Example.COM '), 'example.com')
  assert.equal(normalizeEmailDomain('@example.com'), 'example.com')
  assert.equal(normalizeEmailDomain('dev.example.co.kr'), 'dev.example.co.kr')
  assert.equal(normalizeEmailDomain('한글.kr'), 'xn--bj0bj06e.kr')
  assert.equal(normalizeEmailDomain('XN--BJ0BJ06E.kr'), 'xn--bj0bj06e.kr')
})

test('★ 틀린 것 — 빈 글 · 끝 점 · 이메일 통째 · 주소의 뒤 · 점 없는 이름 · 글이 아닌 것', () => {
  for (const bad of [
    '', '   ', '@', 'example.com.', '.example.com', 'a..com', 'someone@example.com', '@@example.com', 'example.com/path', 'example.com?x',
    'example.com:25', 'http://example.com', 'exam ple.com', 'localhost', '-a.com', 'a-.com', 'a_b.com', `${'a'.repeat(64)}.com`, `${'a.'.repeat(130)}com`, 7, null, undefined,
  ]) {
    assert.equal(normalizeEmailDomain(bad), null, `틀린 것으로 봐야 한다: ${JSON.stringify(bad)}`)
  }
})

test('★ 공용 · 일회용 메일 — 목록의 것은 모두 모양이 맞고 · 하위 도메인은 따로다', () => {
  for (const domain of ['gmail.com', 'naver.com', 'hanmail.net', 'unitel.co.kr', 'yopmail.com', 'temp-mail.org']) assert.ok(isPublicEmailDomain(domain), domain)
  assert.ok(!isPublicEmailDomain('example.com'))
  assert.ok(!isPublicEmailDomain('corp.gmail.com.example.com'))
  for (const domain of PUBLIC_EMAIL_DOMAINS) assert.equal(normalizeEmailDomain(domain), domain)
})
