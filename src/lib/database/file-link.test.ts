import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isFileLinkUrl, linkFileName } from './file-chip.ts'
import { fileLinkFromInput } from './file-link.ts'

test('링크의 이름 — 경로의 마지막 조각 · 퍼센트를 푼다 · 없으면 호스트', () => {
  assert.equal(linkFileName('https://files.example.test/a/b/report.pdf?x=1#y'), 'report.pdf')
  assert.equal(linkFileName('https://files.example.test/%EA%B3%84%ED%9A%8D%20%EC%95%88.pdf'), '계획 안.pdf')
  assert.equal(linkFileName('https://files.example.test/docs/'), 'docs', '끝의 / 는 건너뛴다')
  assert.equal(linkFileName('https://files.example.test/'), 'files.example.test')
  assert.equal(linkFileName('https://files.example.test:8443'), 'files.example.test:8443')
  assert.equal(linkFileName('https://files.example.test/%E0%A4%A'), '%E0%A4%A', '풀 수 없으면 그대로')
  assert.equal(linkFileName('https://files.example.test/%00'), 'files.example.test', '제어 글자만이면 호스트')
  assert.equal(linkFileName(`https://files.example.test/${'n'.repeat(300)}`).length, 255)
  // 255번째 자리에 걸친 두 칸짜리 글자는 반으로 자르지 않고 뺀다
  assert.equal(linkFileName(`https://files.example.test/${'n'.repeat(254)}😀`), 'n'.repeat(254))
})

test('주소의 판정 — http · https · 2048자 · 제어 글자 없음', () => {
  assert.equal(isFileLinkUrl('HTTP://files.example.test/'), true)
  assert.equal(isFileLinkUrl(`https://a.test/${'x'.repeat(2048 - 15)}`), true)
  assert.equal(isFileLinkUrl(`https://a.test/${'x'.repeat(2049 - 15)}`), false)
  for (const bad of ['javascript:alert(1)', 'ftp://a.test/', 'https:a.test', ' https://a.test/', 'https://a.test/\n', 'https://', 'a.test', '', 3, null]) {
    assert.equal(isFileLinkUrl(bad), false, String(bad))
  }
})

test('친 글 → 주소 — 스킴이 없으면 https:// · 받을 수 없으면 null', () => {
  assert.equal(fileLinkFromInput('  files.example.test/a.pdf '), 'https://files.example.test/a.pdf')
  assert.equal(fileLinkFromInput('localhost:3000/a'), 'https://localhost:3000/a')
  assert.equal(fileLinkFromInput('http://files.example.test/a.pdf'), 'http://files.example.test/a.pdf')
  assert.equal(fileLinkFromInput(`https://a.test/${'x'.repeat(2048 - 15)}`)?.length, 2048, '본문 링크의 2,000자에 걸리지 않는다')
  for (const bad of ['', '   ', 'javascript:alert(1)', 'mailto:a@example.test', '/w/abc', '#top', '?q=1', '두 낱말 글', 'https://']) {
    assert.equal(fileLinkFromInput(bad), null, bad)
  }
})
