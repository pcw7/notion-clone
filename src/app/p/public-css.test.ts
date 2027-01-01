/**
 * 공개 화면의 회색 글 · 오류 글은 색 변수로 (FX-32)
 *
 * 회색을 자리마다 적으면 어두운 테마의 짝을 빠뜨린다 — 서른 곳이 #191919 바탕에서 3.6:1 이었다.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { contrast } from '../../lib/testing/css-colors.ts'

const css = readFileSync(new URL('./public.css', import.meta.url), 'utf8')

test('덜 중요한 글과 오류 글은 두 테마 모두 바탕과 4.5:1 을 넘는다', () => {
  for (const [selector, background] of [[':root', '#ffffff'], [":root[data-theme='dark']", '#191919']] as const) {
    const rule = css.split(/\r?\n/).find((line) => line.startsWith(`${selector} { --pub-muted`)) ?? ''
    for (const name of ['--pub-muted', '--pub-danger']) {
      const color = new RegExp(`${name}: (#[0-9a-f]{6});`).exec(rule)?.[1]
      assert.ok(color !== undefined, `${selector} 에 ${name} 이 있다`)
      assert.ok(contrast(color, background) >= 4.5, `${name} ${color} / ${background} = ${contrast(color, background)}`)
    }
  }
})

test('회색 · 빨간 글을 자리마다 적지 않는다 — 변수를 쓴다', () => {
  const raw = css.split(/\r?\n/).filter((line) => /(?<![-\w])color:\s*#(?:6b7280|9ca3af|737373|a3a3a3|787774|dc2626|f87171)\b/i.test(line))
  assert.deepEqual(raw, [])
})
