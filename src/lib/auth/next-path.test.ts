import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { addAccountHref } from './account-set.ts'
import { loginHref, ORIGINAL_PATH_HEADER, safeNextPath, withOriginalPath } from './next-path.ts'

describe('safeNextPath — 거부', () => {
  const rejected: Array<[string, string | null | undefined]> = [
    ['/\\evil.com', '/\\evil.com'],
    ['/<TAB>/evil.com', '/\t/evil.com'],
    ['/<LF>/evil.com', '/\n/evil.com'],
    ['/<CR>/evil.com', '/\r/evil.com'],
    ['//evil.com', '//evil.com'],
    ['https://evil.com', 'https://evil.com'],
    ['javascript:alert(1)', 'javascript:alert(1)'],
    ['\\\\evil.com', '\\\\evil.com'],
    ['앞 공백', ' /w/x'],
    ['뒤쪽 백슬래시', '/w/x\\y'],
    ['DEL', '/w/\u007fx'],
    ['빈 문자열', ''],
    ['null', null],
    ['undefined', undefined],
    ['2049자', '/' + 'a'.repeat(2048)],
    ['/login', '/login'],
    ['/login?next=/w/x', '/login?next=/w/x'],
    ['/logout', '/logout'],
    ['/LOGIN/', '/LOGIN/'],
    ['/w/../login', '/w/../login'],
  ]
  for (const [name, raw] of rejected) {
    it(name, () => assert.equal(safeNextPath(raw), null))
  }
})

describe('safeNextPath — 통과', () => {
  const kept = ['/w/abc', '/w/abc/def?x=1#h', '/invite/tok', '/f/tok', '/', '/loginx', '/w/abc?next=%2Flogin']
  for (const raw of kept) {
    it(raw, () => assert.equal(safeNextPath(raw), raw))
  }
  it('2048자는 통과', () => {
    const raw = '/' + 'a'.repeat(2047)
    assert.equal(safeNextPath(raw), raw)
  })
  it('초대 · 공개 폼 · 계정 더하기가 만드는 next 는 그대로', () => {
    for (const next of ['/invite/abc-123', '/f/tok_en']) {
      assert.equal(safeNextPath(next), next)
      const href = addAccountHref({ next })
      assert.equal(safeNextPath(new URL(href, 'http://x').searchParams.get('next')), next)
    }
  })
})

describe('loginHref', () => {
  it('next 없음', () => assert.equal(loginHref(null), '/login'))
  it('mfa 만', () => assert.equal(loginHref(null, { mfa: true }), '/login?mfa=1'))
  it('next 를 인코딩한다', () => assert.equal(loginHref('/w/a/b?x=1#h'), '/login?next=%2Fw%2Fa%2Fb%3Fx%3D1%23h'))
  it('next 와 mfa 를 함께', () => assert.equal(loginHref('/w/a', { mfa: true }), '/login?next=%2Fw%2Fa&mfa=1'))
  it('안전하지 않은 next 는 빠진다', () => {
    assert.equal(loginHref('/\\evil.com'), '/login')
    assert.equal(loginHref('//evil.com', { mfa: true }), '/login?mfa=1')
    assert.equal(loginHref('/login?next=/w/x'), '/login')
  })
})

describe('withOriginalPath — proxy 가 싣는 머리', () => {
  it('클라이언트가 보낸 같은 이름의 머리를 덮어쓴다', () => {
    const incoming = new Headers({ [ORIGINAL_PATH_HEADER]: '/w/evil', 'x-other': '1' })
    const out = withOriginalPath(incoming, '/w/abc/def', '?x=1')
    assert.equal(out.get(ORIGINAL_PATH_HEADER), '/w/abc/def?x=1')
    assert.equal(out.get('x-other'), '1')
  })
  it('안전하지 않은 주소면 머리를 지운다(보낸 것도)', () => {
    const out = withOriginalPath(new Headers({ [ORIGINAL_PATH_HEADER]: '/w/evil' }), '//evil.com', '')
    assert.equal(out.get(ORIGINAL_PATH_HEADER), null)
  })
  it('클라이언트 이동의 캐시 키 _rsc 는 싣지 않는다 — 다른 쿼리는 남긴다', () => {
    assert.equal(withOriginalPath(new Headers(), '/w/a/b', '?_rsc=1x2y').get(ORIGINAL_PATH_HEADER), '/w/a/b')
    assert.equal(withOriginalPath(new Headers(), '/w/a/b', '?v=3&_rsc=1x2y').get(ORIGINAL_PATH_HEADER), '/w/a/b?v=3')
  })
  it('원본 머리를 바꾸지 않는다', () => {
    const incoming = new Headers({ [ORIGINAL_PATH_HEADER]: '/w/evil' })
    withOriginalPath(incoming, '/w/a', '')
    assert.equal(incoming.get(ORIGINAL_PATH_HEADER), '/w/evil')
  })
})
