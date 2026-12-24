import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { clampSidebarWidth, readSidebarWidth, sidebarWidthCookie } from './sidebar-width.ts'

describe('사이드바 너비 (SW-1)', () => {
  it('쿠키 값 — 범위 안의 정수만 쓴다', () => {
    assert.equal(readSidebarWidth('200'), 200)
    assert.equal(readSidebarWidth('320'), 320)
    assert.equal(readSidebarWidth('480'), 480)
  })

  it('쿠키 값 — 없음 · 글자 · 소수 · 범위 밖 · 음수는 기본 폭', () => {
    for (const raw of [undefined, null, '', 'abc', '300px', '300.5', '3e2', ' 300', '199', '481', '99999', '-300']) {
      assert.equal(readSidebarWidth(raw), 256, String(raw))
    }
  })

  it('클램프 — 범위 안의 정수로', () => {
    assert.equal(clampSidebarWidth(10), 200)
    assert.equal(clampSidebarWidth(-5), 200)
    assert.equal(clampSidebarWidth(1000), 480)
    assert.equal(clampSidebarWidth(300.6), 301)
    assert.equal(clampSidebarWidth(Number.NaN), 256)
  })

  it('쿠키 한 줄 — 범위 밖의 수는 잘라 쓴다', () => {
    assert.equal(sidebarWidthCookie(999), 'nc_sbw=480; path=/; max-age=31536000; SameSite=Lax')
  })
})
